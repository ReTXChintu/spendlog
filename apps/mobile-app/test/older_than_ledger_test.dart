import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:spendlog/screens/transactions_screen.dart';
import 'package:spendlog/services/sms_service.dart';
import 'package:spendlog/theme.dart';

/// A phone signed in to a new account: its inbox is full of bank alerts,
/// all from before the month the account's SpendLog starts. Every one is
/// turned away on purpose - and the app has to say that, not "nothing
/// found", or a working scan looks broken.
void main() {
  group('a read that brought in nothing because it was all too old', () {
    test('says how many, from before which month, and where to load them', () {
      const result = SmsSyncResult(
        scanned: 6400,
        created: 0,
        duplicates: 0,
        ignored: 6400,
        beforeLedger: 1085,
        ledgerFrom: '2026-12',
      );
      expect(
        result.olderNote,
        '1085 bank messages are from before December 2026, when your SpendLog starts. '
        'Load earlier months in Settings.',
      );
      expect(const SmsSyncResult(scanned: 3, created: 0, duplicates: 0, ignored: 3).olderNote, isNull);
    });

    test('adds up across batches', () {
      const one = SmsSyncResult(scanned: 100, created: 2, duplicates: 1, ignored: 97, beforeLedger: 40, ledgerFrom: '2026-12');
      const two = SmsSyncResult(scanned: 50, created: 0, duplicates: 0, ignored: 50, beforeLedger: 10);
      final both = one + two;
      expect((both.scanned, both.created, both.beforeLedger, both.ledgerFrom), (150, 2, 50, '2026-12'));
    });

    test('reads back what the first read remembered', () async {
      SharedPreferences.setMockInitialValues({'spendlog_sms_older_than_ledger': '1085|2026-12'});
      final older = await SmsService.instance.olderThanLedger();
      expect(older?.count, 1085);
      expect(older?.month, '2026-12');

      SharedPreferences.setMockInitialValues({});
      expect(await SmsService.instance.olderThanLedger(), isNull);
    });

    testWidgets('the empty ledger says why, and opens Settings', (tester) async {
      SharedPreferences.setMockInitialValues({'spendlog_sms_older_than_ledger': '1085|2026-12'});
      var opened = false;
      tester.view.physicalSize = const Size(1080, 2400);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);

      await http.runWithClient(() async {
        await tester.pumpWidget(MaterialApp(
          theme: buildTheme(Brightness.light),
          home: Scaffold(body: TransactionsScreen(onOpenSettings: () => opened = true)),
        ));
        await tester.pumpAndSettle();
        // Gmail is connected too, which used to blame SMS for the silence.
        expect(find.text('No bank emails found yet'), findsNothing);
        expect(find.text('Your bank messages are from before December 2026'), findsOneWidget);
        expect(find.textContaining('1085 bank messages on this phone'), findsOneWidget);
        await tester.tap(find.text('Open Settings'));
        expect(opened, isTrue);
      }, () => MockClient((request) async {
            final path = request.url.path;
            final body = switch (path) {
              _ when path.endsWith('/ingestion/email/status') => '[{"email": "x@example.com", "needsReconnect": false}]',
              _ when path.endsWith('/categories') || path.endsWith('/accounts') => '[]',
              _ when path.endsWith('/transactions/by-day') => '{"days": [], "hasMore": false}',
              _ => '{}',
            };
            return http.Response(body, 200);
          }));
    });
  });
}
