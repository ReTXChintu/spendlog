import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../../models/models.dart';
import '../../models/reward_models.dart';
import '../../utils/format.dart';
import '../ds/ds.dart';
import 'monthly_budget_card.dart' show paceMessage;

/// One short card of the morning's stories: a thing worth knowing today,
/// said in a sentence, with one thing to do about it.
class Story {
  const Story({
    required this.id,
    required this.label,
    required this.icon,
    required this.kicker,
    required this.title,
    required this.body,
    required this.action,
    this.onAction,
  });

  /// Stable for the day, so a story that was opened stays marked as seen.
  final String id;

  /// Under the ring on Home.
  final String label;
  final Object icon;
  final String kicker;
  final String title;
  final String body;

  /// The button's words; with no [onAction] it just closes the story.
  final String action;
  final VoidCallback? onAction;
}

/// Where a story's button goes. Every one is optional: a story whose place
/// cannot be opened from here is still worth reading.
class StoryActions {
  const StoryActions({this.onBudget, this.onCheckIn, this.onBills, this.onSort, this.onPlay, this.onDeals, this.onInsights});

  final VoidCallback? onBudget, onCheckIn, onBills, onSort, onPlay, onDeals, onInsights;
}

/// Today's stories, most useful first, from what the dashboard and the
/// rewards already know. Nothing here is fetched: a story only repeats, in
/// plainer words, a figure that is on the screen below it.
List<Story> storiesFor(DashboardData data, Rewards? rewards, StoryActions go) {
  final stories = <Story>[];
  final budget = data.budget;
  final pace = budget.pace;

  if (budget.configured && pace != null && budget.month.isCurrent) {
    final over = pace.status == 'over';
    stories.add(Story(
      id: 'budget',
      label: 'Today',
      icon: DsIcons.target,
      kicker: 'Your budget',
      title: over
          ? 'The budget is used up'
          : pace.safeDailyMinor > 0
              ? '${formatMoneyShort(pace.safeDailyMinor)} is safe today'
              : 'Nothing spare today',
      body: paceMessage(pace),
      action: 'See my budget',
      onAction: go.onBudget,
    ));
  }

  if (rewards != null) {
    final streak = rewards.streak;
    stories.add(Story(
      id: 'streak',
      label: 'Streak',
      icon: Icons.local_fire_department_rounded,
      kicker: 'Streak',
      title: streak.days == 0 ? 'Start a streak today' : '${streak.days} ${streak.days == 1 ? 'day' : 'days'} in a row',
      body: streak.checkedInToday
          ? 'Checked in for today. Your best so far is ${streak.best} ${streak.best == 1 ? 'day' : 'days'}.'
          : streak.days == 0
              ? 'One tap a day. It earns 10 coins, and the days add up.'
              : 'One tap keeps it going, and earns 10 coins.',
      action: streak.checkedInToday ? 'Nice' : 'Check in',
      onAction: streak.checkedInToday ? null : go.onCheckIn,
    ));
  }

  if (data.bills.isNotEmpty) {
    final bill = data.bills.first;
    final days = bill.daysUntilDue;
    final when = days == null
        ? 'It is waiting to be paid.'
        : days < 0
            ? 'It was due ${-days} ${days == -1 ? 'day' : 'days'} ago.'
            : days == 0
                ? 'It is due today.'
                : 'It is due in $days ${days == 1 ? 'day' : 'days'}.';
    stories.add(Story(
      id: 'bill-${bill.statementId}',
      label: 'Bills',
      icon: DsIcons.creditCard,
      kicker: 'Heads up',
      title: '${bill.cardName} bill ${formatMoneyShort(bill.totalDueMinor)}',
      body: '$when Paid on time, the bank earns nothing extra from you.',
      action: 'See payments',
      onAction: go.onBills,
    ));
  }

  if (data.needsCategoryYesterday > 0) {
    final count = data.needsCategoryYesterday;
    stories.add(Story(
      id: 'sort',
      label: 'To name',
      icon: DsIcons.tag,
      kicker: 'Yesterday',
      title: '$count ${count == 1 ? 'spend wants' : 'spends want'} a name',
      body: 'A minute of tapping. 5 coins for each, and 30 more for clearing the day.',
      action: 'Name them',
      onAction: go.onSort,
    ));
  }

  if (rewards != null && rewards.league.length > 1) {
    final first = rewards.league[0];
    final second = rewards.league[1];
    final gap = first.coins - second.coins;
    stories.add(Story(
      id: 'league',
      label: 'Family',
      icon: DsIcons.users,
      kicker: 'Family league',
      title: gap == 0
          ? 'It is neck and neck'
          : first.me
              ? 'You lead by $gap'
              : '${first.name} leads by $gap',
      body: first.me
          ? 'Coins earned this week. ${second.name} is right behind you.'
          : 'Coins earned this week. A check-in and a few named spends would close it.',
      action: 'Open Play',
      onAction: go.onPlay,
    ));
  }

  if (data.expiringPerks.isNotEmpty) {
    final count = data.expiringPerks.length;
    stories.add(Story(
      id: 'deals',
      label: 'Deals',
      icon: DsIcons.tag,
      kicker: 'Ending soon',
      title: '$count ${count == 1 ? 'perk is' : 'perks are'} about to expire',
      body: data.expiringPerks.first.title,
      action: 'See deals',
      onAction: go.onDeals,
    ));
  }

  final month = data.monthSoFar;
  if (month.spentMinor > 0) {
    final change = month.changeMinor;
    stories.add(Story(
      id: 'month',
      label: 'Month',
      icon: DsIcons.barChart,
      kicker: 'This month',
      title: '${formatMoneyShort(month.spentMinor)} spent so far',
      body: change == 0 || month.previousMinor == 0
          ? 'Day ${month.dayOfMonth} of the month.'
          : '${formatMoneyShort(change.abs())} ${change < 0 ? 'less' : 'more'} than this point last month.',
      action: 'See insights',
      onAction: go.onInsights,
    ));
  }

  return stories;
}

