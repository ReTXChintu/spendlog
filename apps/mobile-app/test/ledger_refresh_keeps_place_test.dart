import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:spendlog/screens/transactions_screen.dart';
import 'package:spendlog/theme.dart';

/// Scrolled back a few weeks, someone edits a payment and saves. The ledger
/// refreshes so the day totals are right - and used to come back with only
/// its first week, which left the scroll position past the end of the list
/// and threw them back to the top.
void main() {
  // Sixty days, newest first, three payments each.
  final allDays = [
    for (var i = 0; i < 60; i++) DateTime.utc(2026, 12, 12).subtract(Duration(days: i)),
  ];
  String isoDay(DateTime d) => d.toIso8601String().substring(0, 10);
  Map<String, dynamic> dayJson(DateTime d) => {
        'date': isoDay(d),
        'spendMinor': 30000,
        'incomeMinor': 0,
        'transactions': [
          for (var n = 0; n < 3; n++)
            {
              'id': '${isoDay(d)}-$n',
              'amountMinor': 10000,
              'type': 'DEBIT',
              'merchant': 'Shop $n',
              'source': 'SMS',
              'occurredAt': '${isoDay(d)}T10:0$n:00.000Z',
            },
        ],
      };

  testWidgets('saving an edit far down the list keeps you where you were', (tester) async {
    SharedPreferences.setMockInitialValues({});
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);

    final asked = <int>[];
    final screen = GlobalKey<TransactionsScreenState>();

    await http.runWithClient(() async {
      await tester.pumpWidget(MaterialApp(
        theme: buildTheme(Brightness.light),
        home: Scaffold(body: TransactionsScreen(key: screen)),
      ));
      await tester.pumpAndSettle();

      // Scroll back until at least three weeks are loaded.
      final list = find.byType(Scrollable).last;
      for (var i = 0; i < 6; i++) {
        await tester.drag(list, const Offset(0, -2500));
        await tester.pumpAndSettle();
      }
      final loadedPages = asked.length;
      expect(loadedPages, greaterThanOrEqualTo(3), reason: 'the list should have pulled in older weeks');

      final position = tester.state<ScrollableState>(list).position;
      final before = position.pixels;
      expect(before, greaterThan(1000));

      // What saving an edit does.
      asked.clear();
      await screen.currentState!.load(keepVisible: true);
      await tester.pumpAndSettle();

      expect(asked.first, greaterThan(7), reason: 'the refresh asks for every day that was on screen');
      expect(tester.state<ScrollableState>(list).position.pixels, closeTo(before, 1));
    }, () => MockClient((request) async {
          final path = request.url.path;
          if (path.endsWith('/transactions/by-day')) {
            final days = int.parse(request.url.queryParameters['days'] ?? '7');
            final beforeParam = request.url.queryParameters['before'];
            final cutoff = beforeParam == null ? null : DateTime.parse(beforeParam);
            final older = allDays.where((d) => cutoff == null || d.isBefore(cutoff)).toList();
            final page = older.take(days).toList();
            final hasMore = older.length > days;
            asked.add(days);
            return http.Response(
              jsonEncode({
                'days': page.map(dayJson).toList(),
                'hasMore': hasMore,
                'nextBefore': hasMore ? page.last.toIso8601String() : null,
              }),
              200,
            );
          }
          final body = path.endsWith('/categories') || path.endsWith('/accounts') || path.endsWith('/ingestion/email/status')
              ? '[]'
              : '{}';
          return http.Response(body, 200);
        }));
  });
}
