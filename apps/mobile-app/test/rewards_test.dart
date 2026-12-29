import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:spendlog/models/reward_models.dart';
import 'package:spendlog/screens/rewards_screen.dart';
import 'package:spendlog/screens/sorter_screen.dart';
import 'package:spendlog/services/rewards_service.dart';
import 'package:spendlog/theme.dart';
import 'package:spendlog/widgets/rewards/play_header.dart';
import 'package:spendlog/widgets/rewards/reward_widgets.dart';

/// Coins, the streak, quests and the sorter: what the server sends is what
/// the screens say, and a tap does the one thing it promises.
Map<String, dynamic> _rewards({int coins = 1240, bool checkedIn = false, int streak = 12, int freezes = 1, List<Object> league = const []}) => {
      'coins': coins,
      'lifetime': coins + 200,
      'level': {'number': 7, 'name': 'Saver', 'floor': 1000, 'next': 1500, 'toNext': 60, 'progress': 0.88},
      'streak': {
        'days': streak,
        'best': 14,
        'checkedInToday': checkedIn,
        'freezes': freezes,
        'atRisk': !checkedIn && streak > 0,
        'week': [
          for (final (label, state) in [('M', 'done'), ('T', 'frozen'), ('W', checkedIn ? 'done' : 'today'), ('T', 'ahead'), ('F', 'ahead'), ('S', 'ahead'), ('S', 'ahead')])
            {'day': '2026-12-30', 'label': label, 'state': state},
        ],
      },
      'quests': [
        {'id': 'checkin', 'title': 'Check in today', 'note': 'Open the app once. That is it.', 'coins': 10, 'done': checkedIn},
        {'id': 'sort', 'title': "Name yesterday's spends", 'note': '4 to go', 'coins': 30, 'done': false},
        {'id': 'save', 'title': 'Put something into savings', 'note': 'Join a savings game first', 'coins': 20, 'done': false},
      ],
      'today': {'earned': checkedIn ? 10 : 0},
      'week': {'earned': 270},
      'league': league,
      'badges': [
        {'id': 'week', 'name': 'First week', 'how': 'A 7-day streak', 'earned': true},
        {'id': 'month', 'name': 'One month', 'how': 'A 30-day streak', 'earned': false},
      ],
      'freezeCost': 200,
      'maxFreezes': 2,
      'recent': [
        {'label': 'Named a payment', 'coins': 5, 'day': '2026-12-29'},
      ],
    };

http.Response _json(Object body, [int status = 200]) =>
    http.Response(jsonEncode(body), status, headers: {'content-type': 'application/json; charset=utf-8'});

Future<void> _pump(WidgetTester tester, Widget home) async {
  tester.view.physicalSize = const Size(1080, 4200);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(theme: buildTheme(Brightness.light), home: home));
  // A reply takes a few turns to arrive, and nothing is animating meanwhile to keep the tester pumping.
  for (var i = 0; i < 5; i++) {
    await tester.pump(const Duration(milliseconds: 20));
  }
  await tester.pumpAndSettle();
}

