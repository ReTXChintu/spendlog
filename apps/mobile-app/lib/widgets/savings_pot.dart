import 'package:flutter/material.dart';
import '../models/models.dart';
import '../utils/format.dart';
import 'ds/ds.dart';

/// "Put ₹300 back into savings": shown while an account holds less than the
/// savings games put into it. Spending the other money in the account never
/// brings this up; only money the games saved has to go back.
class PutBackCallout extends StatelessWidget {
  const PutBackCallout({super.key, required this.pot, this.action});

  final SavingsPot pot;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final back = pot.alreadyBackMinor;
    return DsCallout(
      tone: DsTone.crit,
      title: 'Put ${formatMoneyUp(pot.putBackMinor)} back into savings',
      detail: '${pot.accountLabel} holds less than the ${formatMoneyShort(pot.gamesMinor)} your games saved'
          '${pot.since == null ? '' : ', since ${formatIsoShortDate(pot.since!)}'}. '
          '${back > 0 ? '${formatMoneyShort(back)} is back already. ' : ''}'
          'Transfer it back as soon as you can.',
      action: action,
    );
  }
}

/// What the savings games have put into one account, game by game, apart
/// from any other money in it.
class SavingsPotCard extends StatelessWidget {
  const SavingsPotCard({super.key, required this.pot});

  final SavingsPot pot;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final balance = pot.balanceMinor;
    final small = kNum.copyWith(fontSize: 13, height: 18 / 13, color: c.tx2);
    return DsCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const DsLabel('Saved by your games'),
          const SizedBox(height: 4),
          Text(
            formatMoneyShort(pot.gamesMinor),
            key: ValueKey('pot-${pot.accountId}'),
            style: kNum.copyWith(fontFamily: c.display, fontFamilyFallback: const [Ds.sans], fontSize: 34, height: 40 / 34, fontWeight: FontWeight.w800, letterSpacing: -0.5, color: c.tx),
          ),
          Text('in ${pot.accountLabel}', style: small),
          if (pot.games.length > 1 || pot.games.any((game) => game.savedMinor != pot.gamesMinor)) ...[
            const SizedBox(height: 10),
            for (final game in pot.games)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 2),
                child: Row(
                  children: [
                    Expanded(child: Text(game.name, style: small)),
                    Text(formatMoneyShort(game.savedMinor), style: small.copyWith(color: c.tx, fontWeight: FontWeight.w600)),
                  ],
                ),
              ),
          ],
          const SizedBox(height: 10),
          Divider(height: 1, color: c.ln),
          const SizedBox(height: 10),
          Text(
            balance == null
                ? 'Give this account a starting balance in Accounts, and SpendLog can tell you when money saved by your games is taken out.'
                : pot.putBackMinor > 0
                    ? 'The account holds ${formatMoneyShort(balance)}.'
                    : 'The account holds ${formatMoneyShort(balance)}: ${formatMoneyShort(pot.otherMinor ?? 0)} of it is other money, '
                        'yours to use. Dip below ${formatMoneyShort(pot.gamesMinor)} and SpendLog asks you to put it back.',
            style: kNum.copyWith(fontSize: 12, height: 16 / 12, color: c.tx3),
          ),
          if (pot.putBackMinor > 0) ...[const SizedBox(height: 12), PutBackCallout(pot: pot)],
        ],
      ),
    );
  }
}
