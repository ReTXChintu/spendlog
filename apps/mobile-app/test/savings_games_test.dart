import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:spendlog/models/models.dart';
import 'package:spendlog/screens/savings_amount_game_screen.dart';
import 'package:spendlog/screens/savings_game_screen.dart';
import 'package:spendlog/screens/savings_game_start_screens.dart';
import 'package:spendlog/screens/savings_games_screen.dart';
import 'package:spendlog/services/reminder_service.dart';
import 'package:spendlog/theme.dart';
import 'package:timezone/data/latest_10y.dart' as tz_data;
import 'package:timezone/timezone.dart' as tz;

Map<String, dynamic> _game({String status = 'RUNNING', List<int> paid = const [365, 100], List<Map<String, dynamic>> plans = const []}) => {
      'id': 'g1', 'kind': 'DAY_365', 'name': '365 Challenge', 'year': 2027, 'multiplier': 1, 'unitMinor': 100,
      'tiles': 365, 'totalMinor': 6679500, 'savedMinor': 46500, 'leftMinor': 6633000, 'paidCount': paid.length,
      'isComplete': false, 'status': status, 'startedOn': '2027-01-01', 'accountId': 'sbi', 'accountLabel': 'SBI ••2222',
      'leftAt': status == 'LEFT' ? '2027-03-01T05:00:00.000Z' : null,
      'paid': paid,
      'pace': {'daysGone': 5, 'days': 365, 'evenMinor': 91500, 'aheadMinor': -45000},
      'cycle': {
        'basis': 'SALARY', 'salaryDay': 1, 'start': '2027-01-01', 'end': '2027-01-31', 'dayIndex': 4, 'daysLeft': 27,
        'cyclesLeft': 12, 'phase': 'MIDDLE', 'targetMinor': 556625, 'paidMinor': 46500, 'leftMinor': 510125, 'dueMinor': 510125,
      },
      'suggestion': {'tiles': [300], 'amountMinor': 30000},
      'tomorrow': {'tiles': [299], 'amountMinor': 29900},
      'plans': plans,
      'claims': [
        {'transactionId': 't1', 'tiles': [365], 'amountMinor': 36500, 'how': 'EXACT', 'on': '2027-01-02', 'label': 'From HDFC ••1111'},
        {'transactionId': 't2', 'tiles': [100], 'amountMinor': 10000, 'how': 'EXACT', 'on': '2027-01-03', 'label': 'From HDFC ••1111'},
      ],
      'unmatched': [
        {'transactionId': 't3', 'amountMinor': 100000, 'on': '2027-01-04', 'label': 'From HDFC ••1111', 'beforeStart': false, 'split': [364, 363, 273], 'problem': null},
        {'transactionId': 't4', 'amountMinor': 10050, 'on': '2027-01-04', 'label': 'From HDFC ••1111', 'beforeStart': false, 'split': null, 'problem': 'NOT_MULTIPLE'},
      ],
      'ignored': [],
      'putBack': [
        {'transactionId': 't5', 'amountMinor': 20000, 'on': '2027-01-04', 'label': 'From HDFC ••1111'},
      ],
      'months': [
        {'start': '2026-12-15', 'end': '2027-01-14', 'state': 'PAST', 'targetMinor': null, 'paidMinor': 250000},
        {'start': '2027-01-15', 'end': '2027-02-14', 'state': 'NOW', 'targetMinor': 560000, 'paidMinor': 36500},
        {'start': '2027-02-15', 'end': '2027-03-14', 'state': 'NEXT', 'targetMinor': 510000, 'paidMinor': 0},
      ],
      'milestones': [
        {'minor': 1000000, 'reached': false, 'isFinish': false},
        {'minor': 6679500, 'reached': false, 'isFinish': true},
      ],
    };

http.Response _json(Object body, [int status = 200]) =>
    http.Response.bytes(utf8.encode(jsonEncode(body)), status, headers: {'content-type': 'application/json; charset=utf-8'});

