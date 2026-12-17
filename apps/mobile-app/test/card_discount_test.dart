import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:spendlog/models/models.dart';
import 'package:spendlog/theme.dart';
import 'package:spendlog/widgets/edit_transaction_sheet.dart';

// CRED took 13,475.83 from the bank and the card got 13,488.83: the payment
// is marked against that card, with the thirteen rupees as its discount.

const _federal = {'id': '64a000000000000000000001', 'bankName': 'Federal Bank', 'last4': '5130', 'accountType': 'BANK', 'isActive': true};
const _icici = {'id': '64a000000000000000000002', 'bankName': 'ICICI Bank', 'last4': '2009', 'accountType': 'CARD', 'isActive': true};
const _hdfc = {'id': '64a000000000000000000003', 'bankName': 'HDFC Bank', 'last4': '1377', 'accountType': 'CARD', 'isActive': true};

const _credits = {
  'credits': [
    {
      'transactionId': '650000000000000000000009', 'cardId': '64a000000000000000000002', 'cardName': 'ICICI Bank ••2009',
      'occurredAt': '2026-12-16T08:32:37.000Z', 'amountMinor': 1348883, 'discountMinor': 1300,
    },
    {
      'transactionId': '650000000000000000000010', 'cardId': '64a000000000000000000003', 'cardName': 'HDFC Bank ••1377',
      'occurredAt': '2026-12-16T08:40:00.000Z', 'amountMinor': 1350000, 'discountMinor': 2417,
    },
  ],
};

Transaction _cred({String? card, int? discount}) => Transaction.fromJson({
      'id': '650000000000000000000001',
      'amountMinor': 1347583,
      'type': 'DEBIT',
      'merchant': 'CRED Club',
      'source': 'SMS',
      'isTransfer': card == null,
      'cardPaymentFor': card,
      'cardDiscountMinor': discount,
      'account': _federal,
      'occurredAt': '2026-12-16T08:17:00.000Z',
    });

Future<List<http.Request>> _edit(WidgetTester tester, Transaction transaction, Future<void> Function() act) async {
  final requests = <http.Request>[];
  tester.view.physicalSize = const Size(1440, 3600);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await http.runWithClient(() async {
    await tester.pumpWidget(MaterialApp(
      theme: buildTheme(Brightness.light),
      home: Scaffold(
        body: Builder(
          builder: (context) => TextButton(
            onPressed: () => showEditTransactionSheet(
              context,
              transaction: transaction,
              categories: const [],
              accounts: [for (final json in [_federal, _icici, _hdfc]) Account.fromJson(json)],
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
        if (request.method == 'PATCH') return http.Response('{}', 200);
        if (path.endsWith('/card-credits')) return http.Response(jsonEncode(_credits), 200, headers: {'content-type': 'application/json; charset=utf-8'});
        if (path.endsWith('/contacts')) return http.Response('{"contacts": []}', 200);
        if (path.endsWith('/deposits')) return http.Response('{"deposits": []}', 200);
        return http.Response('[]', 200);
      }));
  return requests;
}

Map<String, dynamic> _saved(List<http.Request> requests) =>
    jsonDecode(requests.where((r) => r.method == 'PATCH').first.body) as Map<String, dynamic>;

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets('a payment picked from the cards fills in the card and the discount', (tester) async {
    final requests = await _edit(tester, _cred(), () async {
      await tester.ensureVisible(find.text('Card bill'));
      await tester.tap(find.text('Card bill'));
      await tester.pumpAndSettle();
      expect(find.text('Which card got it?'), findsOneWidget);
      expect(find.textContaining('₹13.00 discount'), findsOneWidget);

      await tester.ensureVisible(find.byKey(const ValueKey('card-credit-650000000000000000000009')));
      await tester.tap(find.byKey(const ValueKey('card-credit-650000000000000000000009')));
      await tester.pumpAndSettle();
      expect(tester.widget<TextField>(find.byKey(const ValueKey('card-discount'))).controller!.text, '13.00');
      expect(find.textContaining('The card got ₹13,488.83'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    final body = _saved(requests);
    expect(body['cardPaymentFor'], _icici['id']);
    expect(body['cardDiscountMinor'], 1300);
  });

  testWidgets('opens with the discount it has, which can be taken off', (tester) async {
    final requests = await _edit(tester, _cred(card: _icici['id'] as String, discount: 1300), () async {
      final field = find.byKey(const ValueKey('card-discount'));
      expect(tester.widget<TextField>(field).controller!.text, '13.00');
      await tester.ensureVisible(field);
      await tester.enterText(field, '');
      await tester.pumpAndSettle();
    });
    expect(_saved(requests)['cardDiscountMinor'], 0);
  });

  testWidgets('says nothing about a discount on any other kind', (tester) async {
    final requests = await _edit(tester, _cred(), () async {});
    expect(_saved(requests).containsKey('cardDiscountMinor'), isFalse);
  });
}
