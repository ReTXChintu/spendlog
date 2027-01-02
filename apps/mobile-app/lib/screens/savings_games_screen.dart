import 'package:flutter/material.dart';
import '../models/models.dart';
import '../services/api_client.dart';
import '../utils/format.dart';
import '../widgets/ds/ds.dart';
import '../widgets/savings_pot.dart';
import '../widgets/state_block.dart';
import 'accounts_screen.dart';
import 'savings_amount_game_screen.dart';
import 'savings_game_screen.dart';
import 'savings_game_start_screens.dart';

/// Savings games: ways of putting money into savings a little at a time.
/// Each kind the server lists gets a card with a line on what it is, the
/// user's own games of it to open, and Start. Nothing about a game runs
/// until the user starts it. A tile game is one a year (this year's, or
/// from December next year's); any other is one game that runs until left.
class SavingsGamesScreen extends StatefulWidget {
  const SavingsGamesScreen({super.key, this.embedded = false, this.header});

  /// Inside the Play tab: the tab's own bar already names the place.
  final bool embedded;

  /// What sits above the games in the Play tab: the level, today's quests
  /// and the family league. It scrolls with them.
  final Widget? header;

  @override
  State<SavingsGamesScreen> createState() => _SavingsGamesScreenState();
}

class _SavingsGamesScreenState extends State<SavingsGamesScreen> {
  SavingsGamesList? _list;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final json = await ApiClient.instance.get('/savings-games') as Map<String, dynamic>;
      if (!mounted) return;
      setState(() {
        _list = SavingsGamesList.fromJson(json);
        _failed = false;
      });
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  Future<void> _open(SavingsGame game) async {
    await Navigator.of(context).push(MaterialPageRoute(
      builder: (_) => game.isTile ? SavingsGameScreen(gameId: game.id, initial: game) : AmountGameScreen(gameId: game.id, initial: game),
    ));
    await _load();
  }

  Future<void> _start(SavingsGameKind kind) async {
    final list = _list;
    if (list == null) return;
    final taken = list.gamesOf(kind.kind).map((game) => game.year).toSet();
    final game = kind.isTile
        ? await StartSavingsGameScreen.open(
            context,
            kind: kind,
            years: list.years.where((year) => !taken.contains(year)).toList(),
            accounts: list.savingsAccounts,
          )
        : await StartAmountGameScreen.open(context, kind: kind, accounts: list.savingsAccounts);
    if (game == null || !mounted) return;
    await _load();
    if (mounted) await _open(game);
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final list = _list;
    return Scaffold(
      backgroundColor: c.bg,
      appBar: widget.embedded ? null : AppBar(title: const Text('Savings games')),
      body: switch ((list, _failed)) {
        (null, true) => StateBlock(
            icon: DsIcons.alertTriangle,
            title: "Couldn't load your games",
            body: 'Check your connection and try again.',
            actionLabel: 'Retry',
            onAction: () {
              setState(() => _failed = false);
              _load();
            },
            warn: true,
          ),
        (null, _) => widget.header == null
            ? const Center(child: CircularProgressIndicator())
            // The quests do not wait for the games to load.
            : ListView(
                padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
                children: [
                  widget.header!,
                  const SizedBox(height: 20),
                  const DsSkeletonRows(count: 3, caption: 'Loading your games…'),
                ],
              ),
        (final SavingsGamesList list, _) => RefreshIndicator(
            onRefresh: _load,
            child: LayoutBuilder(
              builder: (context, constraints) {
                final wide = constraints.maxWidth >= 720;
                final side = wide ? 24.0 : 16.0;
                // Two columns of cards when there is room for them.
                final cardWidth = wide ? (constraints.maxWidth - side * 2 - kCardGap) / 2 : constraints.maxWidth - side * 2;
                return ListView(
                  padding: EdgeInsets.fromLTRB(side, 16, side, 32),
                  physics: const AlwaysScrollableScrollPhysics(),
                  children: [
                    if (widget.header != null) ...[
                      widget.header!,
                      const SizedBox(height: 20),
                      const DsSectionHeader('Savings games'),
                      const SizedBox(height: 6),
                    ],
                    Text(
                      'Small transfers into savings, made into a game. SpendLog counts the transfers it sees going '
                      'into your savings account, so there is nothing to tick off by hand.',
                      style: TextStyle(fontSize: 13, height: 18 / 13, color: c.tx2),
                    ),
                    const SizedBox(height: 16),
                    Wrap(
                      spacing: kCardGap,
                      runSpacing: kCardGap,
                      children: [
                        // What is put away so far, before the ways to add to it.
                        for (final pot in list.pots)
                          SizedBox(width: list.pots.length == 1 ? double.infinity : cardWidth, child: SavingsPotCard(pot: pot)),
                        for (final kind in list.kinds)
                          SizedBox(
                            width: cardWidth,
                            child: _KindCard(
                              kind: kind,
                              games: list.gamesOf(kind.kind),
                              canStart: kind.isTile
                                  ? list.years.any((year) => !list.gamesOf(kind.kind).any((game) => game.year == year))
                                  : list.gamesOf(kind.kind).isEmpty,
                              onOpen: _open,
                              onStart: () => _start(kind),
                            ),
                          ),
                      ],
                    ),
                  ],
                );
              },
            ),
          ),
      },
    );
  }
}

