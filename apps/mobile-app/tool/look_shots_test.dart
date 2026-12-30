// ignore_for_file: invalid_use_of_visible_for_testing_member
// Not part of the test suite: draws the shell in each look to PNG files under
// build/look/, so a change to the theme can be looked at without a phone.
//
//   flutter test tool/look_shots_test.dart --update-goldens
import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:spendlog/screens/accounts_screen.dart';
import 'package:spendlog/screens/home_shell.dart';
import 'package:spendlog/services/credential_store.dart';
import 'package:spendlog/services/install_info.dart';
import 'package:spendlog/models/models.dart';
import 'package:spendlog/theme.dart';
import 'package:spendlog/widgets/home/card_face.dart';
import 'package:spendlog/widgets/home/monthly_budget_card.dart';
import 'package:spendlog/widgets/look_picker.dart';
import 'package:spendlog/widgets/rewards/reward_widgets.dart';
import 'package:spendlog/services/rewards_service.dart';
import 'package:spendlog/services/deals_service.dart';

Future<void> loadFonts() async {
  Future<void> family(String name, List<String> files) async {
    final loader = FontLoader(name);
    for (final f in files) {
      final bytes = File('assets/fonts/$f').readAsBytesSync();
      loader.addFont(Future.value(ByteData.view(bytes.buffer)));
    }
    await loader.load();
  }

  await family('Plus Jakarta Sans', [
    'PlusJakartaSans-Regular.ttf',
    'PlusJakartaSans-Medium.ttf',
    'PlusJakartaSans-SemiBold.ttf',
    'PlusJakartaSans-Bold.ttf',
    'PlusJakartaSans-ExtraBold.ttf',
  ]);
  await family('Baloo 2', ['Baloo2-Bold.ttf', 'Baloo2-ExtraBold.ttf']);
  await family('Sora', ['Sora-Bold.ttf', 'Sora-ExtraBold.ttf']);
  await family('IBM Plex Mono', ['IBMPlexMono-Regular.ttf', 'IBMPlexMono-Medium.ttf']);
}

const rewardsJson = '''
{"coins": 1240, "lifetime": 1440,
 "level": {"number": 7, "name": "Saver", "floor": 1000, "next": 1500, "toNext": 60, "progress": 0.88},
 "streak": {"days": 12, "best": 14, "checkedInToday": false, "freezes": 1, "atRisk": true,
   "week": [{"day": "2026-12-28", "label": "M", "state": "done"}, {"day": "2026-12-29", "label": "T", "state": "frozen"},
            {"day": "2026-12-30", "label": "W", "state": "today"}, {"day": "2026-12-31", "label": "T", "state": "ahead"},
            {"day": "2027-01-01", "label": "F", "state": "ahead"}, {"day": "2027-01-02", "label": "S", "state": "ahead"},
            {"day": "2027-01-03", "label": "S", "state": "ahead"}]},
 "quests": [{"id": "checkin", "title": "Check in today", "note": "Open the app once. That is it.", "coins": 10, "done": false},
            {"id": "sort", "title": "Name yesterday's spends", "note": "4 to go", "coins": 30, "done": false},
            {"id": "save", "title": "Put something into savings", "note": "Counted towards your game", "coins": 20, "done": true}],
 "today": {"earned": 20}, "week": {"earned": 270},
 "league": [{"name": "Karan", "coins": 310, "me": false}, {"name": "You", "coins": 270, "me": true}, {"name": "Anu", "coins": 120, "me": false}],
 "badges": [{"id": "week", "name": "First week", "how": "A 7-day streak", "earned": true},
            {"id": "fortnight", "name": "Two weeks", "how": "A 14-day streak", "earned": true},
            {"id": "month", "name": "One month", "how": "A 30-day streak", "earned": false},
            {"id": "sorter", "name": "Sorter", "how": "Named 25 payments", "earned": false}],
 "freezeCost": 200, "maxFreezes": 2,
 "recent": [{"label": "Saved in a game", "coins": 20, "day": "2026-12-30"}, {"label": "Named a payment", "coins": 5, "day": "2026-12-29"},
            {"label": "Bought a streak freeze", "coins": -200, "day": "2026-12-27"}]}
''';

