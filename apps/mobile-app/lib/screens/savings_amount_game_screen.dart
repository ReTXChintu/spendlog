import 'package:flutter/material.dart';
import '../models/models.dart';
import '../services/api_client.dart';
import '../services/reminder_service.dart';
import '../utils/format.dart';
import '../widgets/ds/ds.dart';
import '../widgets/state_block.dart';
import 'savings_game_start_screens.dart' show kNoSpendTargets, kRaiseShares, kRoundUpSteps;

/// One of the games that ask for amounts (no-spend days, round-up jar,
/// leftover sweep, merchant detox, raise matching): its own figures, what
/// it is asking the user to move into savings now, the plans waiting for a
/// transfer, transfers into savings it could not match by itself, and its
/// history.
///
/// Like the tile games, nothing here is ticked off by hand: taking an
/// offer makes a plan ("transfer ₹420 to SBI ••2222"), and the transfer,
/// once SpendLog sees it arrive in the savings account, is what pays it.
class AmountGameScreen extends StatefulWidget {
  const AmountGameScreen({super.key, required this.gameId, this.initial});

  final String gameId;

  /// What the list already had, shown while the game loads.
  final SavingsGame? initial;

  @override
  State<AmountGameScreen> createState() => _AmountGameScreenState();
}

/// The kinds whose reminder has something to say: weekly round-ups, sweep
/// day, a new month's raise share.
const Set<String> _remindingKinds = {'ROUND_UP', 'LEFTOVER_SWEEP', 'RAISE_MATCH'};

class _AmountGameScreenState extends State<AmountGameScreen> {
  late SavingsGame? _game = widget.initial;
  bool _failed = false;
  bool _busy = false;
  bool _reminder = false;
  bool _reminderRead = false;

