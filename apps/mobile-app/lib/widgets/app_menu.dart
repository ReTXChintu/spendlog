import 'package:flutter/material.dart';
import 'ds/ds.dart';

/// The places in the menu, in the order they appear.
enum MenuPlace { profile, accounts, budget, subscriptions, loans, people, family, savingsGoals, savingsGames, settings, about }

/// The hamburger menu: everything with a home of its own that is not used
/// often enough for the bottom bar.
///
/// It only says what was picked; the shell does the opening, so it can
/// close the menu first and refresh the dashboard after.
class AppMenu extends StatelessWidget {
  final String? name;
  final String? email;
  final ValueChanged<MenuPlace> onOpen;
  final VoidCallback onLogOut;

  const AppMenu({super.key, this.name, this.email, required this.onOpen, required this.onLogOut});

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return Drawer(
      backgroundColor: c.bg,
      child: SafeArea(
        child: ListView(
          padding: const EdgeInsets.symmetric(vertical: 8),
          children: [
            _ProfileHeader(name: name, email: email, onTap: () => onOpen(MenuPlace.profile)),
            Divider(height: 1, color: c.ln),
            const SizedBox(height: 8),
            const _Label('Money'),
            _Item(glyph: DsIcons.creditCard, label: 'Accounts & cards', onTap: () => onOpen(MenuPlace.accounts)),
            _Item(glyph: DsIcons.target, label: 'Budget', onTap: () => onOpen(MenuPlace.budget)),
            _Item(glyph: DsIcons.repeat, label: 'Subscriptions', onTap: () => onOpen(MenuPlace.subscriptions)),
            _Item(glyph: DsIcons.banknote, label: 'Loans & EMIs', onTap: () => onOpen(MenuPlace.loans)),
            _Item(glyph: DsIcons.users, label: 'People', onTap: () => onOpen(MenuPlace.people)),
            _Item(glyph: DsIcons.home, label: 'Family', onTap: () => onOpen(MenuPlace.family)),
            _Item(glyph: DsIcons.piggyBank, label: 'Savings goals', onTap: () => onOpen(MenuPlace.savingsGoals)),
            _Item(glyph: DsIcons.trophy, label: 'Savings games', onTap: () => onOpen(MenuPlace.savingsGames)),
            const SizedBox(height: 8),
            Divider(height: 1, color: c.ln),
            const SizedBox(height: 8),
            _Item(glyph: DsIcons.sliders, label: 'Settings', onTap: () => onOpen(MenuPlace.settings)),
            _Item(glyph: DsIcons.info, label: 'About', onTap: () => onOpen(MenuPlace.about)),
            ListTile(
              leading: Icon(Icons.logout_rounded, size: 20, color: c.crit),
              title: Text('Log out', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w500, color: c.crit)),
              onTap: onLogOut,
            ),
          ],
        ),
      ),
    );
  }
}

/// Who is signed in; tapping it opens Profile.
class _ProfileHeader extends StatelessWidget {
  final String? name;
  final String? email;
  final VoidCallback onTap;

  const _ProfileHeader({this.name, this.email, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final shown = name?.trim().isNotEmpty ?? false ? name!.trim() : (email ?? 'Your profile');
    final initial = shown.isEmpty ? '?' : shown.characters.first.toUpperCase();
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 12, 12, 16),
        child: Row(
          children: [
            CircleAvatar(
              radius: 22,
              backgroundColor: c.acSoft,
              child: Text(initial, style: TextStyle(fontSize: 18, fontWeight: FontWeight.w600, color: c.ac)),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    shown,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 16, height: 22 / 16, fontWeight: FontWeight.w600, color: c.tx),
                  ),
                  Text(
                    email != null && email != shown ? email! : 'View profile',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 13, height: 18 / 13, color: c.tx3),
                  ),
                ],
              ),
            ),
            DsIcon(DsIcons.chevronRight, size: 18, color: c.tx3),
          ],
        ),
      ),
    );
  }
}

class _Label extends StatelessWidget {
  final String text;
  const _Label(this.text);

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.fromLTRB(16, 4, 16, 4),
        child: DsLabel(text),
      );
}

class _Item extends StatelessWidget {
  final DsGlyph glyph;
  final String label;
  final VoidCallback onTap;

  const _Item({required this.glyph, required this.label, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return ListTile(
      leading: DsIcon(glyph, size: 20, color: c.tx2),
      title: Text(label, style: TextStyle(fontSize: 15, fontWeight: FontWeight.w500, color: c.tx)),
      onTap: onTap,
    );
  }
}
