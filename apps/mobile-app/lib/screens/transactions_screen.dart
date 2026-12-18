import 'dart:async';
import 'dart:math' show max, min;
import 'package:flutter/material.dart';
import '../models/models.dart';
import '../services/api_client.dart';
import '../services/sms_service.dart';
import '../widgets/ds/ds.dart';
import '../utils/format.dart';
import '../widgets/edit_transaction_sheet.dart';
import '../widgets/state_block.dart';
import '../widgets/transaction_tile.dart';

/// The ledger — day-grouped, filterable, and the only list in the app.
///
/// Browsing by day and searching used to be two tabs over the same data;
/// they are one screen now, with the filters narrowing the same day-grouped
/// list. Days are paged rather than transactions, so a day's spent and
/// received totals are always complete.
class TransactionsScreen extends StatefulWidget {
  /// Set when arriving from the "needs a category" nudge.
  final bool startUncategorized;
  final VoidCallback? onOpenSettings;

  /// Set when opened from an account's page: the ledger starts narrowed to
  /// that account's current cycle, and gets an app bar to go back with,
  /// since it is then a pushed page rather than a tab.
  final String? initialAccountId;

  /// Set from the dashboard's to-dos: only the payments no account could
  /// be placed for, or only the unexplained differences. Pushed pages,
  /// like [initialAccountId].
  final bool initialAccountUnknown;
  final bool initialNeedsExplanation;

  const TransactionsScreen({
    super.key,
    this.startUncategorized = false,
    this.onOpenSettings,
    this.initialAccountId,
    this.initialAccountUnknown = false,
    this.initialNeedsExplanation = false,
    this.initialMonthKey,
    this.initialFamilyMemberId,
  });

  /// Only the payments for this family member, from the Family screen.
  final String? initialFamilyMemberId;

  /// Set from the month's digest notification: the ledger opens on that
  /// month rather than the one running. A pushed page, like the others.
  final String? initialMonthKey;

  /// Whether this is a page pushed over the tabs rather than a tab.
  bool get isPushed =>
      initialAccountId != null ||
      initialAccountUnknown ||
      initialNeedsExplanation ||
      initialMonthKey != null ||
      initialFamilyMemberId != null;

  @override
  State<TransactionsScreen> createState() => TransactionsScreenState();
}

class TransactionsScreenState extends State<TransactionsScreen> {
  /// A week a page: the list loads the latest days of the month first and
  /// pulls in the week before as you scroll, rather than the whole ledger.
  static const _daysPerPage = 7;

  /// The most days the server hands back in one request.
  static const _maxDaysPerRequest = 120;

  /// How close to the end of the list the next week starts loading, so it
  /// is usually there before you reach it.
  static const _loadMoreWithin = 600.0;

  List<DayGroup>? _days;
  bool _hasMore = false;
  String? _nextBefore;
  bool _loadingMore = false;
  bool _loadMoreFailed = false;
  final _scroll = ScrollController();

  /// Bumped by every fresh load, so a reply for a month or filter that has
  /// since been left is dropped instead of landing on the wrong list.
  int _generation = 0;

  /// The user's months, newest first, pay day to pay day. The list only
  /// ever shows one of them (unless an account brings its own range), so
  /// the ledger never comes down whole.
  List<UserMonth> _months = [];
  String _currentMonthKey = '';
  int _monthIndex = 0;

  List<Category> _categories = [];
  List<Account> _accounts = [];
  AnalyticsSummary? _summary;
  bool _hasGmail = false;

  /// Bank alerts the phone's first read found from before this account's
  /// SpendLog starts - why an empty screen is empty, when it is that.
  ({int count, String? month})? _olderThanLedger;
  bool _error = false;

  /// The month on show against its budget, for the month bar. Null until
  /// it arrives, and for a month with no budget the bar simply says less.
  MonthlyBudgetStatus? _budget;

  String _query = '';
  String? _categoryId;
  String _direction = '';
  Timer? _debounce;

  /// The account filter, and the cycle within it. A null [_cycle] with an
  /// account picked means all time on that account.
  String? _accountId;
  AccountCycles? _cycles;
  AccountCycle? _cycle;
  bool _loadingCycles = false;

  /// Only the payments with no account; only the unexplained differences.
  /// Either one is a question about the whole ledger, so it drops the
  /// month and shows all time.
  late bool _accountUnknown = widget.initialAccountUnknown;
  late bool _needsExplanation = widget.initialNeedsExplanation;

  /// Only the payments that were for this family member, and the members to pick from.
  late String? _familyMemberId = widget.initialFamilyMemberId;
  List<FamilyMember> _family = [];

  /// Rows picked for merging. Entered by long-pressing a row.
  bool _selecting = false;
  final List<String> _selectedIds = [];
  bool _merging = false;
  bool _syncing = false;

  @override
  void initState() {
    super.initState();
    _loadFamily();
    if (widget.startUncategorized) _categoryId = 'none';
    _scroll.addListener(_maybeLoadMore);
    _loadContext();
    final initialAccountId = widget.initialAccountId;
    if (initialAccountId != null) {
      // Loads the ledger itself once the cycle is known, so the first rows
      // shown are already the current cycle's rather than all time's. The
      // months still load, for "Back to months".
      _loadMonths(thenLoadLedger: false);
      _pickAccount(initialAccountId);
    } else {
      // The ledger waits for the months, so the first load is one month
      // rather than everything.
      _loadMonths(thenLoadLedger: true);
    }
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _scroll.dispose();
    super.dispose();
  }

  /// The month on show, or null when the months could not be loaded.
  UserMonth? get _month => _monthIndex < _months.length ? _months[_monthIndex] : null;

  int get _currentMonthIndex {
    final index = _months.indexWhere((m) => m.month == _currentMonthKey);
    return index < 0 ? 0 : index;
  }

  bool get _onCurrentMonth => _monthIndex == _currentMonthIndex;

  /// An account brings its own dates (a statement cycle, or all time),
  /// which stand in for the month. So do the two whole-ledger questions.
  bool get _ownRange => _accountId != null || _accountUnknown || _needsExplanation;

  String _rangeLabel(String from, String to) => '${formatIsoShortDate(from)} – ${formatIsoShortDate(to)}';

