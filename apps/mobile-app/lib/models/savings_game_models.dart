/// Savings games: ways of putting money into savings a little at a time.
/// The tile games (365 Challenge, 52-week ladder) are a board for a year,
/// tile n worth n units times a multiplier. The others (no-spend days,
/// round-up jar, leftover sweep, merchant detox, raise matching) ask for
/// amounts ("transfer ₹420 to savings"). What is paid is worked out by the
/// server from the transfers into the savings account themselves; the app
/// only shows it, plans, and settles transfers it could not match on its own.
library;

import '../utils/format.dart';

int _int(Object? value) => value is int ? value : (value is num ? value.round() : 0);
String? _str(Object? value) => value is String && value.isNotEmpty ? value : null;
List<int> _ints(Object? value) => value is List ? value.whereType<num>().map((n) => n.round()).toList() : const [];
List<Map<String, dynamic>> _maps(Object? value) =>
    value is List ? value.whereType<Map<String, dynamic>>().toList() : const [];

/// A kind of game there is, for the games list.
class SavingsGameKind {
  final String kind;
  final String name;
  final String blurb;

  /// A board of tiles, one game a calendar year; otherwise one game that
  /// runs until the user leaves it.
  final bool isTile;

  const SavingsGameKind({required this.kind, required this.name, this.blurb = '', this.isTile = true});

  factory SavingsGameKind.fromJson(Map<String, dynamic> json) => SavingsGameKind(
        kind: _str(json['kind']) ?? '',
        name: _str(json['name']) ?? 'Game',
        blurb: _str(json['blurb']) ?? '',
        isTile: json['isTile'] != false,
      );
}

/// A savings account a game can pay into.
class SavingsAccountChoice {
  final String id;
  final String label;
  const SavingsAccountChoice({required this.id, required this.label});

  factory SavingsAccountChoice.fromJson(Map<String, dynamic> json) =>
      SavingsAccountChoice(id: _str(json['id']) ?? '', label: _str(json['label']) ?? 'Savings');
}

/// GET /savings-games: the kinds, the user's games, and what starting one needs.
class SavingsGamesList {
  final List<SavingsGameKind> kinds;
  final List<SavingsGame> games;
  final List<SavingsAccountChoice> savingsAccounts;
  final int? salaryDay;

  /// The years a game can be started for: this one and next.
  final List<int> years;

  /// Each account the running games save into.
  final List<SavingsPot> pots;

  const SavingsGamesList({
    this.kinds = const [],
    this.games = const [],
    this.savingsAccounts = const [],
    this.salaryDay,
    this.years = const [],
    this.pots = const [],
  });

  factory SavingsGamesList.fromJson(Map<String, dynamic> json) => SavingsGamesList(
        kinds: _maps(json['kinds']).map(SavingsGameKind.fromJson).toList(),
        games: _maps(json['games']).map(SavingsGame.fromJson).toList(),
        savingsAccounts: _maps(json['savingsAccounts']).map(SavingsAccountChoice.fromJson).toList(),
        salaryDay: json['salaryDay'] is num ? _int(json['salaryDay']) : null,
        years: _ints(json['years']),
        pots: _maps(json['pots']).map(SavingsPot.fromJson).toList(),
      );

  List<SavingsGame> gamesOf(String kind) => games.where((game) => game.kind == kind).toList();
}

/// An account the running games save into: what they put there, what it
/// holds, and how much of theirs has been taken out and has to go back.
class SavingsPot {
  final String accountId;
  final String accountLabel;
  final int gamesMinor;
  final List<({String name, int savedMinor})> games;

  /// Null when the account has no starting balance to count from.
  final int? balanceMinor;

  /// The part of the balance the games did not put there.
  final int? otherMinor;
  final int putBackMinor;

  /// The day it first went short (YYYY-MM-DD), and the most it has been
  /// short since.
  final String? since;
  final int worstMinor;

  const SavingsPot({
    required this.accountId,
    this.accountLabel = 'Savings',
    this.gamesMinor = 0,
    this.games = const [],
    this.balanceMinor,
    this.otherMinor,
    this.putBackMinor = 0,
    this.since,
    this.worstMinor = 0,
  });

  int get alreadyBackMinor => worstMinor > putBackMinor ? worstMinor - putBackMinor : 0;