const dealsJson = '''
{"strip": [
   {"kind": "EXPIRING", "tag": "Ends in 2 days", "title": "60% off up to \u20b9120", "detail": "Code SL60 at swiggy", "ref": "p1"},
   {"kind": "FOR_YOU", "tag": "You pay Amazon often", "title": "5% back on Amazon", "detail": "With your Amazon Pay ICICI", "ref": "p2"},
   {"kind": "BENEFIT", "tag": "Card perk", "title": "2 left: Domestic lounge visits", "detail": "Regalia, this quarter", "ref": "b1"},
   {"kind": "FOUND", "tag": "Found online", "title": "\u20b9300 off on \u20b91,499 at Myntra", "detail": "On myntra.com. Check before you use it.", "ref": "f1"},
   {"kind": "CARD", "tag": "Which card today", "title": "Regalia", "detail": "47 days to pay", "ref": null}],
 "cardToday": {"accountId": "k1", "name": "Regalia", "last4": "4521", "floatDays": 47},
 "places": ["Swiggy", "Amazon", "Uber", "Croma"],
 "expiring": [], "forYou": [],
 "found": [
   {"id": "f1", "kind": "COUPON", "title": "\u20b9300 off on \u20b91,499 at Myntra", "merchant": "Myntra", "code": "MYN300", "daysLeft": 5,
    "sourceName": "myntra.com", "sourceUrl": "https://example.com/a"},
   {"id": "f2", "kind": "CARD_OFFER", "title": "10% off on Swiggy with HDFC cards", "merchant": "Swiggy", "cardName": "Regalia",
    "sourceName": "hdfcbank.com", "sourceUrl": "https://example.com/b"}],
 "benefits": [
   {"id": "b1", "accountId": "k1", "cardName": "Regalia", "kind": "COUNT", "title": "Domestic lounge visits", "period": "QUARTER",
    "allowance": 3, "needsReview": false, "used": 1, "left": 2, "value": "2 left", "detail": "1 of 3 used this quarter", "daysLeft": 1},
   {"id": "b2", "accountId": "k1", "cardName": "Regalia", "kind": "FUEL", "title": "Fuel surcharge waiver", "period": "MONTH",
    "percent": 1, "capMinor": 10000, "needsReview": true, "usedMinor": 6200, "leftMinor": 3800, "value": "\u20b962 used",
    "detail": "Up to \u20b9100 a month", "daysLeft": 1}],
 "toReview": 0, "benefitsToReview": 1, "saved": 2,
 "finder": {"available": true, "enabled": true, "lookedAt": "2026-12-30T01:32:00.000Z", "problem": null}}
''';

const perksJson = '''
[{"id": "p1", "kind": "COUPON", "title": "60% off up to \u20b9120", "merchants": ["swiggy"], "percent": 60, "maxDiscountMinor": 12000,
  "code": "SL60", "isLive": true, "daysLeft": 2, "source": "Swiggy", "expiresOn": "2027-01-01T18:29:59.000Z"},
 {"id": "p2", "kind": "CARD_OFFER", "title": "5% back on Amazon", "merchants": ["amazon"], "percent": 5, "isLive": true,
  "accountId": {"id": "k2", "bankName": "ICICI Bank", "nickname": "Amazon Pay ICICI"}}]
''';

const cardsJson = '''
[{"id": "k1", "bankName": "HDFC Bank", "nickname": "Regalia", "last4": "4521", "accountType": "CARD", "cardNetwork": "VISA"},
 {"id": "k2", "bankName": "ICICI Bank", "nickname": "Amazon Pay ICICI", "last4": "7702", "accountType": "CARD", "cardNetwork": "VISA"}]
''';

http.Client fakeServer() => MockClient((request) async {
      final path = request.url.path;
      final body = switch (path) {
        _ when path.endsWith('/auth/me') => '{"id": "u1", "email": "asha@example.com", "name": "Asha Rao"}',
        _ when path.endsWith('/rewards') => rewardsJson,
        _ when path.endsWith('/deals') => dealsJson,
        _ when path.endsWith('/perks') => perksJson,
        _ when path.endsWith('/accounts') => cardsJson,
        _ when path.endsWith('/transactions/by-day') => '{"days": [], "hasMore": false}',
        _ when path.endsWith('/budget/profile') => '{"salaryAmountMinor": 8000000, "salaryDay": 1}',
        _ when path.endsWith('/categories') ||
                path.endsWith('/accounts') ||
                path.endsWith('/perks') ||
                path.endsWith('/groups') ||
                path.endsWith('/budget/commitments') ||
                path.endsWith('/ingestion/email/status') ||
                path.endsWith('/merchant-presets') =>
          '[]',
        _ => '{}',
      };
      return http.Response(body, 200, headers: {'content-type': 'application/json; charset=utf-8'});
    });