Map<String, dynamic> pot({int putBack = 0}) => {
      'accountId': 'hdfc', 'accountLabel': 'HDFC ••8342', 'gamesMinor': 71000,
      'games': [
        {'id': 'g1', 'name': '365 Challenge', 'savedMinor': 71000},
        {'id': 'a1', 'name': 'Round-up jar', 'savedMinor': 0},
      ],
      'balanceMinor': putBack > 0 ? 71000 - putBack : 579006, 'otherMinor': putBack > 0 ? 0 : 508006,
      'putBackMinor': putBack, 'since': putBack > 0 ? '2027-01-04' : null, 'worstMinor': putBack > 0 ? putBack + 10000 : 0,
    };

MockClient _server(List<http.Request> requests, {List<Map<String, dynamic>> pots = const [], List<Map<String, dynamic>> games = const [], List<Map<String, dynamic>> accounts = const []}) =>
    MockClient((request) async {
      requests.add(request);
      final path = request.url.path;
      if (path.endsWith('/savings-games') && request.method == 'GET') {
        return _json({
          'kinds': [
            {'kind': 'DAY_365', 'name': '365 Challenge', 'blurb': 'A tile for each day of the year.'},
          ],
          'games': games,
          'savingsAccounts': accounts,
          'pots': pots,
          'salaryDay': 1,
          'years': [2026, 2027],
        });
      }
      if (path.endsWith('/savings-games/g1') && request.method == 'GET') return _json(_game());
      if (path.endsWith('/plans') && request.method == 'POST') {
        final tiles = (jsonDecode(request.body) as Map<String, dynamic>)['tiles'] as List;
        return _json(_game(plans: [{'id': 'p1', 'tiles': tiles, 'totalMinor': 30000}]), 201);
      }
      if (path.endsWith('/claims') && request.method == 'POST') return _json(_game(paid: [365, 364, 363, 273, 100]), 201);
      if (path.endsWith('/leave')) return _json(_game(status: 'LEFT'));
      return _json({});
    });