  /// The no-spend calendar's month (YYYY-MM); null is the latest.
  String? _calendarMonth;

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
    });
    if (!_reminderRead) _readReminder(game.kind);
    if (_reminder) ReminderService.instance.armGameReminder(game);
  }

  /// Sends a change; the server answers with the game as it now stands (a
  /// delete answers with nothing, so the game is read again).
  Future<void> _run(Future<dynamic> Function() action, {String? done}) async {
    setState(() => _busy = true);
    final messenger = ScaffoldMessenger.of(context);
    try {
      final json = await action();
      if (!mounted) return;
      if (json is Map<String, dynamic>) {
        _show(SavingsGame.fromJson(json));
      } else {
        await _load();
      }
      if (done != null) messenger.showSnackBar(SnackBar(content: Text(done)));
    } catch (error) {
      messenger.showSnackBar(SnackBar(content: Text(error is ApiException ? error.message : "Couldn't save that.")));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String get _id => widget.gameId;
  String get _account => _game?.accountLabel ?? 'your savings account';

  Future<void> _take(GameOffer offer) => _run(
        () => ApiClient.instance.post('/savings-games/$_id/plans', {'key': offer.key}),
        done: 'Planned. Transfer ${formatMoneyShort(offer.amountMinor)} to $_account — it counts once SpendLog sees it arrive.',
      );

  Future<void> _cancelPlan(GamePlan plan, {String done = 'Plan cancelled.'}) =>
      _run(() => ApiClient.instance.delete('/savings-games/$_id/plans/${plan.id}'), done: done);

  Future<void> _claim(GameTransfer transfer, GamePlan? plan) => _run(
        () => ApiClient.instance.post('/savings-games/$_id/claims', {
          'transactionId': transfer.transactionId,
          if (plan != null) 'planId': plan.id,
        }),
        done: plan == null ? 'Counted for the game.' : 'Counted for ${plan.label ?? 'the plan'}.',
      );

  Future<void> _ignore(GameTransfer transfer) => _run(
        () => ApiClient.instance.post('/savings-games/$_id/ignored', {'transactionId': transfer.transactionId}),
        done: 'Left out of the game.',
      );

  Future<void> _countAgain(GameTransfer transfer) =>
      _run(() => ApiClient.instance.delete('/savings-games/$_id/ignored/${transfer.transactionId}'));

  Future<void> _unclaim(GameTransfer transfer) async {
    final sure = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Take this transfer off the game?'),
        content: const Text('What it paid is asked for again, and this transfer is left out of the game.'),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.of(context).pop(true), child: const Text('Take it off')),
        ],
      ),
    );
    if (sure == true) await _run(() => ApiClient.instance.delete('/savings-games/$_id/claims/${transfer.transactionId}'));
  }

  Future<void> _patch(Map<String, dynamic> body, {String? done}) =>
      _run(() => ApiClient.instance.patch('/savings-games/$_id', body), done: done);

  Future<void> _leave() async {
    final game = _game;
    if (game == null) return;
    final release = await showDialog<bool>(context: context, builder: (_) => _LeaveDialog(game: game));
    if (release == null || !mounted) return;
    await _run(() => ApiClient.instance.post('/savings-games/$_id/leave', {'release': release}), done: 'You left the game. Its history stays here.');
    if (_reminder) await ReminderService.instance.cancelGameReminder(game.kind);
  }

  Future<void> _rejoin() => _run(() => ApiClient.instance.post('/savings-games/$_id/rejoin'), done: "You're back in the game.");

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

  Future<void> _noSpendSettings(NoSpendDetails details) async {
    final result = await showDialog<(int, bool)>(context: context, builder: (_) => _NoSpendSettingsDialog(details: details));
    if (result == null) return;
    await _patch({'monthlyTarget': result.$1, 'suggestMove': result.$2}, done: 'Saved.');
  }

  Future<void> _raiseSettings(RaiseDetails details) async {
    final share = await showDialog<int>(context: context, builder: (_) => _RaiseShareDialog(details: details));
    if (share == null || share == details.sharePercent) return;
    await _patch({'sharePercent': share}, done: 'Saving $share% of the raise from now on.');
  }

  Future<void> _addDetox() async {
    final body = await showDialog<Map<String, dynamic>>(context: context, builder: (_) => const _NewDetoxDialog());
    if (body == null) return;
    await _run(() => ApiClient.instance.post('/savings-games/$_id/detoxes', body), done: 'Detox started: 30 days from today.');
  }

  Future<void> _stopDetox(DetoxRow detox) async {
    final sure = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Stop the ${detox.label} detox?'),
        content: const Text('It ends today. What it saved and what you moved stay in its history.'),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('Keep going')),
          FilledButton(onPressed: () => Navigator.of(context).pop(true), child: const Text('Stop it')),
        ],
      ),
    );
    if (sure == true) await _run(() => ApiClient.instance.delete('/savings-games/$_id/detoxes/${detox.id}'), done: 'Detox stopped.');
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final game = _game;
    return Scaffold(
      backgroundColor: c.bg,
      appBar: AppBar(
        title: Text(game?.name ?? 'Savings game'),
        actions: [
          if (game != null)
            PopupMenuButton<String>(
              tooltip: 'More',
              onSelected: (value) => switch (value) {
                'leave' => _leave(),
                'rejoin' => _rejoin(),
                _ => null,
              },
              itemBuilder: (_) => [
                if (game.isLeft)
                  const PopupMenuItem(value: 'rejoin', child: Text('Rejoin the game'))
                else
                  const PopupMenuItem(value: 'leave', child: Text('Leave the game')),
              ],
            ),
        ],
      ),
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
    return LayoutBuilder(
      builder: (context, constraints) {
        final wide = constraints.maxWidth >= 720;
        final side = wide ? 24.0 : 16.0;
        final kindCards = game.isLeft ? const <Widget>[] : _kindCards(game);
        final asks = <Widget>[
          if (game.offers.isNotEmpty) _offersCard(game),
          if (game.plans.isNotEmpty) _plansCard(game),
          if (game.unmatched.isNotEmpty) _unmatchedCard(game),
        ];
        Widget pair(List<Widget> cards) {
          if (!wide || cards.length < 2) return Column(children: [for (final card in cards) Padding(padding: const EdgeInsets.only(bottom: kCardGap), child: card)]);
          final rows = <Widget>[];
          for (var i = 0; i < cards.length; i += 2) {
            rows.add(Padding(
              padding: const EdgeInsets.only(bottom: kCardGap),
              child: IntrinsicHeight(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Expanded(child: cards[i]),
                    const SizedBox(width: kCardGap),
                    Expanded(child: i + 1 < cards.length ? cards[i + 1] : const SizedBox()),
                  ],
                ),
              ),
            ));
          }
          return Column(children: rows);
        }

        return ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: EdgeInsets.fromLTRB(side, 16, side, 32),
          children: [
            if (game.isLeft) ...[
              DsCallout(
                tone: DsTone.neutral,
                title: game.leftAt == null ? 'You left this game.' : 'You left this game on ${formatIsoShortDate(istDayOf(game.leftAt!))}.',
                detail: 'Its history stays as it was. Nothing counts and nothing is asked for until you rejoin.',
                action: TextButton(onPressed: _busy ? null : _rejoin, child: const Text('Rejoin')),
              ),
              const SizedBox(height: kCardGap),
              DsCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const DsLabel('Moved to savings'),
                    const SizedBox(height: 4),
                    Text(formatMoneyShort(game.savedMinor), style: _big(c)),
                  ],
                ),
              ),
              const SizedBox(height: kCardGap),
            ],
            pair(kindCards.take(2).toList()),
            pair(asks),
            for (final card in kindCards.skip(2)) Padding(padding: const EdgeInsets.only(bottom: kCardGap), child: card),
            if (game.claims.isNotEmpty || game.ignored.isNotEmpty || game.putBack.isNotEmpty) ...[_historyCard(game), const SizedBox(height: kCardGap)],
            if (!game.isLeft && _remindingKinds.contains(game.kind)) _reminderCard(game),
          ],
        );
      },
    );
  }

  TextStyle _big(DsColors c) => kNum.copyWith(fontFamily: c.display, fontFamilyFallback: const [Ds.sans], fontSize: 34, height: 40 / 34, fontWeight: FontWeight.w800, letterSpacing: -0.5, color: c.tx);
  TextStyle _small(DsColors c) => TextStyle(fontSize: 12, height: 16 / 12, color: c.tx3);
  TextStyle _line(DsColors c) => kNum.copyWith(fontSize: 13, height: 18 / 13, color: c.tx2);

  // ---------------------------------------------------------------------------
  // What every amount game has
  // ---------------------------------------------------------------------------

  Widget _offersCard(SavingsGame game) {
    final c = context.c;
    return DsCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const DsSectionHeader('Move to savings now'),
          for (final offer in game.offers) ...[
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(formatMoneyShort(offer.amountMinor), key: ValueKey('offer-${offer.key}'), style: kNum.copyWith(fontSize: 22, height: 28 / 22, fontWeight: FontWeight.w600, color: c.tx)),
                      Text('${offer.label} · into $_account', style: _line(c)),
                    ],
                  ),
                ),
                FilledButton(onPressed: _busy ? null : () => _take(offer), child: const Text('Plan it')),
              ],
            ),
          ],
          const SizedBox(height: 8),
          Text('Planning it doesn’t move money: make the transfer from your bank. It counts once SpendLog sees it arrive.', style: _small(c)),
        ],
      ),
    );
  }

  Widget _plansCard(SavingsGame game) {
    final c = context.c;
    final raise = game.kind == 'RAISE_MATCH';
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
                      if (plan.label != null) Text(plan.label!, style: _small(c)),
                    ],
                  ),
                ),
                TextButton(
                  onPressed: _busy ? null : () => _cancelPlan(plan, done: raise ? 'Month skipped.' : 'Plan cancelled.'),
                  child: Text(raise ? 'Skip month' : 'Cancel plan'),
                ),
              ],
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
            'They came in after the game asked for money but don’t match a plan’s amount. Count one for a plan, count it '
            'as it is, or leave it out of the game.',
            style: _small(c),
          ),
          for (final transfer in game.unmatched) ...[
            const SizedBox(height: 12),
            Divider(height: 1, color: c.ln),
            const SizedBox(height: 12),
            _TransferLine(transfer: transfer),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 4,
              children: [
                if (game.plans.length == 1)
                  FilledButton(
                    onPressed: _busy ? null : () => _claim(transfer, game.plans.first),
                    child: Text('Count for ${game.plans.first.label ?? 'the plan'}', overflow: TextOverflow.ellipsis),
                  )
                else if (game.plans.length > 1)
                  PopupMenuButton<GamePlan>(
                    tooltip: 'Count for a plan',
                    onSelected: (plan) => _claim(transfer, plan),
                    itemBuilder: (_) => [
                      for (final plan in game.plans)
                        PopupMenuItem(value: plan, child: Text('${plan.label ?? 'Plan'} · ${formatMoneyShort(plan.totalMinor)}')),
                    ],
                    child: const Padding(
                      padding: EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                      child: Text('Count for a plan…'),
                    ),
                  ),
                OutlinedButton(onPressed: _busy ? null : () => _claim(transfer, null), child: const Text('Count as it is')),
                TextButton(onPressed: _busy ? null : () => _ignore(transfer), child: const Text('Not for the game')),
              ],
            ),
          ],
        ],
      ),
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
                    Expanded(child: _TransferLine(transfer: claim, detail: claim.planLabel ?? 'Counted as it was')),
                    if (!game.isLeft) TextButton(onPressed: _busy ? null : () => _unclaim(claim), child: const Text('Take off')),
                  ],
                ),
              ),
            if (game.putBack.isNotEmpty) ...[
              const SizedBox(height: 8),
              const DsLabel('Put back into savings'),
              for (final transfer in game.putBack)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Row(
                    children: [
                      Expanded(child: _TransferLine(transfer: transfer)),
                      if (!game.isLeft)
                        TextButton(onPressed: _busy ? null : () => _claim(transfer, null), child: const Text('Count it')),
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

  Widget _reminderCard(SavingsGame game) {
    final c = context.c;
    final (title, subtitle) = switch (game.kind) {
      'ROUND_UP' => ('Weekly reminder', 'Once a week at 9 am: what the jar holds, to move into savings.'),
      'LEFTOVER_SWEEP' => ('Sweep-day reminder', 'At 9 am on the day before salary: what is left of the month’s budget.'),
      _ => ('Monthly reminder', 'At 9 am as each month begins: this month’s share of the raise.'),
    };
    return DsCard(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
      child: SwitchListTile(
        contentPadding: EdgeInsets.zero,
        value: _reminder,
        onChanged: _busy ? null : _setReminder,
        title: Text(title, style: TextStyle(fontSize: 14, height: 20 / 14, fontWeight: FontWeight.w500, color: c.tx)),
        subtitle: Text(
          [subtitle, if (game.prompt != null) 'Next: ${formatIsoShortDate(game.prompt!.on)}.'].join(' '),
          style: _small(c),
        ),
      ),
    );
  }

  // ---------------------------------------------------------------------------
  // Each game's own part
  // ---------------------------------------------------------------------------

  List<Widget> _kindCards(SavingsGame game) => switch (game.kind) {
        'NO_SPEND' => _noSpendCards(NoSpendDetails.fromJson(game.details)),
        'ROUND_UP' => _roundUpCards(RoundUpDetails.fromJson(game.details)),
        'LEFTOVER_SWEEP' => _sweepCards(SweepDetails.fromJson(game.details)),
        'MERCHANT_DETOX' => _detoxCards(DetoxDetails.fromJson(game.details)),
        'RAISE_MATCH' => _raiseCards(RaiseDetails.fromJson(game.details)),
        _ => const [],
      };

  Widget _stats(List<(String, String, String?)> tiles) => LayoutBuilder(
        builder: (context, constraints) {
          final perRow = constraints.maxWidth >= 520 ? tiles.length : 2;
          final width = (constraints.maxWidth - kCardGap * (perRow - 1)) / perRow;
          return Wrap(
            spacing: kCardGap,
            runSpacing: kCardGap,
            children: [
              for (final (label, value, foot) in tiles) SizedBox(width: width, child: DsStatTile(label: label, value: value, foot: foot)),
            ],
          );
        },
      );

  List<Widget> _noSpendCards(NoSpendDetails d) {
    final c = context.c;
    final today = switch (d.todayState) {
      'TODAY_SPENT' => 'Today so far: ${formatMoneyShort(d.todaySpentMinor)} spent.',
      _ => 'Today so far: nothing spent. It counts once the day is over.',
    };
    return [
      DsCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                const Expanded(child: DsLabel('This month')),
                if (d.monthCount >= d.target) const DsBadge('Target reached', tone: DsTone.good, icon: DsIcons.check),
                IconButton(
                  tooltip: 'Settings',
                  onPressed: _busy ? null : () => _noSpendSettings(d),
                  icon: DsIcon(DsIcons.sliders, size: 18, color: c.tx2),
                ),
              ],
            ),
            Text.rich(
              TextSpan(children: [
                TextSpan(text: '${d.monthCount}'),
                TextSpan(text: ' of ${d.target} no-spend days', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w500, color: c.tx2, letterSpacing: 0)),
              ]),
              key: const ValueKey('nospend-month'),
              style: _big(c),
            ),
            const SizedBox(height: 8),
            DsMeter(value: d.target > 0 ? (d.monthCount / d.target).clamp(0.0, 1.0) : 0, height: 10, color: d.monthCount >= d.target ? c.good : c.tx),
            const SizedBox(height: 12),
            _stats([
              ('Streak', '${d.currentStreak} ${d.currentStreak == 1 ? 'day' : 'days'}', 'up to yesterday'),
              ('Best streak', '${d.bestStreak} ${d.bestStreak == 1 ? 'day' : 'days'}', null),
              ('Moved', formatMoneyShort(d.movedMinor), 'on no-spend days'),
            ]),
            const SizedBox(height: 8),
            Text(today, style: _line(c)),
            Text(
              'Fixed costs don’t break a day: rent and other commitments, EMIs, loan repayments, subscriptions, RDs and FDs, '
              'investments, and transfers between your own accounts.',
              style: _small(c),
            ),
          ],
        ),
      ),
      _calendarCard(d),
      if (d.months.length > 1)
        DsCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const DsSectionHeader('By month'),
              for (final month in d.months)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Row(
                    children: [
                      Expanded(child: Text(formatMonthLabel(month.month), style: TextStyle(fontSize: 14, color: c.tx))),
                      Text('${month.count} of ${month.target}', style: kNum.copyWith(fontSize: 14, fontWeight: FontWeight.w600, color: c.tx)),
                      const SizedBox(width: 8),
                      DsIcon(month.reached ? DsIcons.check : DsIcons.x, size: 16, color: month.reached ? c.good : c.tx3),
                    ],
                  ),
                ),
            ],
          ),
        ),
    ];
  }

  Widget _calendarCard(NoSpendDetails d) {
    final c = context.c;
    final byDay = {for (final day in d.days) day.day: day};
    final months = {for (final day in d.days) day.day.substring(0, 7)}.toList()..sort();
    if (months.isEmpty) return const SizedBox.shrink();
    final month = months.contains(_calendarMonth) ? _calendarMonth! : months.last;
    final index = months.indexOf(month);
    final parts = month.split('-').map(int.parse).toList();
    final first = DateTime.utc(parts[0], parts[1]);
    final length = DateTime.utc(parts[0], parts[1] + 1, 0).day;
    final lead = first.weekday - 1;
    return DsCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              IconButton(
                tooltip: 'Previous month',
                onPressed: index > 0 ? () => setState(() => _calendarMonth = months[index - 1]) : null,
                icon: const DsIcon(DsIcons.chevronLeft, size: 18),
              ),
              Expanded(child: Center(child: Text(formatMonthLabel(month), style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: c.tx)))),
              IconButton(
                tooltip: 'Next month',
                onPressed: index < months.length - 1 ? () => setState(() => _calendarMonth = months[index + 1]) : null,
                icon: const DsIcon(DsIcons.chevronRight, size: 18),
              ),
            ],
          ),
          const SizedBox(height: 4),
          Row(children: [for (final w in const ['M', 'T', 'W', 'T', 'F', 'S', 'S']) Expanded(child: Center(child: Text(w, style: _small(c))))]),
          const SizedBox(height: 4),
          GridView.count(
            crossAxisCount: 7,
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            mainAxisSpacing: 4,
            crossAxisSpacing: 4,
            children: [
              for (var i = 0; i < lead; i++) const SizedBox(),
              for (var day = 1; day <= length; day++) _CalendarDay(day: day, entry: byDay['$month-${day.toString().padLeft(2, '0')}']),
            ],
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 16,
            runSpacing: 8,
            children: [
              DsLegendItem(swatch: DsSwatch.custom, color: c.good, label: 'No-spend day'),
              DsLegendItem(swatch: DsSwatch.custom, color: c.sf2, label: 'Spent'),
              DsLegendItem(swatch: DsSwatch.custom, color: c.acSoft, label: 'Today, so far'),
            ],
          ),
        ],
      ),
    );
  }

  List<Widget> _roundUpCards(RoundUpDetails d) {
    final c = context.c;
    return [
      DsCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const DsLabel('In the jar'),
            const SizedBox(height: 4),
            Text(formatMoney(d.inJarMinor), key: const ValueKey('jar-total'), style: _big(c)),
            Text(
              '${d.roundedCount} ${d.roundedCount == 1 ? 'payment' : 'payments'} rounded up to the next ${formatMoneyShort(d.stepMinor)}',
              style: _line(c),
            ),
            const SizedBox(height: 12),
            _stats([
              ('Rounded up', formatMoney(d.totalMinor), 'since you started'),
              ('Moved', formatMoney(d.movedMinor), 'into savings'),
              ('Planned', formatMoney(d.plannedMinor), 'waiting for the transfer'),
            ]),
            const SizedBox(height: 12),
            DsField(
              label: 'Round up to the next',
              help: 'From today on; earlier payments keep the step they were rounded by.',
              child: DsSegmented<int>(
                segments: [for (final step in kRoundUpSteps) (step, formatMoneyShort(step))],
                selected: kRoundUpSteps.contains(d.stepMinor) ? d.stepMinor : kRoundUpSteps.first,
                onChanged: _busy ? null : (value) => _patch({'roundToMinor': value}, done: 'Rounding up to ${formatMoneyShort(value)} from today.'),
              ),
            ),
            if (d.nextPromptOn != null) ...[
              const SizedBox(height: 8),
              Text('The jar asks to be moved next on ${formatIsoShortDate(d.nextPromptOn!)}. Any time sooner works too.', style: _small(c)),
            ],
            const SizedBox(height: 4),
            Text('Spending only: fixed costs (rent, EMIs, subscriptions, deposits), transfers and payments someone else made aren’t rounded.', style: _small(c)),
          ],
        ),
      ),
      if (d.recent.isNotEmpty)
        DsCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const DsSectionHeader('Latest round-ups'),
              for (final line in d.recent)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(line.label, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 14, color: c.tx)),
                            Text('${formatIsoShortDate(line.day)} · ${formatMoney(line.amountMinor)}', style: kNum.copyWith(fontSize: 12, color: c.tx3)),
                          ],
                        ),
                      ),
                      Text('+${formatMoney(line.roundUpMinor)}', style: kNum.copyWith(fontSize: 14, fontWeight: FontWeight.w600, color: c.tx)),
                    ],
                  ),
                ),
            ],
          ),
        ),
    ];
  }

  String _sweepStatus(SweepMonth month) => switch (month.status) {
        'SWEPT' => 'Swept ${formatMoneyShort(month.sweptMinor)}',
        'PLANNED' => 'Planned ${formatMoneyShort(month.plannedMinor)}',
        'RUNNING' => 'Sweep day ${formatIsoShortDate(month.sweepOn)}',
        'DUE' => '${formatMoneyShort(month.leftMinor ?? 0)} to sweep',
        'NOTHING_LEFT' => 'Nothing left',
        'NO_BUDGET' => 'No budget',
        'MISSED' => 'Not swept',
        _ => month.status,
      };

  List<Widget> _sweepCards(SweepDetails d) {
    final c = context.c;
    final month = d.current;
    return [
      DsCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            DsLabel(month == null ? 'This month' : month.label),
            const SizedBox(height: 4),
            if (!d.budgetSet || month == null || month.budgetMinor == null)
              const DsCallout(
                tone: DsTone.warn,
                title: 'Leftover sweep needs a monthly budget.',
                detail: 'Set one in Budget: on the last day of each month, what is left of it is offered as one transfer to savings.',
              )
            else ...[
              Text.rich(
                TextSpan(children: [
                  TextSpan(text: formatMoneyShort(month.leftMinor ?? 0)),
                  TextSpan(text: ' left so far', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w500, color: c.tx2, letterSpacing: 0)),
                ]),
                key: const ValueKey('sweep-left'),
                style: _big(c),
              ),
              const SizedBox(height: 8),
              DsMeter(
                value: month.budgetMinor! > 0 ? (month.spentMinor / month.budgetMinor!).clamp(0.0, 1.0) : 1,
                height: 10,
                color: c.tx,
              ),
              const SizedBox(height: 8),
              Text('${formatMoneyShort(month.spentMinor)} spent of ${formatMoneyShort(month.budgetMinor!)}', style: _line(c)),
              Text(
                'Sweep day: ${formatIsoShortDate(month.sweepOn)}, '
                '${d.bySalary ? 'the day before salary (the ${ordinalDay(d.salaryDay ?? 1)}).' : 'the month’s last day.'}',
                style: _line(c),
              ),
            ],
            if (!d.bySalary) ...[
              const SizedBox(height: 4),
              Text('No salary day is set, so the sweep is on the last day of each calendar month. Set your salary day in Budget to sweep the day before pay instead.', style: _small(c)),
            ],
            const SizedBox(height: 8),
            _stats([('Swept so far', formatMoneyShort(d.sweptMinor), 'all months')]),
          ],
        ),
      ),
      if (d.months.length > 1)
        DsCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const DsSectionHeader('Each month'),
              for (final row in d.months)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(row.label, style: TextStyle(fontSize: 14, color: c.tx)),
                            if (row.budgetMinor != null)
                              Text('${formatMoneyShort(row.spentMinor)} of ${formatMoneyShort(row.budgetMinor!)} spent', style: kNum.copyWith(fontSize: 12, color: c.tx3)),
                          ],
                        ),
                      ),
                      DsBadge(_sweepStatus(row), tone: row.status == 'SWEPT' ? DsTone.good : DsTone.neutral),
                    ],
                  ),
                ),
            ],
          ),
        ),
    ];
  }

  List<Widget> _detoxCards(DetoxDetails d) {
    final c = context.c;
    final canAdd = d.running < d.maxRunning;
    return [
      DsCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                const Expanded(child: DsLabel('Detoxes')),
                if (canAdd)
                  TextButton.icon(
                    onPressed: _busy ? null : _addDetox,
                    icon: const DsIcon(DsIcons.plus, size: 16),
                    label: const Text('Add a detox'),
                  ),
              ],
            ),
            Text('${d.running} running', style: _big(c)),
            Text('Up to ${d.maxRunning} at once, one per merchant or category, ${d.days} days each.', style: _line(c)),
            const SizedBox(height: 12),
            _stats([
              ('Saved', formatMoneyShort(d.detoxes.fold(0, (sum, row) => sum + row.savedMinor)), 'against your usual'),
              ('Moved', formatMoneyShort(d.movedMinor), 'into savings'),
            ]),
          ],
        ),
      ),
      if (d.detoxes.isEmpty)
        DsEmpty(
          message: 'No detox running. Add one: a merchant or a category, and the most you’ll spend on it in 30 days.',
          icon: DsIcons.target,
          actionLabel: 'Add a detox',
          onAction: _busy ? null : _addDetox,
        )
      else
        for (final detox in d.detoxes) _detoxCard(detox),
    ];
  }

  Widget _detoxCard(DetoxRow detox) {
    final c = context.c;
    final (badge, tone) = switch (detox.status) {
      'KEPT' => ('Kept under the cap', DsTone.good),
      'BROKE' => ('Went over the cap', DsTone.warn),
      'STOPPED' => ('Stopped', DsTone.neutral),
      _ => ('${detox.daysLeft} ${detox.daysLeft == 1 ? 'day' : 'days'} left', DsTone.ac),
    };
    final capText = detox.capMinor == 0 ? 'Quitting: ₹0 cap' : 'Cap ${formatMoneyShort(detox.capMinor)}';
    return DsCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              DsIconTile(detox.target == 'MERCHANT' ? DsIcons.tag : DsIcons.list, size: 36, tone: DsTone.neutral),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(detox.label, style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: c.tx)),
                    Text('${formatIsoShortDate(detox.startOn)} – ${formatIsoShortDate(detox.endOn)} · $capText', style: kNum.copyWith(fontSize: 12, color: c.tx3)),
                  ],
                ),
              ),
              DsBadge(badge, tone: tone),
            ],
          ),
          const SizedBox(height: 12),
          DsMeter(
            value: detox.capMinor > 0 ? (detox.spentMinor / detox.capMinor).clamp(0.0, 1.0) : (detox.spentMinor > 0 ? 1 : 0),
            height: 8,
            color: detox.overCap ? c.warn : c.tx,
          ),
          const SizedBox(height: 6),
          Text(
            detox.overCap
                ? '${formatMoneyShort(detox.spentMinor)} spent: ${formatMoneyShort(-detox.capLeftMinor)} over the cap'
                : '${formatMoneyShort(detox.spentMinor)} spent · ${formatMoneyShort(detox.capLeftMinor)} left under the cap',
            style: kNum.copyWith(fontSize: 13, height: 18 / 13, color: detox.overCap ? c.warn : c.tx),
          ),
          Text(
            'Usually ${formatMoneyShort(detox.baselineMinor)} a month. Over ${detox.daysGone} of 30 days that’s '
            '${formatMoneyShort(detox.expectedMinor)}, so ${formatMoneyShort(detox.savedMinor)} saved; '
            '${formatMoneyShort(detox.movedMinor)} moved.',
            style: _small(c),
          ),
          if (detox.isRunning)
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton(onPressed: _busy ? null : () => _stopDetox(detox), child: const Text('Stop this detox')),
            ),
        ],
      ),
    );
  }

  List<Widget> _raiseCards(RaiseDetails d) {
    final c = context.c;
    final waiting = {for (final plan in _game?.plans ?? const <GamePlan>[]) plan.id: plan};
    return [
      DsCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                const Expanded(child: DsLabel('Each month')),
                IconButton(tooltip: 'Change the share', onPressed: _busy ? null : () => _raiseSettings(d), icon: DsIcon(DsIcons.sliders, size: 18, color: c.tx2)),
              ],
            ),
            Text(formatMoneyShort(d.shareMinor), key: const ValueKey('raise-month'), style: _big(c)),
            Text(
              '${d.sharePercent}% of a ${formatMoneyShort(d.raiseMinor ?? 0)} raise '
              '(${formatMoneyShort(d.oldSalaryMinor ?? 0)} → ${formatMoneyShort(d.newSalaryMinor ?? 0)}'
              '${d.source == 'DETECTED' ? ', found in your salary credits' : ', as you typed it'})',
              style: _line(c),
            ),
            const SizedBox(height: 12),
            _stats([('Saved', formatMoneyShort(d.movedMinor), 'from the raise')]),
            if (d.newerNewMinor != null) ...[
              const SizedBox(height: 12),
              DsCallout(
                tone: DsTone.good,
                title: 'Another raise shows: ${formatMoneyShort(d.newerNewMinor!)}',
                detail: 'Your latest salary is more than the ${formatMoneyShort(d.newSalaryMinor ?? 0)} this game was set up with.',
                action: TextButton(
                  onPressed: _busy
                      ? null
                      : () => _patch({'oldSalaryMinor': d.oldSalaryMinor, 'newSalaryMinor': d.newerNewMinor}, done: 'Updated to the new salary.'),
                  child: const Text('Use it'),
                ),
              ),
            ],
          ],
        ),
      ),
      if (d.months.isNotEmpty)
        DsCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const DsSectionHeader('By month'),
              for (final month in d.months)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Row(
                    children: [
                      Expanded(child: Text(month.label, style: TextStyle(fontSize: 14, color: c.tx))),
                      Text(
                        formatMoneyShort(month.status == 'SAVED' ? month.paidMinor : month.totalMinor),
                        style: kNum.copyWith(fontSize: 14, fontWeight: FontWeight.w600, color: c.tx),
                      ),
                      const SizedBox(width: 8),
                      DsBadge(
                        switch (month.status) { 'SAVED' => 'Saved', 'WAITING' => 'Waiting', 'SKIPPED' => 'Skipped', _ => '—' },
                        tone: month.status == 'SAVED' ? DsTone.good : DsTone.neutral,
                      ),
                      if (month.status == 'WAITING' && waiting[month.planId] != null)
                        TextButton(
                          onPressed: _busy ? null : () => _cancelPlan(waiting[month.planId]!, done: 'Month skipped.'),
                          child: const Text('Skip'),
                        ),
                    ],
                  ),
                ),
            ],
          ),
        ),
    ];
  }
}

