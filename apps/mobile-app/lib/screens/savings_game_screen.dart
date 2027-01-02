import 'package:flutter/material.dart';
import '../models/models.dart';
import '../services/api_client.dart';
import '../services/reminder_service.dart';
import '../utils/format.dart';
import '../widgets/ds/ds.dart';
import '../widgets/state_block.dart';
import 'savings_games_screen.dart' show gameTotalMinor, kGameMultipliers, kMaxGameMultiplier;

/// One tile game (a 365 Challenge or a 52-week ladder): what is saved, the
/// day's (or week's) suggestion, the board of tiles, plans waiting for a
/// transfer, and transfers into savings the server could not match on its
/// own.
///
/// The board only ever shows what the server says is paid. Picking tiles
/// makes a plan ("transfer ₹665 to SBI ••2222"); the transfer itself, once
/// SpendLog sees it arrive, is what pays them.
class SavingsGameScreen extends StatefulWidget {
  const SavingsGameScreen({super.key, required this.gameId, this.initial});

  final String gameId;

  /// What the list already had, shown while the game loads.
  final SavingsGame? initial;

  @override
  State<SavingsGameScreen> createState() => _SavingsGameScreenState();
}

/// Which tiles the board shows.
enum _BoardFilter { all, open, paid }

class _SavingsGameScreenState extends State<SavingsGameScreen> {
  late SavingsGame? _game = widget.initial;
  bool _failed = false;
  bool _busy = false;
  bool _reminder = false;
  bool _reminderRead = false;

  /// Tiles picked on the board.
  final Set<int> _selected = {};

  /// Picking tiles for this transfer, rather than for a plan.
  GameTransfer? _choosingFor;

  /// Today's suggestion after "less" / "more"; null is the server's.
  List<int>? _picked;
  _BoardFilter _filter = _BoardFilter.all;

  @override
  void initState() {
    super.initState();
    _load();
    if (widget.initial != null) _readReminder(widget.initial!.kind);
  }

  void _readReminder(String kind) {
    _reminderRead = true;
    ReminderService.instance.gameReminderEnabled(kind).then((on) {
      if (mounted) setState(() => _reminder = on);
    });
  }

  Future<void> _load() async {
    try {
      final json = await ApiClient.instance.get('/savings-games/${widget.gameId}') as Map<String, dynamic>;
      if (!mounted) return;
      _show(SavingsGame.fromJson(json));
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  void _show(SavingsGame game) {
    setState(() {
      _game = game;
      _failed = false;
      final open = game.openTiles.toSet();
      _selected.removeWhere((n) => !open.contains(n));
      if (_picked != null && !_picked!.every(open.contains)) _picked = null;
      if (_choosingFor != null && ![...game.unmatched, ...game.putBack].any((t) => t.transactionId == _choosingFor!.transactionId)) {
        _choosingFor = null;
      }
    });
    if (!_reminderRead) _readReminder(game.kind);
    if (_reminder) ReminderService.instance.armGameReminder(game);
  }

  /// Sends a change; the server answers with the game as it now stands.
  Future<void> _run(Future<dynamic> Function() action, {String? done}) async {
    setState(() => _busy = true);
    final messenger = ScaffoldMessenger.of(context);
    try {
      final json = await action();
      if (!mounted) return;
      if (json is Map<String, dynamic>) {
        _show(SavingsGame.fromJson(json));
      } else {
        // A delete answers with nothing: read the game again.
        await _load();
      }
      if (done != null) messenger.showSnackBar(SnackBar(content: Text(done)));
    } catch (error) {
      messenger.showSnackBar(SnackBar(content: Text(error is ApiException ? error.message : "Couldn't save that.")));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String get _account => _game?.accountLabel ?? 'your savings account';

  Future<void> _plan(List<int> tiles) async {
    final game = _game;
    if (game == null || tiles.isEmpty) return;
    final total = formatMoneyShort(game.valueOf(tiles));
    await _run(
      () => ApiClient.instance.post('/savings-games/${game.id}/plans', {'tiles': tiles}),
      done: 'Planned. Transfer $total to $_account — it counts once SpendLog sees it arrive.',
    );
    if (mounted) {
      setState(() {
        _selected.clear();
        _picked = null;
      });
    }
  }

  Future<void> _cancelPlan(GamePlan plan) =>
      _run(() => ApiClient.instance.delete('/savings-games/${widget.gameId}/plans/${plan.id}'), done: 'Plan cancelled.');

  Future<void> _claim(GameTransfer transfer, List<int> tiles, String how) async {
    await _run(
      () => ApiClient.instance.post('/savings-games/${widget.gameId}/claims', {
        'transactionId': transfer.transactionId,
        'tiles': tiles,
        'how': how,
      }),
      done: 'Counted: ${_tilesText(tiles)}.',
    );
    if (mounted) {
      setState(() {
        _choosingFor = null;
        _selected.clear();
      });
    }
  }

  Future<void> _ignore(GameTransfer transfer) => _run(
        () => ApiClient.instance.post('/savings-games/${widget.gameId}/ignored', {'transactionId': transfer.transactionId}),
        done: 'Left out of the game.',
      );

  Future<void> _countAgain(GameTransfer transfer) =>
      _run(() => ApiClient.instance.delete('/savings-games/${widget.gameId}/ignored/${transfer.transactionId}'));

  Future<void> _unclaim(GameTransfer transfer) async {
    final sure = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Take this transfer off the board?'),
        content: Text('${_tilesText(transfer.tiles)} open again, and this transfer is left out of the game.'),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.of(context).pop(true), child: const Text('Take it off')),
        ],
      ),
    );
    if (sure != true) return;
    await _run(() => ApiClient.instance.delete('/savings-games/${widget.gameId}/claims/${transfer.transactionId}'));
  }