void main() {
  // Before anything loads: the first request reads the stored sign-in.
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test('reads what the server sends, and survives what it leaves out', () {
    final full = Rewards.fromJson(_rewards(league: [
      {'name': 'Anu', 'coins': 120, 'me': false},
    ]));
    expect(full.coins, 1240);
    expect(full.level.name, 'Saver');
    expect(full.streak.week.length, 7);
    expect(full.quests.map((q) => q.id), ['checkin', 'sort', 'save']);
    expect(full.league.single.name, 'Anu');
    expect(full.canBuyFreeze, isTrue);

    final empty = Rewards.fromJson({});
    expect(empty.coins, 0);
    expect(empty.level.number, 1);
    expect(empty.streak.days, 0);
    expect(empty.quests, isEmpty);
    expect(empty.freezeCost, 200);
    expect(empty.canBuyFreeze, isFalse);
  });

  test('coins are grouped in threes', () {
    expect(coinsText(0), '0');
    expect(coinsText(1240), '1,240');
    expect(coinsText(-200), '−200');
    expect(coinsText(1234567), '1,234,567');
  });

  testWidgets('the streak card checks in once and then stops asking', (tester) async {
    var checkIns = 0;
    await http.runWithClient(() async {
      // Not awaited: inside a widget test the reply only arrives once the tester pumps.
      RewardsService.instance.load();
      await _pump(tester, const Scaffold(body: SingleChildScrollView(padding: EdgeInsets.all(16), child: StreakCard())));
      expect(find.text('12-day streak'), findsOneWidget);
      expect(find.text('Check in today to keep it going.'), findsOneWidget);
      expect(find.text('1 freeze'), findsOneWidget);

      await tester.tap(find.text('Check in for today · +10 coins'));
      await tester.pumpAndSettle();
      expect(checkIns, 1);
      expect(find.text('13-day streak'), findsOneWidget);
      expect(find.text('Checked in. Come back tomorrow.'), findsOneWidget);
      expect(find.text('Check in for today · +10 coins'), findsNothing);
      expect(find.text('+10 coins · day 13 is yours'), findsOneWidget);
      expect(tester.takeException(), isNull);
    }, () => MockClient((request) async {
          if (request.url.path.endsWith('/rewards/check-in')) {
            checkIns += 1;
            return _json({'earned': 10, 'rewards': _rewards(coins: 1250, checkedIn: true, streak: 13)});
          }
          return _json(_rewards());
        }));
  });

  testWidgets('Play shows the level, the quests and the league when there is one', (tester) async {
    await http.runWithClient(() async {
      // Not awaited: inside a widget test the reply only arrives once the tester pumps.
      RewardsService.instance.load();
      await _pump(tester, const Scaffold(body: SingleChildScrollView(padding: EdgeInsets.all(16), child: PlayHeader())));
      expect(find.text('Level 7 · Saver'), findsOneWidget);
      expect(find.text('1,240 coins'), findsOneWidget);
      expect(find.text('60 coins to Level 8'), findsOneWidget);
      expect(find.text("Today's quests"), findsOneWidget);
      expect(find.text('2 to go'), findsOneWidget);
      expect(find.text('Family league'), findsOneWidget);
      expect(find.text('Anu'), findsOneWidget);
      expect(tester.takeException(), isNull);
    }, () => MockClient((request) async => _json(_rewards(checkedIn: true, league: [
              {'name': 'You', 'coins': 270, 'me': true},
              {'name': 'Anu', 'coins': 120, 'me': false},
            ]))));
  });

  testWidgets('with nobody else in the family there is no league', (tester) async {
    await http.runWithClient(() async {
      // Not awaited: inside a widget test the reply only arrives once the tester pumps.
      RewardsService.instance.load();
      await _pump(tester, const Scaffold(body: SingleChildScrollView(padding: EdgeInsets.all(16), child: PlayHeader())));
      expect(find.text('Family league'), findsNothing);
    }, () => MockClient((request) async => _json(_rewards())));
  });

  testWidgets('Rewards sells a freeze and says when it cannot', (tester) async {
    var bought = 0;
    await http.runWithClient(() async {
      await _pump(tester, const RewardsScreen());
      expect(find.text('Streak freeze'), findsOneWidget);
      expect(find.text('1 in hand'), findsOneWidget);
      expect(find.text('First week'), findsOneWidget);
      expect(find.text('Earned'), findsOneWidget);

      await tester.tap(find.text('Buy a freeze · 200 coins'));
      await tester.pumpAndSettle();
      expect(bought, 1);
      expect(find.text('2 in hand'), findsOneWidget);
      expect(find.text('You hold the most you can'), findsOneWidget);
      expect(find.text('Freeze bought. It covers the next day you miss.'), findsOneWidget);
      expect(tester.takeException(), isNull);
    }, () => MockClient((request) async {
          if (request.url.path.endsWith('/rewards/freeze')) {
            bought += 1;
            return _json(_rewards(coins: 1040, freezes: 2));
          }
          return _json(_rewards());
        }));
  });

  testWidgets('the sorter names one payment per tap and says what was earned', (tester) async {
    final patched = <String>[];
    var coins = 100;
    await http.runWithClient(() async {
      // Not awaited: inside a widget test the reply only arrives once the tester pumps.
      RewardsService.instance.load();
      await _pump(tester, const SorterScreen());
      expect(find.text('Payment 1 of 2'), findsOneWidget);
      expect(find.text('BLINKIT'), findsOneWidget);
      // The guess for this shop comes first, under its own heading.
      expect(find.text('Like last time'), findsOneWidget);

      await tester.tap(find.text('Groceries'));
      await tester.pumpAndSettle();
      expect(patched, ['t1:c2']);
      expect(find.text('Payment 2 of 2'), findsOneWidget);
      expect(find.text('Decathlon'), findsOneWidget);

      await tester.tap(find.text('Skip this one'));
      await tester.pumpAndSettle();
      expect(find.text('All sorted'), findsOneWidget);
      expect(find.text('You named 1 payment and earned 5 coins.'), findsOneWidget);
      expect(tester.takeException(), isNull);
    }, () => MockClient((request) async {
          final path = request.url.path;
          Map<String, Object?> payment(String id, String merchant) => {
                'id': id,
                'amountMinor': 17100,
                'currency': 'INR',
                'type': 'DEBIT',
                'merchant': merchant,
                'source': 'SMS',
                'occurredAt': '2026-12-29T05:35:00.000Z',
              };
          if (request.method == 'PATCH') {
            patched.add('${path.split('/').last}:${(jsonDecode(request.body) as Map)['categoryId']}');
            coins += 5;
            return _json(payment('t1', 'BLINKIT'));
          }
          if (path.endsWith('/transactions/by-day')) {
            return _json({
              'days': [
                {
                  'date': '2026-12-29',
                  'transactions': [payment('t1', 'BLINKIT'), payment('t2', 'Decathlon')],
                },
              ],
              'hasMore': false,
            });
          }
          if (path.endsWith('/categories')) {
            return _json([
              {'id': 'c1', 'name': 'Food', 'direction': 'OUT'},
              {'id': 'c2', 'name': 'Groceries', 'direction': 'OUT'},
              {'id': 'c3', 'name': 'Income', 'direction': 'IN'},
            ]);
          }
          if (path.endsWith('/transactions/categories-for')) {
            return _json({
              'categories': request.url.queryParameters['q'] == 'BLINKIT'
                  ? [
                      // As the server sends it: the category's id and how often it was used.
                      {'categoryId': 'c2', 'count': 3},
                    ]
                  : [],
            });
          }
          return _json(_rewards(coins: coins));
        }));
  });
}
