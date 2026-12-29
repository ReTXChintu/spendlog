import 'dart:io' show Platform;
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../services/api_client.dart';
import '../services/push_service.dart';
import '../services/rewards_service.dart';
import '../services/deep_links.dart';
import '../services/sms_service.dart';
import '../widgets/app_menu.dart';
import '../widgets/ds/ds.dart';
import '../widgets/rewards/play_header.dart';
import '../widgets/rewards/reward_widgets.dart';
import 'accounts_screen.dart';
import 'ask_screen.dart';
import 'blocked_screen.dart';
import 'circle_screen.dart';
import 'dashboard_screen.dart';
import 'flagged_entries_screen.dart';
import 'home_screen.dart';
import 'investments/investments_screen.dart';
import 'loans_screen.dart';
import 'perks_screen.dart';
import 'savings_games_screen.dart';
import 'savings_goals_screen.dart';
import 'settings_screen.dart';
import 'sign_out.dart';
import 'subscriptions_screen.dart';
import 'transactions_screen.dart';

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
  static const _titles = ['Home', 'Spends', 'Play', 'Circle', 'Deals'];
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
    // Coins, the streak and today's quests, for the bar, Home and Play.
    RewardsService.instance.load();
    RewardsService.instance.syncVoice();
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

  /// "Everything": the page of places that are not on the bar.
  void _openEverything() {
    Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => EverythingScreen(name: _name, email: _email, onOpen: _openFromMenu, onLogOut: _logOutFromMenu),
      ),
    );
  }

  /// Opens a place from Everything. That page closes first, and the dashboard
  /// is refreshed after, since most of these change something it counts.
  Future<void> _openFromMenu(MenuPlace place) async {
    final navigator = Navigator.of(context);
    navigator.pop();
    Future<void> push(Widget screen) => navigator.push(MaterialPageRoute(builder: (_) => screen));
    switch (place) {
      case MenuPlace.profile:
        await SettingsScreen.open(context, page: SettingsPage.profile);
      case MenuPlace.wealth:
        await push(InvestmentsScreen(onOpenAiSettings: _openAssistantSettings));
      case MenuPlace.accounts:
        await push(const AccountsScreen());
      case MenuPlace.budget:
        await SettingsScreen.open(context, page: SettingsPage.budget);
      case MenuPlace.subscriptions:
        await SubscriptionsScreen.open(context);
      case MenuPlace.loans:
        await LoansScreen.open(context);
      case MenuPlace.savingsGoals:
        await push(const SavingsGoalsScreen());
      case MenuPlace.ask:
        await _openAsk();
      case MenuPlace.check:
        await push(const FlaggedEntriesScreen());
      case MenuPlace.blocked:
        await push(const BlockedScreen());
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
      // Your level, today's quests and the family league, then the games.
      const SavingsGamesScreen(embedded: true, header: PlayHeader()),
      // Family, groups and people, in one place.
      const CircleScreen(),
      // "Which card here?" is asked standing at a till, so it is one tap
      // from anywhere rather than a card on the dashboard.
      PerksScreen(key: _perks, embedded: true),
    ];

    final c = context.c;
    final shown = (_name ?? '').trim().isNotEmpty ? _name!.trim() : (_email ?? '');
    final initial = shown.isEmpty ? '?' : shown.characters.first.toUpperCase();
    final first = (_name ?? '').trim().isEmpty ? null : _name!.trim().split(RegExp(r'\s+')).first;
    return Scaffold(
      appBar: AppBar(
        // You, first: the avatar opens Everything.
        leadingWidth: 60,
        leading: Padding(
          padding: const EdgeInsets.only(left: 12),
          child: Center(
            child: Tooltip(
              message: 'Everything',
              child: InkResponse(
                onTap: _openEverything,
                radius: 26,
                child: Container(
                  width: 40,
                  height: 40,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: c.hi,
                    shape: BoxShape.circle,
                    border: Border.all(color: c.acFill, width: 2),
                  ),
                  child: Text(initial, style: dsDisplay(context, 17, color: c.hiTx)),
                ),
              ),
            ),
          ),
        ),
        titleSpacing: 10,
        title: Row(
          children: [
            const DsLogoMark(size: 28),
            const SizedBox(width: 10),
            Flexible(
              child: _index == 0 && first != null
                  // Home greets you; the other tabs say where you are.
                  ? Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          DateFormat('EEE, d MMM').format(DateTime.now()),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(fontSize: 12, height: 15 / 12, fontWeight: FontWeight.w500, color: c.tx3),
                        ),
                        Text(
                          'Hey $first',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: dsDisplay(context, 20, height: 25 / 20),
                        ),
                      ],
                    )
                  : Text(
                      _titles[_index],
                      overflow: TextOverflow.ellipsis,
                      style: dsDisplay(context, 22, height: 28 / 22),
                    ),
            ),
          ],
        ),
        actions: [
          CoinsChip(onTap: () => PlayHeader.openRewards(context)),
          // Spends: the one-tap way through payments with no category.
          if (_index == 1)
            IconButton(
              tooltip: 'Name your spends',
              onPressed: () => PlayHeader.openSorter(context),
              icon: DsIcon(DsIcons.listChecks, size: 22, color: c.ac),
            ),
          if (_index == 0)
            IconButton(
              tooltip: 'Ask AI',
              onPressed: _openAsk,
              icon: DsIcon(DsIcons.sparkles, size: 22, color: c.ac),
            ),
          const SizedBox(width: 8),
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
            // Play and Home both show what was just earned elsewhere.
            if (i == 0 || i == 2) RewardsService.instance.load();
            if (i == _perksIndex) _perks.currentState?.reload();
          },
          destinations: const [
            NavigationDestination(icon: DsIcon(DsIcons.home), label: 'Home'),
            NavigationDestination(icon: DsIcon(DsIcons.list), label: 'Spends'),
            NavigationDestination(icon: _PlayIcon(), label: 'Play'),
            NavigationDestination(icon: DsIcon(DsIcons.users), label: 'Circle'),
            NavigationDestination(icon: DsIcon(DsIcons.tag), label: 'Deals'),
          ],
        ),
      ),
    );
  }
}

/// The Play tab's mark: the trophy on a raised disc in the brand fill, so
/// the middle of the bar is the brightest thing on it.
class _PlayIcon extends StatelessWidget {
  const _PlayIcon();

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return Container(
      width: 44,
      height: 32,
      alignment: Alignment.center,
      decoration: BoxDecoration(color: c.acFill, borderRadius: BorderRadius.circular(16)),
      child: DsIcon(DsIcons.trophy, size: 20, color: c.acFillTx),
    );
  }
}