  String get _monthLabel {
    final month = _month;
    if (month == null) return '';
    if (month.from.isEmpty || month.to.isEmpty) return readableMonth(month.label.isEmpty ? month.month : month.label);
    return _rangeLabel(month.from, month.to);
  }

  Future<void> _loadMonths({required bool thenLoadLedger}) async {
    try {
      final months = UserMonths.fromJson(
        await ApiClient.instance.get('/analytics/months') as Map<String, dynamic>,
      );
      if (!mounted) return;
      setState(() {
        _months = months.months;
        _currentMonthKey = months.current;
        _monthIndex = _currentMonthIndex;
        // Opened on a given month: that one, when it is among them.
        final asked = widget.initialMonthKey == null ? -1 : _months.indexWhere((m) => m.month == widget.initialMonthKey);
        if (asked >= 0) _monthIndex = asked;
      });
    } catch (_) {
      // Without the months there is no range to send, so the list falls
      // back to paging the whole ledger — slower, but still usable.
    }
    if (!mounted) return;
    unawaited(_loadSummary());
    unawaited(_loadBudget());
    if (thenLoadLedger) await load();
  }

  void _goToMonth(int index) {
    if (index < 0 || index >= _months.length || index == _monthIndex) return;
    setState(() => _monthIndex = index);
    _loadSummary();
    _loadBudget();
    load();
  }

  /// Drops the account (and its dates) and goes back to the month that
  /// was showing before it.
  void _backToMonths() => _setFilter(() {
        _accountId = null;
        _cycles = null;
        _cycle = null;
        _loadingCycles = false;
        _accountUnknown = false;
        _needsExplanation = false;
      });

  String _filterQuery({int days = _daysPerPage}) {
    final month = _month;
    final cycle = _cycle;
    final params = <String, String>{
      'days': '$days',
      if (_query.isNotEmpty) 'q': _query,
      if (_categoryId != null) 'categoryId': _categoryId!,
      if (_direction.isNotEmpty) 'type': _direction,
      if (_accountId != null) 'accountId': _accountId!,
      if (_accountUnknown) 'accountUnknown': '1',
      if (_needsExplanation) 'needsExplanation': '1',
      if (_familyMemberId != null) 'familyMemberId': _familyMemberId!,
      if (_ownRange && cycle != null) ...{'from': cycle.from, 'to': cycle.to},
      if (!_ownRange && month != null && month.from.isNotEmpty && month.to.isNotEmpty) ...{
        'from': month.from,
        'to': month.to,
      },
    };
    return Uri(queryParameters: params).query;
  }

  /// Narrows the ledger to one account, starting on its current cycle —
  /// "what went on this card this statement" is the question being asked
  /// far more often than "everything it ever did".
  Future<void> _pickAccount(String? id) async {
    // Any load still in flight was for the old range.
    _generation++;
    setState(() {
      _accountId = id;
      _cycles = null;
      _cycle = null;
      _loadingCycles = id != null;
      _days = null;
    });
    if (id == null) {
      await load();
      return;
    }
    try {
      final json = await ApiClient.instance.get('/accounts/$id/cycles?count=12') as Map<String, dynamic>;
      // A different account may have been picked while this one loaded.
      if (!mounted || _accountId != id) return;
      final cycles = AccountCycles.fromJson(json);
      setState(() {
        _cycles = cycles;
        _cycle = cycles.cycles.where((c) => c.current).firstOrNull ?? cycles.cycles.firstOrNull;
      });
    } catch (_) {
      // Without cycles the account filter still works, over all time.
    } finally {
      if (mounted && _accountId == id) setState(() => _loadingCycles = false);
    }
    if (mounted && _accountId == id) await load();
  }