  Future<void> _changeMultiplier() async {
    final game = _game;
    if (game == null) return;
    final value = await showDialog<int>(
      context: context,
      builder: (_) => _MultiplierDialog(current: game.multiplier, year: game.year, kind: game.kind),
    );
    if (value == null || value == game.multiplier) return;
    await _run(() => ApiClient.instance.patch('/savings-games/${game.id}', {'multiplier': value}), done: 'Multiplier is ×$value now.');
  }

  /// Leaves the game: nothing more is matched or suggested, its history
  /// stays. Its counted transfers stay counted unless the user frees them.
  Future<void> _leave() async {
    final game = _game;
    if (game == null) return;
    final release = await showDialog<bool>(context: context, builder: (_) => _LeaveDialog(game: game));
    if (release == null || !mounted) return;
    await _run(
      () => ApiClient.instance.post('/savings-games/${game.id}/leave', {'release': release}),
      done: 'You left the game. Its history stays here.',
    );
    if (_reminder) await ReminderService.instance.cancelGameReminder(game.kind);
  }

  Future<void> _rejoin() =>
      _run(() => ApiClient.instance.post('/savings-games/${widget.gameId}/rejoin'), done: "You're back in the game.");

  Future<void> _setReminder(bool on) async {
    final game = _game;
    if (game == null) return;
    final armed = await ReminderService.instance.setGameReminderEnabled(on, game: game);
    if (!mounted) return;
    setState(() => _reminder = armed);
    if (on && !armed) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Notifications are off for SpendLog, so no reminder.')));
    }
  }

  void _toggleTile(int n) {
    setState(() => _selected.contains(n) ? _selected.remove(n) : _selected.add(n));
  }


  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final game = _game;
    return Scaffold(
      backgroundColor: c.bg,
      appBar: AppBar(
        title: Text(game == null ? '365 Challenge' : '${game.name} ${game.year}'),
        actions: [
          if (game != null)
            PopupMenuButton<String>(
              tooltip: 'More',
              onSelected: (value) => switch (value) {
                'multiplier' => _changeMultiplier(),
                'leave' => _leave(),
                'rejoin' => _rejoin(),
                _ => null,
              },
              itemBuilder: (_) => [
                if (game.paidCount == 0 && !game.isLeft)
                  const PopupMenuItem(value: 'multiplier', child: Text('Change multiplier')),
                if (game.isLeft)
                  const PopupMenuItem(value: 'rejoin', child: Text('Rejoin the game'))
                else
                  const PopupMenuItem(value: 'leave', child: Text('Leave the game')),
              ],
            ),
        ],
      ),
      bottomNavigationBar: game == null ? null : _selectionBar(game),
      body: switch ((game, _failed)) {
        (null, true) => StateBlock(
            icon: DsIcons.alertTriangle,
            title: "Couldn't load the game",
            body: 'Check your connection and try again.',
            actionLabel: 'Retry',
            onAction: () {
              setState(() => _failed = false);
              _load();
            },
            warn: true,
          ),
        (null, _) => const Center(child: CircularProgressIndicator()),
        (final SavingsGame game, _) => RefreshIndicator(onRefresh: _load, child: _body(game)),
      },
    );
  }

  Widget _body(SavingsGame game) {
    final c = context.c;
    final planned = game.planned;
    final shown = [
      for (var n = 1; n <= game.tiles; n++)
        if (_filter == _BoardFilter.all ||
            (_filter == _BoardFilter.paid) == game.paid.contains(n))
          n,
    ];
    return LayoutBuilder(
      builder: (context, constraints) {
        final wide = constraints.maxWidth >= 720;
        final side = wide ? 24.0 : 16.0;
        final summary = _SummaryCard(game: game);
        final suggestion = game.isRunning && !game.isComplete ? _suggestionCard(game) : null;
        Widget section(Widget child) => SliverPadding(
              padding: EdgeInsets.fromLTRB(side, 0, side, kCardGap),
              sliver: SliverToBoxAdapter(child: child),
            );
        return CustomScrollView(
          physics: const AlwaysScrollableScrollPhysics(),
          slivers: [
            const SliverToBoxAdapter(child: SizedBox(height: 16)),
            if (wide && suggestion != null)
              section(IntrinsicHeight(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [Expanded(child: summary), const SizedBox(width: kCardGap), Expanded(child: suggestion)],
                ),
              ))
            else ...[
              section(summary),
              if (suggestion != null) section(suggestion),
            ],
            if (game.isLeft)
              section(DsCallout(
                tone: DsTone.neutral,
                title: game.leftAt == null
                    ? 'You left this game.'
                    : 'You left this game on ${formatIsoShortDate(istDayOf(game.leftAt!))}.',
                detail: 'Its history stays as it was. No new transfers count and nothing is suggested until you rejoin.',
                action: TextButton(onPressed: _busy ? null : _rejoin, child: const Text('Rejoin')),
              )),
            if (game.unmatched.isNotEmpty) section(_unmatchedCard(game)),
            if (game.plans.isNotEmpty) section(_plansCard(game)),
            if (_choosingFor != null)
              section(DsCallout(
                title: 'Pick tiles that come to ${formatMoney(_choosingFor!.amountMinor)}',
                detail: 'Tap tiles on the board, then Count them at the bottom.',
                action: TextButton(onPressed: () => setState(() => _choosingFor = null), child: const Text('Stop choosing')),
              )),
            if (game.isLive && game.months.length > 1) section(_MonthsCard(months: game.months)),
            section(Row(
              children: [
                Expanded(
                  child: DsSectionHeader('Board', meta: game.isLive ? 'Tap open tiles to plan them' : null),
                ),
              ],
            )),
            section(DsSegmented<_BoardFilter>(
              segments: const [(_BoardFilter.all, 'All'), (_BoardFilter.open, 'Open'), (_BoardFilter.paid, 'Paid')],
              selected: _filter,
              onChanged: (value) => setState(() => _filter = value),
            )),
            SliverPadding(
              padding: EdgeInsets.fromLTRB(side, 0, side, 16),
              sliver: SliverGrid(
                gridDelegate: SliverGridDelegateWithMaxCrossAxisExtent(
                  // A small board (52 weeks) has room to show each tile's amount.
                  maxCrossAxisExtent: game.tiles <= 60 ? 84 : 52,
                  mainAxisSpacing: 6,
                  crossAxisSpacing: 6,
                ),
                delegate: SliverChildBuilderDelegate(
                  (context, index) {
                    final n = shown[index];
                    final state = game.paid.contains(n)
                        ? _TileState.paid
                        : planned.contains(n)
                            ? _TileState.planned
                            : _selected.contains(n)
                                ? _TileState.selected
                                : _TileState.open;
                    final tappable = game.isLive && (state == _TileState.open || state == _TileState.selected);
                    return _Tile(
                      n: n,
                      amount: formatMoneyShort(game.valueOf([n])),
                      showAmount: game.tiles <= 60,
                      state: state,
                      onTap: tappable && !_busy ? () => _toggleTile(n) : null,
                    );
                  },
                  childCount: shown.length,
                ),
              ),
            ),
            section(Wrap(
              spacing: 16,
              runSpacing: 8,
              children: [
                DsLegendItem(swatch: DsSwatch.custom, color: c.tx, label: 'Paid'),
                DsLegendItem(swatch: DsSwatch.custom, color: c.acSoft, label: 'Planned'),
                DsLegendItem(swatch: DsSwatch.custom, color: c.ac, label: 'Picked'),
                const DsLegendItem(swatch: DsSwatch.free, label: 'Open'),
              ],
            )),
            if (game.milestones.isNotEmpty) section(_milestones(game)),
            if (game.claims.isNotEmpty || game.ignored.isNotEmpty || game.putBack.isNotEmpty) section(_historyCard(game)),
            if (game.isLive)
              section(DsCard(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
              child: SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: _reminder,
                onChanged: _busy ? null : _setReminder,
                title: Text(
                  game.isWeekly ? 'Weekly reminder' : 'Morning reminder',
                  style: TextStyle(fontSize: 14, height: 20 / 14, fontWeight: FontWeight.w500, color: c.tx),
                ),
                subtitle: Text(
                  game.isWeekly
                      ? "This week's suggestion at 9 am on the first day of each week. Kept up to date each time you open the game."
                      : "Today's suggestion at 9 am. Kept up to date each time you open the game.",
                  style: TextStyle(fontSize: 12, height: 16 / 12, color: c.tx3),
                ),
              ),
            )),
            const SliverToBoxAdapter(child: SizedBox(height: 24)),
          ],
        );
      },
    );
  }

  Widget _suggestionCard(SavingsGame game) {
    final c = context.c;
    final cycle = game.cycle;
    final tiles = _picked ?? game.suggestion?.tiles ?? const <int>[];
    final optional = _picked == null && (game.suggestion?.optional ?? false);
    final weekly = game.isWeekly;
    final reason = _picked != null
        ? 'Your pick.'
        : optional
            ? (weekly
                ? 'Nothing is due this week: this cycle is ahead. This one is an extra, if you have it to spare.'
                : 'Nothing is due today: this cycle is ahead. This one is an extra, if you have it to spare.')
            : switch (cycle?.phase) {
                'BIG' => 'Just after salary, when it is easiest: one of this month’s bigger ones.',
                'SMALL' => 'Next salary is close: one of this month’s smaller ones.',
                _ => 'Stepping down from salary day, to keep this month on its share.',
              };
    final week = cycle?.week;
    final open = game.openTiles;
    final by = stepSize(game);
    final less = stepTiles(open, tiles, down: true, by: by);
    final more = stepTiles(open, tiles, down: false, by: by);
    final step = formatMoneyShort(game.valueOf([by]));
    return DsCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          DsLabel(weekly ? (optional ? "This week's extra" : "This week's suggestion") : (optional ? "Today's extra" : "Today's suggestion")),
          if (weekly && week != null)
            Text(
              'Week ${week.index + 1} of ${week.weeks} this pay cycle · ${formatIsoShortDate(week.start)} – ${formatIsoShortDate(week.end)}',
              style: kNum.copyWith(fontSize: 12, height: 16 / 12, color: c.tx3),
            ),
          const SizedBox(height: 4),
          if (tiles.isEmpty)
            Text('Every open tile is in a plan.', style: TextStyle(fontSize: 15, height: 20 / 15, color: c.tx2))
          else ...[
            Text(
              formatMoneyShort(game.valueOf(tiles)),
              key: const ValueKey('game-suggestion-amount'),
              style: kNum.copyWith(fontFamily: c.display, fontFamilyFallback: const [Ds.sans], fontSize: 34, height: 40 / 34, fontWeight: FontWeight.w800, letterSpacing: -0.5, color: c.tx),
            ),
            Text(
              '${_tilesText(tiles)} · into $_account',
              style: kNum.copyWith(fontSize: 13, height: 18 / 13, color: c.tx2),
            ),
            const SizedBox(height: 4),
            Text(reason, style: TextStyle(fontSize: 12, height: 16 / 12, color: c.tx3)),
          ],
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              OutlinedButton(
                onPressed: less == null ? null : () => setState(() => _picked = less),
                child: Text('$step less'),
              ),
              OutlinedButton(
                onPressed: more == null ? null : () => setState(() => _picked = more),
                child: Text('$step more'),
              ),
              FilledButton(onPressed: tiles.isEmpty || _busy ? null : () => _plan(tiles), child: const Text('Plan this')),
            ],
          ),
          if (cycle != null) ...[
            const SizedBox(height: 12),
            Divider(height: 1, color: c.ln),
            const SizedBox(height: 12),
            Text(
              '${cycle.bySalary ? 'This pay cycle' : 'This month'}, '
              '${formatIsoShortDate(cycle.start)} – ${formatIsoShortDate(cycle.end)}: '
              '${formatMoneyShort(cycle.paidMinor)} of ${formatMoneyShort(cycle.targetMinor)}',
              style: kNum.copyWith(fontSize: 13, height: 18 / 13, color: c.tx),
            ),
            const SizedBox(height: 6),
            DsMeter(
              value: cycle.targetMinor > 0 ? (cycle.paidMinor / cycle.targetMinor).clamp(0.0, 1.0) : 1,
              color: cycle.leftMinor == 0 ? c.good : c.ac,
            ),
            const SizedBox(height: 6),
            Text(
              cycle.bySalary
                  ? 'Its share of what is left this year, by its days, so every month comes to about the same. '
                      'Bigger tiles come right after salary (the ${ordinalDay(cycle.salaryDay)}), smaller ones before the next.'
                  : 'No salary day set, so calendar months stand in for pay cycles. Set your salary day in Budget '
                      'to time the big tiles to it.',
              style: TextStyle(fontSize: 12, height: 16 / 12, color: c.tx3),
            ),
          ],
        ],
      ),
    );
  }

  Widget _unmatchedCard(SavingsGame game) {
    final c = context.c;
    return DsCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          DsSectionHeader('Transfers to savings not counted yet', badge: DsCountBadge(game.unmatched.length)),
          const SizedBox(height: 4),
          Text(
            'They don’t match a plan or a single tile. Count one as the suggested tiles, choose tiles yourself, '
            'or leave it out of the game.',
            style: TextStyle(fontSize: 12, height: 16 / 12, color: c.tx3),
          ),
          for (final transfer in game.unmatched) ...[
            const SizedBox(height: 12),
            Divider(height: 1, color: c.ln),
            const SizedBox(height: 12),
            _TransferLine(transfer: transfer),
            const SizedBox(height: 4),
            Text(
              transfer.split != null
                  ? 'Suggested: ${_tilesText(transfer.split!)}'
                  : transfer.problem == 'NOT_MULTIPLE'
                      ? 'Not a whole number of tiles at ×${game.multiplier}, so it can’t be split.'
                      : 'No set of open tiles adds up to exactly this.',
              style: kNum.copyWith(fontSize: 12, height: 16 / 12, color: transfer.split != null ? c.tx2 : c.warn),
            ),
            if (transfer.beforeStart)
              Text('Came in before you started the game.', style: TextStyle(fontSize: 12, height: 16 / 12, color: c.tx3)),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 4,
              children: [
                if (transfer.split != null)
                  FilledButton(
                    onPressed: _busy ? null : () => _claim(transfer, transfer.split!, 'SPLIT'),
                    child: const Text('Count as suggested'),
                  ),
                if (transfer.problem != 'NOT_MULTIPLE')
                  OutlinedButton(
                    onPressed: _busy
                        ? null
                        : () => setState(() {
                              _choosingFor = transfer;
                              _selected.clear();
                              _filter = _BoardFilter.open;
                            }),
                    child: const Text('Choose tiles'),
                  ),
                TextButton(onPressed: _busy ? null : () => _ignore(transfer), child: const Text('Not for the game')),
              ],
            ),
          ],
        ],
      ),
    );
  }

  Widget _plansCard(SavingsGame game) {
    final c = context.c;
    return DsCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const DsSectionHeader('Planned, waiting for the transfer'),
          for (final plan in game.plans) ...[
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Transfer ${formatMoneyShort(plan.totalMinor)} to $_account',
                        style: kNum.copyWith(fontSize: 14, height: 20 / 14, fontWeight: FontWeight.w600, color: c.tx),
                      ),
                      Text(_tilesText(plan.tiles), style: kNum.copyWith(fontSize: 12, height: 16 / 12, color: c.tx3)),
                    ],
                  ),
                ),
                TextButton(onPressed: _busy ? null : () => _cancelPlan(plan), child: const Text('Cancel plan')),
              ],
            ),
          ],
        ],
      ),
    );
  }

  Widget _milestones(SavingsGame game) {
    return Wrap(
      spacing: 8,
      runSpacing: 8,
      children: [
        for (final milestone in game.milestones)
          DsBadge(
            milestone.isFinish ? 'All ${formatMoneyShort(milestone.minor)}' : formatMoneyShort(milestone.minor),
            tone: milestone.reached ? DsTone.good : DsTone.neutral,
            icon: milestone.reached ? DsIcons.check : (milestone.isFinish ? DsIcons.trophy : null),
          ),
      ],
    );
  }

  Widget _historyCard(SavingsGame game) {
    final c = context.c;
    return DsCard(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
      child: Theme(
        data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
        child: ExpansionTile(
          tilePadding: EdgeInsets.zero,
          title: Text(
            'Counted transfers (${game.claims.length})',
            style: TextStyle(fontSize: 15, height: 20 / 15, fontWeight: FontWeight.w600, color: c.tx),
          ),
          childrenPadding: const EdgeInsets.only(bottom: 12),
          children: [
            for (final claim in game.claims)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: Row(
                  children: [
                    Expanded(child: _TransferLine(transfer: claim, detail: _tilesText(claim.tiles))),
                    if (!game.isLeft)
                      TextButton(onPressed: _busy ? null : () => _unclaim(claim), child: const Text('Take off')),
                  ],
                ),
              ),
            if (game.putBack.isNotEmpty) ...[
              const SizedBox(height: 8),
              const DsLabel('Put back into savings'),
              Text(
                'These made up for money taken out, so they pay no tiles.',
                style: TextStyle(fontSize: 12, height: 16 / 12, color: c.tx3),
              ),
              for (final transfer in game.putBack)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Row(
                    children: [
                      Expanded(child: _TransferLine(transfer: transfer)),
                      if (game.isLive)
                        TextButton(
                          onPressed: _busy
                              ? null
                              : () => setState(() {
                                    _choosingFor = transfer;
                                    _selected.clear();
                                    _filter = _BoardFilter.open;
                                  }),
                          child: const Text('Count it'),
                        ),
                    ],
                  ),
                ),
            ],
            if (game.ignored.isNotEmpty) ...[
              const SizedBox(height: 8),
              const DsLabel('Left out of the game'),
              for (final transfer in game.ignored)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Row(
                    children: [
                      Expanded(child: _TransferLine(transfer: transfer)),
                      TextButton(onPressed: _busy ? null : () => _countAgain(transfer), child: const Text('Count it')),
                    ],
                  ),
                ),
            ],
          ],
        ),
      ),
    );
  }

  /// The bar at the bottom while tiles are picked: what they come to, and
  /// Plan (or Count, when choosing tiles for a transfer).
  Widget? _selectionBar(SavingsGame game) {
    final choosing = _choosingFor;
    if (_selected.isEmpty && choosing == null) return null;
    final c = context.c;
    final tiles = _selected.toList()..sort((a, b) => b.compareTo(a));
    final total = game.valueOf(tiles);
    final fits = choosing == null || total == choosing.amountMinor;
    return DecoratedBox(
      decoration: BoxDecoration(color: c.sf, border: Border(top: BorderSide(color: c.ln))),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                choosing == null
                    ? '${tiles.length} ${tiles.length == 1 ? 'tile' : 'tiles'} · Transfer ${formatMoneyShort(total)} to $_account'
                    : '${formatMoneyShort(total)} of ${formatMoney(choosing.amountMinor)} picked',
                key: const ValueKey('game-selection-total'),
                style: kNum.copyWith(fontSize: 15, height: 20 / 15, fontWeight: FontWeight.w600, color: c.tx),
              ),
              if (tiles.isNotEmpty)
                Text(_tilesText(tiles), maxLines: 1, overflow: TextOverflow.ellipsis, style: kNum.copyWith(fontSize: 12, height: 16 / 12, color: c.tx3)),
              const SizedBox(height: 8),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton(
                      onPressed: () => setState(() {
                        _selected.clear();
                        _choosingFor = null;
                      }),
                      child: const Text('Cancel'),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: FilledButton(
                      onPressed: _busy || tiles.isEmpty || !fits
                          ? null
                          : () => choosing == null ? _plan(tiles) : _claim(choosing, tiles, 'CHOSEN'),
                      child: Text(choosing == null ? 'Plan' : 'Count them'),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// "Tiles 365 + 300", or "Tile 12".
String _tilesText(List<int> tiles) => tiles.length == 1 ? 'Tile ${tiles.first}' : 'Tiles ${tiles.join(' + ')}';

/// The year a pay month at a time: what each came to and what the rest are
/// to come to, so it is plain that no month carries the year.
class _MonthsCard extends StatelessWidget {
  const _MonthsCard({required this.months});

  final List<GameMonth> months;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final most = months.fold(1, (max, month) => month.amountMinor > max ? month.amountMinor : max);
    return DsCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const DsSectionHeader('Your year, month by month'),
          const SizedBox(height: 4),
          Text(
            'From salary to salary. Each month gets its share by its days; a day you miss is spread over the months left.',
            style: TextStyle(fontSize: 12, height: 16 / 12, color: c.tx3),
          ),
          const SizedBox(height: 8),
          for (final month in months)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 5),
              child: Row(
                children: [
                  SizedBox(
                    width: 116,
                    child: Text(
                      '${formatIsoShortDate(month.start)} – ${formatIsoShortDate(month.end)}',
                      style: kNum.copyWith(
                        fontSize: 12,
                        height: 16 / 12,
                        fontWeight: month.isNow ? FontWeight.w700 : FontWeight.w400,
                        color: month.isNow ? c.tx : c.tx2,
                      ),
                    ),
                  ),
                  Expanded(
                    child: DsMeter(
                      value: (month.amountMinor / most).clamp(0.0, 1.0),
                      color: month.isPast ? c.tx : (month.isNow ? c.ac : c.acLine),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Text(
                    month.isPast ? '${formatMoneyShort(month.paidMinor)} paid' : formatMoneyShort(month.amountMinor),
                    style: kNum.copyWith(
                      fontSize: 13,
                      height: 18 / 13,
                      fontWeight: month.isNow ? FontWeight.w700 : FontWeight.w500,
                      color: c.tx,
                    ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

/// Saved of the total, tiles paid, and how that compares with an even pace.
class _SummaryCard extends StatelessWidget {
  const _SummaryCard({required this.game});

  final SavingsGame game;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final pace = game.pace;
    final fraction = game.totalMinor > 0 ? game.savedMinor / game.totalMinor : 0.0;
    final evenFraction = pace != null && game.totalMinor > 0 ? pace.evenMinor / game.totalMinor : null;
    return DsCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const Expanded(child: DsLabel('Saved')),
              if (game.multiplier > 1) DsBadge('×${game.multiplier}', tone: DsTone.ac),
              if (game.isComplete) ...[const SizedBox(width: 6), const DsBadge('Done', tone: DsTone.good, icon: DsIcons.trophy)],
              if (game.status == 'UPCOMING') ...[const SizedBox(width: 6), const DsBadge('Starts 1 Jan')],
              if (game.status == 'OVER' && !game.isComplete) ...[const SizedBox(width: 6), const DsBadge('Over')],
              if (game.isLeft) ...[const SizedBox(width: 6), const DsBadge('Left')],
            ],
          ),
          const SizedBox(height: 4),
          Text.rich(
            TextSpan(
              children: [
                TextSpan(text: formatMoneyShort(game.savedMinor)),
                TextSpan(
                  text: ' of ${formatMoneyShort(game.totalMinor)}',
                  style: TextStyle(fontSize: 17, fontWeight: FontWeight.w500, color: c.tx2, letterSpacing: 0),
                ),
              ],
            ),
            key: const ValueKey('game-saved'),
            style: kNum.copyWith(fontFamily: c.display, fontFamilyFallback: const [Ds.sans], fontSize: 34, height: 40 / 34, fontWeight: FontWeight.w800, letterSpacing: -0.5, color: c.tx),
          ),
          const SizedBox(height: 12),
          DsMeter(value: fraction.clamp(0.0, 1.0), height: 10, color: game.isComplete ? c.good : c.tx, today: evenFraction?.clamp(0.0, 1.0)),
          const SizedBox(height: 8),
          Text(
            '${game.paidCount} of ${game.tiles} tiles paid · into ${game.accountLabel ?? 'savings'}',
            style: kNum.copyWith(fontSize: 13, height: 18 / 13, color: c.tx2),
          ),
          if (pace != null && !game.isComplete) ...[
            const SizedBox(height: 4),
            Text(
              pace.aheadMinor >= 0
                  ? '${formatMoneyShort(pace.aheadMinor)} ahead of an even pace'
                  : '${formatMoneyShort(-pace.aheadMinor)} behind an even pace',
              style: kNum.copyWith(fontSize: 15, height: 20 / 15, fontWeight: FontWeight.w600, color: pace.aheadMinor >= 0 ? c.good : c.warn),
            ),
            Text(
              'An even pace puts the same share of ${formatMoneyShort(game.totalMinor)} away each day: '
              '${formatMoneyShort(pace.evenMinor)} by today (the mark on the bar).',
              style: kNum.copyWith(fontSize: 12, height: 16 / 12, color: c.tx3),
            ),
          ],
        ],
      ),
    );
  }
}

/// A transfer: where it came from, the day, and the amount.
class _TransferLine extends StatelessWidget {
  const _TransferLine({required this.transfer, this.detail});

  final GameTransfer transfer;
  final String? detail;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return Row(
      children: [
        const DsIconTile(DsIcons.transfer, size: 36, tone: DsTone.neutral),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(transfer.label, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 14, height: 20 / 14, color: c.tx)),
              Text(
                [if (transfer.on != null) formatIsoShortDate(transfer.on!), if (detail != null) detail!].join(' · '),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: kNum.copyWith(fontSize: 12, height: 16 / 12, color: c.tx3),
              ),
            ],
          ),
        ),
        const SizedBox(width: 8),
        Text(
          transfer.amountMinor % 100 == 0 ? formatMoneyShort(transfer.amountMinor) : formatMoney(transfer.amountMinor),
          style: kNum.copyWith(fontSize: 14, fontWeight: FontWeight.w600, color: c.tx),
        ),
      ],
    );
  }
}

