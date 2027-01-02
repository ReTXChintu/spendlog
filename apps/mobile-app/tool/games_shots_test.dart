// ignore_for_file: invalid_use_of_visible_for_testing_member
// Not part of the test suite: draws the savings games to PNG files under
// build/look/, so a change can be looked at without a phone.
//
//   flutter test tool/games_shots_test.dart --update-goldens --dart-define=PLAN=<plan.json>
import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:spendlog/screens/savings_game_screen.dart';
import 'package:spendlog/screens/savings_games_screen.dart';
import 'package:spendlog/services/credential_store.dart';
import 'package:spendlog/theme.dart';
import 'look_shots_test.dart' show loadFonts;

void main() {
  setUpAll(loadFonts);
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});
    CredentialStore.instance = CredentialStore();
  });

  final plan = jsonDecode(File(const String.fromEnvironment('PLAN')).readAsStringSync()) as Map<String, dynamic>;
  final game = {
    'id': 'g1', 'kind': 'DAY_365', 'name': '365 Challenge', 'year': 2027, 'multiplier': 1, 'unitMinor': 100, 'tiles': 365,
    'totalMinor': 6679500, 'savedMinor': 71000, 'leftMinor': 6608500, 'paidCount': 2, 'status': 'RUNNING', 'rhythm': 'DAILY',
    'startedOn': '2027-01-01', 'accountId': 'h', 'accountLabel': 'HDFC ••8342', 'paid': [360, 350],
    'pace': {'daysGone': 3, 'evenMinor': 54900, 'aheadMinor': 16100}, ...plan,
  };
  Map<String, dynamic> pot(int back) => {
        'accountId': 'h', 'accountLabel': 'HDFC ••8342', 'gamesMinor': 71000,
        'games': [
          {'name': '365 Challenge', 'savedMinor': 71000},
          {'name': 'Round-up jar', 'savedMinor': 0},
        ],
        'balanceMinor': back > 0 ? 41000 : 579006, 'otherMinor': back > 0 ? 0 : 508006,
        'putBackMinor': back, 'since': back > 0 ? '2027-01-03' : null, 'worstMinor': back,
      };

  for (final look in [DsLook.values.first, DsLook.values.last]) {
    for (final (name, back, home) in [
      ('games', 0, const SavingsGamesScreen()),
      ('games_short', 30000, const SavingsGamesScreen()),
      ('game365', 0, const SavingsGameScreen(gameId: 'g1')),
    ]) {
      testWidgets('${look.name} $name', (tester) async {
        tester.view.physicalSize = Size(1080, name == 'game365' ? 4200 : 2340);
        tester.view.devicePixelRatio = 3;
        addTearDown(tester.view.reset);
        await http.runWithClient(() async {
          await tester.pumpWidget(MaterialApp(debugShowCheckedModeBanner: false, theme: look.theme, home: home));
          await tester.pumpAndSettle();
          await expectLater(find.byType(MaterialApp), matchesGoldenFile('../build/look/${look.name}_$name.png'));
        }, () => MockClient((request) async {
              final body = request.url.path.endsWith('/savings-games')
                  ? {
                      'kinds': [{'kind': 'DAY_365', 'name': '365 Challenge', 'blurb': 'A tile for each day of the year.'}],
                      'games': [game], 'pots': [pot(back)], 'savingsAccounts': <Object>[], 'years': [2027],
                    }
                  : game;
              return http.Response.bytes(utf8.encode(jsonEncode(body)), 200, headers: {'content-type': 'application/json; charset=utf-8'});
            }));
      });
    }
  }
}
