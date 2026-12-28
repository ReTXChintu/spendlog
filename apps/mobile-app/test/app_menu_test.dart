import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:spendlog/screens/home_shell.dart';
import 'package:spendlog/screens/settings_screen.dart';
import 'package:spendlog/theme.dart';

/// Settings used to be a tab with half the app filed under it, and Perks,
/// People, Loans and Subscriptions could only be reached from the
/// dashboard. Now the bar holds the everyday places, the menu holds the
/// rest, and Settings holds only settings.
void main() {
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

  Future<void> pumpShell(WidgetTester tester) async {
    SharedPreferences.setMockInitialValues({});
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(theme: buildTheme(Brightness.light), home: const HomeShell()));
    await tester.pumpAndSettle();
  }

  testWidgets('the bar holds the everyday places, Perks among them, and Settings is not one', (tester) async {
    await http.runWithClient(() async {
      await pumpShell(tester);
      final bar = find.byType(NavigationBar);
      for (final label in ['Home', 'Transactions', 'Invest', 'Groups', 'Perks']) {
        expect(find.descendant(of: bar, matching: find.text(label)), findsOneWidget, reason: label);
      }
      expect(find.descendant(of: bar, matching: find.text('Settings')), findsNothing);

      // Every tab is built at once; Perks as a tab must not pull the
      // keyboard up over Home.
      expect(FocusManager.instance.primaryFocus?.context?.widget, isNot(isA<EditableText>()));

      await tester.tap(find.descendant(of: bar, matching: find.text('Perks')));
      await tester.pumpAndSettle();
      expect(find.text('Where are you?'), findsOneWidget);
    }, fakeServer);
  });

  testWidgets('the menu has a place for everything, with who is signed in on top', (tester) async {
    await http.runWithClient(() async {
      await pumpShell(tester);
      await tester.tap(find.byTooltip('Open navigation menu'));
      await tester.pumpAndSettle();

      expect(find.text('Asha Rao'), findsOneWidget);
      expect(find.text('asha@example.com'), findsOneWidget);
      for (final label in [
        'Accounts & cards',
        'Budget',
        'Subscriptions',
        'Loans & EMIs',
        'People',
        'Savings goals',
        'Savings games',
        'Settings',
        'About',
        'Log out',
      ]) {
        expect(find.text(label), findsOneWidget, reason: label);
      }

      await tester.tap(find.text('Budget'));
      await tester.pumpAndSettle();
      expect(find.text('What lands each month'), findsOneWidget);
      expect(find.text('Monthly budget'), findsOneWidget);
      // Each has a menu item of its own now.
      expect(find.text('Subscriptions'), findsNothing);
      expect(find.text('Loans'), findsNothing);
    }, fakeServer);
  });

  void tallPhone(WidgetTester tester) {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
  }

  testWidgets('Settings holds only settings', (tester) async {
    await http.runWithClient(() async {
      SharedPreferences.setMockInitialValues({});
      tallPhone(tester);
      await tester.pumpWidget(MaterialApp(theme: buildTheme(Brightness.light), home: const SettingsScreen()));
      await tester.pumpAndSettle();
      for (final tab in ['Connections', 'Notifications', 'AI assistant', 'Appearance', 'Presets']) {
        expect(find.text(tab), findsWidgets, reason: tab);
      }
      for (final moved in ['Accounts and cards', 'Family', 'Statements', 'Sign out', 'Version']) {
        expect(find.text(moved), findsNothing, reason: moved);
      }
    }, fakeServer);
  });

  testWidgets('Profile shows who is signed in, the family logins and starting fresh', (tester) async {
    await http.runWithClient(() async {
      SharedPreferences.setMockInitialValues({});
      tallPhone(tester);
      await tester.pumpWidget(MaterialApp(
        theme: buildTheme(Brightness.light),
        home: const SettingsScreen(page: SettingsPage.profile),
      ));
      await tester.pumpAndSettle();
      expect(find.text('Asha Rao'), findsOneWidget);
      expect(find.text('Log out'), findsOneWidget);
      expect(find.text('Family'), findsOneWidget);
      await tester.scrollUntilVisible(find.text('Start fresh'), 300, scrollable: find.byType(Scrollable).first);
      expect(find.text('Start fresh'), findsOneWidget);
    }, fakeServer);
  });
}