/// A kind of game, the user's games of it, and "Start".
class _KindCard extends StatelessWidget {
  const _KindCard({required this.kind, required this.games, required this.canStart, required this.onOpen, required this.onStart});

  final SavingsGameKind kind;
  final List<SavingsGame> games;
  final bool canStart;
  final ValueChanged<SavingsGame> onOpen;
  final VoidCallback onStart;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return DsCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              DsIconTile(gameIcon(kind.kind), tone: DsTone.ac),
              const SizedBox(width: 12),
              Expanded(
                child: Text(kind.name, style: TextStyle(fontSize: 17, height: 24 / 17, fontWeight: FontWeight.w600, color: c.tx)),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Text(kind.blurb, style: TextStyle(fontSize: 13, height: 18 / 13, color: c.tx2)),
          for (final game in games) ...[
            const SizedBox(height: 12),
            game.isTile ? _GameRow(game: game, onTap: () => onOpen(game)) : _AmountGameRow(game: game, onTap: () => onOpen(game)),
          ],
          if (canStart) ...[
            const SizedBox(height: 12),
            Align(
              alignment: Alignment.centerLeft,
              child: games.isEmpty
                  ? FilledButton.icon(onPressed: onStart, icon: const DsIcon(DsIcons.plus, size: 18), label: const Text('Start'))
                  : OutlinedButton(onPressed: onStart, child: const Text('Start another year')),
            ),
          ],
        ],
      ),
    );
  }
}

/// The icon a kind of game goes by.
DsGlyph gameIcon(String kind) => switch (kind) {
      'NO_SPEND' => DsIcons.calendar,
      'ROUND_UP' => DsIcons.piggyBank,
      'LEFTOVER_SWEEP' => DsIcons.banknote,
      'MERCHANT_DETOX' => DsIcons.target,
      'RAISE_MATCH' => DsIcons.trendingUp,
      _ => DsIcons.trophy,
    };

/// One of the user's amount games: what it says about itself, in a line.
class _AmountGameRow extends StatelessWidget {
  const _AmountGameRow({required this.game, required this.onTap});

  final SavingsGame game;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return DsCard(
      color: c.sf2,
      onTap: onTap,
      padding: const EdgeInsets.all(14),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  game.isLeft ? 'Left · history only' : 'Since ${formatIsoShortDate(game.startedOn ?? '')}',
                  style: TextStyle(fontSize: 12, height: 16 / 12, color: c.tx3),
                ),
                const SizedBox(height: 2),
                Text(game.summary, style: kNum.copyWith(fontSize: 14, height: 20 / 14, fontWeight: FontWeight.w600, color: c.tx)),
              ],
            ),
          ),
          if (game.offers.isNotEmpty) ...[
            DsCountBadge(game.offers.length),
            const SizedBox(width: 4),
          ],
          if (game.isLeft) const DsBadge('Left'),
          const SizedBox(width: 4),
          DsIcon(DsIcons.chevronRight, size: 18, color: c.tx3),
        ],
      ),
    );
  }
}

/// One of the user's games: the year, saved of total, and the bar.
class _GameRow extends StatelessWidget {
  const _GameRow({required this.game, required this.onTap});

  final SavingsGame game;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final fraction = game.totalMinor > 0 ? game.savedMinor / game.totalMinor : 0.0;
    return DsCard(
      color: c.sf2,
      onTap: onTap,
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Text('${game.year}', style: kNum.copyWith(fontSize: 15, fontWeight: FontWeight.w600, color: c.tx)),
              if (game.multiplier > 1) ...[
                const SizedBox(width: 8),
                DsBadge('×${game.multiplier}', tone: DsTone.ac),
              ],
              const Spacer(),
              if (game.isComplete)
                const DsBadge('Done', tone: DsTone.good)
              else if (game.status == 'UPCOMING')
                const DsBadge('Starts 1 Jan')
              else if (game.isLeft)
                const DsBadge('Left')
              else if (game.status == 'OVER')
                const DsBadge('Over'),
              const SizedBox(width: 4),
              DsIcon(DsIcons.chevronRight, size: 18, color: c.tx3),
            ],
          ),
          const SizedBox(height: 10),
          DsMeter(value: fraction.clamp(0.0, 1.0), color: game.isComplete ? c.good : c.ac),
          const SizedBox(height: 6),
          Text(
            '${formatMoneyShort(game.savedMinor)} of ${formatMoneyShort(game.totalMinor)} · '
            '${game.paidCount} of ${game.tiles} tiles',
            style: kNum.copyWith(fontSize: 12, height: 16 / 12, color: c.tx2),
          ),
        ],
      ),
    );
  }
}