http.Client accountsServer() => MockClient((request) async {
      final path = request.url.path;
      Object body = <Object>[];
      if (path.endsWith('/accounts/overview')) {
        body = [
          {
            'id': 'k1',
            'bankName': 'HDFC Bank',
            'nickname': 'Regalia',
            'last4': '4521',
            'accountType': 'CARD',
            'cardNetwork': 'VISA',
            'creditLimitMinor': 30000000,
            'statementDay': 12,
            'dueDay': 1,
            'hasCardDetails': true,
            'hasStatementPassword': true,
            'cycle': {
              'cycleKnown': true,
              'creditLimitMinor': 30000000,
              'outstandingMinor': 1842000,
              'usedMinor': 1842000,
              'availableMinor': 28158000,
              'availableSource': 'sms',
              'unbilledMinor': 624000,
              'billedUnpaidMinor': 1218000,
              'state': 'ok',
            },
            'month': {'spentMinor': 624000},
          },
          {'id': 'b1', 'bankName': 'HDFC Bank', 'last4': '8830', 'accountType': 'BANK', 'month': {'spentMinor': 0}},
        ];
      } else if (path.endsWith('/statements/filed')) {
        body = [
          {
            'accountId': 'k1',
            'name': 'HDFC Bank Regalia',
            'last4': '4521',
            'months': [
              {
                'month': '2026-12',
                'statements': [
                  {
                    'id': 's1',
                    'status': 'PARSED',
                    'kind': 'CARD',
                    'subject': 'HDFC Regalia statement, 13 Nov – 12 Dec',
                    'issuer': 'HDFC Bank',
                    'statementDate': '2026-12-12',
                    'lineCount': 45,
                    'counts': {'added': 2, 'matched': 42},
                    'statementSpendMinor': 1842000,
                    'knownSpendMinor': 1758000,
                  },
                ],
              },
            ],
          },
        ];
      } else if (path.endsWith('/statements/reset') || path.contains('/vault')) {
        body = <String, Object>{};
      }
      return http.Response(jsonEncode(body), 200, headers: {'content-type': 'application/json; charset=utf-8'});
    });