  factory SavingsPot.fromJson(Map<String, dynamic> json) => SavingsPot(
        accountId: _str(json['accountId']) ?? '',
        accountLabel: _str(json['accountLabel']) ?? 'Savings',
        gamesMinor: _int(json['gamesMinor']),
        games: [for (final game in _maps(json['games'])) (name: _str(game['name']) ?? 'Game', savedMinor: _int(game['savedMinor']))],
        balanceMinor: _intOrNull(json['balanceMinor']),
        otherMinor: _intOrNull(json['otherMinor']),
        putBackMinor: _int(json['putBackMinor']),
        since: _str(json['since']),
        worstMinor: _int(json['worstMinor']),
      );

  static List<SavingsPot> listFrom(Object? json) => _maps(json).map(SavingsPot.fromJson).toList();
}

/// One pay month of a tile game's year: what it came to, or is to come to.
class GameMonth {
  final String start;
  final String end;

  /// PAST, NOW or NEXT.
  final String state;

  /// Null once the month is over.
  final int? targetMinor;
  final int paidMinor;
  const GameMonth({required this.start, required this.end, this.state = 'NEXT', this.targetMinor, this.paidMinor = 0});

  bool get isNow => state == 'NOW';
  bool get isPast => state == 'PAST';

  /// What the month stands for in the year: its share, or what was paid.
  int get amountMinor => targetMinor == null || paidMinor > targetMinor! ? paidMinor : targetMinor!;

  factory GameMonth.fromJson(Map<String, dynamic> json) => GameMonth(
        start: _str(json['start']) ?? '',
        end: _str(json['end']) ?? '',
        state: _str(json['state']) ?? 'NEXT',
        targetMinor: _intOrNull(json['targetMinor']),
        paidMinor: _int(json['paidMinor']),
      );
}

/// Some tiles, and what they come to.
class GameTiles {
  final List<int> tiles;
  final int amountMinor;

  /// Nothing is due that day (the cycle is ahead): an extra, not the plan.
  final bool optional;
  const GameTiles({this.tiles = const [], this.amountMinor = 0, this.optional = false});

  static GameTiles? fromJson(Object? json) => json is Map<String, dynamic>
      ? GameTiles(tiles: _ints(json['tiles']), amountMinor: _int(json['amountMinor']), optional: json['optional'] == true)
      : null;
}

/// Where the salary cycle running today stands.
class GameCycle {
  /// SALARY, or MONTH when no salary day is set and the calendar month stands in.
  final String basis;
  final int salaryDay;
  final String start;
  final String end;
  final int daysLeft;
  final int cyclesLeft;

  /// BIG (just after salary), MIDDLE, or SMALL (the last days before the next).
  final String phase;
  final int targetMinor;
  final int paidMinor;
  final int leftMinor;

  /// On a weekly game: the week of the cycle today is in.
  final GameWeek? week;

  const GameCycle({
    this.basis = 'MONTH',
    this.salaryDay = 1,
    this.start = '',
    this.end = '',
    this.daysLeft = 0,
    this.cyclesLeft = 1,
    this.phase = 'MIDDLE',
    this.targetMinor = 0,
    this.paidMinor = 0,
    this.leftMinor = 0,
    this.week,
  });

  bool get bySalary => basis == 'SALARY';

  static GameCycle? fromJson(Object? json) => json is Map<String, dynamic>
      ? GameCycle(
          basis: _str(json['basis']) ?? 'MONTH',
          salaryDay: _int(json['salaryDay']),
          start: _str(json['start']) ?? '',
          end: _str(json['end']) ?? '',
          daysLeft: _int(json['daysLeft']),
          cyclesLeft: _int(json['cyclesLeft']),
          phase: _str(json['phase']) ?? 'MIDDLE',
          targetMinor: _int(json['targetMinor']),
          paidMinor: _int(json['paidMinor']),
          leftMinor: _int(json['leftMinor']),
          week: GameWeek.fromJson(json['week']),
        )
      : null;
}

/// A week of a salary cycle, counted from pay day.
class GameWeek {
  final int index;
  final int weeks;
  final String start;
  final String end;
  final bool startsToday;
  const GameWeek({this.index = 0, this.weeks = 1, this.start = '', this.end = '', this.startsToday = false});

  static GameWeek? fromJson(Object? json) => json is Map<String, dynamic>
      ? GameWeek(
          index: _int(json['index']),
          weeks: _int(json['weeks']),
          start: _str(json['start']) ?? '',
          end: _str(json['end']) ?? '',
          startsToday: json['startsToday'] == true,
        )
      : null;
}