/// Start a game: the year, the multiplier with the total it makes, and the
/// savings account. Pops the new game, or null.
class StartSavingsGameScreen extends StatefulWidget {
  const StartSavingsGameScreen({super.key, required this.kind, required this.years, required this.accounts});

  final SavingsGameKind kind;
  final List<int> years;
  final List<SavingsAccountChoice> accounts;

  static Future<SavingsGame?> open(
    BuildContext context, {
    required SavingsGameKind kind,
    required List<int> years,
    required List<SavingsAccountChoice> accounts,
  }) =>
      Navigator.of(context).push<SavingsGame>(
        MaterialPageRoute(builder: (_) => StartSavingsGameScreen(kind: kind, years: years, accounts: accounts)),
      );

  @override
  State<StartSavingsGameScreen> createState() => _StartSavingsGameScreenState();
}

/// The multipliers offered as chips; anything else up to 100 is typed.
const List<int> kGameMultipliers = [1, 2, 5, 10];
const int kMaxGameMultiplier = 100;

/// 365, or 366 in a leap year.
int daysInYear(int year) => (year % 4 == 0 && year % 100 != 0) || year % 400 == 0 ? 366 : 365;

/// How many tiles a tile game's board has: a day each (365) or a week each (52).
int gameTiles(String kind, int year) => kind == 'WEEK_52' ? 52 : daysInYear(year);

/// What tile 1 is worth at a multiplier, in paise: ₹1 a day, or ₹100 a week.
int gameUnitMinor(String kind, int multiplier) => (kind == 'WEEK_52' ? 10000 : 100) * multiplier;

/// The whole year of tiles at a multiplier, in paise.
int gameTotalMinor(int year, int multiplier, {String kind = 'DAY_365'}) {
  final n = gameTiles(kind, year);
  return n * (n + 1) ~/ 2 * gameUnitMinor(kind, multiplier);
}

