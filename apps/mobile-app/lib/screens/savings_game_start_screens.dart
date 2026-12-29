import 'package:flutter/material.dart';
import '../models/models.dart';
import '../services/api_client.dart';
import '../utils/format.dart';
import '../widgets/ds/ds.dart';
import 'accounts_screen.dart';

/// Starting (enrolling in) one of the games that ask for amounts: only the
/// settings that game needs, and the savings account the money goes into.
/// Pops the new game, or null.
class StartAmountGameScreen extends StatefulWidget {
  const StartAmountGameScreen({super.key, required this.kind, required this.accounts});

  final SavingsGameKind kind;
  final List<SavingsAccountChoice> accounts;

  static Future<SavingsGame?> open(
    BuildContext context, {
    required SavingsGameKind kind,
    required List<SavingsAccountChoice> accounts,
  }) =>
      Navigator.of(context).push<SavingsGame>(
        MaterialPageRoute(builder: (_) => StartAmountGameScreen(kind: kind, accounts: accounts)),
      );

  @override
  State<StartAmountGameScreen> createState() => _StartAmountGameScreenState();
}

/// The no-spend targets offered as chips.
const List<int> kNoSpendTargets = [4, 8, 12, 15];

/// The round-up steps, in paise.
const List<int> kRoundUpSteps = [1000, 5000, 10000];

/// The shares of a raise offered as chips, in percent.
const List<int> kRaiseShares = [25, 50, 75, 100];

class _StartAmountGameScreenState extends State<StartAmountGameScreen> {
  late List<SavingsAccountChoice> _accounts = widget.accounts;
  late String? _accountId = widget.accounts.length == 1 ? widget.accounts.first.id : null;
  bool _saving = false;
  String? _error;

  // No-spend days.
  int _target = 8;
  bool _suggestMove = true;

  // Round-up jar.
  int _step = kRoundUpSteps.first;

  // Merchant detox.
  String _detoxTarget = 'MERCHANT';
  final _merchant = TextEditingController();
  final _cap = TextEditingController(text: '0');
  String? _categoryId;
  List<({String name, int amountMinor})> _merchants = const [];
  List<Category> _categories = const [];
  ({String label, int baselineMinor})? _baseline;
  bool _checkingBaseline = false;

  // Raise matching.
  RaiseCheck? _check;
  bool _manual = false;
  final _oldSalary = TextEditingController();
  final _newSalary = TextEditingController();
  int _share = 50;

  String get _kind => widget.kind.kind;

  @override
  void initState() {
    super.initState();
    if (_kind == 'MERCHANT_DETOX') _loadDetoxChoices();
    if (_kind == 'RAISE_MATCH') _loadRaiseCheck();
  }

  @override
  void dispose() {
    _merchant.dispose();
    _cap.dispose();
    _oldSalary.dispose();
    _newSalary.dispose();
    super.dispose();
  }

  Future<void> _loadDetoxChoices() async {
    try {
      final results = await Future.wait([
        ApiClient.instance.get('/analytics/merchants?range=3m&limit=30'),
        ApiClient.instance.get('/categories'),
      ]);
      if (!mounted) return;
      setState(() {
        _merchants = [
          for (final row in (results[0] as List).whereType<Map<String, dynamic>>())
            (name: row['merchant'] as String? ?? '', amountMinor: (row['amountMinor'] as num?)?.round() ?? 0),
        ].where((m) => m.name.isNotEmpty).toList();
        _categories = [
          for (final row in (results[1] as List).whereType<Map<String, dynamic>>()) Category.fromJson(row),
        ].where((category) => category.direction != 'IN').toList();
      });
    } catch (_) {
      // The merchant can still be typed in.
    }
  }

  Future<void> _loadRaiseCheck() async {
    try {
      final json = await ApiClient.instance.get('/savings-games/raise-check') as Map<String, dynamic>;
      if (!mounted) return;
      final check = RaiseCheck.fromJson(json);
      setState(() {
        _check = check;
        _manual = !check.detected;
      });
    } catch (_) {
      if (mounted) setState(() => _manual = true);
    }
  }

