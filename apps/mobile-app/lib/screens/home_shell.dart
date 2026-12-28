import 'dart:io' show Platform;
import 'package:flutter/material.dart';
import '../services/api_client.dart';
import '../services/push_service.dart';
import '../services/deep_links.dart';
import '../services/sms_service.dart';
import '../widgets/app_menu.dart';
import '../widgets/ds/ds.dart';
import 'accounts_screen.dart';
import 'ask_screen.dart';
import 'dashboard_screen.dart';
import 'family_screen.dart';
import 'home_screen.dart';
import 'investments/investments_screen.dart';
import 'loans_screen.dart';
import 'people_screen.dart';
import 'perks_screen.dart';
import 'savings_games_screen.dart';
import 'savings_goals_screen.dart';
import 'settings_screen.dart';
import 'sign_out.dart';
import 'subscriptions_screen.dart';
import 'transactions_screen.dart';
import 'groups_screen.dart';

class HomeShell extends StatefulWidget {
  const HomeShell({super.key});

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int _index = 0;

  // What is used every day, on the bar. Everything else with a home of its
  // own is in the menu - Settings among them, which used to be a tab with
  // half the app filed under it.
  static const _titles = ['Home', 'Transactions', 'Invest', 'Groups', 'Perks'];
  static const _perksIndex = 4;

  // The dashboard reloads when you come back to it, since half of what
  // it shows is a count of jobs the other places are where you do.
  final _dashboard = GlobalKey<DashboardScreenState>();
  final _perks = GlobalKey<PerksScreenState>();

  /// Who is signed in, for the menu's header; null until loaded.
  String? _name;
  String? _email;

  @override
  void initState() {
    super.initState();
    _resumeSmsCapture();
    // Here rather than at sign-in: this screen opens for the owner both on
    // launch and right after signing in, and never for a kid.
    PushService.instance.registerIfOwner();
    // A group link that arrived before sign-in opens now.
    DeepLinks.instance.flush();
    _loadMe();
  }

  Future<void> _loadMe() async {
    try {
      final me = await ApiClient.instance.get('/auth/me') as Map<String, dynamic>;
      if (!mounted) return;
      setState(() {
        _name = me['name'] as String?;
        _email = me['email'] as String?;
      });
    } catch (_) {
      // The header says "Your profile" instead.
    }
  }

  /// The plugin only delivers a foreground SMS to a channel registered in
  /// the running process, and that registration does not survive a restart.
  /// Without this, a message arriving while the app was open was dropped —
  /// and since the backfill runs only once, nothing went back for it.
  Future<void> _resumeSmsCapture() async {
    if (!Platform.isAndroid) return;
    if (await SmsService.instance.hasPermission()) {
      SmsService.instance.startListening();
    }
  }

  /// The assistant, pushed over the tabs rather than made a tab of its own:
  /// it is something you go to with a question, not somewhere you check.
  Future<void> _openAsk() async {
    await Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => AskScreen(
          onOpenSettings: _openAssistantSettings,
        ),
      ),
    );
  }

  /// Settings, where the mailbox and the phone's messages are connected.
  void _openSettings() => SettingsScreen.open(context);

  /// Settings, at the assistant's card: where a Gemini key is added.
  void _openAssistantSettings() => SettingsScreen.open(context, showAssistant: true);

  /// Opens a place from the menu. The menu closes first, and the dashboard
  /// is refreshed after, since most of these change something it counts.
  Future<void> _openFromMenu(MenuPlace place) async {
    final navigator = Navigator.of(context);
    navigator.pop();
    Future<void> push(Widget screen) => navigator.push(MaterialPageRoute(builder: (_) => screen));
    switch (place) {
      case MenuPlace.profile:
        await SettingsScreen.open(context, page: SettingsPage.profile);
      case MenuPlace.accounts:
        await push(const AccountsScreen());
      case MenuPlace.budget:
        await SettingsScreen.open(context, page: SettingsPage.budget);
      case MenuPlace.subscriptions:
        await SubscriptionsScreen.open(context);
      case MenuPlace.loans:
        await LoansScreen.open(context);
      case MenuPlace.people:
        await push(const PeopleScreen());
      case MenuPlace.family:
        await push(const FamilyScreen());
      case MenuPlace.savingsGoals:
        await push(const SavingsGoalsScreen());
      case MenuPlace.savingsGames:
        await push(const SavingsGamesScreen());
      case MenuPlace.settings:
        await SettingsScreen.open(context);
      case MenuPlace.about:
        await SettingsScreen.open(context, page: SettingsPage.about);
    }
    _dashboard.currentState?.load();
  }

  Future<void> _logOutFromMenu() async {
    Navigator.of(context).pop();
    await confirmSignOut(context);
  }

  @override
  Widget build(BuildContext context) {
    final screens = [
      HomeScreen(
        dashboardKey: _dashboard,
        onOpenTransactions: () => setState(() => _index = 1),
        onOpenSettings: _openSettings,
        onOpenAiSettings: _openAssistantSettings,
      ),
      TransactionsScreen(onOpenSettings: _openSettings),
      // Everything invested: in one total, funds, gold, IPOs, deposits.
      InvestmentsScreen(embedded: true, onOpenAiSettings: _openAssistantSettings),
      const GroupsScreen(),
      // "Which card here?" is asked standing at a till, so it is one tap
      // from anywhere rather than a card on the dashboard.
      PerksScreen(key: _perks, embedded: true),
    ];

    final c = context.c;
    return Scaffold(
      drawer: AppMenu(name: _name, email: _email, onOpen: _openFromMenu, onLogOut: _logOutFromMenu),
      appBar: AppBar(
        // The menu button comes first on its own, as the drawer's leading.
        titleSpacing: 0,
        title: Row(
          children: [
            const DsLogoMark(size: 28),
            const SizedBox(width: 12),
            Flexible(
              child: Text(
                _titles[_index],
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 22, height: 28 / 22, fontWeight: FontWeight.w600, color: c.tx),
              ),
            ),
          ],
        ),
        actions: [
          if (_index == 0)
            Padding(
              padding: const EdgeInsets.only(right: 8),
              child: TextButton.icon(
                onPressed: _openAsk,
                icon: DsIcon(DsIcons.sparkles, size: 18, color: c.ac),
                label: Text(
                  'Ask AI',
                  style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: c.ac),
                ),
              ),
            ),
        ],
        shape: Border(bottom: BorderSide(color: c.ln)),
      ),
      body: IndexedStack(index: _index, children: screens),
      bottomNavigationBar: DecoratedBox(
        // The bar sits on the surface with a hairline above it (§6.3).
        decoration: BoxDecoration(border: Border(top: BorderSide(color: c.ln))),
        child: NavigationBar(
          selectedIndex: _index,
          onDestinationSelected: (i) {
            setState(() => _index = i);
            if (i == 0) _dashboard.currentState?.load();
            if (i == _perksIndex) _perks.currentState?.reload();
          },
          destinations: const [
            NavigationDestination(icon: DsIcon(DsIcons.home), label: 'Home'),
            NavigationDestination(icon: DsIcon(DsIcons.list), label: 'Transactions'),
            NavigationDestination(icon: DsIcon(DsIcons.trendingUp), label: 'Invest'),
            NavigationDestination(icon: DsIcon(DsIcons.users), label: 'Groups'),
            NavigationDestination(icon: DsIcon(DsIcons.tag), label: 'Perks'),
          ],
        ),
      ),
    );
  }
}