class _StartSavingsGameScreenState extends State<StartSavingsGameScreen> {
  late List<SavingsAccountChoice> _accounts = widget.accounts;
  late int? _year = widget.years.firstOrNull;
  int _multiplier = 1;
  bool _custom = false;
  final _customText = TextEditingController();
  late String? _accountId = widget.accounts.length == 1 ? widget.accounts.first.id : null;
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _customText.dispose();
    super.dispose();
  }

  /// The multiplier as chosen, or null while a typed one isn't a whole number from 1 to 100.
  int? get _chosen {
    if (!_custom) return _multiplier;
    final value = int.tryParse(_customText.text.trim());
    return value != null && value >= 1 && value <= kMaxGameMultiplier ? value : null;
  }

  /// Back from Accounts, where one may have just been marked as savings.
  Future<void> _openAccounts() async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const AccountsScreen()));
    try {
      final json = await ApiClient.instance.get('/savings-games') as Map<String, dynamic>;
      final accounts = SavingsGamesList.fromJson(json).savingsAccounts;
      if (!mounted) return;
      setState(() {
        _accounts = accounts;
        _accountId ??= accounts.length == 1 ? accounts.first.id : null;
      });
    } catch (_) {
      // The list stays as it was; Start says what is missing.
    }
  }

  Future<void> _start() async {
    final multiplier = _chosen;
    final error = _year == null
        ? 'You already have this game for every year it can start.'
        : multiplier == null
            ? 'Type a whole number from 1 to $kMaxGameMultiplier.'
            : _accounts.isEmpty
                ? 'Mark one of your accounts as savings first.'
                : _accountId == null
                    ? 'Pick the savings account the money goes into.'
                    : null;
    if (error != null) return setState(() => _error = error);
    setState(() {
      _saving = true;
      _error = null;
    });
    final navigator = Navigator.of(context);
    try {
      final json = await ApiClient.instance.post('/savings-games', {
        'kind': widget.kind.kind,
        'year': _year,
        'multiplier': multiplier,
        'accountId': _accountId,
      });
      navigator.pop(SavingsGame.fromJson(json as Map<String, dynamic>));
    } catch (error) {
      if (mounted) {
        setState(() {
          _saving = false;
          _error = error is ApiException ? error.message : "Couldn't start the game.";
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final year = _year;
    final multiplier = _chosen;
    final kind = widget.kind.kind;
    final days = gameTiles(kind, year ?? 2026);
    final unit = multiplier == null ? 0 : gameUnitMinor(kind, multiplier);
    return Scaffold(
      backgroundColor: c.bg,
      appBar: AppBar(title: Text('Start ${widget.kind.name}')),
      body: ListView(
        padding: kPagePad,
        children: [
          DsCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (widget.years.length > 1)
                  DsField(
                    label: 'Year',
                    child: DsSegmented<int>(
                      segments: [for (final y in widget.years) (y, '$y')],
                      selected: year ?? widget.years.first,
                      onChanged: (value) => setState(() => _year = value),
                    ),
                  )
                else
                  DsField(
                    label: 'Year',
                    child: Text(
                      year == null ? '—' : '$year · 1 Jan – 31 Dec',
                      style: kNum.copyWith(fontSize: 15, fontWeight: FontWeight.w600, color: c.tx),
                    ),
                  ),
                const SizedBox(height: 16),
                DsField(
                  label: 'Multiplier',
                  help: kind == 'WEEK_52'
                      ? 'Tile n is worth n × ₹100 × this. It can change only until the first tile is paid.'
                      : 'Tile n is worth n × this many rupees. It can change only until the first tile is paid.',
                  child: Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      for (final m in kGameMultipliers)
                        DsChip(
                          label: '×$m',
                          selected: !_custom && _multiplier == m,
                          onTap: () => setState(() {
                            _custom = false;
                            _multiplier = m;
                          }),
                        ),
                      DsChip(label: 'Custom', selected: _custom, onTap: () => setState(() => _custom = true)),
                    ],
                  ),
                ),
                if (_custom) ...[
                  const SizedBox(height: 12),
                  DsField(
                    label: 'Custom multiplier (1 to $kMaxGameMultiplier)',
                    child: TextField(
                      key: const ValueKey('game-multiplier'),
                      controller: _customText,
                      autofocus: true,
                      keyboardType: TextInputType.number,
                      style: kNum.copyWith(fontSize: 15, color: c.tx),
                      decoration: const InputDecoration(prefixText: '× ', hintText: '3'),
                      onChanged: (_) => setState(() {}),
                    ),
                  ),
                ],
                const SizedBox(height: 16),
                const DsLabel('By 31 December'),
                const SizedBox(height: 4),
                Text(
                  multiplier == null || year == null ? '—' : formatMoneyShort(gameTotalMinor(year, multiplier, kind: kind)),
                  key: const ValueKey('game-total'),
                  style: kNum.copyWith(fontFamily: c.display, fontFamilyFallback: const [Ds.sans], fontSize: 34, height: 40 / 34, fontWeight: FontWeight.w800, letterSpacing: -0.5, color: c.tx),
                ),
                Text(
                  multiplier == null
                      ? 'Type a whole number to see the total.'
                      : '$days tiles, ${formatMoneyShort(unit)} to ${formatMoneyShort(days * unit)} · '
                          'about ${formatMoneyShort((gameTotalMinor(year ?? 2026, multiplier, kind: kind) / 12).round())} a month',
                  style: kNum.copyWith(fontSize: 12, height: 16 / 12, color: c.tx3),
                ),
                const SizedBox(height: 16),
                if (_accounts.isEmpty)
                  DsCallout(
                    tone: DsTone.warn,
                    title: 'Mark one of your accounts as savings first.',
                    detail: 'The game counts transfers into your savings account. In Accounts & cards, open the bank '
                        'account and switch on “This is my savings account”.',
                    action: TextButton(onPressed: _openAccounts, child: const Text('Open accounts')),
                  )
                else
                  DsField(
                    label: 'Money goes into',
                    help: 'Only transfers into this account from your own accounts count.',
                    child: _accounts.length == 1
                        ? Text(_accounts.first.label, style: kNum.copyWith(fontSize: 15, fontWeight: FontWeight.w600, color: c.tx))
                        : DropdownButtonFormField<String>(
                            key: const ValueKey('game-account'),
                            initialValue: _accountId,
                            isExpanded: true,
                            hint: const Text('Pick a savings account'),
                            items: [
                              for (final account in _accounts)
                                DropdownMenuItem(value: account.id, child: Text(account.label, overflow: TextOverflow.ellipsis)),
                            ],
                            onChanged: (value) => setState(() => _accountId = value),
                          ),
                  ),
              ],
            ),
          ),
          if (_error != null) ...[
            const SizedBox(height: 12),
            DsCallout(tone: DsTone.crit, title: _error!),
          ],
          const SizedBox(height: 20),
          FilledButton(
            onPressed: _saving ? null : _start,
            child: _saving
                ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                : const Text('Start the game'),
          ),
        ],
      ),
    );
  }
}