  Future<void> _chooseAccount() async {
    // A closed account stays listed when it is the one already picked, so
    // arriving from its page does not leave a filter you cannot see.
    final shown = _accounts.where((a) => a.isActive || a.id == _accountId).toList();
    final picked = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (sheetContext) => SafeArea(
        child: ListView(
          shrinkWrap: true,
          children: [
            _sheetOption(sheetContext, label: 'All accounts', value: '', on: _accountId == null),
            for (final account in shown)
              _sheetOption(sheetContext, label: account.label, value: account.id, on: account.id == _accountId),
          ],
        ),
      ),
    );
    if (picked == null) return;
    final id = picked.isEmpty ? null : picked;
    if (id == _accountId) return;
    await _pickAccount(id);
  }

  Future<void> _chooseCycle() async {
    final cycles = _cycles;
    if (cycles == null) return;
    // The sheet hands back an index; -1 is "All time".
    final picked = await showModalBottomSheet<int>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (sheetContext) => SafeArea(
        child: ConstrainedBox(
          constraints: BoxConstraints(maxHeight: MediaQuery.of(sheetContext).size.height * 0.7),
          child: ListView(
            shrinkWrap: true,
            children: [
              for (var i = 0; i < cycles.cycles.length; i++)
                _sheetOption(
                  sheetContext,
                  label: _cycleLabel(cycles.cycles[i]),
                  value: i,
                  on: identical(cycles.cycles[i], _cycle),
                ),
              _sheetOption(sheetContext, label: 'All time', value: -1, on: _cycle == null),
            ],
          ),
        ),
      ),
    );
    if (picked == null) return;
    _setFilter(() => _cycle = picked < 0 ? null : cycles.cycles[picked]);
  }

  Widget _sheetOption<V>(BuildContext sheetContext, {required String label, required V value, required bool on}) {
    final c = context.c;
    return ListTile(
      contentPadding: const EdgeInsets.symmetric(horizontal: 16),
      minTileHeight: 52,
      tileColor: on ? c.acSoft : null,
      title: Text(
        label,
        style: kNum.copyWith(
          fontSize: 15,
          height: 20 / 15,
          fontWeight: on ? FontWeight.w600 : FontWeight.w500,
          color: on ? c.ac : c.tx,
        ),
      ),
      trailing: on ? DsIcon(DsIcons.check, size: 20, color: c.ac) : null,
      onTap: () => Navigator.of(sheetContext).pop(value),
    );
  }

  String _cycleLabel(AccountCycle cycle) {
    final range = '${formatIsoShortDate(cycle.from)} – ${formatIsoShortDate(cycle.to)}';
    return cycle.current ? '$range (current)' : range;
  }

  String get _accountLabel =>
      _accounts.where((a) => a.id == _accountId).firstOrNull?.label ?? 'Account';

  /// Categories, accounts and the month rollup — everything the ledger shows
  /// around the list itself. A failure here still leaves the list usable.
  Future<void> _loadContext() async {
    try {
      final results = await Future.wait([
        ApiClient.instance.get('/categories'),
        ApiClient.instance.get('/accounts'),
        ApiClient.instance.get('/ingestion/email/status'),
      ]);
      if (!mounted) return;
      setState(() {
        _categories =
            (results[0] as List<dynamic>).map((c) => Category.fromJson(c as Map<String, dynamic>)).toList();
        _accounts = (results[1] as List<dynamic>).map((a) => Account.fromJson(a as Map<String, dynamic>)).toList();
        _hasGmail = (results[2] as List<dynamic>).any((c) => (c as Map<String, dynamic>)['needsReconnect'] != true);
      });
      final older = await SmsService.instance.olderThanLedger();
      if (mounted) setState(() => _olderThanLedger = older);
    } catch (_) {
      // The ledger still works without the rollup and the chips.
    }
  }

  /// The spent/received rollup for the month on show. Asked for by key, so
  /// stepping back a month moves the totals with the list.
  Future<void> _loadSummary() async {
    final key = _month?.month;
    try {
      final path = key == null || key.isEmpty
          ? '/analytics/summary'
          : '/analytics/summary?${Uri(queryParameters: {'month': key}).query}';
      final summary = AnalyticsSummary.fromJson(await ApiClient.instance.get(path) as Map<String, dynamic>);
      // Another month may have been picked while this one loaded.
      if (!mounted || _month?.month != key) return;
      setState(() => _summary = summary);
    } catch (_) {
      // The ledger still works without the rollup.
    }
  }

  /// The month on show against the budget it had, for the month bar.
  /// Asked for by key, like the rollup, so a past month shows what it came
  /// to against its own budget rather than this month's.
  Future<void> _loadBudget() async {
    final key = _month?.month;
    // A refresh of the same month keeps its bar up until the new figures
    // land; another month's must not linger under this one's name.
    if (mounted && _budget?.month.key != key) setState(() => _budget = null);
    try {
      final path = key == null || key.isEmpty ? '/budget/monthly' : '/budget/monthly/${Uri.encodeComponent(key)}';
      final budget = MonthlyBudgetStatus.fromJson(await ApiClient.instance.get(path) as Map<String, dynamic>);
      if (!mounted || _month?.month != key) return;
      setState(() => _budget = budget);
    } catch (_) {
      // The bar still steps through months without it.
    }
  }

  /// Fetches the ledger.
  ///
  /// [keepVisible] refreshes in place, leaving the rows on screen until the
  /// new ones arrive. Blanking the list first collapses it to a spinner, and
  /// the scroll position goes with it — so editing a payment from the 1st
  /// would land you back at today's rows every time. Changing a filter still
  /// blanks it, because there the view really is starting over.
  ///
  /// Refreshing in place also fetches as many days as were already loaded,
  /// not just the first week. Otherwise a list scrolled back three weeks
  /// shrinks to one when an edit is saved, and the scroll position, now past
  /// the end, snaps back to the top.
  Future<void> load({bool keepVisible = false}) async {
    final generation = ++_generation;
    final wanted = keepVisible ? max(_days?.length ?? 0, _daysPerPage) : _daysPerPage;
    setState(() {
      if (!keepVisible) _days = null;
      _loadingMore = false;
      _loadMoreFailed = false;
    });
    try {
      final days = <DayGroup>[];
      var hasMore = false;
      String? nextBefore;
      do {
        final query = _filterQuery(days: min(wanted - days.length, _maxDaysPerRequest));
        final before = nextBefore == null ? '' : '&before=${Uri.encodeQueryComponent(nextBefore)}';
        final result = await ApiClient.instance.get('/transactions/by-day?$query$before') as Map<String, dynamic>;
        if (!mounted || generation != _generation) return;
        days.addAll((result['days'] as List<dynamic>).map((d) => DayGroup.fromJson(d as Map<String, dynamic>)));
        hasMore = result['hasMore'] as bool? ?? false;
        nextBefore = result['nextBefore'] as String?;
      } while (hasMore && nextBefore != null && days.length < wanted);
      setState(() {
        _days = days;
        _hasMore = hasMore;
        _nextBefore = nextBefore;
        _error = false;
      });
      _checkAfterLayout();
    } catch (_) {
      if (mounted && generation == _generation) setState(() => _error = true);
    }
  }

  Future<void> _loadMore() async {
    final before = _nextBefore;
    if (before == null || _loadingMore) return;
    final generation = _generation;
    setState(() {
      _loadingMore = true;
      _loadMoreFailed = false;
    });
    try {
      final result = await ApiClient.instance
              .get('/transactions/by-day?${_filterQuery()}&before=${Uri.encodeQueryComponent(before)}')
          as Map<String, dynamic>;
      if (!mounted || generation != _generation) return;
      setState(() {
        _days = [
          ...?_days,
          ...(result['days'] as List<dynamic>).map((d) => DayGroup.fromJson(d as Map<String, dynamic>)),
        ];
        _hasMore = result['hasMore'] as bool? ?? false;
        _nextBefore = result['nextBefore'] as String?;
        _loadingMore = false;
      });
      _checkAfterLayout();
    } catch (_) {
      // Keep what's already on screen. Scrolling stops retrying on its own,
      // or a bad connection would be hit on every pixel scrolled; the row
      // at the bottom offers the retry instead.
      if (mounted && generation == _generation) {
        setState(() {
          _loadingMore = false;
          _loadMoreFailed = true;
        });
      }
    }
  }

  /// Infinite scroll: fetch the week before once the end of the list is
  /// close.
  void _maybeLoadMore() {
    if (!mounted || !_hasMore || _loadingMore || _loadMoreFailed || !_scroll.hasClients) return;
    if (_scroll.position.extentAfter < _loadMoreWithin) _loadMore();
  }

  /// A week with few rows may not fill the screen, and then there is no
  /// scrolling to trigger the next one — so check once it has been laid out.
  void _checkAfterLayout() => WidgetsBinding.instance.addPostFrameCallback((_) => _maybeLoadMore());

  /// One button for both: the phone's inbox and the connected mailbox.
  Future<void> _syncEverything() async {
    setState(() => _syncing = true);
    final messenger = ScaffoldMessenger.of(context);
    try {
      final result = await SmsService.instance.syncEverything();
      await _refreshAll(keepVisible: true);
      final imported = result.foundNothingNew
          ? (result.olderNote ?? 'Checked messages — nothing new.')
          : 'Imported ${result.created} ${result.created == 1 ? 'transaction' : 'transactions'}.';
      final problem = result.mailProblem;
      messenger.showSnackBar(
        SnackBar(
          // A mailbox that could not be read is said, not swallowed: "nothing
          // new" from a sync that never reached Gmail would be a lie.
          content: Text(problem == null
              ? (result.foundNothingNew ? (result.olderNote ?? 'Checked messages and email — nothing new.') : imported)
              : '$imported Email: $problem'),
          duration: Duration(seconds: problem == null ? 4 : 8),
          action: problem != null && widget.onOpenSettings != null
              ? SnackBarAction(label: 'Settings', onPressed: widget.onOpenSettings!)
              : null,
        ),
      );
    } catch (e) {
      messenger.showSnackBar(
        SnackBar(content: Text(e is ApiException ? e.message : "Couldn't sync just now.")),
      );
    } finally {
      if (mounted) setState(() => _syncing = false);
    }
  }

  /// Stays on the month (or range) already showing.
  Future<void> _refreshAll({bool keepVisible = false}) =>
      Future.wait([load(keepVisible: keepVisible), _loadContext(), _loadSummary(), _loadBudget()]);

  void _search(String value) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 300), () {
      _query = value;
      load();
    });
  }

  void _setFilter(void Function() apply) {
    setState(apply);
    load();
  }

  /// A category picked from the tile changes only that row, so patch it in
  /// place instead of reloading the whole ledger.
  void _replace(Transaction updated) {
    setState(() {
      _days = _days
          ?.map((day) => DayGroup(
                date: day.date,
                spendMinor: day.spendMinor,
                incomeMinor: day.incomeMinor,
                transactions: day.transactions.map((t) => t.id == updated.id ? updated : t).toList(),
              ))
          .toList();
    });
  }

  void _startSelecting(Transaction transaction) {
    setState(() {
      _selecting = true;
      _selectedIds
        ..clear()
        ..add(transaction.id);
    });
  }

  void _toggleSelected(Transaction transaction) {
    setState(() {
      if (_selectedIds.contains(transaction.id)) {
        _selectedIds.remove(transaction.id);
      } else {
        _selectedIds.add(transaction.id);
      }
    });
  }

  void _stopSelecting() {
    setState(() {
      _selecting = false;
      _selectedIds.clear();
    });
  }

  /// The first row picked survives; the rest are absorbed into it, so their
  /// messages and any fields it lacks move across.
  Future<void> _mergeSelected() async {
    if (_selectedIds.length < 2) return;
    final targetId = _selectedIds.first;
    final sourceIds = _selectedIds.sublist(1);
    final messenger = ScaffoldMessenger.of(context);

    setState(() => _merging = true);
    try {
      await ApiClient.instance.post('/transactions/$targetId/merge', {'sourceIds': sourceIds});
      _stopSelecting();
      await _refreshAll(keepVisible: true);
      messenger.showSnackBar(
        SnackBar(content: Text('Merged ${sourceIds.length + 1} rows into one.')),
      );
    } catch (e) {
      messenger.showSnackBar(
        SnackBar(content: Text(e is ApiException ? e.message : "Couldn't merge those rows.")),
      );
    } finally {
      if (mounted) setState(() => _merging = false);
    }
  }

  Future<void> _openEditor({Transaction? transaction}) async {
    final changed = await showEditTransactionSheet(
      context,
      transaction: transaction,
      categories: _categories,
      accounts: _accounts,
    );
    // An edit can move the amount, the date or the direction, so the day
    // totals and the grouping have to come back from the server.
    if (changed == true) await _refreshAll(keepVisible: true);
  }

  bool get _filtersActive =>
      _query.isNotEmpty ||
      _categoryId != null ||
      _direction.isNotEmpty ||
      _accountId != null ||
      _accountUnknown ||
      _needsExplanation ||
      _familyMemberId != null;

  void _clearFilters() => _setFilter(() {
        _query = '';
        _categoryId = null;
        _direction = '';
        // The dates belong to the account, so they go with it.
        _accountId = null;
        _cycles = null;
        _cycle = null;
        _loadingCycles = false;
        _accountUnknown = false;
        _needsExplanation = false;
        _familyMemberId = null;
      });

  Future<void> _loadFamily() async {
    try {
      final spend = FamilySpend.maybe(await ApiClient.instance.get('/family-members'));
      if (mounted && spend != null) setState(() => _family = spend.members);
    } catch (_) {
      // No family filter offered.
    }
  }

  String get _familyLabel =>
      _family.where((member) => member.id == _familyMemberId).firstOrNull?.name ?? 'Family member';

  Future<void> _chooseFamilyMember() async {
    final picked = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (sheetContext) => SafeArea(
        child: ListView(
          shrinkWrap: true,
          children: [
            _sheetOption(sheetContext, label: 'Anyone', value: '', on: _familyMemberId == null),
            for (final member in _family)
              _sheetOption(sheetContext, label: member.label, value: member.id, on: member.id == _familyMemberId),
          ],
        ),
      ),
    );
    if (picked == null) return;
    _setFilter(() => _familyMemberId = picked.isEmpty ? null : picked);
  }

  /// The in-page search: a 44 px field with a leading search icon (§7.2).
  Widget _searchField(DsColors c) => SizedBox(
        height: 44,
        child: TextField(
          onChanged: _search,
          style: TextStyle(fontSize: 14, height: 20 / 14, color: c.tx),
          textAlignVertical: TextAlignVertical.center,
          decoration: InputDecoration(
            hintText: 'Merchant or note',
            hintStyle: TextStyle(fontSize: 14, color: c.tx3),
            prefixIcon: Padding(
              padding: const EdgeInsets.only(left: 12, right: 8),
              child: DsIcon(DsIcons.search, size: 20, color: c.tx3),
            ),
            prefixIconConstraints: const BoxConstraints(minWidth: 40, minHeight: 44),
            isDense: true,
            contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
          ),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final uncategorized = _summary?.byCategory.where((x) => x.categoryId == null).toList() ?? const <CategorySpend>[];

    return Scaffold(
      backgroundColor: c.bg,
      // Only as a pushed page; as a tab the shell's own chrome is enough.
      appBar: widget.isPushed ? AppBar(title: const Text('Transactions')) : null,
      floatingActionButton: _selecting
          ? null
          : FloatingActionButton(
              onPressed: () => _openEditor(),
              tooltip: 'Add a transaction by hand',
              child: const DsIcon(DsIcons.plus, size: 24),
            ),
      // Replaces the search box while picking, so the bar that appears is
      // about the one thing being done.
      bottomNavigationBar: _selecting
          ? SafeArea(
              child: Container(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
                decoration: BoxDecoration(
                  color: c.sf2,
                  border: Border(top: BorderSide(color: c.ln)),
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        _selectedIds.length < 2
                            ? 'Pick the rows that are the same payment'
                            : '${_selectedIds.length} selected',
                        style: kNum.copyWith(fontSize: 13, height: 18 / 13, color: c.tx2, fontWeight: FontWeight.w600),
                      ),
                    ),
                    TextButton(onPressed: _stopSelecting, child: const Text('Cancel')),
                    const SizedBox(width: 8),
                    FilledButton(
                      onPressed: _selectedIds.length < 2 || _merging ? null : _mergeSelected,
                      child: Text(_merging ? 'Merging…' : 'Merge'),
                    ),
                  ],
                ),
              ),
            )
          : null,
      body: Column(
        children: [
          // On top of everything: which month this is decides what the rest
          // of the screen is about.
          const SizedBox(height: 12),
          _monthBar(c),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
            child: Row(
              children: [
                Expanded(child: _searchField(c)),
                const SizedBox(width: 8),
                _SyncButton(busy: _syncing, onTap: _syncEverything),
              ],
            ),
          ),
          // Chips scroll sideways on a phone rather than wrap (§6.3).
          SizedBox(
            height: 36,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 16),
              children: [
                _FilterChip(label: 'All', on: !_filtersActive, onTap: _clearFilters),
                _FilterChip(
                  label: _accountId == null ? 'All accounts' : _accountLabel,
                  on: _accountId != null,
                  dropdown: true,
                  onTap: _chooseAccount,
                ),
                if (_family.isNotEmpty || _familyMemberId != null)
                  _FilterChip(
                    label: _familyMemberId == null ? 'Family' : _familyLabel,
                    on: _familyMemberId != null,
                    dropdown: true,
                    onTap: _chooseFamilyMember,
                  ),
                _FilterChip(
                  label: 'Needs a category',
                  on: _categoryId == 'none',
                  onTap: () => _setFilter(() => _categoryId = _categoryId == 'none' ? null : 'none'),
                ),
                // The payments no account could be placed for: in no
                // balance until someone says which account each was on.
                _FilterChip(
                  label: 'No account',
                  on: _accountUnknown,
                  onTap: () => _setFilter(() => _accountUnknown = !_accountUnknown),
                ),
                // Differences written in to match the bank, still waiting
                // to be told what they were.
                _FilterChip(
                  label: 'Unexplained',
                  on: _needsExplanation,
                  onTap: () => _setFilter(() => _needsExplanation = !_needsExplanation),
                ),
                _FilterChip(
                  label: 'Debit',
                  on: _direction == 'DEBIT',
                  onTap: () => _setFilter(() => _direction = _direction == 'DEBIT' ? '' : 'DEBIT'),
                ),
                _FilterChip(
                  label: 'Credit',
                  on: _direction == 'CREDIT',
                  onTap: () => _setFilter(() => _direction = _direction == 'CREDIT' ? '' : 'CREDIT'),
                ),
                for (final category in _categories)
                  _FilterChip(
                    label: category.name,
                    on: _categoryId == category.id,
                    color: parseHexColor(category.color),
                    onTap: () => _setFilter(() => _categoryId = _categoryId == category.id ? null : category.id),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          if (_accountId != null) _cycleBar(c),
          Expanded(child: _buildBody(uncategorized)),
        ],
      ),
    );
  }

  /// Which month the list is showing, stepped one at a time. An account's
  /// own dates take its place, and then the bar says so and offers the way
  /// back.
  Widget _monthBar(DsColors c) {
    final String title;
    final String note;
    if (_ownRange) {
      final cycle = _cycle;
      if (_loadingCycles) {
        title = 'Loading…';
      } else if (cycle == null) {
        title = 'All time';
      } else {
        title = _rangeLabel(cycle.from, cycle.to);
      }
      note = _accountId != null
          ? 'your own range'
          : _accountUnknown && _needsExplanation
              ? 'no account, unexplained'
              : _accountUnknown
                  ? 'payments with no account'
                  : 'unexplained differences';
    } else {
      // The months could not be loaded: nothing to step through.
      if (_month == null) return const SizedBox.shrink();
      title = _monthLabel;
      note = _onCurrentMonth ? 'this month' : '';
    }

    final canGoBack = !_ownRange && _monthIndex + 1 < _months.length;
    final canGoForward = !_ownRange && _monthIndex > _currentMonthIndex;

    final budget = _ownRange ? null : _budget;

    Widget stepButton({required bool back, required bool enabled}) => SizedBox(
          width: 36,
          height: 36,
          child: IconButton(
            onPressed: enabled ? () => _goToMonth(back ? _monthIndex + 1 : _monthIndex - 1) : null,
            icon: DsIcon(back ? DsIcons.chevronLeft : DsIcons.chevronRight, size: 20, color: enabled ? c.tx : c.ln2),
            tooltip: back ? 'The month before' : 'The month after',
            padding: EdgeInsets.zero,
            style: IconButton.styleFrom(
              minimumSize: const Size(36, 36),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Ds.rMd)),
            ),
          ),
        );

    final label = Column(
      crossAxisAlignment: _ownRange ? CrossAxisAlignment.start : CrossAxisAlignment.center,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          title,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: kNum.copyWith(fontSize: 14, height: 20 / 14, fontWeight: FontWeight.w600, color: c.tx),
        ),
        if (note.isNotEmpty)
          Text(note, style: TextStyle(fontSize: 12, height: 16 / 12, color: c.tx3)),
      ],
    );

    return Container(
      margin: const EdgeInsets.fromLTRB(16, 0, 16, 12),
      decoration: BoxDecoration(
        color: c.sf,
        border: Border.all(color: c.ln),
        borderRadius: BorderRadius.circular(Ds.rXl),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(8, 8, 8, 8),
            child: Row(
              children: [
                if (!_ownRange) ...[
                  // The period stepper (§6.1): one bordered 40 px control.
                  Expanded(
                    child: Container(
                      height: 44,
                      padding: const EdgeInsets.symmetric(horizontal: 2),
                      decoration: BoxDecoration(
                        color: c.sf,
                        border: Border.all(color: c.ln2),
                        borderRadius: BorderRadius.circular(Ds.rLg),
                      ),
                      child: Row(
                        children: [
                          stepButton(back: true, enabled: canGoBack),
                          Expanded(child: label),
                          stepButton(back: false, enabled: canGoForward),
                        ],
                      ),
                    ),
                  ),
                  if (!_onCurrentMonth) ...[
                    const SizedBox(width: 4),
                    TextButton(onPressed: () => _goToMonth(_currentMonthIndex), child: const Text('This month')),
                  ],
                ] else ...[
                  const SizedBox(width: 8),
                  Expanded(child: label),
                  TextButton(onPressed: _backToMonths, child: const Text('Back to months')),
                ],
              ],
            ),
          ),
          if (budget != null && budget.configured) _monthBudget(c, budget),
        ],
      ),
    );
  }

  /// The month on show against its budget: a bar, what went, and what is
  /// left - or, once the month is over, what it put into savings.
  Widget _monthBudget(DsColors c, MonthlyBudgetStatus budget) {
    final total = budget.budgetMinor ?? 0;
    final left = budget.leftMinor ?? total - budget.spentMinor;
    final over = left < 0;
    final pace = budget.pace;
    final fraction = total > 0 ? (budget.spentMinor / total).clamp(0.0, 1.0) : 0.0;
    // Promised: fixed costs still to go out this month, hatched after the
    // ink. Only a month still running has any; a closed one is what it was.
    final promised = total > 0 && pace != null && !budget.month.isClosed
        ? (pace.fixedStillDueMinor / total).clamp(0.0, 1.0)
        : 0.0;
    // Where the spend should be by today, as the cobalt tick.
    final today = total > 0 && pace != null && budget.month.isCurrent && pace.expectedSpentMinor > 0
        ? (pace.expectedSpentMinor / total).clamp(0.0, 1.0)
        : null;

    final String outcome;
    if (over) {
      outcome = '${formatMoneyShort(-left)} over';
    } else if (budget.month.isClosed) {
      outcome = '${formatMoneyShort(left)} to savings';
    } else {
      outcome = '${formatMoneyShort(left)} left';
    }

    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // The signature pace bar, compact: ink spent, hatched promised,
          // the cobalt tick where today should be. Red only once it's over.
          DsPaceBar(
            spent: fraction,
            promised: promised,
            today: today,
            height: 10,
            spentColor: over ? c.critFill : null,
            semanticsLabel: '${formatMoneyShort(budget.spentMinor)} of ${formatMoneyShort(total)} budget, $outcome',
          ),
          const SizedBox(height: 6),
          Row(
            children: [
              Expanded(
                child: Text.rich(
                  TextSpan(
                    style: kNum.copyWith(fontSize: 13, height: 18 / 13, color: c.tx2),
                    children: [
                      TextSpan(
                        text: formatMoneyShort(budget.spentMinor),
                        style: TextStyle(fontWeight: FontWeight.w600, color: c.tx),
                      ),
                      TextSpan(text: ' of ${formatMoneyShort(total)} budget'),
                    ],
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Text(
                outcome,
                style: kNum.copyWith(
                  fontSize: 13,
                  height: 18 / 13,
                  fontWeight: FontWeight.w600,
                  color: over ? c.crit : c.tx2,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  /// Which stretch of the picked account is showing, and what it came to.
  Widget _cycleBar(DsColors c) {
    final cycles = _cycles;
    final cycle = _cycle;
    final String value;
    if (_loadingCycles) {
      value = 'Loading…';
    } else if (cycles != null && !cycles.cycleKnown) {
      // A card with no billing date has no cycles to pick - not pay
      // months in their place, which would cut its bill in the wrong
      // places. Everything on it, until the date is set.
      value = 'No billing date set · all time';
    } else if (cycle == null) {
      value = 'All time';
    } else {
      value = _cycleLabel(cycle);
    }

    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              DsLabel(cycles?.byStatement == false ? 'Month' : 'Statement cycle'),
              const SizedBox(width: 10),
              // No cycles came back (or none yet): nothing to switch between.
              if (cycles != null && cycles.cycles.isNotEmpty)
                Flexible(
                  child: DsChip(
                    label: value,
                    selected: cycle != null,
                    showCheck: false,
                    dropdown: true,
                    height: 32,
                    onTap: _chooseCycle,
                  ),
                )
              else
                Flexible(
                  child: Text(
                    value,
                    style: kNum.copyWith(fontSize: 13, height: 18 / 13, color: c.tx2, fontWeight: FontWeight.w600),
                  ),
                ),
            ],
          ),
          if (cycle != null) ...[
            const SizedBox(height: 6),
            Text(
              '${formatMoney(cycle.spentMinor)} spent across ${cycle.count} '
              '${cycle.count == 1 ? 'payment' : 'payments'}',
              style: kNum.copyWith(fontSize: 12, height: 16 / 12, color: c.tx3),
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildBody(List<CategorySpend> uncategorized) {
    if (_error) {
      return StateBlock(
        icon: Icons.wifi_off,
        warn: true,
        title: "Couldn't load your transactions",
        body: "The connection to SpendLog's server failed. Your data is safe — this is just a "
            'connection problem. Check your internet and try again.',
        actionLabel: 'Retry',
        // If the months were what failed, try them again first, so a retry
        // does not fall back to the whole ledger.
        onAction: _months.isEmpty && !_ownRange ? () => _loadMonths(thenLoadLedger: true) : load,
      );
    }

    if (_days == null) {
      // Skeleton rows rather than a lone spinner: the list's shape arrives
      // before its figures.
      return ListView(
        physics: const NeverScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
        children: const [DsSkeletonRows(count: 6, caption: 'Loading your transactions…')],
      );
    }

    final month = _month;
    final monthBefore = !_ownRange && _monthIndex + 1 < _months.length ? _monthIndex + 1 : null;

    if (_days!.isEmpty) {
      return RefreshIndicator(
        onRefresh: _refreshAll,
        child: ListView(
          children: [
            SizedBox(
              height: MediaQuery.of(context).size.height * 0.65,
              child: _filtersActive
                  ? StateBlock(
                      icon: Icons.search_off,
                      title: 'Nothing matches those filters',
                      body: _ownRange
                          ? 'No transaction fits this combination. Clear a filter to see more.'
                          : 'No transaction in $_monthLabel fits this combination. Clear a filter, or try '
                              'another month.',
                      actionLabel: 'Clear filters',
                      onAction: _clearFilters,
                    )
                  // An empty past month is just a quiet month, not a sign
                  // that nothing is connected.
                  : month != null && !_onCurrentMonth
                      ? StateBlock(
                          icon: Icons.event_busy_outlined,
                          title: 'Nothing in $_monthLabel',
                          body: 'No transactions were recorded in this month.',
                          actionLabel: monthBefore == null ? null : 'Go to the month before',
                          onAction: monthBefore == null ? null : () => _goToMonth(monthBefore),
                        )
                  // Bank alerts that came, but from before the account
                  // starts: the screen says so, rather than blaming SMS.
                  : _olderThanLedger != null
                      ? StateBlock(
                          key: const ValueKey('older-than-ledger'),
                          icon: Icons.history,
                          title: 'Your bank messages are from before ${ledgerMonthLabel(_olderThanLedger!.month)}',
                          body: '${_olderThanLedger!.count} bank messages on this phone are older than '
                              '${ledgerMonthLabel(_olderThanLedger!.month)}, when your SpendLog starts, so none '
                              'of them came in. Load earlier months in Settings, one month at a time.',
                          actionLabel: widget.onOpenSettings == null ? null : 'Open Settings',
                          onAction: widget.onOpenSettings,
                        )
                  : _hasGmail
                      ? StateBlock(
                          icon: Icons.mail_outline,
                          title: 'No bank emails found yet',
                          body: "Your Gmail is connected and we've checked it, but no transaction email from your "
                              'bank has turned up. Many Indian banks only send SMS for card and UPI payments — '
                              'turn on SMS access to catch those, or add one by hand.',
                          actionLabel: 'Add by hand',
                          onAction: () => _openEditor(),
                        )
                      : StateBlock(
                          icon: Icons.receipt_long_outlined,
                          title: 'Nothing here yet',
                          body: 'SpendLog fills in on its own once a bank message arrives. Turn on SMS access or '
                              'connect Gmail in Settings — or add a transaction by hand.',
                          actionLabel: 'Add by hand',
                          onAction: () => _openEditor(),
                        ),
            ),
          ],
        ),
      );
    }

    return RefreshIndicator(
      onRefresh: _refreshAll,
      child: ListView(
        controller: _scroll,
        // The pull-to-refresh and the near-the-end check both need it to
        // scroll even when a short week does not fill the screen.
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.only(top: 0, bottom: 96),
        children: [
          if (_summary != null && !_filtersActive) _MonthRollup(summary: _summary!, current: _onCurrentMonth),
          if (uncategorized.isNotEmpty && _categoryId != 'none')
            _NudgeStrip(
              amountMinor: uncategorized.first.amountMinor,
              onReview: () => _setFilter(() => _categoryId = 'none'),
            ),
          for (final day in _days!) ...[
            _DayHeader(day: day, first: identical(day, _days!.first)),
            for (final transaction in day.transactions)
              TransactionTile(
                transaction: transaction,
                categories: _categories,
                onUpdated: _replace,
                onEdit: () => _openEditor(transaction: transaction),
                selectable: _selecting,
                selected: _selectedIds.contains(transaction.id),
                onToggleSelected: () => _toggleSelected(transaction),
                onLongPress: _selecting ? null : () => _startSelecting(transaction),
              ),
          ],
          const SizedBox(height: 12),
          if (_hasMore && _loadMoreFailed)
            _EndRow(
              text: "Couldn't load the week before. Tap to try again",
              icon: DsIcons.refresh,
              onTap: _loadMore,
            )
          else if (_hasMore)
            const _LoadingMoreRow()
          else if (!_ownRange && month != null)
            _EndRow(
              text: monthBefore == null
                  ? "That's all for $_monthLabel."
                  : "That's all for $_monthLabel. Go to the month before",
              icon: monthBefore == null ? null : DsIcons.chevronLeft,
              onTap: monthBefore == null ? null : () => _goToMonth(monthBefore),
            ),
        ],
      ),
    );
  }
}

/// Sits at the end of the list while the week before is on its way.
class _LoadingMoreRow extends StatelessWidget {
  const _LoadingMoreRow();

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          const DsSpinner(size: 16),
          const SizedBox(width: 10),
          Text(
            'Loading the week before…',
            style: TextStyle(fontSize: 12, height: 16 / 12, color: context.c.tx2, fontWeight: FontWeight.w600),
          ),
        ],
      ),
    );
  }
}

/// The last row of the list: the end of the month, with the way into the
/// one before, or a retry when the next week failed to load.
class _EndRow extends StatelessWidget {
  final String text;
  final DsGlyph? icon;
  final VoidCallback? onTap;

  const _EndRow({required this.text, this.icon, this.onTap});

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(Ds.rLg),
        child: Container(
          constraints: const BoxConstraints(minHeight: 48),
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 12),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              if (icon != null) ...[
                DsIcon(icon!, size: 16, color: c.ac),
                const SizedBox(width: 6),
              ],
              Flexible(
                child: Text(
                  text,
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontSize: onTap == null ? 13 : 14,
                    height: onTap == null ? 18 / 13 : 20 / 14,
                    fontWeight: onTap == null ? FontWeight.w400 : FontWeight.w600,
                    color: onTap == null ? c.tx3 : c.ac,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// The month's money in three plain figures: out in ink with a true minus,
/// in in green with a plus (§3.2).
class _MonthRollup extends StatelessWidget {
  final AnalyticsSummary summary;

  /// A past month is over, so "since 15 Sep" would misdescribe it; the
  /// month bar above already names its dates.
  final bool current;
  const _MonthRollup({required this.summary, this.current = true});

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    // The rollup names the month it covers: "Spent (Sep)" for a calendar
    // month, "Spent since 15 Sep" for one that runs pay day to pay day -
    // calling that one "Oct" on the 2nd would be wrong.
    final from = summary.from;
    final String spentLabel;
    if (!current) {
      spentLabel = 'Spent';
    } else if (from.isEmpty) {
      spentLabel = 'Spent this month';
    } else if (from.endsWith('-01')) {
      spentLabel = 'Spent (${formatMonthLabel(from.substring(0, 7)).substring(0, 3)})';
    } else {
      spentLabel = 'Spent since ${formatIsoShortDate(from)}';
    }
    return DsCard(
      margin: const EdgeInsets.fromLTRB(16, 0, 16, 12),
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: DsInlineStat(
              label: spentLabel,
              value: moneyText(summary.totalSpendMinor, summary.totalSpendMinor > 0 ? MoneyKind.out : MoneyKind.plain),
              valueColor: c.moneyOut,
            ),
          ),
          const SizedBox(width: 16),
          Expanded(
            child: DsInlineStat(
              label: 'Received',
              value: moneyText(
                summary.totalIncomeMinor,
                summary.totalIncomeMinor > 0 ? MoneyKind.inflow : MoneyKind.plain,
              ),
              valueColor: c.moneyIn,
            ),
          ),
        ],
      ),
    );
  }
}

/// The money that still needs a category, as an info callout with one verb.
class _NudgeStrip extends StatelessWidget {
  final int amountMinor;
  final VoidCallback onReview;

  const _NudgeStrip({required this.amountMinor, required this.onReview});

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return Container(
      margin: const EdgeInsets.fromLTRB(16, 0, 16, 12),
      padding: const EdgeInsets.fromLTRB(14, 6, 6, 6),
      decoration: BoxDecoration(color: c.acSoft, borderRadius: BorderRadius.circular(Ds.rLg)),
      child: Row(
        children: [
          DsIcon(DsIcons.tag, size: 20, color: c.ac),
          const SizedBox(width: 12),
          Expanded(
            child: Text(
              '${formatMoneyShort(amountMinor)} needs a category',
              style: kNum.copyWith(fontSize: 14, height: 20 / 14, fontWeight: FontWeight.w500, color: c.tx),
            ),
          ),
          TextButton(onPressed: onReview, child: const Text('Review')),
        ],
      ),
    );
  }
}

/// A day's strip over its rows: `sf2`, 12/600 `tx2`, the day's net on the
/// right with the money-in part in green.
class _DayHeader extends StatelessWidget {
  final DayGroup day;

  /// The first day sits right under the month card, so it needs no line
  /// above it to separate it from a row.
  final bool first;
  const _DayHeader({required this.day, this.first = false});

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final style = kNum.copyWith(fontSize: 12, height: 16 / 12, fontWeight: FontWeight.w600, color: c.tx2);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
      decoration: BoxDecoration(
        color: c.sf2,
        border: Border(
          top: BorderSide(color: c.ln),
          bottom: BorderSide(color: c.ln),
        ),
      ),
      child: Row(
        children: [
          Expanded(child: Text(formatDayLabel(day.date), style: style)),
          if (day.spendMinor > 0) Text('$kMinus${formatMoney(day.spendMinor)}', style: style),
          if (day.spendMinor > 0 && day.incomeMinor > 0) Text(' · ', style: style.copyWith(color: c.tx3)),
          if (day.incomeMinor > 0) Text('+${formatMoney(day.incomeMinor)}', style: style.copyWith(color: c.good)),
        ],
      ),
    );
  }
}

