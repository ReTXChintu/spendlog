/// Rewards as the server sends them (`GET /rewards`): coins, the streak,
/// today's quests, the level, badges and the family league. The server
/// adds all of it up from the coin ledger, so nothing here is worked out
/// on the phone.
library;

int _int(Object? v) => (v as num?)?.toInt() ?? 0;
double _double(Object? v) => (v as num?)?.toDouble() ?? 0;
String _str(Object? v, [String fallback = '']) => v is String ? v : fallback;
List<Map<String, dynamic>> _maps(Object? v) => v is List ? v.whereType<Map<String, dynamic>>().toList() : const [];

class RewardLevel {
  const RewardLevel({required this.number, required this.name, required this.next, required this.toNext, required this.progress});

  final int number;
  final String name;

  /// Lifetime coins at which the next level starts; null at the top.
  final int? next;
  final int toNext;
  final double progress;

  factory RewardLevel.fromJson(Map<String, dynamic> json) => RewardLevel(
        number: _int(json['number']).clamp(1, 999),
        name: _str(json['name'], 'Starter'),
        next: (json['next'] as num?)?.toInt(),
        toNext: _int(json['toNext']),
        progress: _double(json['progress']).clamp(0.0, 1.0),
      );

  static const first = RewardLevel(number: 1, name: 'Starter', next: 50, toNext: 50, progress: 0);
}

/// One day of the week strip: done | frozen | missed | today | ahead.
class StreakDay {
  const StreakDay({required this.day, required this.label, required this.state});

  final String day;
  final String label;
  final String state;

  factory StreakDay.fromJson(Map<String, dynamic> json) =>
      StreakDay(day: _str(json['day']), label: _str(json['label']), state: _str(json['state'], 'ahead'));
}

class RewardStreak {
  const RewardStreak({
    required this.days,
    required this.best,
    required this.checkedInToday,
    required this.freezes,
    required this.atRisk,
    required this.week,
  });

  final int days;
  final int best;
  final bool checkedInToday;
  final int freezes;
  final bool atRisk;
  final List<StreakDay> week;

  factory RewardStreak.fromJson(Map<String, dynamic> json) => RewardStreak(
        days: _int(json['days']),
        best: _int(json['best']),
        checkedInToday: json['checkedInToday'] == true,
        freezes: _int(json['freezes']),
        atRisk: json['atRisk'] == true,
        week: _maps(json['week']).map(StreakDay.fromJson).toList(),
      );

  static const none = RewardStreak(days: 0, best: 0, checkedInToday: false, freezes: 0, atRisk: false, week: []);
}

/// One of today's quests: checkin | sort | save.
class RewardQuest {
  const RewardQuest({required this.id, required this.title, required this.note, required this.coins, required this.done});

  final String id;
  final String title;
  final String note;
  final int coins;
  final bool done;

  factory RewardQuest.fromJson(Map<String, dynamic> json) => RewardQuest(
        id: _str(json['id']),
        title: _str(json['title']),
        note: _str(json['note']),
        coins: _int(json['coins']),
        done: json['done'] == true,
      );
}

class RewardBadge {
  const RewardBadge({required this.id, required this.name, required this.how, required this.earned});

  final String id;
  final String name;
  final String how;
  final bool earned;

  factory RewardBadge.fromJson(Map<String, dynamic> json) =>
      RewardBadge(id: _str(json['id']), name: _str(json['name']), how: _str(json['how']), earned: json['earned'] == true);
}

/// One person in the family league, by coins earned this week.
class LeagueRow {
  const LeagueRow({required this.name, required this.coins, required this.me});

  final String name;
  final int coins;
  final bool me;

  factory LeagueRow.fromJson(Map<String, dynamic> json) =>
      LeagueRow(name: _str(json['name'], 'Someone'), coins: _int(json['coins']), me: json['me'] == true);
}

/// A line of the coin history.
class RewardEntry {
  const RewardEntry({required this.label, required this.coins, required this.day});

  final String label;
  final int coins;
  final String day;

  factory RewardEntry.fromJson(Map<String, dynamic> json) =>
      RewardEntry(label: _str(json['label']), coins: _int(json['coins']), day: _str(json['day']));
}

class Rewards {
  const Rewards({
    required this.coins,
    required this.lifetime,
    required this.level,
    required this.streak,
    required this.quests,
    required this.earnedToday,
    required this.earnedThisWeek,
    required this.league,
    required this.badges,
    required this.freezeCost,
    required this.maxFreezes,
    required this.recent,
    this.spendPings = true,
  });

  final int coins;
  final int lifetime;
  final RewardLevel level;
  final RewardStreak streak;
  final List<RewardQuest> quests;
  final int earnedToday;
  final int earnedThisWeek;
  final List<LeagueRow> league;
  final List<RewardBadge> badges;
  final int freezeCost;
  final int maxFreezes;
  final List<RewardEntry> recent;

  /// The evening note when a shop reaches four payments in a week.
  final bool spendPings;

  bool get canBuyFreeze => coins >= freezeCost && streak.freezes < maxFreezes;

  factory Rewards.fromJson(Map<String, dynamic> json) => Rewards(
        coins: _int(json['coins']),
        lifetime: _int(json['lifetime']),
        level: json['level'] is Map<String, dynamic> ? RewardLevel.fromJson(json['level'] as Map<String, dynamic>) : RewardLevel.first,
        streak: json['streak'] is Map<String, dynamic>
            ? RewardStreak.fromJson(json['streak'] as Map<String, dynamic>)
            : RewardStreak.none,
        quests: _maps(json['quests']).map(RewardQuest.fromJson).toList(),
        earnedToday: _int((json['today'] as Map<String, dynamic>?)?['earned']),
        earnedThisWeek: _int((json['week'] as Map<String, dynamic>?)?['earned']),
        league: _maps(json['league']).map(LeagueRow.fromJson).toList(),
        badges: _maps(json['badges']).map(RewardBadge.fromJson).toList(),
        freezeCost: _int(json['freezeCost']) == 0 ? 200 : _int(json['freezeCost']),
        maxFreezes: _int(json['maxFreezes']) == 0 ? 2 : _int(json['maxFreezes']),
        recent: _maps(json['recent']).map(RewardEntry.fromJson).toList(),
        spendPings: json['spendPings'] != false,
      );
}