enum _TileState { open, selected, planned, paid }

/// One tile on the board: its number, filled once paid.
class _Tile extends StatelessWidget {
  const _Tile({required this.n, required this.amount, required this.state, this.onTap, this.showAmount = false});

  final int n;
  final String amount;
  final _TileState state;
  final VoidCallback? onTap;

  /// Under the number, on a board small enough to have room.
  final bool showAmount;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final (fill, ink, border) = switch (state) {
      _TileState.paid => (c.tx, c.bg, c.tx),
      _TileState.planned => (c.acSoft, c.ac, c.acLine),
      _TileState.selected => (c.acFill, c.acFillTx, c.acFill),
      _TileState.open => (c.sf, c.tx2, c.ln),
    };
    final word = switch (state) {
      _TileState.paid => 'paid',
      _TileState.planned => 'planned',
      _TileState.selected => 'picked',
      _TileState.open => 'open',
    };
    return Semantics(
      label: 'Tile $n, $amount, $word',
      button: onTap != null,
      selected: state == _TileState.selected,
      excludeSemantics: true,
      child: Material(
        color: fill,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Ds.rMd), side: BorderSide(color: border)),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: Center(
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 2),
                child: showAmount
                    ? Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text('$n', style: kNum.copyWith(fontSize: 14, fontWeight: FontWeight.w600, color: ink)),
                          Text(amount, style: kNum.copyWith(fontSize: 11, color: ink)),
                        ],
                      )
                    : Text('$n', style: kNum.copyWith(fontSize: 14, fontWeight: FontWeight.w600, color: ink)),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// A new multiplier, while nothing is paid yet.