void main() {
  setUpAll(loadFonts);
  // The same start as test/flutter_test_config.dart gives the suite.
  setUp(() {
    FlutterSecureStorage.setMockInitialValues({});
    CredentialStore.instance = CredentialStore();
    InstallInfo.load = () async => const InstallInfo();
    RewardsService.instance.clear();
    DealsService.instance.clear();
  });

  CardFace card(String name, String bank, int limit, int used, String state, {String? color}) => CardFace.fromJson({
        'accountId': name,
        'name': name,
        'bankName': bank,
        'network': 'VISA',
        'last4': '4521',
        'color': color,
        'cycleKnown': true,
        'creditLimitMinor': limit,
        'usedMinor': used,
        'availableMinor': limit - used,
        'unbilledMinor': 624000,
        'nextDueOn': '2027-01-01',
        'daysToDue': 3,
        'state': state,
        'hasCardDetails': true,
      });

  for (final look in DsLook.values) {
    testWidgets('${look.name} cards', (tester) async {
      tester.view.physicalSize = const Size(1080, 2340);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: look.theme,
        home: Scaffold(
          body: SafeArea(
            child: ListView(
              padding: const EdgeInsets.all(16),
              children: [
                Builder(builder: (context) => Text('Cards and the look picker', style: dsDisplay(context, 22))),
                const SizedBox(height: 12),
                CardFaceView(card: card('Regalia', 'HDFC Bank', 30000000, 1842000, 'ok'), onAddDetails: () {}),
                const SizedBox(height: 12),
                CardFaceView(card: card('Cashback', 'SBI Card', 10000000, 7840000, 'close'), onAddDetails: () {}),
                const SizedBox(height: 16),
                const LookPicker(),
                const SizedBox(height: 16),
                FilledButton(onPressed: () {}, child: const Text('Save')),
              ],
            ),
          ),
        ),
      ));
      await tester.pumpAndSettle();
      await expectLater(find.byType(MaterialApp), matchesGoldenFile('../build/look/${look.name}_cards.png'));
    });
    for (final tab in ['Overview', 'Statements', 'Details']) {
      testWidgets('${look.name} accounts $tab', (tester) async {
        await http.runWithClient(() async {
          SharedPreferences.setMockInitialValues({});
          tester.view.physicalSize = const Size(1080, 3600);
          tester.view.devicePixelRatio = 3;
          addTearDown(tester.view.reset);
          await tester.pumpWidget(MaterialApp(debugShowCheckedModeBanner: false, theme: look.theme, home: const AccountsScreen()));
          await tester.pumpAndSettle();
          if (tab != 'Overview') {
            await tester.tap(find.text(tab));
            await tester.pumpAndSettle();
          }
          await expectLater(find.byType(MaterialApp), matchesGoldenFile('../build/look/${look.name}_accounts_${tab.toLowerCase()}.png'));
        }, accountsServer);
      });
    }
    testWidgets('${look.name} budget', (tester) async {
      tester.view.physicalSize = const Size(1080, 3000);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      final budget = MonthlyBudgetStatus.fromJson({
        'configured': true,
        'everSet': true,
        'month': {'key': '2026-12', 'label': '6 Dec – 5 Jan', 'isCurrent': true, 'daysInMonth': 31, 'dayOfMonth': 24, 'daysLeft': 8},
        'budgetMinor': 5500000,
        'spentMinor': 3315000,
        'leftMinor': 2185000,
        'pace': {
          'status': 'on_track',
          'safeDailyMinor': 182500,
          'daysLeft': 8,
          'runOutOn': null,
          'fixedStillDueMinor': 725000,
          'expectedSpentMinor': 4258000,
          'remainingMinor': 2185000,
        },
        'categories': [
          {'categoryId': 'c1', 'name': 'Food & Dining', 'limitMinor': 1000000, 'spentMinor': 820000},
          {'categoryId': 'c2', 'name': 'Shopping', 'limitMinor': 800000, 'spentMinor': 952000, 'isOver': true},
        ],
        'unassigned': null,
        'bucket': {'configured': true, 'balanceMinor': 6240000, 'balanceIfMonthEndedNowMinor': 7700000},
      });
      await tester.pumpWidget(MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: look.theme,
        home: Scaffold(
          body: SafeArea(
            child: ListView(
              padding: const EdgeInsets.all(16),
              children: [MonthlyBudgetCard(budget: budget, onEdit: () {})],
            ),
          ),
        ),
      ));
      await tester.pumpAndSettle();
      await expectLater(find.byType(MaterialApp), matchesGoldenFile('../build/look/${look.name}_budget.png'));
    });
    for (final tab in ['Home', 'Spends', 'Play', 'Circle', 'Deals', 'Everything', 'Rewards', 'Story']) {
      testWidgets('${look.name} $tab', (tester) async {
        await http.runWithClient(() async {
          SharedPreferences.setMockInitialValues({});
          tester.view.physicalSize = Size(1080, tab == 'Play' || tab == 'Rewards' || tab == 'Deals' ? 4800 : 2340);
          tester.view.devicePixelRatio = 3;
          addTearDown(tester.view.reset);
          await tester.pumpWidget(MaterialApp(debugShowCheckedModeBanner: false, theme: look.theme, home: const HomeShell()));
          await tester.pumpAndSettle();
          if (tab == 'Everything') {
            await tester.tap(find.byTooltip('Everything'));
            await tester.pumpAndSettle();
          } else if (tab == 'Story') {
            await tester.tap(find.text('Streak').first);
            await tester.pumpAndSettle();
          } else if (tab == 'Rewards') {
            await tester.tap(find.byType(CoinsChip));
            await tester.pumpAndSettle();
          } else if (tab != 'Home') {
            await tester.tap(find.descendant(of: find.byType(NavigationBar), matching: find.text(tab)));
            await tester.pumpAndSettle();
          }
          await expectLater(find.byType(MaterialApp), matchesGoldenFile('../build/look/${look.name}_${tab.toLowerCase()}.png'));
        }, fakeServer);
      });
    }
  }
}