/// A filter chip: a 36 px pill, ink-filled when on (§7.4). A category's
/// own colour shows as a small swatch before its name.
class _FilterChip extends StatelessWidget {
  final String label;
  final bool on;
  final Color? color;
  final VoidCallback onTap;

  /// Opens a list to pick from rather than toggling, so it says so.
  final bool dropdown;

  const _FilterChip({required this.label, required this.on, required this.onTap, this.color, this.dropdown = false});

  @override
  Widget build(BuildContext context) {
    final swatch = color == null
        ? null
        : Container(
            width: 10,
            height: 10,
            decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(3)),
          );
    return Padding(
      padding: const EdgeInsets.only(right: 8),
      child: DsChip(
        label: label,
        selected: on,
        onTap: onTap,
        dropdown: dropdown,
        // A dropdown says what it holds; a tick there would read as a toggle.
        showCheck: !dropdown,
        icon: swatch,
      ),
    );
  }
}

/// Scans the inbox and the mailbox together — from the outside it is one
/// question, "have I missed anything?", so it is one button. A square
/// secondary button on a phone, where "Check messages" would not fit beside
/// the search.
class _SyncButton extends StatelessWidget {
  final bool busy;
  final VoidCallback onTap;

  const _SyncButton({required this.busy, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final c = context.c;

    return Tooltip(
      message: 'Check messages',
      child: Material(
        color: c.sf,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(Ds.rLg),
          side: BorderSide(color: c.ln2),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: busy ? null : onTap,
          child: SizedBox(
            width: 44,
            height: 44,
            child: Center(
              child: busy ? const DsSpinner(size: 18) : DsIcon(DsIcons.refresh, size: 20, color: c.tx),
            ),
          ),
        ),
      ),
    );
  }
}
