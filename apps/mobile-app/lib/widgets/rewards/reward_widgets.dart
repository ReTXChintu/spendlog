import 'package:flutter/material.dart';
import '../../models/reward_models.dart';
import '../../services/rewards_service.dart';
import '../ds/ds.dart';

/// A coin: a small disc with the rupee sign's two bars and a stem, drawn so
/// it takes the look's colours. Coins are points, not money.
class CoinMark extends StatelessWidget {
  const CoinMark({super.key, this.size = 18, this.color});

  final double size;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final ink = color ?? context.c.ac;
    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: ink, width: size / 11)),
      child: Container(
        width: size * .36,
        height: size * .36,
        decoration: BoxDecoration(color: ink, shape: BoxShape.circle),
      ),
    );
  }
}

/// "+10 coins" and the like, with thousands grouped.
String coinsText(int coins) {
  final digits = coins.abs().toString();
  final grouped = StringBuffer();
  for (var i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 == 0) grouped.write(',');
    grouped.write(digits[i]);
  }
  return '${coins < 0 ? '−' : ''}$grouped';
}

/// The coin balance as a pill, for the top bar. Tapping it opens Rewards.
class CoinsChip extends StatelessWidget {
  const CoinsChip({super.key, required this.onTap});

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return AnimatedBuilder(
      animation: RewardsService.instance,
      builder: (context, _) {
        final rewards = RewardsService.instance.value;
        if (rewards == null) return const SizedBox.shrink();
        return Semantics(
          button: true,
          label: '${rewards.coins} coins. Open rewards.',
          child: Material(
            color: c.sunk,
            shape: const StadiumBorder(),
            clipBehavior: Clip.antiAlias,
            child: InkWell(
              onTap: onTap,
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 44),
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  child: ExcludeSemantics(
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const CoinMark(size: 18),
                        const SizedBox(width: 6),
                        Text(
                          coinsText(rewards.coins),
                          style: kNum.copyWith(fontSize: 14, fontWeight: FontWeight.w700, color: c.tx),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}

/// Shows what a check-in earned, wherever it was tapped.
Future<void> checkInAndSay(BuildContext context) async {
  final messenger = ScaffoldMessenger.of(context);
  final earned = await RewardsService.instance.checkIn();
  final streak = RewardsService.instance.value?.streak.days ?? 0;
  messenger.hideCurrentSnackBar();
  messenger.showSnackBar(SnackBar(
    content: Text(switch (earned) {
      null => "Couldn't reach the server. Try again.",
      0 => 'Already checked in today.',
      _ => '+$earned coins · day $streak is yours',
    }),
  ));
}

/// The streak on Home: how many days in a row, this week at a glance, and
/// today's check-in while it is still to do.
class StreakCard extends StatelessWidget {
  const StreakCard({super.key});

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return AnimatedBuilder(
      animation: RewardsService.instance,
      builder: (context, _) {
        final rewards = RewardsService.instance.value;
        // Nothing to show until the server has answered once.
        if (rewards == null) return const SizedBox.shrink();
        final streak = rewards.streak;
        final note = streak.checkedInToday
            ? 'Checked in. Come back tomorrow.'
            : streak.atRisk
                ? 'Check in today to keep it going.'
                : 'Check in to start a streak.';
        return DsCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Container(
                    width: 42,
                    height: 42,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(color: c.hi, shape: BoxShape.circle),
                    child: Icon(Icons.local_fire_department_rounded, size: 22, color: c.hiTx),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          streak.days == 1 ? '1-day streak' : '${streak.days}-day streak',
                          style: dsDisplay(context, 20, height: 26 / 20),
                        ),
                        Text(note, style: TextStyle(fontSize: 13, height: 18 / 13, color: c.tx2)),
                      ],
                    ),
                  ),
                  if (streak.freezes > 0)
                    DsBadge('${streak.freezes} ${streak.freezes == 1 ? 'freeze' : 'freezes'}', tone: DsTone.ac),
                ],
              ),
              if (streak.week.isNotEmpty) ...[
                const SizedBox(height: 12),
                Row(
                  children: [
                    for (var i = 0; i < streak.week.length; i++) ...[
                      if (i > 0) const SizedBox(width: 5),
                      Expanded(child: _DayPill(day: streak.week[i])),
                    ],
                  ],
                ),
              ],
              if (!streak.checkedInToday) ...[
                const SizedBox(height: 12),
                FilledButton(
                  onPressed: RewardsService.instance.busy ? null : () => checkInAndSay(context),
                  child: const Text('Check in for today · +10 coins'),
                ),
              ],
            ],
          ),
        );
      },
    );
  }
}

class _DayPill extends StatelessWidget {
  const _DayPill({required this.day});

  final StreakDay day;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final (bg, fg, said) = switch (day.state) {
      'done' => (c.acFill, c.acFillTx, 'checked in'),
      'frozen' => (c.acSoft, c.ac, 'covered by a freeze'),
      'today' => (c.hi, c.hiTx, 'today'),
      'missed' => (c.sunk, c.tx3, 'missed'),
      _ => (c.sunk, c.tx3, 'still to come'),
    };
    return Semantics(
      label: '${day.label}, $said',
      child: Container(
        height: 30,
        alignment: Alignment.center,
        decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(9)),
        child: ExcludeSemantics(
          child: Text(day.label, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: fg)),
        ),
      ),
    );
  }
}

