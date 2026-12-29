import 'package:flutter/material.dart';
import '../models/reward_models.dart';
import '../services/rewards_service.dart';
import '../utils/format.dart';
import '../widgets/ds/ds.dart';
import '../widgets/look_picker.dart';
import '../widgets/rewards/reward_widgets.dart';
import '../widgets/state_block.dart';

/// Rewards: your level and coins, streak freezes to buy with them, badges,
/// and where the coins came from.
class RewardsScreen extends StatefulWidget {
  const RewardsScreen({super.key});

  @override
  State<RewardsScreen> createState() => _RewardsScreenState();
}

class _RewardsScreenState extends State<RewardsScreen> {
  @override
  void initState() {
    super.initState();
    RewardsService.instance.load();
  }

  Future<void> _buyFreeze() async {
    final messenger = ScaffoldMessenger.of(context);
    final problem = await RewardsService.instance.buyFreeze();
    messenger.hideCurrentSnackBar();
    messenger.showSnackBar(SnackBar(content: Text(problem ?? 'Freeze bought. It covers the next day you miss.')));
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return Scaffold(
      backgroundColor: c.bg,
      appBar: AppBar(title: const Text('Rewards')),
      body: SafeArea(
        child: AnimatedBuilder(
          animation: RewardsService.instance,
          builder: (context, _) {
            final rewards = RewardsService.instance.value;
            if (rewards == null) {
              return RewardsService.instance.failed
                  ? StateBlock(
                      icon: Icons.wifi_off,
                      warn: true,
                      title: "Couldn't load your rewards",
                      body: 'The connection failed. Check your internet and try again.',
                      actionLabel: 'Retry',
                      onAction: RewardsService.instance.load,
                    )
                  : const Padding(
                      padding: EdgeInsets.all(Ds.pagePadPhone),
                      child: DsSkeletonRows(count: 4, caption: 'Counting your coins…'),
                    );
            }
            return RefreshIndicator(
              onRefresh: RewardsService.instance.load,
              child: ListView(
                padding: const EdgeInsets.fromLTRB(Ds.pagePadPhone, 16, Ds.pagePadPhone, 32),
                children: [
                  LevelHero(rewards: rewards),
                  const SizedBox(height: 12),
                  _freezes(rewards),
                  const SizedBox(height: 12),
                  _badges(rewards),
                  const SizedBox(height: 12),
                  const DsCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        DsSectionHeader('Look'),
                        SizedBox(height: 10),
                        LookPicker(),
                      ],
                    ),
                  ),
                  if (rewards.recent.isNotEmpty) ...[
                    const SizedBox(height: 12),
                    _history(rewards),
                  ],
                  const SizedBox(height: 16),
                  Text(
                    'Coins are points for keeping your money in order. They are not money and cannot be cashed out.',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12.5, height: 17 / 12.5, color: c.tx3),
                  ),
                ],
              ),
            );
          },
        ),
      ),
    );
  }

  Widget _freezes(Rewards rewards) {
    final c = context.c;
    final streak = rewards.streak;
    final full = streak.freezes >= rewards.maxFreezes;
    return DsCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          DsSectionHeader('Streak freeze', meta: '${streak.freezes} in hand'),
          const SizedBox(height: 6),
          Text(
            'A freeze covers one day you miss, so a ${streak.days == 0 ? '' : '${streak.days}-day '}streak survives it. '
            'You can hold ${rewards.maxFreezes} at most. Your best streak so far is ${streak.best} '
            '${streak.best == 1 ? 'day' : 'days'}.',
            style: TextStyle(fontSize: 14, height: 20 / 14, color: c.tx2),
          ),
          const SizedBox(height: 12),
          FilledButton(
            onPressed: rewards.canBuyFreeze && !RewardsService.instance.busy ? _buyFreeze : null,
            child: Text(full ? 'You hold the most you can' : 'Buy a freeze · ${rewards.freezeCost} coins'),
          ),
          if (!full && rewards.coins < rewards.freezeCost) ...[
            const SizedBox(height: 6),
            Text(
              '${coinsText(rewards.freezeCost - rewards.coins)} more coins to go.',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 13, height: 18 / 13, color: c.tx3),
            ),
          ],
        ],
      ),
    );
  }

  Widget _badges(Rewards rewards) {
    final c = context.c;
    final earned = rewards.badges.where((b) => b.earned).length;
    return DsCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          DsSectionHeader('Badges', meta: '$earned of ${rewards.badges.length}'),
          const SizedBox(height: 10),
          for (final badge in rewards.badges)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Row(
                children: [
                  Container(
                    width: 38,
                    height: 38,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(color: badge.earned ? c.hi : c.sunk, shape: BoxShape.circle),
                    child: DsIcon(
                      badge.earned ? DsIcons.trophy : DsIcons.lock,
                      size: 18,
                      color: badge.earned ? c.hiTx : c.tx3,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          badge.name,
                          style: TextStyle(fontSize: 15, height: 20 / 15, fontWeight: FontWeight.w700, color: c.tx),
                        ),
                        Text(badge.how, style: TextStyle(fontSize: 13, height: 18 / 13, color: c.tx2)),
                      ],
                    ),
                  ),
                  if (badge.earned) const DsBadge('Earned', tone: DsTone.good),
                ],
              ),
            ),
        ],
      ),
    );
  }

  Widget _history(Rewards rewards) {
    final c = context.c;
    return DsCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          DsSectionHeader('Lately', meta: '${coinsText(rewards.earnedThisWeek)} earned this week'),
          const SizedBox(height: 6),
          for (final entry in rewards.recent)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(entry.label, style: TextStyle(fontSize: 14, height: 20 / 14, color: c.tx)),
                        Text(
                          entry.day.isEmpty ? '' : formatIsoShortDate(entry.day),
                          style: TextStyle(fontSize: 12, height: 16 / 12, color: c.tx3),
                        ),
                      ],
                    ),
                  ),
                  Text(
                    '${entry.coins > 0 ? '+' : ''}${coinsText(entry.coins)}',
                    style: kNum.copyWith(fontSize: 14, fontWeight: FontWeight.w700, color: entry.coins > 0 ? c.good : c.tx2),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}