/// Saved against an even pace: the same share of the total each day.
class GamePace {
  final int daysGone;
  final int evenMinor;

  /// Positive is ahead, negative behind.
  final int aheadMinor;
  const GamePace({this.daysGone = 0, this.evenMinor = 0, this.aheadMinor = 0});

  static GamePace? fromJson(Object? json) => json is Map<String, dynamic>
      ? GamePace(daysGone: _int(json['daysGone']), evenMinor: _int(json['evenMinor']), aheadMinor: _int(json['aheadMinor']))
      : null;
}

/// "Transfer ₹X to savings": for some tiles, or on an amount game for what
/// its label says. Paid by a transfer of exactly that.
class GamePlan {
  final String id;
  final List<int> tiles;
  final int totalMinor;

  /// On an amount game, what it is for ("sweep:2027-03") and its name.
  final String? key;
  final String? label;
  const GamePlan({required this.id, this.tiles = const [], this.totalMinor = 0, this.key, this.label});

  factory GamePlan.fromJson(Map<String, dynamic> json) => GamePlan(
        id: _str(json['id']) ?? '',
        tiles: _ints(json['tiles']),
        totalMinor: _int(json['totalMinor']),
        key: _str(json['key']),
        label: _str(json['label']),
      );
}

/// Something an amount game asks the user to transfer now. Taking it makes
/// a plan; the server works the amount out again, so it is never the app's.
class GameOffer {
  final String key;
  final String label;
  final int amountMinor;
  const GameOffer({required this.key, this.label = '', this.amountMinor = 0});

  factory GameOffer.fromJson(Map<String, dynamic> json) =>
      GameOffer(key: _str(json['key']) ?? '', label: _str(json['label']) ?? '', amountMinor: _int(json['amountMinor']));
}

/// When an amount game's reminder goes (9 am IST on [on]) and what it says.
class GamePrompt {
  final String on;
  final String title;
  final String body;
  const GamePrompt({required this.on, this.title = '', this.body = ''});

  static GamePrompt? fromJson(Object? json) => json is Map<String, dynamic> && _str(json['on']) != null
      ? GamePrompt(on: _str(json['on'])!, title: _str(json['title']) ?? '', body: _str(json['body']) ?? '')
      : null;
}

/// A transfer into savings, and what it did (or could do) on the board.
class GameTransfer {
  final String transactionId;
  final int amountMinor;

  /// YYYY-MM-DD.
  final String? on;
  final String label;
  final List<int> tiles;

  /// PLAN, EXACT, SPLIT or CHOSEN, on one that counts.
  final String? how;

  /// On one not counted yet: the suggested split, or null with a problem.
  final List<int>? split;

  /// NOT_MULTIPLE (not a whole number of tiles) or NO_SPLIT.
  final String? problem;

  /// Came in before the game was started, so it was never counted by itself.
  final bool beforeStart;

  /// On an amount game, the plan it paid ("March's leftover").
  final String? planLabel;

  const GameTransfer({
    required this.transactionId,
    this.amountMinor = 0,
    this.on,
    this.label = 'Transfer',
    this.tiles = const [],
    this.how,
    this.split,
    this.problem,
    this.beforeStart = false,
    this.planLabel,
  });

  factory GameTransfer.fromJson(Map<String, dynamic> json) => GameTransfer(
        transactionId: _str(json['transactionId']) ?? '',
        amountMinor: _int(json['amountMinor']),
        on: _str(json['on']),
        label: _str(json['label']) ?? 'Transfer',
        tiles: _ints(json['tiles']),
        how: _str(json['how']),
        split: json['split'] is List ? _ints(json['split']) : null,
        problem: _str(json['problem']),
        beforeStart: json['beforeStart'] == true,
        planLabel: _str(json['planLabel']),
      );
}

class GameMilestone {
  final int minor;
  final bool reached;
  final bool isFinish;
  const GameMilestone({this.minor = 0, this.reached = false, this.isFinish = false});

  factory GameMilestone.fromJson(Map<String, dynamic> json) =>
      GameMilestone(minor: _int(json['minor']), reached: json['reached'] == true, isFinish: json['isFinish'] == true);
}

