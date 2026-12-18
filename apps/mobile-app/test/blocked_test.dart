import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:spendlog/screens/blocked_screen.dart';
import 'package:spendlog/theme.dart';
import 'package:spendlog/widgets/block_sheets.dart';

const _federal = {
  'id': '64b000000000000000000001',
  'kind': 'ACCOUNT',
  'label': 'Federal Bank ••3295 (account)',
  'removedTransactions': 42,
  'removedStatements': 1,
  'createdAt': '2026-12-17T10:00:00.000Z',
};
const _circle = {
  'id': '64b000000000000000000002',
  'kind': 'TEXT',
  'label': 'Messages containing "via UPI Circle"',
  'removedTransactions': 0,
  'removedStatements': 0,
  'createdAt': '2026-12-18T10:00:00.000Z',
};

const _preview = {
  'kind': 'ACCOUNT',
  'label': 'Unknown Bank ••1205 (account)',
  'accounts': [
    {'id': '64a000000000000000000009', 'name': 'Unknown Bank ••1205'},
  ],
  'transactions': {
    'count': 42,
    'totalMinor': 1234000,
    'debitMinor': 1000000,
    'creditMinor': 234000,
    'from': '2026-10-03T06:00:00.000Z',
    'to': '2026-12-15T06:00:00.000Z',
  },
  'statements': 0,
};

http.Response _json(Object? body, [int status = 200]) => http.Response(
      body == null ? '' : jsonEncode(body),
      status,
      headers: {'content-type': 'application/json; charset=utf-8'},
    );

Future<void> _phone(WidgetTester tester) async {
  tester.view.physicalSize = const Size(1080, 2400);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets('the Blocked page lists what is blocked, and unblocks after asking', (tester) async {
    await _phone(tester);
    final requests = <http.Request>[];
    var items = [_federal, _circle];

    await http.runWithClient(() async {
      await tester.pumpWidget(MaterialApp(theme: buildTheme(Brightness.light), home: const BlockedScreen()));
      await tester.pumpAndSettle();

      expect(find.text('Federal Bank ••3295 (account)'), findsOneWidget);
      expect(find.textContaining('42 transactions removed'), findsOneWidget);
      expect(find.text('Messages containing "via UPI Circle"'), findsOneWidget);
      expect(find.textContaining('Messages with these words'), findsOneWidget);

      await tester.tap(find.text('Unblock').first);
      await tester.pumpAndSettle();
      // Says plainly that nothing comes back.
      expect(find.textContaining("won't come back"), findsOneWidget);
      await tester.tap(find.widgetWithText(FilledButton, 'Unblock'));
      await tester.pumpAndSettle();

      expect(find.text('Federal Bank ••3295 (account)'), findsNothing);
      expect(find.text('Messages containing "via UPI Circle"'), findsOneWidget);
    }, () => MockClient((request) async {
          requests.add(request);
          if (request.method == 'DELETE') {
            items = items.where((item) => !request.url.path.endsWith(item['id'] as String)).toList();
            return _json(null, 204);
          }
          return _json(items);
        }));

    expect(
      requests.where((r) => r.method == 'DELETE').map((r) => r.url.path).single,
      endsWith('/blocked/64b000000000000000000001'),
    );
  });

  testWidgets('the Blocked page says so when nothing is blocked', (tester) async {
    await _phone(tester);
    await http.runWithClient(() async {
      await tester.pumpWidget(MaterialApp(theme: buildTheme(Brightness.light), home: const BlockedScreen()));
      await tester.pumpAndSettle();
      expect(find.textContaining('Nothing is blocked'), findsOneWidget);
    }, () => MockClient((request) async => _json([])));
  });

  test('a preview says what goes, the money and the span', () {
    final preview = BlockPreview.fromJson(_preview);
    expect(preview.count, 42);
    expect(preview.sentence, contains('Its 42 transactions (₹12,340'));
    expect(preview.sentence, contains('3 Oct – 15 Dec'));
    expect(preview.sentence, contains('New messages about it will be ignored.'));

    final statement = BlockPreview.fromJson({..._preview, 'kind': 'STATEMENT', 'statements': 1});
    expect(statement.sentence, contains("won't read it again"));
  });

  testWidgets('blocking asks first, shows what would go, and blocks only on yes', (tester) async {
    await _phone(tester);
    final requests = <http.Request>[];
    bool? blocked;

    Future<void> open() async {
      await tester.pumpWidget(MaterialApp(
        theme: buildTheme(Brightness.light),
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () async {
                blocked = await confirmAndBlock(context, {'kind': 'ACCOUNT', 'accountId': '64a000000000000000000009'});
              },
              child: const Text('Block'),
            ),
          ),
        ),
      ));
      await tester.tap(find.text('Block'));
      await tester.pumpAndSettle();
    }

    await http.runWithClient(() async {
      // Cancelled: previewed, nothing blocked.
      await open();
      expect(find.text('Block Unknown Bank ••1205 (account)?'), findsOneWidget);
      expect(find.textContaining('Its 42 transactions (₹12,340, 3 Oct – 15 Dec) will be removed.'), findsOneWidget);
      expect(find.textContaining("Unblocking later won't bring removed transactions back."), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(blocked, isFalse);
      expect(requests.where((r) => r.url.path.endsWith('/blocked')), isEmpty);

      // Confirmed: blocked, and said so.
      await open();
      await tester.tap(find.byKey(const ValueKey('block-confirm')));
      await tester.pumpAndSettle();
      expect(blocked, isTrue);
      expect(find.text('Blocked. 42 transactions removed.'), findsOneWidget);
    }, () => MockClient((request) async {
          requests.add(request);
          if (request.url.path.endsWith('/blocked/preview')) return _json(_preview);
          if (request.url.path.endsWith('/blocked')) {
            return _json({
              'item': {'id': '64b000000000000000000003', 'kind': 'ACCOUNT', 'label': 'Unknown Bank ••1205'},
              'removed': {'transactions': 42, 'statements': 0, 'accounts': 1},
            }, 201);
          }
          return _json({});
        }));

    final blocks = requests.where((r) => r.method == 'POST' && r.url.path.endsWith('/blocked')).toList();
    expect(blocks, hasLength(1));
    expect(jsonDecode(blocks.single.body), {'kind': 'ACCOUNT', 'accountId': '64a000000000000000000009'});
  });
}