/// One day of the no-spend calendar.
class _CalendarDay extends StatelessWidget {
  const _CalendarDay({required this.day, this.entry});

  final int day;
  final NoSpendDay? entry;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final e = entry;
    final (fill, ink, word) = switch (e?.state) {
      'NO_SPEND' => (c.good, c.bg, 'no-spend day'),
      'SPENT' => (c.sf2, c.tx2, 'spent ${formatMoneyShort(e!.spentMinor)}'),
      'TODAY_CLEAR' => (c.acSoft, c.ac, 'today, nothing spent so far'),
      'TODAY_SPENT' => (c.acSoft, c.ac, 'today, ${formatMoneyShort(e!.spentMinor)} spent so far'),
      _ => (Colors.transparent, c.tx3, 'not in the game'),
    };
    return Semantics(
      label: 'Day $day, $word',
      excludeSemantics: true,
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: fill,
          borderRadius: BorderRadius.circular(Ds.rMd),
          border: Border.all(color: e?.isToday == true ? c.ac : c.ln),
        ),
        child: Center(child: Text('$day', style: kNum.copyWith(fontSize: 13, fontWeight: FontWeight.w600, color: ink))),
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

/// The no-spend target and the move offer. Pops (target, suggestMove).
class _NoSpendSettingsDialog extends StatefulWidget {
  const _NoSpendSettingsDialog({required this.details});