/// One game, as GET /savings-games/:id gives it.
class SavingsGame {
  final String id;
  final String kind;
  final String name;
  final int year;
  final int multiplier;

  /// A tile game; otherwise an amount game, whose own figures are in [details].
  final bool isTile;

  /// DAILY or WEEKLY, on a tile game.
  final String? rhythm;

  /// When it was started (YYYY-MM-DD).
  final String? startedOn;

  /// What tile 1 is worth; tile n is n of these.
  final int unitMinor;

  /// How many tiles: 365, or 366 in a leap year.
  final int tiles;
  final int totalMinor;
  final int savedMinor;
  final int leftMinor;
  final int paidCount;
  final bool isComplete;

  /// UPCOMING (next year's), RUNNING, OVER, or LEFT once the user left it.
  final String status;

  /// When the user left it: frozen since, history only.
  final DateTime? leftAt;
  final String accountId;
  final String? accountLabel;

  /// Every paid tile.
  final Set<int> paid;
  final GamePace? pace;
  final GameCycle? cycle;
  final GameTiles? suggestion;
  final GameTiles? tomorrow;
  final List<GamePlan> plans;
  final List<GameTransfer> claims;
  final List<GameTransfer> unmatched;
  final List<GameTransfer> ignored;

  /// Transfers that put back money taken out of savings: not new savings,
  /// so they pay nothing unless the user says so.
  final List<GameTransfer> putBack;

  /// On a tile game, the year a pay month at a time.
  final List<GameMonth> months;
  final List<GameMilestone> milestones;

  /// An amount game's own figures, as the server sends them; read them
  /// through NoSpendDetails, RoundUpDetails and the rest.
  final Map<String, dynamic>? details;
  final List<GameOffer> offers;
  final GamePrompt? prompt;

  /// One line for the games list.
  final String summary;

  const SavingsGame({
    required this.id,
    this.kind = 'DAY_365',
    this.name = '365 Challenge',
    this.year = 0,
    this.multiplier = 1,
    this.isTile = true,
    this.rhythm,
    this.startedOn,
    this.unitMinor = 100,
    this.tiles = 365,
    this.totalMinor = 0,
    this.savedMinor = 0,
    this.leftMinor = 0,
    this.paidCount = 0,
    this.isComplete = false,
    this.status = 'RUNNING',
    this.leftAt,
    this.accountId = '',
    this.accountLabel,
    this.paid = const {},
    this.pace,
    this.cycle,
    this.suggestion,
    this.tomorrow,
    this.plans = const [],
    this.claims = const [],
    this.unmatched = const [],
    this.ignored = const [],
    this.putBack = const [],
    this.months = const [],
    this.milestones = const [],
    this.details,
    this.offers = const [],
    this.prompt,
    this.summary = '',
  });

  factory SavingsGame.fromJson(Map<String, dynamic> json) => SavingsGame(
        id: _str(json['id']) ?? '',
        kind: _str(json['kind']) ?? 'DAY_365',
        name: _str(json['name']) ?? '365 Challenge',
        year: _int(json['year']),
        multiplier: _int(json['multiplier']).clamp(1, 100),
        isTile: json['isTile'] != false,
        rhythm: _str(json['rhythm']),
        startedOn: _str(json['startedOn']),
        unitMinor: _int(json['unitMinor']),
        tiles: _int(json['tiles']),
        totalMinor: _int(json['totalMinor']),
        savedMinor: _int(json['savedMinor']),
        leftMinor: _int(json['leftMinor']),
        paidCount: _int(json['paidCount']),
        isComplete: json['isComplete'] == true,
        status: _str(json['status']) ?? 'RUNNING',
        leftAt: DateTime.tryParse(_str(json['leftAt']) ?? ''),
        accountId: _str(json['accountId']) ?? '',
        accountLabel: _str(json['accountLabel']),
        paid: _ints(json['paid']).toSet(),
        pace: GamePace.fromJson(json['pace']),
        cycle: GameCycle.fromJson(json['cycle']),
        suggestion: GameTiles.fromJson(json['suggestion']),
        tomorrow: GameTiles.fromJson(json['tomorrow']),
        plans: _maps(json['plans']).map(GamePlan.fromJson).toList(),
        claims: _maps(json['claims']).map(GameTransfer.fromJson).toList(),
        unmatched: _maps(json['unmatched']).map(GameTransfer.fromJson).toList(),
        ignored: _maps(json['ignored']).map(GameTransfer.fromJson).toList(),
        putBack: _maps(json['putBack']).map(GameTransfer.fromJson).toList(),
        months: _maps(json['months']).map(GameMonth.fromJson).toList(),
        milestones: _maps(json['milestones']).map(GameMilestone.fromJson).toList(),
        details: json['details'] is Map<String, dynamic> ? json['details'] as Map<String, dynamic> : null,
        offers: _maps(json['offers']).map(GameOffer.fromJson).toList(),
        prompt: GamePrompt.fromJson(json['prompt']),
        summary: _str(json['summary']) ?? '',
      );

