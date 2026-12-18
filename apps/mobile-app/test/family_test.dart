import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:spendlog/models/models.dart';
import 'package:spendlog/screens/family_screen.dart';
import 'package:spendlog/theme.dart';
import 'package:spendlog/widgets/edit_transaction_sheet.dart';

const _mother = {'id': '64f000000000000000000001', 'name': 'Rashmita', 'relation': 'Mother', 'amountMinor': 1060000, 'count': 2};
const _brother = {'id': '64f000000000000000000002', 'name': 'Puku', 'relation': 'Brother', 'amountMinor': 94200, 'count': 1};
const _spend = {
  'month': {'key': '2026-12', 'from': '2026-12-15', 'to': '2027-01-14'},
  'totalMinor': 1154200,
  'members': [_mother, _brother],
};
const _bank = {'id': '64a000000000000000000001', 'bankName': 'Federal Bank', 'last4': '5130', 'accountType': 'BANK', 'isActive': true};
const _food = {'id': '64c000000000000000000001', 'name': 'Food & Dining', 'type': 'DEBIT'};
const _groceries = {'id': '64c000000000000000000002', 'name': 'Groceries', 'type': 'DEBIT'};
const _home = {'id': '64c000000000000000000003', 'name': 'Home expenses', 'type': 'DEBIT'};

http.Response _json(Object body) =>
    http.Response(jsonEncode(body), 200, headers: {'content-type': 'application/json; charset=utf-8'});

Future<void> _phone(WidgetTester tester) async {
  tester.view.physicalSize = const Size(1440, 3600);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
}

Future<List<http.Request>> _edit(
  WidgetTester tester,
  Map<String, dynamic> row,
  Future<void> Function() act, {
  Map<String, dynamic>? suggestion,
  List<Map<String, dynamic>> holdings = const [],
}) async {
  final requests = <http.Request>[];
  await _phone(tester);
  await http.runWithClient(() async {
    await tester.pumpWidget(MaterialApp(
      theme: buildTheme(Brightness.light),
      home: Scaffold(
        body: Builder(
          builder: (context) => TextButton(
            onPressed: () => showEditTransactionSheet(
              context,
              transaction: Transaction.fromJson(row),
              categories: [for (final json in [_food, _groceries, _home]) Category.fromJson(json)],
              accounts: [Account.fromJson(_bank)],
            ),
            child: const Text('Open'),
          ),
        ),
      ),
    ));
    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();
    await act();
    await tester.ensureVisible(find.text('Save'));
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
  }, () => MockClient((request) async {
        requests.add(request);
        final path = request.url.path;
        if (request.method == 'PATCH') return _json({});
        if (path.endsWith('/family-members')) return _json(_spend);
        if (path.endsWith('/suggest')) return _json(suggestion ?? {'because': null});
        if (path.endsWith('/categories-for')) return _json({'categories': [{'categoryId': _groceries['id'], 'count': 4}]});
        if (path.endsWith('/contacts')) return _json({'contacts': []});
        if (path.endsWith('/deposits')) return _json({'deposits': []});
        if (path.endsWith('/metals/holdings')) return _json(holdings);
        return _json([]);
      }));
  return requests;
}

Map<String, dynamic> _saved(List<http.Request> requests) =>
    jsonDecode(requests.where((r) => r.method == 'PATCH').first.body) as Map<String, dynamic>;