  final NoSpendDetails details;

  @override
  State<_NoSpendSettingsDialog> createState() => _NoSpendSettingsDialogState();
}

class _NoSpendSettingsDialogState extends State<_NoSpendSettingsDialog> {
  late int _target = widget.details.target;
  late bool _move = widget.details.suggestMove;

  @override
  Widget build(BuildContext context) {
    final targets = {...kNoSpendTargets, _target}.toList()..sort();
    return AlertDialog(
      title: const Text('No-spend days'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          DsField(
            label: 'Days to aim for each month',
            child: Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [for (final n in targets) DsChip(label: '$n', selected: _target == n, onTap: () => setState(() => _target = n))],
            ),
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: _move,
            onChanged: (value) => setState(() => _move = value),
            title: const Text('Offer to move what a day usually costs'),
          ),
        ],
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Cancel')),
        FilledButton(onPressed: () => Navigator.of(context).pop((_target, _move)), child: const Text('Save')),
      ],
    );
  }
}

/// A new share of the raise. Pops the percent.
class _RaiseShareDialog extends StatefulWidget {
  const _RaiseShareDialog({required this.details});

  final RaiseDetails details;

  @override
  State<_RaiseShareDialog> createState() => _RaiseShareDialogState();
}

class _RaiseShareDialogState extends State<_RaiseShareDialog> {
  late int _share = widget.details.sharePercent;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final d = widget.details;
    final shares = {...kRaiseShares, _share}.toList()..sort();
    final monthly = d.oldSalaryMinor != null && d.newSalaryMinor != null ? raiseShareMinor(d.oldSalaryMinor!, d.newSalaryMinor!, _share) : null;
    return AlertDialog(
      title: const Text('Share of the raise'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [for (final p in shares) DsChip(label: '$p%', selected: _share == p, onTap: () => setState(() => _share = p))],
          ),
          const SizedBox(height: 12),
          Text(monthly == null ? '' : '${formatMoneyShort(monthly)} a month, from the months still waiting on.', style: kNum.copyWith(fontSize: 13, color: c.tx2)),
        ],
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Cancel')),
        FilledButton(onPressed: () => Navigator.of(context).pop(_share), child: const Text('Save')),
      ],
    );
  }
}