class _MultiplierDialog extends StatefulWidget {
  const _MultiplierDialog({required this.current, required this.year, required this.kind});

  final int current;
  final int year;
  final String kind;

  @override
  State<_MultiplierDialog> createState() => _MultiplierDialogState();
}

class _MultiplierDialogState extends State<_MultiplierDialog> {
  late final _text = TextEditingController(text: '${widget.current}');

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  int? get _value {
    final value = int.tryParse(_text.text.trim());
    return value != null && value >= 1 && value <= kMaxGameMultiplier ? value : null;
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final value = _value;
    return AlertDialog(
      title: const Text('Change multiplier'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final m in kGameMultipliers)
                DsChip(label: '×$m', selected: value == m, onTap: () => setState(() => _text.text = '$m')),
            ],
          ),
          const SizedBox(height: 12),
          DsField(
            label: 'Multiplier (1 to $kMaxGameMultiplier)',
            child: TextField(
              controller: _text,
              keyboardType: TextInputType.number,
              style: kNum.copyWith(fontSize: 15, color: c.tx),
              decoration: const InputDecoration(prefixText: '× '),
              onChanged: (_) => setState(() {}),
            ),
          ),
          const SizedBox(height: 8),
          Text(
            value == null
                ? 'A whole number from 1 to $kMaxGameMultiplier.'
                : 'By 31 December: ${formatMoneyShort(gameTotalMinor(widget.year, value, kind: widget.kind))}',
            style: kNum.copyWith(fontSize: 13, height: 18 / 13, color: c.tx2),
          ),
        ],
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Cancel')),
        FilledButton(onPressed: value == null ? null : () => Navigator.of(context).pop(value), child: const Text('Save')),
      ],
    );
  }
}