/// The row of rings on Home. A ring is bright until its story is opened
/// today, then quiet.
class StoriesRow extends StatefulWidget {
  const StoriesRow({super.key, required this.stories});

  final List<Story> stories;

  @override
  State<StoriesRow> createState() => _StoriesRowState();
}

class _StoriesRowState extends State<StoriesRow> {
  static const _key = 'spendlog_stories_seen';
  Set<String> _seen = {};

  String get _today => DateTime.now().toIso8601String().substring(0, 10);

  @override
  void initState() {
    super.initState();
    _restore();
  }

  Future<void> _restore() async {
    final prefs = await SharedPreferences.getInstance();
    final saved = prefs.getStringList(_key) ?? const [];
    // Kept as today's date followed by what was seen; yesterday's is dropped.
    if (!mounted || saved.isEmpty || saved.first != _today) return;
    setState(() => _seen = saved.skip(1).toSet());
  }

  Future<void> _markSeen(String id) async {
    if (_seen.contains(id)) return;
    setState(() => _seen = {..._seen, id});
    final prefs = await SharedPreferences.getInstance();
    await prefs.setStringList(_key, [_today, ..._seen]);
  }

  Future<void> _open(int index) async {
    await Navigator.of(context).push(
      MaterialPageRoute(
        fullscreenDialog: true,
        builder: (_) => StoryViewer(stories: widget.stories, start: index, onSeen: _markSeen),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    if (widget.stories.isEmpty) return const SizedBox.shrink();
    return SizedBox(
      height: 92,
      child: ListView.separated(
        scrollDirection: Axis.horizontal,
        itemCount: widget.stories.length,
        separatorBuilder: (_, __) => const SizedBox(width: 12),
        itemBuilder: (context, i) {
          final story = widget.stories[i];
          final seen = _seen.contains(story.id);
          return Semantics(
            button: true,
            label: '${story.label}: ${story.title}${seen ? ', seen' : ''}',
            child: InkWell(
              borderRadius: BorderRadius.circular(Ds.rLg),
              onTap: () => _open(i),
              child: ExcludeSemantics(
                child: SizedBox(
                  width: 68,
                  child: Column(
                    children: [
                      Container(
                        width: 64,
                        height: 64,
                        padding: const EdgeInsets.all(3),
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          gradient: seen ? null : LinearGradient(colors: [c.acFill, c.hi]),
                          color: seen ? c.ln : null,
                        ),
                        child: Container(
                          alignment: Alignment.center,
                          decoration: BoxDecoration(
                            color: c.sf,
                            shape: BoxShape.circle,
                            border: Border.all(color: c.bg, width: 2),
                          ),
                          child: dsIconOf(story.icon, size: 24, color: c.ac),
                        ),
                      ),
                      const SizedBox(height: 5),
                      Text(
                        story.label,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 12, height: 16 / 12, fontWeight: FontWeight.w600, color: c.tx),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}

/// One story at a time, on the hero colour. Tap Next (or the card's button)
/// to move on; nothing advances by itself, so there is time to read.
class StoryViewer extends StatefulWidget {
  const StoryViewer({super.key, required this.stories, required this.start, required this.onSeen});

  final List<Story> stories;
  final int start;
  final ValueChanged<String> onSeen;

  @override
  State<StoryViewer> createState() => _StoryViewerState();
}

class _StoryViewerState extends State<StoryViewer> {
  late int _at = widget.start;

  @override
  void initState() {
    super.initState();
    // After this frame: marking it seen rebuilds the row on Home, which is
    // not allowed while this screen is still being built.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) widget.onSeen(widget.stories[_at].id);
    });
  }

  void _go(int to) {
    if (to < 0) return;
    if (to >= widget.stories.length) {
      Navigator.of(context).pop();
      return;
    }
    setState(() => _at = to);
    widget.onSeen(widget.stories[to].id);
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final story = widget.stories[_at];
    final last = _at == widget.stories.length - 1;
    return Scaffold(
      backgroundColor: c.hero,
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 14, 20, 20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  for (var i = 0; i < widget.stories.length; i++) ...[
                    if (i > 0) const SizedBox(width: 4),
                    Expanded(
                      child: Container(
                        height: 4,
                        decoration: BoxDecoration(
                          color: i <= _at ? c.heroNum : c.heroTrack,
                          borderRadius: BorderRadius.circular(2),
                        ),
                      ),
                    ),
                  ],
                ],
              ),
              const SizedBox(height: 8),
              Row(
                children: [
                  Expanded(
                    child: Text(
                      'SpendLog · ${story.kicker}',
                      style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: c.heroSub),
                    ),
                  ),
                  IconButton(
                    tooltip: 'Close the story',
                    onPressed: () => Navigator.of(context).pop(),
                    icon: Icon(Icons.close_rounded, color: c.heroTx),
                  ),
                ],
              ),
              Expanded(
                child: Center(
                  child: SingleChildScrollView(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Container(
                          width: 72,
                          height: 72,
                          alignment: Alignment.center,
                          decoration: BoxDecoration(color: c.heroTx, shape: BoxShape.circle),
                          child: dsIconOf(story.icon, size: 34, color: c.hero),
                        ),
                        const SizedBox(height: 18),
                        Text(story.title, style: dsDisplay(context, 40, color: c.heroTx, height: 46 / 40)),
                        const SizedBox(height: 12),
                        Text(story.body, style: TextStyle(fontSize: 17, height: 25 / 17, color: c.heroSub)),
                      ],
                    ),
                  ),
                ),
              ),
              FilledButton(
                style: FilledButton.styleFrom(backgroundColor: c.heroTx, foregroundColor: c.hero),
                onPressed: () {
                  final action = story.onAction;
                  Navigator.of(context).pop();
                  action?.call();
                },
                child: Text(story.action),
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Expanded(
                    child: TextButton(
                      style: TextButton.styleFrom(
                        backgroundColor: c.heroTrack,
                        foregroundColor: c.heroTx,
                        minimumSize: const Size(64, 48),
                      ),
                      onPressed: _at == 0 ? null : () => _go(_at - 1),
                      child: const Text('Back'),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: TextButton(
                      style: TextButton.styleFrom(
                        backgroundColor: c.heroTrack,
                        foregroundColor: c.heroTx,
                        minimumSize: const Size(64, 48),
                      ),
                      onPressed: () => _go(_at + 1),
                      child: Text(last ? 'Done' : 'Next'),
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