  bool get isWeekly => rhythm == 'WEEKLY';

  bool get isRunning => status == 'RUNNING';
  bool get isLeft => status == 'LEFT';

  /// Still taking plans: running, or next year's waiting to start.
  bool get isLive => status == 'RUNNING' || status == 'UPCOMING';

  /// Tiles in an open plan.
  Set<int> get planned => {for (final plan in plans) ...plan.tiles};

  /// What tiles come to.
  int valueOf(Iterable<int> tiles) => tiles.fold(0, (sum, n) => sum + n) * unitMinor;

  /// Tiles neither paid nor planned, largest first.
  List<int> get openTiles {
    final taken = {...paid, ...planned};
    return [for (var n = tiles; n >= 1; n--) if (!taken.contains(n)) n];
  }
}

/// How many tiles one press of "less" or "more" moves by: ₹50 on a daily
/// board, ₹100 on a weekly one (times the multiplier). A rupee either way
/// would change nothing worth pressing for.
int stepSize(SavingsGame game) => game.isWeekly ? 1 : 50;

/// The open tile to go to from [from]: the nearest at least [by] away, or,
/// when the board ends before that, the furthest there is. Null when there
/// is nothing that way.
int? stepTile(Iterable<int> open, int from, {required bool down, int by = 1}) {
  int? near;
  int? last;
  for (final n in open) {
    if (down ? n >= from : n <= from) continue;
    if (last == null || (down ? n < last : n > last)) last = n;
    if ((n - from).abs() >= by && (near == null || (down ? n > near : n < near))) near = n;
  }
  return near ?? last;
}

/// [tiles] made smaller or bigger by one press: the biggest of them steps
/// down (or, with nowhere to go, the smallest is dropped), or the smallest
/// steps up. Null when it cannot change.
List<int>? stepTiles(Iterable<int> open, List<int> tiles, {required bool down, int by = 1}) {
  if (tiles.isEmpty) return null;
  final sorted = [...tiles]..sort();
  final from = down ? sorted.last : sorted.first;
  final to = stepTile(open.where((n) => !tiles.contains(n)), from, down: down, by: by);
  if (to != null) return [for (final n in sorted) n == from ? to : n]..sort((a, b) => b.compareTo(a));
  return down && sorted.length > 1 ? sorted.sublist(1).reversed.toList() : null;
}

/// What the morning reminder says for some tiles of a game.
({String title, String body}) gameReminderText(SavingsGame game, GameTiles tiles) {
  final amount = formatMoneyShort(tiles.amountMinor);
  final which = tiles.tiles.length == 1 ? 'tile ${tiles.tiles.first}' : 'tiles ${tiles.tiles.join(' + ')}';
  return (
    title: "${game.isWeekly ? "This week's" : "Today's"} ${game.name}: $amount",
    body: 'Transfer $amount to ${game.accountLabel ?? 'savings'} for $which. '
        '${game.paidCount} of ${game.tiles} tiles paid so far.',
  );
}

int? _intOrNull(Object? value) => value is num ? value.round() : null;
Map<String, dynamic> _map(Object? value) => value is Map<String, dynamic> ? value : const {};

// ---------------------------------------------------------------------------
// The amount games' own figures (SavingsGame.details), one reader per kind.
// ---------------------------------------------------------------------------

/// One day of the no-spend calendar.
class NoSpendDay {
  final String day;

  /// NO_SPEND, SPENT, TODAY_CLEAR (nothing spent so far) or TODAY_SPENT.
  final String state;
  final int spentMinor;
  const NoSpendDay({required this.day, required this.state, this.spentMinor = 0});

  bool get isClear => state == 'NO_SPEND' || state == 'TODAY_CLEAR';
  bool get isToday => state.startsWith('TODAY');
}

