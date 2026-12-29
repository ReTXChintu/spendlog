import 'package:flutter/material.dart';
import '../../screens/rewards_screen.dart';
import '../../screens/sorter_screen.dart';
import '../../services/rewards_service.dart';
import '../ds/ds.dart';
import 'reward_widgets.dart';

/// The top of the Play tab: your level and coins, today's three quests,
/// and the family league when there is one.
class PlayHeader extends StatelessWidget {
  const PlayHeader({super.key});

  static Future<void> openRewards(BuildContext context) =>
      Navigator.of(context).push(MaterialPageRoute(builder: (_) => const RewardsScreen()));

  static Future<void> openSorter(BuildContext context) async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const SorterScreen()));
    await RewardsService.instance.load();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
        animation: RewardsService.instance,
        builder: (context, _) {
          final rewards = RewardsService.instance.value;
          if (rewards == null) {
            return RewardsService.instance.failed
                ? const DsCallout(
                    tone: DsTone.warn,
                    title: "Couldn't load your coins and quests. Pull down to try again.",
                  )
                : const DsSkeletonRows(count: 3, caption: 'Counting your coins…');
          }
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              LevelHero(rewards: rewards, onOpen: () => openRewards(context)),
              const SizedBox(height: 12),
              const StreakCard(),
              const SizedBox(height: 12),
              QuestsCard(rewards: rewards, onSort: () => openSorter(context)),
              if (rewards.league.isNotEmpty) ...[
                const SizedBox(height: 12),
                LeagueCard(league: rewards.league),
              ],
            ],
          );
        },
      );
}