Map<String, dynamic> _payment({String merchant = 'Big Bazaar', List<Map<String, dynamic>> forFamily = const []}) => {
      'id': '650000000000000000000001',
      'amountMinor': 90000,
      'type': 'DEBIT',
      'merchant': merchant,
      'source': 'SMS',
      'account': _bank,
      'forFamily': forFamily,
      'occurredAt': '2026-12-17T08:00:00.000Z',
    };

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test('reads members, parts and a suggestion', () {
    final spend = FamilySpend.maybe(_spend)!;
    expect(spend.members.map((m) => m.label), ['Rashmita · Mother', 'Puku · Brother']);
    expect(Transaction.fromJson(_payment(forFamily: [{'memberId': 'm', 'amountMinor': 500}])).forFamily.single.amountMinor, 500);
    expect(RepeatSuggestion.maybe({'because': null}), isNull);
    expect(RepeatSuggestion.maybe({'because': 'upi', 'categoryId': 'c'})!.reason, 'Same UPI as before');
  });

  testWidgets('the Family screen shows what went on each member this month', (tester) async {
    await _phone(tester);
    await http.runWithClient(() async {
      await tester.pumpWidget(MaterialApp(theme: buildTheme(Brightness.light), home: const FamilyScreen()));
      await tester.pumpAndSettle();
    }, () => MockClient((_) async => _json(_spend)));
    expect(find.text('December 2026'), findsOneWidget);
    expect(find.text('₹11,542.00'), findsOneWidget);
    expect(find.text('Rashmita'), findsOneWidget);
    expect(find.text('Mother · 2 payments'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('a payment is split between family members, equally unless typed', (tester) async {
    final requests = await _edit(tester, _payment(), () async {
      await tester.ensureVisible(find.byKey(const ValueKey('for-family')));
      await tester.tap(find.byKey(const ValueKey('for-family')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(ValueKey('family-pick-${_mother['id']}')));
      await tester.tap(find.byKey(ValueKey('family-pick-${_brother['id']}')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(ValueKey('family-amount-${_mother['id']}')), '600');
      await tester.pumpAndSettle();
      expect(tester.widget<TextField>(find.byKey(ValueKey('family-amount-${_brother['id']}'))).controller!.text, '300');
      await tester.tap(find.byKey(const ValueKey('family-done')));
      await tester.pumpAndSettle();
      expect(find.text('For Rashmita ₹600.00, Puku ₹300.00'), findsOneWidget);
    });
    expect(_saved(requests)['forFamily'], [
      {'memberId': _mother['id'], 'amountMinor': 60000},
      {'memberId': _brother['id'], 'amountMinor': 30000},
    ]);
  });

  testWidgets('a repeat payment offers what it was last time, and only takes it when asked', (tester) async {
    final requests = await _edit(
      tester,
      _payment(merchant: 'paytmqr6g6fjc@ptys'),
      () async {
        expect(find.byKey(const ValueKey('repeat-suggestion')), findsOneWidget);
        expect(find.text('Same UPI as before'), findsOneWidget);
        expect(find.text('Morning tea · Home expenses · for Rashmita'), findsOneWidget);
        await tester.tap(find.byKey(const ValueKey('use-suggestion')));
        await tester.pumpAndSettle();
        expect(find.byKey(const ValueKey('repeat-suggestion')), findsNothing);
      },
      suggestion: {
        'because': 'upi',
        'merchant': 'Morning tea',
        'categoryId': _home['id'],
        'forFamily': [{'memberId': _mother['id'], 'amountMinor': 90000}],
      },
    );
    final body = _saved(requests);
    expect(body['merchant'], 'Morning tea');
    expect(body['categoryId'], _home['id']);
    expect(body['forFamily'], [{'memberId': _mother['id'], 'amountMinor': 90000}]);
  });

  testWidgets("a payment like a gold SIP's instalment is offered as that month's gold buy", (tester) async {
    final requests = await _edit(
      tester,
      _payment(merchant: 'titancompany'),
      () async {
        expect(find.text('Due on your gold SIP'), findsOneWidget);
        expect(find.text('Tanishq Gold Emi · into Tanishq Gold EMI'), findsOneWidget);
        await tester.tap(find.byKey(const ValueKey('use-suggestion')));
        await tester.pumpAndSettle();
      },
      suggestion: {
        'because': 'metal_sip',
        'merchant': 'Tanishq Gold Emi',
        'categoryId': null,
        'forFamily': [],
        'metalBuys': [{'holdingId': 'h1', 'amountMinor': 90000}],
      },
      holdings: [
        {'id': 'h1', 'name': 'Tanishq Gold EMI', 'purity': '22K', 'kind': 'JEWELLERY', 'isActive': true, 'grams': 3.65},
      ],
    );
    final body = _saved(requests);
    expect(body['merchant'], 'Tanishq Gold Emi');
    expect(body['metalBuys'], [{'holdingId': 'h1', 'amountMinor': 90000, 'grams': null}]);
  });

  testWidgets('typing the merchant offers the categories it was filed under, then names that match', (tester) async {
    final requests = await _edit(tester, _payment(merchant: ''), () async {
      expect(find.byKey(const ValueKey('category-matches')), findsNothing);
      await tester.enterText(find.byKey(const ValueKey('merchant-field')), 'Maa Tarini home');
      await tester.pump(const Duration(milliseconds: 300));
      await tester.pumpAndSettle();
      expect(find.byKey(ValueKey('category-match-${_groceries['id']}')), findsOneWidget, reason: 'filed there before');
      expect(find.byKey(ValueKey('category-match-${_home['id']}')), findsOneWidget, reason: 'its name has "home"');
      await tester.tap(find.byKey(ValueKey('category-match-${_groceries['id']}')));
      await tester.pumpAndSettle();
    });
    expect(_saved(requests)['categoryId'], _groceries['id']);
  });
}