class NoSpendMonth {
  final String month;
  final int count;
  final int target;
  final bool reached;
  const NoSpendMonth({required this.month, this.count = 0, this.target = 8, this.reached = false});
}

class NoSpendDetails {
  final int target;
  final bool suggestMove;
  final int currentStreak;
  final int bestStreak;
  final int monthCount;
  final int totalCount;
  final String todayState;
  final int todaySpentMinor;
  final int averageDailyMinor;
  final int movedMinor;

  /// Oldest first.
  final List<NoSpendDay> days;

  /// Newest first.
  final List<NoSpendMonth> months;

  const NoSpendDetails({
    this.target = 8,
    this.suggestMove = true,
    this.currentStreak = 0,
    this.bestStreak = 0,
    this.monthCount = 0,
    this.totalCount = 0,
    this.todayState = 'TODAY_CLEAR',
    this.todaySpentMinor = 0,
    this.averageDailyMinor = 0,
    this.movedMinor = 0,
    this.days = const [],
    this.months = const [],
  });

  factory NoSpendDetails.fromJson(Map<String, dynamic>? json) {
    final j = json ?? const {};
    final today = _map(j['today']);
    return NoSpendDetails(
      target: _intOrNull(j['target']) ?? 8,
      suggestMove: j['suggestMove'] != false,
      currentStreak: _int(j['currentStreak']),
      bestStreak: _int(j['bestStreak']),
      monthCount: _int(j['monthCount']),
      totalCount: _int(j['totalCount']),
      todayState: _str(today['state']) ?? 'TODAY_CLEAR',
      todaySpentMinor: _int(today['spentMinor']),
      averageDailyMinor: _int(j['averageDailyMinor']),
      movedMinor: _int(j['movedMinor']),
      days: _maps(j['days'])
          .map((d) => NoSpendDay(day: _str(d['day']) ?? '', state: _str(d['state']) ?? 'SPENT', spentMinor: _int(d['spentMinor'])))
          .toList(),
      months: _maps(j['months'])
          .map((m) => NoSpendMonth(
                month: _str(m['month']) ?? '',
                count: _int(m['count']),
                target: _intOrNull(m['target']) ?? 8,
                reached: m['reached'] == true,
              ))
          .toList(),
    );
  }
}

class RoundUpLine {
  final String day;
  final String label;
  final int amountMinor;
  final int roundUpMinor;
  const RoundUpLine({required this.day, this.label = 'Payment', this.amountMinor = 0, this.roundUpMinor = 0});
}

class RoundUpDetails {
  final int stepMinor;
  final int totalMinor;
  final int roundedCount;
  final int movedMinor;
  final int plannedMinor;
  final int inJarMinor;
  final String? nextPromptOn;
  final List<RoundUpLine> recent;

  const RoundUpDetails({
    this.stepMinor = 1000,
    this.totalMinor = 0,
    this.roundedCount = 0,
    this.movedMinor = 0,
    this.plannedMinor = 0,
    this.inJarMinor = 0,
    this.nextPromptOn,
    this.recent = const [],
  });

  factory RoundUpDetails.fromJson(Map<String, dynamic>? json) {
    final j = json ?? const {};
    return RoundUpDetails(
      stepMinor: _intOrNull(j['stepMinor']) ?? 1000,
      totalMinor: _int(j['totalMinor']),
      roundedCount: _int(j['roundedCount']),
      movedMinor: _int(j['movedMinor']),
      plannedMinor: _int(j['plannedMinor']),
      inJarMinor: _int(j['inJarMinor']),
      nextPromptOn: _str(j['nextPromptOn']),
      recent: _maps(j['recent'])
          .map((r) => RoundUpLine(
                day: _str(r['day']) ?? '',
                label: _str(r['label']) ?? 'Payment',
                amountMinor: _int(r['amountMinor']),
                roundUpMinor: _int(r['roundUpMinor']),
              ))
          .toList(),
    );
  }
}

/// One month of the leftover sweep.
class SweepMonth {
  final String key;
  final String label;
  final String sweepOn;
  final int? budgetMinor;
  final int spentMinor;
  final int? leftMinor;
  final int plannedMinor;
  final int sweptMinor;

  /// SWEPT, PLANNED, RUNNING (sweep day still to come), DUE, NOTHING_LEFT,
  /// NO_BUDGET or MISSED.
  final String status;