  /// What the chosen merchant or category usually costs a month.
  Future<void> _checkBaseline() async {
    final merchant = _merchant.text.trim();
    final query = _detoxTarget == 'MERCHANT'
        ? (merchant.isEmpty ? null : 'merchant=${Uri.encodeQueryComponent(merchant)}')
        : (_categoryId == null ? null : 'categoryId=$_categoryId');
    if (query == null) return;
    setState(() {
      _checkingBaseline = true;
      _baseline = null;
    });
    try {
      final json = await ApiClient.instance.get('/savings-games/detox-baseline?$query') as Map<String, dynamic>;
      if (!mounted) return;
      setState(() => _baseline = (label: json['label'] as String? ?? merchant, baselineMinor: (json['baselineMinor'] as num?)?.round() ?? 0));
    } catch (_) {
      // Shown after the start instead.
    } finally {
      if (mounted) setState(() => _checkingBaseline = false);
    }
  }

  /// Back from Accounts, where one may have just been marked as savings.
  Future<void> _openAccounts() async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const AccountsScreen()));
    try {
      final json = await ApiClient.instance.get('/savings-games') as Map<String, dynamic>;
      final accounts = SavingsGamesList.fromJson(json).savingsAccounts;
      if (!mounted) return;
      setState(() {
        _accounts = accounts;
        _accountId ??= accounts.length == 1 ? accounts.first.id : null;
      });
    } catch (_) {
      // The list stays as it was; Start says what is missing.
    }
  }

  /// What starting sends, or what is missing.
  (Map<String, dynamic>?, String?) _body() {
    if (_accounts.isEmpty) return (null, 'Mark one of your accounts as savings first.');
    if (_accountId == null) return (null, 'Pick the savings account the money goes into.');
    final body = <String, dynamic>{'kind': _kind, 'accountId': _accountId};
    switch (_kind) {
      case 'NO_SPEND':
        body.addAll({'monthlyTarget': _target, 'suggestMove': _suggestMove});
      case 'ROUND_UP':
        body['roundToMinor'] = _step;
      case 'MERCHANT_DETOX':
        final cap = parseRupees(_cap.text);
        if (cap == null) return (null, 'Type the most you will spend in the 30 days (0 to quit).');
        if (_detoxTarget == 'MERCHANT') {
          final merchant = _merchant.text.trim();
          if (merchant.isEmpty) return (null, 'Pick or type a merchant.');
          body['detox'] = {'target': 'MERCHANT', 'merchant': merchant, 'capMinor': cap};
        } else {
          if (_categoryId == null) return (null, 'Pick a category.');
          body['detox'] = {'target': 'CATEGORY', 'categoryId': _categoryId, 'capMinor': cap};
        }
      case 'RAISE_MATCH':
        body['sharePercent'] = _share;
        if (_manual) {
          final oldMinor = parseRupees(_oldSalary.text);
          final newMinor = parseRupees(_newSalary.text);
          if (oldMinor == null || newMinor == null || oldMinor <= 0) return (null, 'Type your old and new monthly salary.');
          if (newMinor <= oldMinor) return (null, 'The new salary has to be more than the old one.');
          body.addAll({'oldSalaryMinor': oldMinor, 'newSalaryMinor': newMinor});
        }
    }
    return (body, null);
  }

  Future<void> _start() async {
    final (body, error) = _body();
    if (error != null || body == null) return setState(() => _error = error);
    setState(() {
      _saving = true;
      _error = null;
    });
    final navigator = Navigator.of(context);
    try {
      final json = await ApiClient.instance.post('/savings-games', body);
      navigator.pop(SavingsGame.fromJson(json as Map<String, dynamic>));
    } catch (error) {
      if (mounted) {
        setState(() {
          _saving = false;
          _error = error is ApiException ? error.message : "Couldn't start the game.";
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return Scaffold(
      backgroundColor: c.bg,
      appBar: AppBar(title: Text('Start ${widget.kind.name}')),
      body: ListView(
        padding: kPagePad,
        children: [
          Text(widget.kind.blurb, style: TextStyle(fontSize: 13, height: 18 / 13, color: c.tx2)),
          const SizedBox(height: 16),
          DsCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                ..._settings(context),
                const SizedBox(height: 16),
                _accountField(context),
              ],
            ),
          ),
          if (_error != null) ...[
            const SizedBox(height: 12),
            DsCallout(tone: DsTone.crit, title: _error!),
          ],
          const SizedBox(height: 20),
          FilledButton(
            onPressed: _saving ? null : _start,
            child: _saving
                ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                : const Text('Start the game'),
          ),
          const SizedBox(height: 8),
          Text(
            'Only transfers into your savings account count. You can leave the game any time; its history stays.',
            style: TextStyle(fontSize: 12, height: 16 / 12, color: c.tx3),
          ),
        ],
      ),
    );
  }

  Widget _accountField(BuildContext context) {
    final c = context.c;
    if (_accounts.isEmpty) {
      return DsCallout(
        tone: DsTone.warn,
        title: 'Mark one of your accounts as savings first.',
        detail: 'The game counts transfers into your savings account. In Accounts & cards, open the bank '
            'account and switch on “This is my savings account”.',
        action: TextButton(onPressed: _openAccounts, child: const Text('Open accounts')),
      );
    }
    return DsField(
      label: 'Money goes into',
      help: 'Only transfers into this account from your own accounts count.',
      child: _accounts.length == 1
          ? Text(_accounts.first.label, style: kNum.copyWith(fontSize: 15, fontWeight: FontWeight.w600, color: c.tx))
          : DropdownButtonFormField<String>(
              key: const ValueKey('game-account'),
              initialValue: _accountId,
              isExpanded: true,
              hint: const Text('Pick a savings account'),
              items: [
                for (final account in _accounts) DropdownMenuItem(value: account.id, child: Text(account.label, overflow: TextOverflow.ellipsis)),
              ],
              onChanged: (value) => setState(() => _accountId = value),
            ),
    );
  }

  TextStyle _help(BuildContext context) => TextStyle(fontSize: 12, height: 16 / 12, color: context.c.tx3);

  List<Widget> _settings(BuildContext context) {
    final c = context.c;
    switch (_kind) {
      case 'NO_SPEND':
        return [
          DsField(
            label: 'No-spend days to aim for each month',
            child: Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final n in kNoSpendTargets) DsChip(label: '$n days', selected: _target == n, onTap: () => setState(() => _target = n)),
              ],
            ),
          ),
          const SizedBox(height: 12),
          Text(
            'A day counts when you spend nothing beyond fixed costs. Rent and other fixed commitments, EMIs, loan '
            'repayments, subscriptions, RDs and FDs, investments, and transfers between your own accounts don’t break it. '
            'A day is judged once it is over.',
            style: _help(context),
          ),
          const SizedBox(height: 8),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: _suggestMove,
            onChanged: (value) => setState(() => _suggestMove = value),
            title: Text('Offer to move what a day usually costs', style: TextStyle(fontSize: 14, height: 20 / 14, color: c.tx)),
            subtitle: Text('On a no-spend day: “You didn’t spend yesterday: move ₹420 to savings?”', style: _help(context)),
          ),
        ];
      case 'ROUND_UP':
        return [
          DsField(
            label: 'Round each payment up to the next',
            child: DsSegmented<int>(
              segments: [for (final step in kRoundUpSteps) (step, formatMoneyShort(step))],
              selected: _step,
              onChanged: (value) => setState(() => _step = value),
            ),
          ),
          const SizedBox(height: 8),
          Text(
            'A ₹123 payment rounds up by ${formatMoneyShort(roundUpExample(12300, _step))}. Payments from today on count; '
            'fixed costs (rent, EMIs, subscriptions, deposits) and transfers don’t. Once a week the jar asks you to move '
            'what it holds into savings. You can change the step later.',
            style: _help(context),
          ),
        ];
      case 'LEFTOVER_SWEEP':
        return [
          const DsLabel('How it works'),
          const SizedBox(height: 4),
          Text(
            'On the last day of each month - the day before salary, or the month’s last day if no salary day is set in '
            'Budget - whatever is left of that month’s budget is offered as one transfer to savings. It needs a monthly '
            'budget to sweep from.',
            style: TextStyle(fontSize: 13, height: 18 / 13, color: c.tx2),
          ),
        ];
      case 'MERCHANT_DETOX':
        return _detoxSettings(context);
      case 'RAISE_MATCH':
        return _raiseSettings(context);
    }
    return const [];
  }

  List<Widget> _detoxSettings(BuildContext context) {
    final c = context.c;
    final baseline = _baseline;
    return [
      DsField(
        label: 'Detox from',
        child: DsSegmented<String>(
          segments: const [('MERCHANT', 'A merchant'), ('CATEGORY', 'A category')],
          selected: _detoxTarget,
          onChanged: (value) => setState(() {
            _detoxTarget = value;
            _baseline = null;
          }),
        ),
      ),
      const SizedBox(height: 12),
      if (_detoxTarget == 'MERCHANT') ...[
        DsField(
          label: 'Merchant',
          child: TextField(
            key: const ValueKey('detox-merchant'),
            controller: _merchant,
            textInputAction: TextInputAction.done,
            decoration: const InputDecoration(hintText: 'Swiggy'),
            onChanged: (_) => setState(() => _baseline = null),
            onSubmitted: (_) => _checkBaseline(),
          ),
        ),
        if (_merchants.isNotEmpty) ...[
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final merchant in _merchants.take(12))
                DsChip(
                  label: merchant.name,
                  selected: _merchant.text.trim().toLowerCase() == merchant.name.toLowerCase(),
                  onTap: () {
                    _merchant.text = merchant.name;
                    _checkBaseline();
                  },
                ),
            ],
          ),
        ],
      ] else
        DsField(
          label: 'Category',
          child: DropdownButtonFormField<String>(
            key: const ValueKey('detox-category'),
            initialValue: _categoryId,
            isExpanded: true,
            hint: const Text('Pick a category'),
            items: [for (final category in _categories) DropdownMenuItem(value: category.id, child: Text(category.name))],
            onChanged: (value) {
              setState(() => _categoryId = value);
              _checkBaseline();
            },
          ),
        ),
      const SizedBox(height: 12),
      if (_checkingBaseline)
        const LinearProgressIndicator()
      else if (baseline != null)
        Text(
          'Usually ${formatMoneyShort(baseline.baselineMinor)} a month on ${baseline.label} (the last three full months).',
          key: const ValueKey('detox-baseline'),
          style: kNum.copyWith(fontSize: 13, height: 18 / 13, color: c.tx),
        )
      else if (_detoxTarget == 'MERCHANT' && _merchant.text.trim().isNotEmpty)
        Align(alignment: Alignment.centerLeft, child: TextButton(onPressed: _checkBaseline, child: const Text('See what it usually costs'))),
      const SizedBox(height: 12),
      DsField(
        label: 'Most you’ll spend in the 30 days',
        help: '₹0 is quitting it for 30 days.',
        child: TextField(
          key: const ValueKey('detox-cap'),
          controller: _cap,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          style: kNum.copyWith(fontSize: 15, color: c.tx),
          decoration: const InputDecoration(prefixText: '₹ '),
          onChanged: (_) => setState(() {}),
        ),
      ),
      const SizedBox(height: 8),
      Wrap(
        spacing: 8,
        runSpacing: 8,
        children: [
          DsChip(label: 'Quit (₹0)', selected: _cap.text.trim() == '0', onTap: () => setState(() => _cap.text = '0')),
          if (baseline != null && baseline.baselineMinor >= 200)
            DsChip(
              label: 'Half of usual',
              selected: parseRupees(_cap.text) == baseline.baselineMinor ~/ 200 * 100,
              onTap: () => setState(() => _cap.text = '${baseline.baselineMinor ~/ 200}'),
            ),
        ],
      ),
      const SizedBox(height: 8),
      Text(
        'Saved is what you usually spend there, for the days gone, less what you did spend. You can move it into '
        'savings as you go. More detoxes can run alongside, one per merchant or category.',
        style: _help(context),
      ),
    ];
  }

  List<Widget> _raiseSettings(BuildContext context) {
    final c = context.c;
    final check = _check;
    final oldMinor = _manual ? parseRupees(_oldSalary.text) : check?.oldMinor;
    final newMinor = _manual ? parseRupees(_newSalary.text) : check?.newMinor;
    final share = oldMinor != null && newMinor != null && newMinor > oldMinor ? raiseShareMinor(oldMinor, newMinor, _share) : null;
    return [
      if (check == null && !_manual)
        const LinearProgressIndicator()
      else if (check != null && check.detected && !_manual) ...[
        DsCallout(
          tone: DsTone.good,
          title: 'A raise of ${formatMoneyShort(check.raiseMinor ?? 0)} shows in your salary',
          detail: 'Your latest salary, ${formatMoneyShort(check.newMinor ?? 0)}, is more than the average of the three before it '
              '(${formatMoneyShort(check.oldMinor ?? 0)}).',
        ),
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton(onPressed: () => setState(() => _manual = true), child: const Text('Type the figures instead')),
        ),
      ] else ...[
        Text(
          check != null && !check.enough
              ? 'SpendLog needs four salary credits marked as salary to spot a raise. Type your salary before and after it.'
              : 'No raise shows in your salary credits (it needs ${check?.minPercent ?? 5}% and ${formatMoneyShort(check?.minMinor ?? 100000)} '
                  'more than the average of the three before). Type your salary before and after it.',
          style: _help(context),
        ),
        const SizedBox(height: 12),
        DsField(
          label: 'Old monthly salary',
          child: TextField(
            key: const ValueKey('raise-old'),
            controller: _oldSalary,
            keyboardType: TextInputType.number,
            style: kNum.copyWith(fontSize: 15, color: c.tx),
            decoration: const InputDecoration(prefixText: '₹ '),
            onChanged: (_) => setState(() {}),
          ),
        ),
        const SizedBox(height: 12),
        DsField(
          label: 'New monthly salary',
          child: TextField(
            key: const ValueKey('raise-new'),
            controller: _newSalary,
            keyboardType: TextInputType.number,
            style: kNum.copyWith(fontSize: 15, color: c.tx),
            decoration: const InputDecoration(prefixText: '₹ '),
            onChanged: (_) => setState(() {}),
          ),
        ),
        if (check != null && check.detected)
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton(onPressed: () => setState(() => _manual = false), child: const Text('Use the raise SpendLog found')),
          ),
      ],
      const SizedBox(height: 16),
      DsField(
        label: 'Share of the raise to save each month',
        child: Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [for (final p in kRaiseShares) DsChip(label: '$p%', selected: _share == p, onTap: () => setState(() => _share = p))],
        ),
      ),
      const SizedBox(height: 16),
      const DsLabel('Each month'),
      const SizedBox(height: 4),
      Text(
        share == null ? '—' : formatMoneyShort(share),
        key: const ValueKey('raise-share'),
        style: kNum.copyWith(fontFamily: c.display, fontFamilyFallback: const [Ds.sans], fontSize: 34, height: 40 / 34, fontWeight: FontWeight.w800, letterSpacing: -0.5, color: c.tx),
      ),
      Text(
        'Asked for as each month begins, from this one on. You can change the share later, or skip a month.',
        style: _help(context),
      ),
    ];
  }
}

/// What rounding [amountMinor] up to the next [stepMinor] adds: the server's rule.
int roundUpExample(int amountMinor, int stepMinor) => (stepMinor - amountMinor % stepMinor) % stepMinor;
