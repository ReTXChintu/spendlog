// ignore_for_file: invalid_use_of_visible_for_testing_member
// Not part of the test suite: draws the shell in each look to PNG files under
// build/look/, so a change to the theme can be looked at without a phone.
//
//   flutter test tool/look_shots_test.dart --update-goldens
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:spendlog/screens/home_shell.dart';
import 'package:spendlog/services/credential_store.dart';
import 'package:spendlog/services/install_info.dart';
import 'package:spendlog/models/models.dart';
import 'package:spendlog/theme.dart';
import 'package:spendlog/widgets/home/card_face.dart';
import 'package:spendlog/widgets/home/monthly_budget_card.dart';
import 'package:spendlog/widgets/look_picker.dart';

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

http.Client fakeServer() => MockClient((request) async {
      final path = request.url.path;
      final body = switch (path) {
        _ when path.endsWith('/auth/me') => '{"id": "u1", "email": "asha@example.com", "name": "Asha Rao"}',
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
      return http.Response(body, 200);
    });

void main() {
  setUpAll(loadFonts);
  // The same start as test/flutter_test_config.dart gives the suite.
  setUp(() {
    FlutterSecureStorage.setMockInitialValues({});
    CredentialStore.instance = CredentialStore();
    InstallInfo.load = () async => const InstallInfo();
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
    for (final tab in ['Home', 'Spends', 'Play', 'Circle', 'Deals']) {
      testWidgets('${look.name} $tab', (tester) async {
        await http.runWithClient(() async {
          SharedPreferences.setMockInitialValues({});
          tester.view.physicalSize = const Size(1080, 2340);
          tester.view.devicePixelRatio = 3;
          addTearDown(tester.view.reset);
          await tester.pumpWidget(MaterialApp(debugShowCheckedModeBanner: false, theme: look.theme, home: const HomeShell()));
          await tester.pumpAndSettle();
          if (tab != 'Home') {
            await tester.tap(find.descendant(of: find.byType(NavigationBar), matching: find.text(tab)));
            await tester.pumpAndSettle();
          }
          await expectLater(find.byType(MaterialApp), matchesGoldenFile('../build/look/${look.name}_${tab.toLowerCase()}.png'));
        }, fakeServer);
      });
    }
  }
}