  const SweepMonth({
    required this.key,
    this.label = '',
    this.sweepOn = '',
    this.budgetMinor,
    this.spentMinor = 0,
    this.leftMinor,
    this.plannedMinor = 0,
    this.sweptMinor = 0,
    this.status = 'RUNNING',
  });

  static SweepMonth? fromJson(Object? json) => json is Map<String, dynamic>
      ? SweepMonth(
          key: _str(json['key']) ?? '',
          label: _str(json['label']) ?? '',
          sweepOn: _str(json['sweepOn']) ?? '',
          budgetMinor: _intOrNull(json['budgetMinor']),
          spentMinor: _int(json['spentMinor']),
          leftMinor: _intOrNull(json['leftMinor']),
          plannedMinor: _int(json['plannedMinor']),
          sweptMinor: _int(json['sweptMinor']),
          status: _str(json['status']) ?? 'RUNNING',
        )
      : null;
}

class SweepDetails {
  final bool bySalary;
  final int? salaryDay;
  final bool budgetSet;
  final SweepMonth? current;

  /// Newest first, the month running now at the top.
  final List<SweepMonth> months;
  final int sweptMinor;

  const SweepDetails({this.bySalary = false, this.salaryDay, this.budgetSet = false, this.current, this.months = const [], this.sweptMinor = 0});

  factory SweepDetails.fromJson(Map<String, dynamic>? json) {
    final j = json ?? const {};
    return SweepDetails(
      bySalary: j['bySalary'] == true,
      salaryDay: _intOrNull(j['salaryDay']),
      budgetSet: j['budgetSet'] == true,
      current: SweepMonth.fromJson(j['current']),
      months: _maps(j['months']).map((m) => SweepMonth.fromJson(m)!).toList(),
      sweptMinor: _int(j['sweptMinor']),
    );
  }
}

/// One detox: a merchant or category, its cap, and how the 30 days go.
class DetoxRow {
  final String id;

  /// MERCHANT or CATEGORY.
  final String target;
  final String label;
  final int capMinor;
  final String startOn;
  final String endOn;
  final int baselineMinor;
  final int spentMinor;
  final int daysGone;
  final int daysLeft;
  final int expectedMinor;
  final int savedMinor;
  final int capLeftMinor;
  final bool overCap;

  /// RUNNING, KEPT, BROKE or STOPPED.
  final String status;
  final int movedMinor;
  final int plannedMinor;
  final int toMoveMinor;

  const DetoxRow({
    required this.id,
    this.target = 'MERCHANT',
    this.label = '',
    this.capMinor = 0,
    this.startOn = '',
    this.endOn = '',
    this.baselineMinor = 0,
    this.spentMinor = 0,
    this.daysGone = 0,
    this.daysLeft = 0,
    this.expectedMinor = 0,
    this.savedMinor = 0,
    this.capLeftMinor = 0,
    this.overCap = false,
    this.status = 'RUNNING',
    this.movedMinor = 0,
    this.plannedMinor = 0,
    this.toMoveMinor = 0,
  });

  bool get isRunning => status == 'RUNNING';

  factory DetoxRow.fromJson(Map<String, dynamic> json) => DetoxRow(
        id: _str(json['id']) ?? '',
        target: _str(json['target']) ?? 'MERCHANT',
        label: _str(json['label']) ?? '',
        capMinor: _int(json['capMinor']),
        startOn: _str(json['startOn']) ?? '',
        endOn: _str(json['endOn']) ?? '',
        baselineMinor: _int(json['baselineMinor']),
        spentMinor: _int(json['spentMinor']),
        daysGone: _int(json['daysGone']),
        daysLeft: _int(json['daysLeft']),
        expectedMinor: _int(json['expectedMinor']),
        savedMinor: _int(json['savedMinor']),
        capLeftMinor: _int(json['capLeftMinor']),
        overCap: json['overCap'] == true,
        status: _str(json['status']) ?? 'RUNNING',
        movedMinor: _int(json['movedMinor']),
        plannedMinor: _int(json['plannedMinor']),
        toMoveMinor: _int(json['toMoveMinor']),
      );
}

class DetoxDetails {
  final List<DetoxRow> detoxes;
  final int running;
  final int maxRunning;
  final int days;
  final int movedMinor;
  const DetoxDetails({this.detoxes = const [], this.running = 0, this.maxRunning = 5, this.days = 30, this.movedMinor = 0});

