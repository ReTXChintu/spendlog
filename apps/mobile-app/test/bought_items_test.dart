import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:spendlog/models/models.dart';
import 'package:spendlog/services/receipt_files.dart';
import 'package:spendlog/theme.dart';
import 'package:spendlog/widgets/edit_transaction_sheet.dart';
import 'package:spendlog/widgets/transaction_tile.dart';

// "Paid to" is who was paid; "Paid for" is what was bought - typed, or read
// off a photo of the bill.

const _bank = {
  'id': '64a000000000000000000001',
  'bankName': 'Federal Bank',
  'last4': '5130',
  'accountType': 'BANK',
  'isActive': true
};
const _bill = {'id': '66b000000000000000000001', 'fileName': 'bill.jpg', 'mimeType': 'image/jpeg', 'size': 2048};

/// Not a real JPEG: the thumbnail shows its fallback, which is fine here.
final _photo = Uint8List.fromList([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

http.Response _json(Object body, [int status = 200]) =>
    http.Response(jsonEncode(body), status, headers: {'content-type': 'application/json; charset=utf-8'});

Map<String, dynamic> _payment(
        {List<Map<String, dynamic>> items = const [],
        List<Map<String, dynamic>> receipts = const [],
        int amountMinor = 100000}) =>
    {
      'id': '650000000000000000000001',
      'amountMinor': amountMinor,
      'type': 'DEBIT',
      'merchant': 'Reliance Smart',
      'source': 'SMS',
      'account': _bank,
      'items': items,
      'receipts': receipts,
      'occurredAt': '2026-12-17T08:00:00.000Z',
    };

/// A camera that hands over the same photo every time.
class _FakeFiles extends ReceiptFiles {
  @override
  Future<PickedReceipt?> takePhoto() async => PickedReceipt(name: 'bill.jpg', bytes: _photo, mimeType: 'image/jpeg');
}

Future<List<http.Request>> _edit(
  WidgetTester tester,
  Map<String, dynamic>? row,
  Future<void> Function() act, {
  bool save = true,
  Future<http.Response?> Function(http.Request request)? answer,
}) async {
  final requests = <http.Request>[];
  tester.view.physicalSize = const Size(1440, 4200);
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
              transaction: row == null ? null : Transaction.fromJson(row),
              categories: const [],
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
    if (save) {
      final button = find.text(row == null ? 'Add' : 'Save');
      await tester.ensureVisible(button);
      await tester.tap(button);
      await tester.pumpAndSettle();
    }
  },
      () => MockClient((request) async {
            requests.add(request);
            final answered = await answer?.call(request);
            if (answered != null) return answered;
            final path = request.url.path;
            if (request.method == 'PATCH') return _json({});
            if (request.method == 'POST' && path == '/transactions') return _json(_payment(), 201);
            if (path.endsWith('/suggest')) return _json({'because': null});
            if (path.endsWith('/family-members')) return _json({'members': [], 'totalMinor': 0});
            if (path.endsWith('/contacts')) return _json({'contacts': []});
            return _json([]);
          }));
  return requests;
}

Map<String, dynamic> _patched(List<http.Request> requests) =>
    jsonDecode(requests.where((r) => r.method == 'PATCH').first.body) as Map<String, dynamic>;

