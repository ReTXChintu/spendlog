import 'package:flutter/material.dart';
import '../models/models.dart';
import '../services/api_client.dart';
import '../services/rewards_service.dart';
import '../utils/format.dart';
import '../widgets/ds/ds.dart';
import '../widgets/rewards/reward_widgets.dart';
import '../widgets/state_block.dart';

/// "Name your spends": the payments that still have no category, one at a
/// time, each with a guess to tap. A minute of tapping instead of opening
/// every row, and five coins for each one named.
class SorterScreen extends StatefulWidget {
  const SorterScreen({super.key});

  @override
  State<SorterScreen> createState() => _SorterScreenState();
}

class _SorterScreenState extends State<SorterScreen> {
  List<Transaction>? _queue;
  List<Category> _categories = const [];
  bool _failed = false;
  bool _saving = false;
  int _at = 0;
  int _named = 0;
  String? _error;

  /// The categories payments to the current merchant were filed under.
  List<String> _guesses = const [];

  /// The balance when the sorter opened, to say what this sitting earned.
  int _coinsAtStart = 0;

  @override
  void initState() {
    super.initState();
    _coinsAtStart = RewardsService.instance.value?.coins ?? 0;
    _load();
  }

  Future<void> _load() async {
    setState(() => _failed = false);
    try {
      final results = await Future.wait([
        ApiClient.instance.get('/transactions/by-day?days=30&categoryId=none'),
        ApiClient.instance.get('/categories'),
      ]);
      final days = ((results[0] as Map<String, dynamic>)['days'] as List? ?? const []);
      final queue = <Transaction>[
        for (final day in days.whereType<Map<String, dynamic>>())
          for (final row in (day['transactions'] as List? ?? const []).whereType<Map<String, dynamic>>())
            Transaction.fromJson(row),
      ].where((t) => !t.isTransfer && t.category == null).toList();
      if (!mounted) return;
      setState(() {
        _queue = queue;
        _categories = (results[1] as List).whereType<Map<String, dynamic>>().map(Category.fromJson).toList();
        _at = 0;
      });
      _guess();
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  Transaction? get _current {
    final queue = _queue;
    return queue == null || _at >= queue.length ? null : queue[_at];
  }

  /// Asks what payments to this merchant were filed under before. Quiet on
  /// failure: the full list of categories is there either way.
  Future<void> _guess() async {
    final current = _current;
    final merchant = current?.merchant?.trim() ?? '';
    setState(() => _guesses = const []);
    if (current == null || merchant.isEmpty) return;
    try {
      final json = await ApiClient.instance.get('/transactions/categories-for?q=${Uri.encodeQueryComponent(merchant)}')
          as Map<String, dynamic>;
      final ids = (json['categories'] as List? ?? const [])
          .whereType<Map<String, dynamic>>()
          // The server names it categoryId; `id` is read too, to be safe.
          .map((c) => (c['categoryId'] ?? c['id']) as String?)
          .whereType<String>()
          .toList();
      if (mounted && _current?.id == current.id) setState(() => _guesses = ids);
    } catch (_) {
      // No guess, then.
    }
  }

  void _next() {
    setState(() {
      _at += 1;
      _error = null;
    });
    _guess();
  }

  Future<void> _pick(Category category) async {
    final current = _current;
    if (current == null || _saving) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await ApiClient.instance.patch('/transactions/${current.id}', {'categoryId': category.id});
      if (!mounted) return;
      setState(() => _named += 1);
      _next();
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (_) {
      if (mounted) setState(() => _error = "Couldn't save that. Try again.");
    } finally {
      if (mounted) setState(() => _saving = false);
    }
    // The coins for it are there by now.
    RewardsService.instance.load();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final queue = _queue;
    return Scaffold(
      backgroundColor: c.bg,
      appBar: AppBar(title: const Text('Name your spends')),
      body: SafeArea(
        child: switch ((queue, _failed)) {
          (null, true) => StateBlock(
              icon: Icons.wifi_off,
              warn: true,
              title: "Couldn't load your payments",
              body: 'The connection failed. Check your internet and try again.',
              actionLabel: 'Retry',
              onAction: _load,
            ),
          (null, _) => const Padding(
              padding: EdgeInsets.all(Ds.pagePadPhone),
              child: DsSkeletonRows(count: 4, caption: 'Finding payments without a category…'),
            ),
          (final List<Transaction> queue, _) => _current == null ? _done(queue.length) : _card(queue, _current!),
        },
      ),
    );
  }

  Widget _done(int total) {
    final c = context.c;
    final earned = (RewardsService.instance.value?.coins ?? _coinsAtStart) - _coinsAtStart;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 72,
              height: 72,
              alignment: Alignment.center,
              decoration: BoxDecoration(color: c.hi, shape: BoxShape.circle),
              child: DsIcon(DsIcons.check, size: 34, color: c.hiTx),
            ),
            const SizedBox(height: 16),
            Text(total == 0 ? 'Nothing to name' : 'All sorted', style: dsDisplay(context, 28), textAlign: TextAlign.center),
            const SizedBox(height: 6),
            Text(
              total == 0
                  ? 'Every payment already has a category.'
                  : _named == 0
                      ? 'You skipped them all. They will be here next time.'
                      : earned > 0
                          ? 'You named $_named ${_named == 1 ? 'payment' : 'payments'} and earned $earned coins.'
                          : 'You named $_named ${_named == 1 ? 'payment' : 'payments'}.',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 15, height: 22 / 15, color: c.tx2),
            ),
            const SizedBox(height: 20),
            FilledButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Done')),
          ],
        ),
      ),
    );
  }

  Widget _card(List<Transaction> queue, Transaction payment) {
    final c = context.c;
    final isIn = payment.type == 'CREDIT';
    final fits = _categories.where((cat) => cat.direction == 'BOTH' || cat.direction == (isIn ? 'IN' : 'OUT')).toList();
    final guessed = [
      for (final id in _guesses)
        for (final cat in fits)
          if (cat.id == id) cat,
    ];
    final rest = fits.where((cat) => !guessed.contains(cat)).toList();
    final account = payment.account;
    return ListView(
      padding: const EdgeInsets.fromLTRB(Ds.pagePadPhone, 16, Ds.pagePadPhone, 24),
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                'Payment ${_at + 1} of ${queue.length}',
                style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: c.tx2),
              ),
            ),
            const CoinMark(size: 16),
            const SizedBox(width: 6),
            Text('+5 each', style: kNum.copyWith(fontSize: 13, fontWeight: FontWeight.w700, color: c.tx)),
          ],
        ),
        const SizedBox(height: 8),
        ClipRRect(
          borderRadius: BorderRadius.circular(4),
          child: LinearProgressIndicator(value: queue.isEmpty ? 0 : _at / queue.length, minHeight: 8),
        ),
        const SizedBox(height: 16),
        Container(
          padding: const EdgeInsets.all(18),
          decoration: BoxDecoration(color: c.hero, borderRadius: BorderRadius.circular(Ds.rXl)),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                formatDateTime(payment.occurredAt),
                style: TextStyle(fontSize: 13, height: 18 / 13, fontWeight: FontWeight.w600, color: c.heroSub),
              ),
              const SizedBox(height: 2),
              Text(
                (payment.merchant ?? '').trim().isEmpty ? 'Unknown' : payment.merchant!.trim(),
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: dsDisplay(context, 26, color: c.heroTx, height: 32 / 26),
              ),
              const SizedBox(height: 4),
              Text(
                '${isIn ? '+' : ''}${formatMoney(payment.amountMinor)}',
                style: kNum.copyWith(
                  fontFamily: c.display,
                  fontFeatures: const [],
                  fontSize: 40,
                  height: 46 / 40,
                  fontWeight: FontWeight.w800,
                  color: c.heroNum,
                ),
              ),
              if (account != null) ...[
                const SizedBox(height: 2),
                Text(account.label, style: TextStyle(fontSize: 13, height: 18 / 13, color: c.heroSub)),
              ],
            ],
          ),
        ),
        const SizedBox(height: 16),
        if (guessed.isNotEmpty) ...[
          Text('Like last time', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: c.tx2)),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [for (final cat in guessed) _choice(cat, guess: true)],
          ),
          const SizedBox(height: 16),
        ],
        Text(
          guessed.isEmpty ? 'What was it?' : 'Or something else',
          style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: c.tx2),
        ),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [for (final cat in rest) _choice(cat)],
        ),
        if (_error != null) ...[
          const SizedBox(height: 12),
          DsCallout(tone: DsTone.crit, title: _error!),
        ],
        const SizedBox(height: 16),
        OutlinedButton(onPressed: _saving ? null : _next, child: const Text('Skip this one')),
      ],
    );
  }

  Widget _choice(Category category, {bool guess = false}) {
    final c = context.c;
    return Material(
      color: guess ? c.hi : c.sf,
      shape: StadiumBorder(side: BorderSide(color: guess ? c.hi : c.ln2)),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: _saving ? null : () => _pick(category),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 44),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(categoryIcon(category.icon), size: 18, color: guess ? c.hiTx : c.tx2),
                const SizedBox(width: 8),
                Text(
                  category.name,
                  style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: guess ? c.hiTx : c.tx),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