Future<void> _phone(WidgetTester tester, Widget home) async {
  tester.view.physicalSize = const Size(1080, 2400);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(theme: buildTheme(Brightness.light), home: home));
  await tester.pumpAndSettle();
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  amountGameTests();

  test('reads a game, and steps smaller and bigger over open tiles', () {
    final game = SavingsGame.fromJson(_game(plans: [
      {'id': 'p1', 'tiles': [299], 'totalMinor': 29900},
    ]));
    expect(game.paid, {365, 100});
    expect(game.planned, {299});
    expect(game.openTiles.length, 362);
    expect(game.openTiles.first, 364);
    expect(game.valueOf([300, 65]), 36500);
    expect(game.unmatched.first.split, [364, 363, 273]);
    expect(game.unmatched.last.problem, 'NOT_MULTIPLE');
    expect(stepTile(game.openTiles, 300, down: false), 301);
    expect(stepTile(game.openTiles, 300, down: true), 298);
    expect(stepTile(game.openTiles, 101, down: true), 99);
    expect(stepTile(game.openTiles, 364, down: false), null);
    // A press moves by ₹50, to the nearest open tile at least that far, and
    // stops at the end of the board.
    expect(stepSize(game), 50);
    expect(stepTiles(game.openTiles, [300], down: true, by: 50), [250]);
    expect(stepTiles(game.openTiles, [349], down: true, by: 50), [298]);
    expect(stepTiles(game.openTiles, [300], down: false, by: 50), [350]);
    expect(stepTiles(game.openTiles, [340], down: false, by: 50), [364]);
    expect(stepTiles(game.openTiles, [20], down: true, by: 50), [1]);
    expect(stepTiles(game.openTiles, [1], down: true, by: 50), null);
    expect(stepTiles(game.openTiles, [300, 20], down: true, by: 50), [250, 20]);
    expect(stepTiles(game.openTiles, [2, 1], down: true, by: 50), [2]);
    expect(gameReminderText(game, game.tomorrow!).title, "Today's 365 Challenge: ₹299");
    expect(gameTotalMinor(2027, 1), 6679500);
    expect(gameTotalMinor(2028, 2), 13432200);
  });

  testWidgets('the games list offers Start for a game not joined', (tester) async {
    await http.runWithClient(() async {
      await _phone(tester, const SavingsGamesScreen());
    }, () => _server([]));
    expect(find.text('365 Challenge'), findsOneWidget);
    expect(find.text('Start'), findsOneWidget);
  });

  testWidgets('starting shows the total live, and asks for a savings account when there is none', (tester) async {
    await http.runWithClient(() async {
      await _phone(tester, const SavingsGamesScreen());
      await tester.tap(find.text('Start'));
      await tester.pumpAndSettle();
      expect(find.text('₹66,795'), findsOneWidget);
      await tester.tap(find.text('×5'));
      await tester.pumpAndSettle();
      expect(find.text('₹3,33,975'), findsOneWidget);
      expect(find.text('Mark one of your accounts as savings first.'), findsOneWidget);
      expect(find.text('Open accounts'), findsOneWidget);
    }, () => _server([]));
  });

  testWidgets('the game shows the suggestion, plans picked tiles and counts a split', (tester) async {
    final requests = <http.Request>[];
    await http.runWithClient(() async {
      await _phone(tester, const SavingsGameScreen(gameId: 'g1'));
      expect(find.text('₹300'), findsWidgets);
      expect(find.text('₹450 behind an even pace'), findsOneWidget);
      await tester.tap(find.text('₹50 more'));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('game-suggestion-amount')), findsOneWidget);
      expect((tester.widget(find.byKey(const ValueKey('game-suggestion-amount'))) as Text).data, '₹350');
      await tester.tap(find.text('₹50 less'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('₹50 less'));
      await tester.pumpAndSettle();
      expect((tester.widget(find.byKey(const ValueKey('game-suggestion-amount'))) as Text).data, '₹250');

      await tester.scrollUntilVisible(find.text('Count as suggested'), 300, scrollable: find.byType(Scrollable).first);
      expect(find.text('Transfers to savings not counted yet'), findsOneWidget);
      expect(find.text('Suggested: Tiles 364 + 363 + 273'), findsOneWidget);
      await tester.ensureVisible(find.text('Count as suggested'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Count as suggested'));
      await tester.pumpAndSettle();
      final claim = requests.lastWhere((r) => r.url.path.endsWith('/claims'));
      expect(jsonDecode(claim.body), {'transactionId': 't3', 'tiles': [364, 363, 273], 'how': 'SPLIT'});

      // Pick a tile on the board: the bar says what to transfer.
      await tester.scrollUntilVisible(find.bySemanticsLabel('Tile 12, ₹12, open'), 400, scrollable: find.byType(Scrollable).first);
      await tester.ensureVisible(find.bySemanticsLabel('Tile 12, ₹12, open'));
      await tester.pumpAndSettle();
      await tester.tap(find.bySemanticsLabel('Tile 12, ₹12, open'));
      await tester.pumpAndSettle();
      expect(find.text('1 tile · Transfer ₹12 to SBI ••2222'), findsOneWidget);
      await tester.tap(find.text('Plan'));
      await tester.pumpAndSettle();
      final plan = requests.lastWhere((r) => r.url.path.endsWith('/plans'));
      expect(jsonDecode(plan.body), {'tiles': [12]});
    }, () => _server(requests));
  });

  testWidgets('the games list says what the games saved, apart from other money', (tester) async {
    await http.runWithClient(() async {
      await _phone(tester, const SavingsGamesScreen());
    }, () => _server([], pots: [pot()]));
    expect((tester.widget(find.byKey(const ValueKey('pot-hdfc'))) as Text).data, '₹710');
    expect(find.textContaining('The account holds ₹5,790: ₹5,080 of it is other money'), findsOneWidget);
    expect(find.textContaining('back into savings'), findsNothing);
  });

  testWidgets('money taken out of the games’ savings is asked for back', (tester) async {
    await http.runWithClient(() async {
      await _phone(tester, const SavingsGamesScreen());
    }, () => _server([], pots: [pot(putBack: 30000)]));
    expect(find.text('Put ₹300 back into savings'), findsOneWidget);
    expect(find.textContaining('since 4 Jan. ₹100 is back already.'), findsOneWidget);
  });

  testWidgets('the year shows month by month, and a put-back can be counted as tiles', (tester) async {
    await http.runWithClient(() async {
      await _phone(tester, const SavingsGameScreen(gameId: 'g1'));
      await tester.scrollUntilVisible(find.text('Your year, month by month'), 300, scrollable: find.byType(Scrollable).first);
      await tester.pumpAndSettle();
      expect(find.text('₹2,500 paid'), findsOneWidget);
      expect(find.text('₹5,600'), findsOneWidget);
      expect(find.text('₹5,100'), findsOneWidget);
      await tester.scrollUntilVisible(find.text('Counted transfers (2)'), 600, scrollable: find.byType(Scrollable).first);
      await tester.ensureVisible(find.text('Counted transfers (2)'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Counted transfers (2)'));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Count it'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Count it'));
      await tester.pumpAndSettle();
      expect(find.text('₹0 of ₹200.00 picked'), findsOneWidget);
    }, () => _server([]));
  });

  testWidgets('leaving freezes the game and offers Rejoin', (tester) async {
    final requests = <http.Request>[];
    await http.runWithClient(() async {
      await _phone(tester, const SavingsGameScreen(gameId: 'g1'));
      await tester.tap(find.byTooltip('More'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Leave the game'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Leave'));
      await tester.pumpAndSettle();
      final leave = requests.lastWhere((r) => r.url.path.endsWith('/leave'));
      expect(jsonDecode(leave.body), {'release': false});
      expect(find.text('Rejoin'), findsOneWidget);
      expect(find.text('Morning reminder'), findsNothing);
    }, () => _server(requests));
  });
}

// ---------------------------------------------------------------------------
// The games that ask for amounts, and the 52-week ladder.
// ---------------------------------------------------------------------------

Map<String, dynamic> _amountGame(String kind, Map<String, dynamic> details, {
  List<Map<String, dynamic>> offers = const [],
  List<Map<String, dynamic>> plans = const [],
  List<Map<String, dynamic>> unmatched = const [],
  Map<String, dynamic>? prompt,
  String summary = '',
  String status = 'RUNNING',
}) =>
    {
      'id': 'a1', 'kind': kind, 'name': _names[kind], 'isTile': false, 'year': 2027, 'startedOn': '2027-05-01',
      'multiplier': 1, 'unitMinor': 0, 'tiles': 0, 'totalMinor': 0, 'savedMinor': 0, 'leftMinor': 0, 'paidCount': 0,
      'isComplete': false, 'status': status, 'accountId': 'sbi', 'accountLabel': 'SBI ••2222', 'leftAt': null, 'paid': [],
      'pace': null, 'cycle': null, 'rhythm': null, 'suggestion': null, 'tomorrow': null, 'plans': plans, 'claims': [],
      'unmatched': unmatched, 'ignored': [], 'milestones': [], 'details': details, 'offers': offers, 'prompt': prompt,
      'summary': summary,
    };

const _names = {
  'NO_SPEND': 'No-spend days',
  'ROUND_UP': 'Round-up jar',
  'LEFTOVER_SWEEP': 'Leftover sweep',
  'MERCHANT_DETOX': 'Merchant detox',
  'RAISE_MATCH': 'Raise matching',
};

const _noSpendDetails = {
  'target': 8, 'suggestMove': true, 'currentStreak': 2, 'bestStreak': 3, 'monthCount': 7, 'totalCount': 7,
  'today': {'state': 'TODAY_CLEAR', 'spentMinor': 0}, 'averageDailyMinor': 41000, 'movedMinor': 0,
  'days': [
    {'day': '2027-05-01', 'state': 'NO_SPEND', 'spentMinor': 0},
    {'day': '2027-05-02', 'state': 'SPENT', 'spentMinor': 25000},
    {'day': '2027-05-03', 'state': 'TODAY_CLEAR', 'spentMinor': 0},
  ],
  'months': [
    {'month': '2027-05', 'count': 7, 'finishedDays': 9, 'target': 8, 'reached': false},
  ],
};

MockClient _amountServer(List<http.Request> requests, Map<String, dynamic> game) => MockClient((request) async {
      requests.add(request);
      final path = request.url.path;
      if (path.endsWith('/savings-games') && request.method == 'GET') {
        return _json({
          'kinds': [
            {'kind': 'DAY_365', 'name': '365 Challenge', 'blurb': 'A tile a day.', 'isTile': true},
            {'kind': 'WEEK_52', 'name': '52-week ladder', 'blurb': 'A tile a week.', 'isTile': true},
            for (final entry in _names.entries) {'kind': entry.key, 'name': entry.value, 'blurb': '${entry.value} blurb', 'isTile': false},
          ],
          'games': [game],
          'savingsAccounts': [
            {'id': 'sbi', 'label': 'SBI ••2222'},
          ],
          'salaryDay': 1,
          'years': [2027, 2028],
        });
      }
      if (path.endsWith('/savings-games') && request.method == 'POST') return _json(game, 201);
      if (path.endsWith('/raise-check')) return _json({'enough': false, 'detected': false, 'minPercent': 5, 'minMinor': 100000});
      if (path.endsWith('/savings-games/a1') && request.method == 'GET') return _json(game);
      if (path.endsWith('/plans') || path.endsWith('/claims')) return _json(game, 201);
      return _json(game);
    });

void amountGameTests() {
  test('reads each amount game, and the reminder each one arms', () {
    final noSpend = NoSpendDetails.fromJson(_noSpendDetails);
    expect(noSpend.monthCount, 7);
    expect(noSpend.days.first.isClear, true);
    expect(noSpend.days.last.isToday, true);
    expect(noSpend.months.single.reached, false);

    final jar = RoundUpDetails.fromJson({'stepMinor': 5000, 'inJarMinor': 2700, 'recent': [
      {'day': '2027-05-02', 'label': 'Cafe', 'amountMinor': 12300, 'roundUpMinor': 2700},
    ]});
    expect(jar.stepMinor, 5000);
    expect(jar.recent.single.roundUpMinor, 2700);

    final sweep = SweepDetails.fromJson({'bySalary': true, 'salaryDay': 15, 'budgetSet': true, 'current': {
      'key': '2027-05', 'label': '15 May – 14 Jun 2027', 'sweepOn': '2027-06-14', 'budgetMinor': 4000000, 'spentMinor': 3125050,
      'leftMinor': 874900, 'status': 'RUNNING',
    }, 'months': []});
    expect(sweep.current!.leftMinor, 874900);

    final detox = DetoxDetails.fromJson({'running': 1, 'detoxes': [
      {'id': 'd1', 'label': 'Swiggy', 'capMinor': 0, 'spentMinor': 4000, 'savedMinor': 6000, 'overCap': true, 'status': 'RUNNING'},
    ]});
    expect(detox.detoxes.single.overCap, true);

    final raise = RaiseDetails.fromJson({'oldSalaryMinor': 5000000, 'newSalaryMinor': 6000000, 'sharePercent': 50, 'shareMinor': 500000,
      'newerRaise': {'oldMinor': 5000000, 'newMinor': 7000000}});
    expect(raise.newerNewMinor, 7000000);
    expect(raiseShareMinor(5000000, 6000000, 50), 500000);
    expect(raiseShareMinor(5000000, 5333300, 50), 166600);
    expect(roundUpExample(12300, 1000), 700);
    expect(gameTotalMinor(2027, 1, kind: 'WEEK_52'), 13780000);
    expect(gameTotalMinor(2028, 1, kind: 'WEEK_52'), 13780000);

    tz_data.initializeTimeZones();
    final ist = tz.getLocation('Asia/Kolkata');
    final morning = tz.TZDateTime(ist, 2027, 5, 3, 7);
    final prompt = gameReminderFor(
      SavingsGame.fromJson(_amountGame('ROUND_UP', {}, prompt: {'on': '2027-05-08', 'title': 'Round-up jar', 'body': 'Move ₹27.'})),
      morning,
    );
    expect(prompt!.at, tz.TZDateTime(ist, 2027, 5, 8, 9));
    expect(prompt.body, 'Move ₹27.');
    // A prompt day already past has nothing to arm; a left game neither.
    expect(gameReminderFor(SavingsGame.fromJson(_amountGame('ROUND_UP', {}, prompt: {'on': '2027-05-02', 'title': 't', 'body': 'b'})), morning), null);
    expect(gameReminderFor(SavingsGame.fromJson(_amountGame('ROUND_UP', {}, status: 'LEFT', prompt: {'on': '2027-05-08', 'title': 't', 'body': 'b'})), morning), null);

    // The 52-week ladder: today's suggestion only on a week's first day.
    Map<String, dynamic> weekly(bool startsToday) => {
          ..._game(),
          'kind': 'WEEK_52', 'name': '52-week ladder', 'rhythm': 'WEEKLY', 'tiles': 52, 'unitMinor': 10000,
          'cycle': {..._game()['cycle'] as Map<String, dynamic>, 'week': {'index': 1, 'weeks': 4, 'start': '2027-05-08', 'end': '2027-05-14', 'startsToday': startsToday}},
          'suggestion': {'tiles': [30], 'amountMinor': 300000},
          'tomorrow': null,
        };
    final first = gameReminderFor(SavingsGame.fromJson(weekly(true)), morning);
    expect(first!.title, "This week's 52-week ladder: ₹3,000");
    expect(gameReminderFor(SavingsGame.fromJson(weekly(false)), morning), null);
  });

  testWidgets('the games list shows every game, and an amount game by its summary', (tester) async {
    final game = _amountGame('NO_SPEND', _noSpendDetails, summary: '7 of 8 no-spend days this month · streak 2');
    await http.runWithClient(() async {
      await _phone(tester, const SavingsGamesScreen());
    }, () => _amountServer([], game));
    expect(find.text('52-week ladder'), findsOneWidget);
    expect(find.text('7 of 8 no-spend days this month · streak 2'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Raise matching'), 300, scrollable: find.byType(Scrollable).first);
    expect(find.text('Raise matching blurb'), findsOneWidget);
    // Every game not joined offers Start: the 365, the ladder, and four amount games.
    expect(find.text('Start', skipOffstage: false), findsNWidgets(6));
  });

  testWidgets('starting the round-up jar sends the step chosen', (tester) async {
    final requests = <http.Request>[];
    final game = _amountGame('NO_SPEND', _noSpendDetails);
    await http.runWithClient(() async {
      await _phone(tester, const SavingsGamesScreen());
      final start = find.text('Start', skipOffstage: false).at(2);
      await tester.ensureVisible(start);
      await tester.pumpAndSettle();
      await tester.tap(start);
      await tester.pumpAndSettle();
      expect(find.text('Start Round-up jar'), findsOneWidget);
      await tester.tap(find.text('₹50'));
      await tester.pumpAndSettle();
      expect(find.textContaining('rounds up by ₹27'), findsOneWidget);
      await tester.tap(find.text('Start the game'));
      await tester.pumpAndSettle();
    }, () => _amountServer(requests, game));
    final post = requests.firstWhere((r) => r.method == 'POST' && r.url.path.endsWith('/savings-games'));
    expect(jsonDecode(post.body), {'kind': 'ROUND_UP', 'accountId': 'sbi', 'roundToMinor': 5000});
  });

  testWidgets('raise matching asks for the figures when no raise shows, and previews the share', (tester) async {
    final requests = <http.Request>[];
    await http.runWithClient(() async {
      await _phone(tester, const StartAmountGameScreen(
        kind: SavingsGameKind(kind: 'RAISE_MATCH', name: 'Raise matching', isTile: false),
        accounts: [SavingsAccountChoice(id: 'sbi', label: 'SBI ••2222')],
      ));
      await tester.enterText(find.byKey(const ValueKey('raise-old')), '50000');
      await tester.enterText(find.byKey(const ValueKey('raise-new')), '60000');
      await tester.pumpAndSettle();
      expect((tester.widget(find.byKey(const ValueKey('raise-share'))) as Text).data, '₹5,000');
      await tester.scrollUntilVisible(find.text('Start the game'), 300, scrollable: find.byType(Scrollable).first);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Start the game'));
      await tester.pumpAndSettle();
    }, () => _amountServer(requests, _amountGame('RAISE_MATCH', {})));
    final post = requests.firstWhere((r) => r.method == 'POST');
    expect(jsonDecode(post.body), {
      'kind': 'RAISE_MATCH', 'accountId': 'sbi', 'sharePercent': 50, 'oldSalaryMinor': 5000000, 'newSalaryMinor': 6000000,
    });
  });

  testWidgets('an amount game plans an offer and counts a transfer as it is', (tester) async {
    final requests = <http.Request>[];
    final game = _amountGame(
      'NO_SPEND',
      _noSpendDetails,
      offers: [
        {'key': 'nospend:2027-05-02', 'label': 'No spending yesterday, 2 May', 'amountMinor': 41000},
      ],
      plans: [
        {'id': 'p1', 'tiles': [], 'totalMinor': 41000, 'key': 'nospend:2027-05-01', 'label': 'No spending yesterday, 1 May'},
      ],
      unmatched: [
        {'transactionId': 't9', 'amountMinor': 50000, 'on': '2027-05-03', 'label': 'From HDFC ••1111', 'beforeStart': false, 'split': null, 'problem': null},
      ],
    );
    await http.runWithClient(() async {
      await _phone(tester, const AmountGameScreen(gameId: 'a1'));
      expect(find.byKey(const ValueKey('nospend-month')), findsOneWidget);
      expect(find.bySemanticsLabel('Day 1, no-spend day'), findsOneWidget);
      expect(find.bySemanticsLabel('Day 2, spent ₹250'), findsOneWidget);
      await tester.scrollUntilVisible(find.text('Plan it'), 300, scrollable: find.byType(Scrollable).first);
      await tester.ensureVisible(find.text('Plan it'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Plan it'));
      await tester.pumpAndSettle();
      final plan = requests.lastWhere((r) => r.url.path.endsWith('/plans'));
      expect(jsonDecode(plan.body), {'key': 'nospend:2027-05-02'});
      // The "Planned" snack bar would cover the buttons below.
      ScaffoldMessenger.of(tester.element(find.byType(AmountGameScreen))).removeCurrentSnackBar();
      await tester.pumpAndSettle();

      await tester.scrollUntilVisible(find.text('Count as it is'), 300, scrollable: find.byType(Scrollable).first);
      await tester.ensureVisible(find.text('Count as it is'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Count as it is'));
      await tester.pumpAndSettle();
      final claim = requests.lastWhere((r) => r.url.path.endsWith('/claims'));
      expect(jsonDecode(claim.body), {'transactionId': 't9'});
      expect(find.text('Count for No spending yesterday, 1 May'), findsOneWidget);
    }, () => _amountServer(requests, game));
  });
}
