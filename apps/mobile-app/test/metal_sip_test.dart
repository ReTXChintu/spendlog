import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:spendlog/models/metal_models.dart';
import 'package:spendlog/screens/investments/metal_holding_screen.dart';
import 'package:spendlog/screens/investments/mine_tab.dart';
import 'package:spendlog/theme.dart';

import 'investments_test.dart' show overviewJson;

/// A ₹1,000 gold SIP on the 5th since November, 0.0689 g a month.
const _sip = {
  'amountMinor': 100000,
  'dayOfMonth': 5,
  'startOn': '2026-11-05',
  'endOn': null,
  'active': true,
  'steps': [
    {'fromOn': '2026-11-05', 'amountMinor': 100000, 'dayOfMonth': null},
  ],
  'skips': [],
  'pauses': [],
  'currentAmountMinor': 100000,
  'currentDayOfMonth': 5,
};

final Map<String, dynamic> _detail = {
  'id': 'h1',
  'name': 'Gold SIP',
  'purity': '24K',
  'kind': 'DIGITAL',
  'payee': 'SafeGold',
  'isActive': true,
  'grams': 0.1378,
  'openingGrams': 0,
  'openingOn': '2026-10-01',
  'openingInvestedMinor': null,
  'investedMinor': 200000,
  'valueMinor': 194150,
  'gainMinor': -5850,
  'purchases': 2,
  'boughtThisMonthGrams': 0.0689,
  'sip': _sip,
  'commitmentId': null,
  'monthlySipMinor': 100000,
  'sipRunning': true,
  'sipPaused': false,
  'entries': [
    {'kind': 'SIP_SCHEDULED', 'on': '2026-12-05', 'amountMinor': 100000, 'grams': 0.0689, 'rateMinor': 1451177, 'counted': true, 'month': '2026-12'},
    {
      'kind': 'PURCHASE', 'on': '2026-11-06', 'amountMinor': 100000, 'grams': 0.0689, 'rateMinor': 1451177, 'counted': true,
      'via': 'link', 'merchant': 'SAFEGOLD', 'transactionId': 't1', 'month': '2026-11',
    },
  ],
  'sipPlan': [
    {
      'month': '2026-11', 'due': '2026-11-05', 'plannedMinor': 100000, 'status': 'invested', 'linkedTransactionId': 't1',
      'actualMinor': 100000, 'units': 0.0689, 'nav': 14511.77, 'navDay': '2026-11-06',
    },
    {
      'month': '2026-12', 'due': '2026-12-05', 'plannedMinor': 100000, 'status': 'invested', 'actualMinor': 100000,
      'units': 0.0689, 'nav': 14511.77, 'navDay': '2026-12-05',
    },
    {'month': '2027-01', 'due': '2027-01-05', 'plannedMinor': 100000, 'status': 'upcoming'},
  ],
};

Future<void> _phone(WidgetTester tester, Widget home) async {
  tester.view.physicalSize = const Size(1080, 4200);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(theme: buildTheme(Brightness.light), home: home));
  await tester.pumpAndSettle();
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test('reads a holding with its SIP, history and month plan', () {
    final detail = MetalHoldingDetail.fromJson(_detail);
    expect(detail.holding.sip!.currentAmountMinor, 100000);
    expect(detail.holding.monthlySipMinor, 100000);
    expect(detail.entries.map((e) => e.kind), ['SIP_SCHEDULED', 'PURCHASE']);
    expect(detail.sipPlan.length, 3);
    expect(describeMetalMonth(detail.sipPlan.first), 'Bought · 0.0689 g at ₹14,512/g');
    expect(describeMetalMonth(detail.sipPlan.last), 'Upcoming · due 5 Jan');
  });

  testWidgets('adds gold with a SIP in one go', (tester) async {
    final requests = <http.Request>[];
    final key = GlobalKey<MineTabState>();
    await http.runWithClient(() async {
      await _phone(tester, Scaffold(body: MineTab(key: key, onOpenSection: (_) {})));
      key.currentState!.addHolding();
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const ValueKey('holding-name')), 'Gold SIP');
      await tester.enterText(find.byKey(const ValueKey('holding-grams')), '0');
      await tester.ensureVisible(find.text('I run a SIP into it'));
      await tester.tap(find.text('I run a SIP into it'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const ValueKey('sip-amount')), '1000');
      await tester.enterText(find.byKey(const ValueKey('sip-day')), '5');
      await tester.ensureVisible(find.text('Add'));
      await tester.tap(find.text('Add'));
      await tester.pumpAndSettle();
    }, () => MockClient((request) async {
          requests.add(request);
          return http.Response(jsonEncode(request.method == 'POST' ? {} : overviewJson), 200);
        }));

    final body = jsonDecode(requests.where((r) => r.method == 'POST').single.body) as Map<String, dynamic>;
    expect(body['name'], 'Gold SIP');
    final sip = body['sip'] as Map<String, dynamic>;
    expect((sip['amountMinor'], sip['dayOfMonth']), (100000, 5));
    expect(sip['startOn'], isNotNull);
  });

  testWidgets("the holding's page shows its SIP in grams, and a month tapped is skipped", (tester) async {
    final requests = <http.Request>[];
    await http.runWithClient(() async {
      await _phone(tester, const MetalHoldingScreen(holdingId: 'h1'));
      expect(find.text('0.1378 g'), findsOneWidget);
      expect(find.text('₹1,000/month'), findsOneWidget);
      expect(find.text('SIP history'), findsOneWidget);
      expect(find.text('Bought · 0.0689 g at ₹14,512/g'), findsNWidgets(2));
      expect(tester.takeException(), isNull);

      await tester.tap(find.byKey(const ValueKey('plan-month-2026-12')));
      await tester.pumpAndSettle();

      await tester.scrollUntilVisible(find.text('SAFEGOLD'), 300, scrollable: find.byType(Scrollable).first);
      expect(find.text('SIP instalment (scheduled)'), findsOneWidget);
    }, () => MockClient((request) async {
          requests.add(request);
          return http.Response(jsonEncode(_detail), 200);
        }));

    final skip = requests.where((r) => r.method == 'POST').single;
    expect(skip.url.path, endsWith('/metals/holdings/h1/sip/skip'));
    expect(jsonDecode(skip.body), {'month': '2026-12'});
  });

  testWidgets('a holding with no SIP offers to add one, and saves it', (tester) async {
    final requests = <http.Request>[];
    final bare = {..._detail, 'sip': null, 'sipPlan': <dynamic>[], 'monthlySipMinor': 0, 'sipRunning': false};
    await http.runWithClient(() async {
      await _phone(tester, const MetalHoldingScreen(holdingId: 'h1'));
      expect(find.text('None set'), findsOneWidget);
      expect(find.text('SIP history'), findsNothing);
      await tester.tap(find.text('Add').first);
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const ValueKey('sip-amount')), '2000');
      await tester.enterText(find.byKey(const ValueKey('sip-day')), '10');
      await tester.tap(find.text('Save'));
      await tester.pumpAndSettle();
    }, () => MockClient((request) async {
          requests.add(request);
          return http.Response(jsonEncode(request.method == 'PATCH' ? _detail : bare), 200);
        }));

    final patch = requests.where((r) => r.method == 'PATCH').single;
    expect(patch.url.path, endsWith('/metals/holdings/h1'));
    expect(patch.url.queryParameters['detail'], '1');
    final sip = (jsonDecode(patch.body) as Map<String, dynamic>)['sip'] as Map<String, dynamic>;
    expect((sip['amountMinor'], sip['dayOfMonth']), (200000, 10));
  });
}