/// The level, on the hero colour: where you are, your coins, and how far
/// the next level is.
class LevelHero extends StatelessWidget {
  const LevelHero({super.key, required this.rewards, this.onOpen});

  final Rewards rewards;

  /// Opens the Rewards screen; left out on that screen itself.
  final VoidCallback? onOpen;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final level = rewards.level;
    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(color: c.hero, borderRadius: BorderRadius.circular(Ds.rXl)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  'Level ${level.number} · ${level.name}',
                  style: TextStyle(fontSize: 13.5, height: 18 / 13.5, fontWeight: FontWeight.w700, color: c.heroSub),
                ),
              ),
              if (onOpen != null)
                TextButton(
                  onPressed: onOpen,
                  style: TextButton.styleFrom(
                    backgroundColor: c.heroTx,
                    foregroundColor: c.hero,
                    minimumSize: const Size(44, 44),
                    padding: const EdgeInsets.symmetric(horizontal: 14),
                    shape: const StadiumBorder(),
                    textStyle: const TextStyle(fontFamily: Ds.sans, fontSize: 13, fontWeight: FontWeight.w700),
                  ),
                  child: const Text('Rewards'),
                ),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            '${coinsText(rewards.coins)} coins',
            style: kNum.copyWith(
              fontFamily: c.display,
              fontFeatures: const [],
              fontSize: 40,
              height: 46 / 40,
              fontWeight: FontWeight.w800,
              color: c.heroNum,
            ),
          ),
          const SizedBox(height: 10),
          ClipRRect(
            borderRadius: BorderRadius.circular(5),
            child: SizedBox(
              height: 10,
              child: Stack(
                fit: StackFit.expand,
                children: [
                  ColoredBox(color: c.heroTrack),
                  FractionallySizedBox(
                    alignment: Alignment.centerLeft,
                    widthFactor: level.progress.clamp(0.03, 1.0),
                    child: DecoratedBox(
                      decoration: BoxDecoration(color: c.heroNum, borderRadius: BorderRadius.circular(5)),
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 8),
          Text(
            level.next == null
                ? 'You are at the top level.'
                : '${coinsText(level.toNext)} coins to Level ${level.number + 1}',
            style: kNum.copyWith(fontSize: 13, height: 18 / 13, color: c.heroSub),
          ),
        ],
      ),
    );
  }
}

/// Today's three quests. A quest that can be done from here is a button.
class QuestsCard extends StatelessWidget {
  const QuestsCard({super.key, required this.rewards, required this.onSort});

  final Rewards rewards;

  /// Opens the sorter, for "Name yesterday's spends".
  final VoidCallback onSort;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final left = rewards.quests.where((q) => !q.done).length;
    return DsCard(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          DsSectionHeader("Today's quests", meta: left == 0 ? 'All done' : '$left to go'),
          const SizedBox(height: 4),
          for (final quest in rewards.quests)
            InkWell(
              onTap: quest.done
                  ? null
                  : switch (quest.id) {
                      'checkin' => () => checkInAndSay(context),
                      'sort' => onSort,
                      _ => null,
                    },
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 10),
                child: Row(
                  children: [
                    Container(
                      width: 30,
                      height: 30,
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        color: quest.done ? c.acFill : c.sunk,
                        shape: BoxShape.circle,
                      ),
                      child: quest.done ? DsIcon(DsIcons.check, size: 16, color: c.acFillTx) : null,
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            quest.title,
                            style: TextStyle(fontSize: 15, height: 20 / 15, fontWeight: FontWeight.w700, color: c.tx),
                          ),
                          Text(quest.note, style: TextStyle(fontSize: 13, height: 18 / 13, color: c.tx2)),
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                    DsBadge('+${quest.coins}', tone: quest.done ? DsTone.neutral : DsTone.ac),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// The family league: everyone with a login, by coins earned this week.
class LeagueCard extends StatelessWidget {
  const LeagueCard({super.key, required this.league});

  final List<LeagueRow> league;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final top = league.fold<int>(0, (m, row) => row.coins > m ? row.coins : m);
    return DsCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const DsSectionHeader('Family league', meta: 'Coins this week'),
          const SizedBox(height: 10),
          for (var i = 0; i < league.length; i++) ...[
            if (i > 0) const SizedBox(height: 10),
            Row(
              children: [
                SizedBox(
                  width: 28,
                  child: Text('#${i + 1}', style: kNum.copyWith(fontSize: 13, fontWeight: FontWeight.w700, color: c.tx3)),
                ),
                Expanded(
                  child: Text(
                    league[i].name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 15,
                      fontWeight: league[i].me ? FontWeight.w700 : FontWeight.w500,
                      color: c.tx,
                    ),
                  ),
                ),
                Text(coinsText(league[i].coins), style: kNum.copyWith(fontSize: 15, fontWeight: FontWeight.w700, color: c.tx)),
              ],
            ),
            const SizedBox(height: 4),
            ClipRRect(
              borderRadius: BorderRadius.circular(4),
              child: LinearProgressIndicator(
                value: top == 0 ? 0 : league[i].coins / top,
                minHeight: 8,
                color: league[i].me ? c.acFill : c.tx3,
                backgroundColor: c.sunk,
              ),
            ),
          ],
        ],
      ),
    );
  }
}