/// "Leave the game?", with the choice to free its counted transfers. Pops
/// whether to free them, or null for Cancel.
class _LeaveDialog extends StatefulWidget {
  const _LeaveDialog({required this.game});

  final SavingsGame game;

  @override
  State<_LeaveDialog> createState() => _LeaveDialogState();
}

class _LeaveDialogState extends State<_LeaveDialog> {
  bool _release = false;

  @override
  Widget build(BuildContext context) {
    final game = widget.game;
    return AlertDialog(
      title: Text('Leave the ${game.year} ${game.name}?'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text('Nothing new counts and nothing is suggested. Your transfers and savings stay as they are, '
              'and the game’s history stays here. You can rejoin later.'),
          if (game.claims.isNotEmpty)
            CheckboxListTile(
              contentPadding: EdgeInsets.zero,
              controlAffinity: ListTileControlAffinity.leading,
              value: _release,
              onChanged: (value) => setState(() => _release = value ?? false),
              title: Text('Also free its ${game.claims.length} counted '
                  '${game.claims.length == 1 ? 'transfer' : 'transfers'} (the board empties)'),
            ),
        ],
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Cancel')),
        FilledButton(onPressed: () => Navigator.of(context).pop(_release), child: const Text('Leave')),
      ],
    );
  }
}