  factory DetoxDetails.fromJson(Map<String, dynamic>? json) {
    final j = json ?? const {};
    return DetoxDetails(
      detoxes: _maps(j['detoxes']).map(DetoxRow.fromJson).toList(),
      running: _int(j['running']),
      maxRunning: _intOrNull(j['maxRunning']) ?? 5,
      days: _intOrNull(j['days']) ?? 30,
      movedMinor: _int(j['movedMinor']),
    );
  }
}

/// One month of raise matching.
class RaiseMonth {
  final String key;
  final String label;
  final String? planId;
  final int totalMinor;
  final int paidMinor;

  /// SAVED, WAITING (asked for, not paid), SKIPPED or NONE.
  final String status;
  const RaiseMonth({required this.key, this.label = '', this.planId, this.totalMinor = 0, this.paidMinor = 0, this.status = 'NONE'});
}

class RaiseDetails {
  final int? oldSalaryMinor;
  final int? newSalaryMinor;
  final int? raiseMinor;
  final int sharePercent;
  final int shareMinor;

  /// DETECTED or MANUAL.
  final String source;

  /// Newest first.
  final List<RaiseMonth> months;

  /// A newer raise than the one set up, found in the salary credits.
  final int? newerOldMinor;
  final int? newerNewMinor;
  final int movedMinor;

  const RaiseDetails({
    this.oldSalaryMinor,
    this.newSalaryMinor,
    this.raiseMinor,
    this.sharePercent = 50,
    this.shareMinor = 0,
    this.source = 'MANUAL',
    this.months = const [],
    this.newerOldMinor,
    this.newerNewMinor,
    this.movedMinor = 0,
  });

  factory RaiseDetails.fromJson(Map<String, dynamic>? json) {
    final j = json ?? const {};
    final newer = j['newerRaise'] is Map<String, dynamic> ? j['newerRaise'] as Map<String, dynamic> : null;
    return RaiseDetails(
      oldSalaryMinor: _intOrNull(j['oldSalaryMinor']),
      newSalaryMinor: _intOrNull(j['newSalaryMinor']),
      raiseMinor: _intOrNull(j['raiseMinor']),
      sharePercent: _intOrNull(j['sharePercent']) ?? 50,
      shareMinor: _int(j['shareMinor']),
      source: _str(j['source']) ?? 'MANUAL',
      months: _maps(j['months'])
          .map((m) => RaiseMonth(
                key: _str(m['key']) ?? '',
                label: _str(m['label']) ?? '',
                planId: _str(m['planId']),
                totalMinor: _int(m['totalMinor']),
                paidMinor: _int(m['paidMinor']),
                status: _str(m['status']) ?? 'NONE',
              ))
          .toList(),
      newerOldMinor: newer == null ? null : _intOrNull(newer['oldMinor']),
      newerNewMinor: newer == null ? null : _intOrNull(newer['newMinor']),
      movedMinor: _int(j['movedMinor']),
    );
  }
}

/// GET /savings-games/raise-check: whether the latest salary credit is a raise.
class RaiseCheck {
  final bool enough;
  final bool detected;
  final int? oldMinor;
  final int? newMinor;
  final int? raiseMinor;
  final String? on;
  final int minPercent;
  final int minMinor;

  const RaiseCheck({
    this.enough = false,
    this.detected = false,
    this.oldMinor,
    this.newMinor,
    this.raiseMinor,
    this.on,
    this.minPercent = 5,
    this.minMinor = 100000,
  });

  factory RaiseCheck.fromJson(Map<String, dynamic> json) => RaiseCheck(
        enough: json['enough'] == true,
        detected: json['detected'] == true,
        oldMinor: _intOrNull(json['oldMinor']),
        newMinor: _intOrNull(json['newMinor']),
        raiseMinor: _intOrNull(json['raiseMinor']),
        on: _str(json['on']),
        minPercent: _intOrNull(json['minPercent']) ?? 5,
        minMinor: _intOrNull(json['minMinor']) ?? 100000,
      );
}

/// A month's share of a raise in whole rupees: the same rule as the server's.
int raiseShareMinor(int oldMinor, int newMinor, int percent) {
  final share = ((newMinor - oldMinor) * percent / 100).round();
  return share <= 0 ? 0 : share ~/ 100 * 100;
}