Future<void> _line(WidgetTester tester, int index, String name, {String qty = '', String price = ''}) async {
  await tester.ensureVisible(find.byKey(ValueKey('paid-for-name-$index')));
  await tester.enterText(find.byKey(ValueKey('paid-for-name-$index')), name);
  if (qty.isNotEmpty) await tester.enterText(find.byKey(ValueKey('paid-for-qty-$index')), qty);
  if (price.isNotEmpty) await tester.enterText(find.byKey(ValueKey('paid-for-price-$index')), price);
  await tester.pump();
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  tearDown(() => ReceiptFiles.instance = ReceiptFiles());

  test('reads what was bought and the bills, and says it short', () {
    final t = Transaction.fromJson(_payment(items: [
      {'name': 'Rice', 'quantity': '5 kg', 'amountMinor': 45000},
      {'name': 'Oil', 'quantity': null, 'amountMinor': null},
      {'name': 'Soap'},
      {'name': ''},
    ], receipts: [
      _bill
    ]));
    expect(t.items.map((i) => (i.name, i.quantity, i.amountMinor)),
        [('Rice', '5 kg', 45000), ('Oil', null, null), ('Soap', null, null)]);
    expect(t.receipts.single.isImage, isTrue);
    expect(itemsSummary(t.items), 'Rice, Oil +1');
    expect(receiptTypeFor('Invoice.PDF'), 'application/pdf');
    expect(receiptTypeFor('notes.txt'), isNull);
  });

  testWidgets('what was bought is typed under Paid to and saved with the payment', (tester) async {
    final requests = await _edit(tester, _payment(), () async {
      expect(find.text('Paid to'), findsOneWidget);
      expect(find.text('Paid for'), findsOneWidget);
      await _line(tester, 0, 'Basmati rice', qty: '5 kg', price: '450');
      await tester.tap(find.byKey(const ValueKey('paid-for-add-item')));
      await tester.pump();
      await _line(tester, 1, 'Oil');
      expect(find.text('₹450.00 of ₹1,000.00 listed'), findsOneWidget);
    });
    expect(_patched(requests)['items'], [
      {'name': 'Basmati rice', 'quantity': '5 kg', 'amountMinor': 45000},
      {'name': 'Oil', 'quantity': null, 'amountMinor': null},
    ]);
  });

  testWidgets('prices that come to more than the payment are refused before saving', (tester) async {
    final requests = await _edit(tester, _payment(), () async {
      await _line(tester, 0, 'TV', price: '1200');
    });
    expect(requests.where((r) => r.method == 'PATCH'), isEmpty);
    expect(find.textContaining('come to ₹1,200.00, but the payment is ₹1,000.00'), findsOneWidget);
  });

  testWidgets('a bill already kept is read into the lines, for checking before Save', (tester) async {
    final requests = await _edit(
      tester,
      _payment(receipts: [_bill]),
      () async {
        expect(find.byKey(ValueKey('receipt-${_bill['id']}')), findsOneWidget);
        await tester.ensureVisible(find.byKey(const ValueKey('paid-for-read')));
        await tester.tap(find.byKey(const ValueKey('paid-for-read')));
        await tester.pumpAndSettle();
        expect(find.textContaining('Filled in 2 items from the bill. Check them before saving.'), findsOneWidget);
        expect(find.textContaining('The bill says ₹520.00'), findsOneWidget);
        expect(
            tester.widget<TextField>(find.byKey(const ValueKey('paid-for-name-1'))).controller!.text, 'Sunflower Oil');
        // The shop on the bill is offered, not taken.
        await tester.tap(find.text('Use “Reliance Smart Bazaar” as Paid to'));
        await tester.pump();
      },
      answer: (request) async {
        final path = request.url.path;
        if (path.endsWith('/receipts/${_bill['id']}/read')) {
          return _json({
            'items': [
              {'name': 'Basmati Rice', 'quantity': '5 kg', 'amountMinor': 45000},
              {'name': 'Sunflower Oil', 'quantity': '1 L', 'amountMinor': 7000},
            ],
            'totalMinor': 52000,
            'merchant': 'Reliance Smart Bazaar',
            'date': '2026-12-17',
            'paymentMinor': 100000,
          });
        }
        if (path.endsWith('/receipts/${_bill['id']}')) {
          return http.Response.bytes(_photo, 200, headers: {'content-type': 'image/jpeg'});
        }
        return null;
      },
    );
    // The thumbnail was fetched with the session, not as a bare URL.
    expect(requests.any((r) => r.method == 'GET' && r.url.path.endsWith('/receipts/${_bill['id']}')), isTrue);
    final saved = _patched(requests);
    expect(saved['merchant'], 'Reliance Smart Bazaar');
    expect(saved['items'], [
      {'name': 'Basmati Rice', 'quantity': '5 kg', 'amountMinor': 45000},
      {'name': 'Sunflower Oil', 'quantity': '1 L', 'amountMinor': 7000},
    ]);
  });

  testWidgets("a bill's voucher and fee are read with its prices, so they come to what was paid", (tester) async {
    // Amazon: ₹1,005 of things, a ₹5 fee, a ₹500 voucher - ₹510 paid.
    final requests = await _edit(
      tester,
      _payment(receipts: [_bill], amountMinor: 51000),
      () async {
        expect(find.byKey(const ValueKey('paid-for-discount')), findsNothing, reason: 'hidden until there is one');
        await tester.ensureVisible(find.byKey(const ValueKey('paid-for-read')));
        await tester.tap(find.byKey(const ValueKey('paid-for-read')));
        await tester.pumpAndSettle();
        expect(tester.widget<TextField>(find.byKey(const ValueKey('paid-for-discount'))).controller!.text, '500');
        expect(tester.widget<TextField>(find.byKey(const ValueKey('paid-for-charges'))).controller!.text, '5');
        expect(find.text('₹510.00 of ₹510.00 listed'), findsOneWidget);
      },
      answer: (request) async {
        final path = request.url.path;
        if (path.endsWith('/receipts/${_bill['id']}/read')) {
          return _json({
            'items': [
              {'name': 'Harpic', 'quantity': '1', 'amountMinor': 42300},
              {'name': 'Lux Body Wash', 'quantity': '1', 'amountMinor': 16300},
              {'name': 'Vim Dishwash Liquid', 'quantity': '1', 'amountMinor': 41900},
            ],
            'totalMinor': 51000,
            'discountMinor': 50000,
            'chargesMinor': 500,
            'merchant': 'Reliance Smart',
            'paymentMinor': 51000,
          });
        }
        if (path.endsWith('/receipts/${_bill['id']}')) {
          return http.Response.bytes(_photo, 200, headers: {'content-type': 'image/jpeg'});
        }
        return null;
      },
    );
    final saved = _patched(requests);
    expect((saved['items'] as List).length, 3);
    expect(saved['itemsDiscountMinor'], 50000);
    expect(saved['itemsChargesMinor'], 500);
  });

  testWidgets('a discount bigger than the things listed is refused', (tester) async {
    final requests = await _edit(tester, _payment(), () async {
      await _line(tester, 0, 'Soap', price: '50');
      await tester.tap(find.byKey(const ValueKey('paid-for-add-adjust')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const ValueKey('paid-for-discount')), '60');
      await tester.pump();
    });
    expect(requests.where((r) => r.method == 'PATCH'), isEmpty);
    expect(find.textContaining('discount of ₹60.00 is more than the things listed'), findsOneWidget);
  });

  testWidgets('without a Gemini key, reading says where to add one', (tester) async {
    await _edit(
      tester,
      _payment(receipts: [_bill]),
      () async {
        await tester.ensureVisible(find.byKey(const ValueKey('paid-for-read')));
        await tester.tap(find.byKey(const ValueKey('paid-for-read')));
        await tester.pumpAndSettle();
        expect(find.text('Add a Gemini API key in Settings first.'), findsOneWidget);
      },
      save: false,
      answer: (request) async =>
          request.url.path.endsWith('/read') ? _json({'error': 'Add a Gemini API key in Settings first.'}, 409) : null,
    );
  });

  testWidgets('a photo taken for a new payment is sent once the payment exists', (tester) async {
    ReceiptFiles.instance = _FakeFiles();
    final requests = await _edit(tester, null, () async {
      await tester.enterText(find.byType(TextField).first, '1000');
      await tester.pump();
      await _line(tester, 0, 'Groceries');
      await tester.ensureVisible(find.byKey(const ValueKey('paid-for-take-photo')));
      await tester.tap(find.byKey(const ValueKey('paid-for-take-photo')));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('pending-bill.jpg')), findsOneWidget);
      expect(find.textContaining('Attached when you save'), findsOneWidget);
    }, answer: (request) async {
      if (request.url.path.endsWith('/receipts')) return _json({..._bill, 'id': '66b000000000000000000002'}, 201);
      return null;
    });

    final created = requests.firstWhere((r) => r.method == 'POST' && r.url.path == '/transactions');
    expect((jsonDecode(created.body) as Map)['items'], [
      {'name': 'Groceries', 'quantity': null, 'amountMinor': null},
    ]);
    final upload = requests.singleWhere((r) => r.url.path == '/transactions/${_payment()['id']}/receipts');
    expect(upload.url.queryParameters['name'], 'bill.jpg');
    expect(upload.headers['content-type'], startsWith('image/jpeg'));
    expect(upload.bodyBytes, _photo);
    expect(requests.indexOf(upload), greaterThan(requests.indexOf(created)));
  });

  testWidgets('a bill on a saved payment goes straight up, and comes off when asked', (tester) async {
    ReceiptFiles.instance = _FakeFiles();
    final requests = await _edit(
      tester,
      _payment(receipts: [_bill]),
      () async {
        await tester.ensureVisible(find.byKey(const ValueKey('paid-for-take-photo')));
        await tester.tap(find.byKey(const ValueKey('paid-for-take-photo')));
        await tester.pumpAndSettle();
        expect(find.byKey(const ValueKey('receipt-66b000000000000000000003')), findsOneWidget);

        // Tapped, a photo opens full size.
        await tester.tap(find.byKey(ValueKey('receipt-${_bill['id']}')));
        await tester.pumpAndSettle();
        expect(find.byType(InteractiveViewer), findsOneWidget);
        await tester.tap(find.byTooltip('Close').last);
        await tester.pumpAndSettle();

        await tester.tap(find.byTooltip('Remove this bill').first);
        await tester.pumpAndSettle();
        await tester.tap(find.text('Remove'));
        await tester.pumpAndSettle();
      },
      save: false,
      answer: (request) async {
        final path = request.url.path;
        if (request.method == 'POST' && path.endsWith('/receipts')) {
          return _json({..._bill, 'id': '66b000000000000000000003'}, 201);
        }
        if (request.method == 'DELETE') return http.Response('', 204);
        if (path.endsWith('/receipts/${_bill['id']}')) {
          return http.Response.bytes(_photo, 200, headers: {'content-type': 'image/jpeg'});
        }
        return null;
      },
    );
    expect(requests.where((r) => r.method == 'POST' && r.url.path.endsWith('/receipts')), hasLength(1));
    expect(requests.where((r) => r.method == 'DELETE').single.url.path,
        '/transactions/${_payment()['id']}/receipts/${_bill['id']}');
  });

  testWidgets('the list row says what was bought, quietly', (tester) async {
    await tester.pumpWidget(MaterialApp(
      theme: buildTheme(Brightness.light),
      home: Scaffold(
        body: TransactionTile(
          transaction: Transaction.fromJson(_payment(items: [
            {'name': 'Rice'},
            {'name': 'Oil'},
            {'name': 'Soap'},
            {'name': 'Dal'},
          ], receipts: [
            _bill
          ])),
          categories: const [],
          onUpdated: (_) {},
        ),
      ),
    ));
    expect(find.text('Rice, Oil +2 · 1 bill'), findsOneWidget);
  });
}