/// Another detox: a merchant or a category, and its cap. Pops the body to send.
class _NewDetoxDialog extends StatefulWidget {
  const _NewDetoxDialog();

  @override
  State<_NewDetoxDialog> createState() => _NewDetoxDialogState();
}

class _NewDetoxDialogState extends State<_NewDetoxDialog> {
  String _target = 'MERCHANT';
  final _merchant = TextEditingController();
  final _cap = TextEditingController(text: '0');
  String? _categoryId;
  List<Category> _categories = const [];
  String? _error;

  @override
  void initState() {
    super.initState();
    ApiClient.instance.get('/categories').then((json) {
      if (!mounted || json is! List) return;
      setState(() {
        _categories = [for (final row in json.whereType<Map<String, dynamic>>()) Category.fromJson(row)].where((c) => c.direction != 'IN').toList();
      });
    }).catchError((_) {});
  }

  @override
  void dispose() {
    _merchant.dispose();
    _cap.dispose();
    super.dispose();
  }

  void _done() {
    final cap = parseRupees(_cap.text);
    if (cap == null) return setState(() => _error = 'Type the most you will spend (0 to quit).');
    if (_target == 'MERCHANT') {
      if (_merchant.text.trim().isEmpty) return setState(() => _error = 'Type the merchant.');
      Navigator.of(context).pop({'target': 'MERCHANT', 'merchant': _merchant.text.trim(), 'capMinor': cap});
    } else {
      if (_categoryId == null) return setState(() => _error = 'Pick a category.');
      Navigator.of(context).pop({'target': 'CATEGORY', 'categoryId': _categoryId, 'capMinor': cap});
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return AlertDialog(
      title: const Text('Add a detox'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            DsSegmented<String>(
              segments: const [('MERCHANT', 'Merchant'), ('CATEGORY', 'Category')],
              selected: _target,
              onChanged: (value) => setState(() => _target = value),
            ),
            const SizedBox(height: 12),
            if (_target == 'MERCHANT')
              DsField(label: 'Merchant', child: TextField(controller: _merchant, decoration: const InputDecoration(hintText: 'Zomato')))
            else
              DsField(
                label: 'Category',
                child: DropdownButtonFormField<String>(
                  initialValue: _categoryId,
                  isExpanded: true,
                  hint: const Text('Pick a category'),
                  items: [for (final category in _categories) DropdownMenuItem(value: category.id, child: Text(category.name))],
                  onChanged: (value) => setState(() => _categoryId = value),
                ),
              ),
            const SizedBox(height: 12),
            DsField(
              label: 'Most you’ll spend in 30 days',
              help: '₹0 is quitting it.',
              child: TextField(
                controller: _cap,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                style: kNum.copyWith(fontSize: 15, color: c.tx),
                decoration: const InputDecoration(prefixText: '₹ '),
              ),
            ),
            if (_error != null) ...[const SizedBox(height: 8), Text(_error!, style: TextStyle(color: c.crit))],
          ],
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Cancel')),
        FilledButton(onPressed: _done, child: const Text('Start it')),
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
      title: Text('Leave ${game.name}?'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text('Nothing new counts, nothing is asked for and no reminders come. Your transfers and savings stay as '
              'they are, and the game’s history stays here. You can rejoin later.'),
          if (game.claims.isNotEmpty)
            CheckboxListTile(
              contentPadding: EdgeInsets.zero,
              controlAffinity: ListTileControlAffinity.leading,
              value: _release,
              onChanged: (value) => setState(() => _release = value ?? false),
              title: Text('Also free its ${game.claims.length} counted ${game.claims.length == 1 ? 'transfer' : 'transfers'}'),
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
