import 'package:flutter/material.dart';
import 'ds/ds.dart';

/// The places on the "Everything" page, in the order they appear.
enum MenuPlace { profile, wealth, accounts, budget, subscriptions, loans, savingsGoals, ask, check, blocked, settings, about }

/// "Everything": a page of tiles for each place with a home of its own that
/// is not on the bottom bar, opened from the avatar at the top of the app.
/// People and family live in the Circle tab and savings games in Play, so
/// they are not repeated here.
///
/// It only says what was picked; the shell does the opening, so it can
/// close this page first and refresh the dashboard after.
class EverythingScreen extends StatelessWidget {
  final String? name;
  final String? email;
  final ValueChanged<MenuPlace> onOpen;
  final VoidCallback onLogOut;

  const EverythingScreen({super.key, this.name, this.email, required this.onOpen, required this.onLogOut});

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final tiles = <(DsGlyph, String, MenuPlace)>[
      (DsIcons.trendingUp, 'Wealth', MenuPlace.wealth),
      (DsIcons.creditCard, 'Accounts & cards', MenuPlace.accounts),
      (DsIcons.target, 'Budget', MenuPlace.budget),
      (DsIcons.repeat, 'Subscriptions', MenuPlace.subscriptions),
      (DsIcons.banknote, 'Loans & EMIs', MenuPlace.loans),
      (DsIcons.piggyBank, 'Savings goals', MenuPlace.savingsGoals),
      (DsIcons.sparkles, 'Ask AI', MenuPlace.ask),
      (DsIcons.alertTriangle, 'Entries to check', MenuPlace.check),
      (DsIcons.lock, 'Blocked', MenuPlace.blocked),
      (DsIcons.sliders, 'Settings', MenuPlace.settings),
      (DsIcons.info, 'About', MenuPlace.about),
    ];
    return Scaffold(
      backgroundColor: c.bg,
      appBar: AppBar(title: const Text('Everything')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.fromLTRB(Ds.pagePadPhone, 16, Ds.pagePadPhone, 24),
          children: [
            _ProfileHero(name: name, email: email, onTap: () => onOpen(MenuPlace.profile)),
            const SizedBox(height: 16),
            LayoutBuilder(
              builder: (context, box) {
                // Three across on a phone; more on anything wider, so the
                // tiles keep their size and the page keeps its width.
                final columns = (box.maxWidth / 124).floor().clamp(3, 8);
                const gap = 10.0;
                final width = (box.maxWidth - gap * (columns - 1)) / columns;
                return Wrap(
                  spacing: gap,
                  runSpacing: gap,
                  children: [
                    for (final (glyph, label, place) in tiles)
                      SizedBox(
                        width: width,
                        height: 112,
                        child: _Tile(glyph: glyph, label: label, onTap: () => onOpen(place)),
                      ),
                  ],
                );
              },
            ),
            const SizedBox(height: 20),
            OutlinedButton.icon(
              onPressed: onLogOut,
              icon: Icon(Icons.logout_rounded, size: 18, color: c.crit),
              label: Text('Log out', style: TextStyle(color: c.crit)),
            ),
            const SizedBox(height: 20),
            const Center(child: DsLogo(size: 28)),
          ],
        ),
      ),
    );
  }
}

/// Who is signed in, on the hero colour; tapping it opens Profile.
class _ProfileHero extends StatelessWidget {
  final String? name;
  final String? email;
  final VoidCallback onTap;

  const _ProfileHero({this.name, this.email, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final shown = name?.trim().isNotEmpty ?? false ? name!.trim() : (email ?? 'Your profile');
    final initial = shown.isEmpty ? '?' : shown.characters.first.toUpperCase();
    return Material(
      color: c.hero,
      borderRadius: BorderRadius.circular(Ds.rXl),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(18),
          child: Row(
            children: [
              CircleAvatar(
                radius: 28,
                backgroundColor: c.heroTx,
                child: Text(initial, style: dsDisplay(context, 24, color: c.hero)),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(shown, maxLines: 1, overflow: TextOverflow.ellipsis, style: dsDisplay(context, 22, color: c.heroTx)),
                    const SizedBox(height: 2),
                    Text(
                      email != null && email != shown ? email! : 'View profile',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 13, height: 18 / 13, color: c.heroSub),
                    ),
                  ],
                ),
              ),
              DsIcon(DsIcons.chevronRight, size: 18, color: c.heroTx),
            ],
          ),
        ),
      ),
    );
  }
}

class _Tile extends StatelessWidget {
  final DsGlyph glyph;
  final String label;
  final VoidCallback onTap;

  const _Tile({required this.glyph, required this.label, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return Material(
      color: c.sf,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Ds.rXl), side: BorderSide(color: c.ln)),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 100),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 14),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Container(
                  width: 42,
                  height: 42,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(color: c.sunk, shape: BoxShape.circle),
                  child: DsIcon(glyph, size: 20, color: c.ac),
                ),
                const SizedBox(height: 8),
                Text(
                  label,
                  textAlign: TextAlign.center,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 12.5, height: 16 / 12.5, fontWeight: FontWeight.w700, color: c.tx),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
