import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../models/deal_models.dart';
import '../../models/models.dart';
import '../../services/deals_service.dart';
import '../ds/ds.dart';
import 'benefit_sheet.dart';

void _say(BuildContext context, String message, {SnackBarAction? action}) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(message), action: action));
}

/// "Ends today", "Ends in 3 days" - the same words the strip uses.
String endsWords(int daysLeft) {
  if (daysLeft <= 0) return 'Ends today';
  return daysLeft == 1 ? 'Ends tomorrow' : 'Ends in $daysLeft days';
}

/// When the last look online was, in a few words.
String lookedWords(DateTime at, {DateTime? now}) {
  final today = now ?? DateTime.now();
  final time = DateFormat('h:mm a').format(at).toLowerCase();
  final days = DateTime(today.year, today.month, today.day).difference(DateTime(at.year, at.month, at.day)).inDays;
  if (days <= 0) return 'Looked today, $time';
  if (days == 1) return 'Looked yesterday';
  return 'Looked ${DateFormat('d MMM').format(at)}';
}

/// Offers found online for the user's cards and usual shops.
///
/// Kept apart from what they have saved: nobody has checked these, so each
/// says where it was read and asks to be checked before it is used.
class FoundOnlineSection extends StatelessWidget {
  const FoundOnlineSection({super.key, required this.feed, this.onSaved});

  final DealsFeed feed;

  /// Called after a find is saved, so the list of saved perks can reload.
  final VoidCallback? onSaved;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final finder = feed.finder;
    final service = DealsService.instance;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        DsSectionHeader(
          'Found online',
          meta: finder.available && finder.enabled && finder.lookedAt != null ? lookedWords(finder.lookedAt!) : null,
        ),
        const SizedBox(height: 12),
        if (!finder.available)
          const DsCallout(
            tone: DsTone.neutral,
            icon: DsIcons.sparkles,
            title: 'Add a Gemini API key in Settings and SpendLog will look for offers on your cards '
                'and usual shops each morning.',
          )
        else ...[
          DsCard(
            padding: const EdgeInsets.fromLTRB(16, 8, 8, 8),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Look for offers online',
                            style: TextStyle(fontSize: 15, height: 20 / 15, fontWeight: FontWeight.w600, color: c.tx),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            'Each morning, for your cards and the shops you pay most. Uses your Gemini key.',
                            style: TextStyle(fontSize: 13, height: 18 / 13, color: c.tx3),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                    Semantics(
                      label: 'Look for offers online',
                      child: Switch(
                        value: finder.enabled,
                        onChanged: (on) async {
                          final problem = await service.setFinder(on);
                          if (problem != null && context.mounted) _say(context, problem);
                        },
                      ),
                    ),
                  ],
                ),
                if (finder.enabled)
                  Align(
                    alignment: Alignment.centerLeft,
                    child: Padding(
                      padding: const EdgeInsets.only(top: 4, bottom: 4),
                      child: OutlinedButton.icon(
                        onPressed: service.looking
                            ? null
                            : () async {
                                final message = await service.lookNow();
                                if (context.mounted) _say(context, message);
                              },
                        icon: service.looking ? const DsSpinner(size: 16) : const DsIcon(DsIcons.search, size: 16),
                        label: Text(service.looking ? 'Looking…' : 'Look now'),
                      ),
                    ),
                  ),
              ],
            ),
          ),
          if (finder.enabled && finder.problem != null) ...[
            const SizedBox(height: kCardGap),
            DsCallout(tone: DsTone.warn, icon: DsIcons.alertTriangle, title: finder.problem!),
          ],
          for (final find in feed.found) ...[
            const SizedBox(height: kCardGap),
            _FindCard(find: find, onSaved: onSaved),
          ],
          if (finder.enabled && feed.found.isEmpty && finder.problem == null)
            Padding(
              padding: const EdgeInsets.fromLTRB(4, 12, 4, 0),
              child: Text(
                finder.lookedAt == null
                    ? 'The first look runs tomorrow morning. Tap Look now to try it today.'
                    : 'Nothing found on the last look.',
                style: TextStyle(fontSize: 13, height: 18 / 13, color: c.tx3),
              ),
            ),
        ],
      ],
    );
  }
}

class _FindCard extends StatelessWidget {
  const _FindCard({required this.find, this.onSaved});

  final DealFind find;
  final VoidCallback? onSaved;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    // The title usually names the shop already; it is not said twice.
    final named = find.merchant != null && find.title.toLowerCase().contains(find.merchant!.toLowerCase());
    final where = [
      if (find.merchant != null && !named) find.merchant!,
      if (find.cardName != null) 'With your ${find.cardName}',
    ].join(' · ');
    final page = find.sourceUrl == null ? null : Uri.tryParse(find.sourceUrl!);

    return DsCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      find.title,
                      style: TextStyle(fontSize: 15, height: 20 / 15, fontWeight: FontWeight.w700, color: c.tx),
                    ),
                    if (where.isNotEmpty) ...[
                      const SizedBox(height: 2),
                      Text(where, style: TextStyle(fontSize: 13, height: 18 / 13, color: c.tx2)),
                    ],
                  ],
                ),
              ),
              if (find.daysLeft != null) ...[
                const SizedBox(width: 8),
                DsBadge(endsWords(find.daysLeft!), tone: find.daysLeft! <= 2 ? DsTone.warn : DsTone.neutral),
              ],
            ],
          ),
          if (find.code != null) ...[
            const SizedBox(height: 10),
            DealCodeStrip(code: find.code!),
          ],
          const SizedBox(height: 4),
          Row(
            children: [
              Expanded(
                child: Text(
                  find.sourceName == null
                      ? 'Found online. Check it before you use it.'
                      : 'Found on ${find.sourceName}. Check it before you use it.',
                  style: TextStyle(fontSize: 12, height: 16 / 12, color: c.tx3),
                ),
              ),
              if (page != null)
                IconButton(
                  tooltip: 'Open the page it was found on',
                  onPressed: () => launchUrl(page, mode: LaunchMode.externalApplication),
                  icon: DsIcon(DsIcons.link, size: 20, color: c.ac),
                ),
            ],
          ),
          const SizedBox(height: 2),
          // Wraps rather than squeezes when the text is set large.
          Wrap(
            spacing: 4,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              FilledButton(
                onPressed: () async {
                  final problem = await DealsService.instance.save(find);
                  if (!context.mounted) return;
                  _say(context, problem ?? 'Saved to your perks.');
                  if (problem == null) onSaved?.call();
                },
                style: FilledButton.styleFrom(minimumSize: const Size(64, 44)),
                child: const Text('Save'),
              ),
              TextButton(
                onPressed: () async {
                  final problem = await DealsService.instance.dismiss(find);
                  if (problem != null && context.mounted) _say(context, problem);
                },
                style: TextButton.styleFrom(minimumSize: const Size(64, 44), foregroundColor: c.tx2),
                child: const Text('Not for me'),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// A coupon code on a dashed strip. Tapping it copies the code.
class DealCodeStrip extends StatelessWidget {
  const DealCodeStrip({super.key, required this.code});

  final String code;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return Semantics(
      button: true,
      label: 'Copy code $code',
      excludeSemantics: true,
      child: InkWell(
        borderRadius: BorderRadius.circular(Ds.rMd),
        onTap: () {
          Clipboard.setData(ClipboardData(text: code));
          _say(context, 'Copied $code');
        },
        child: DsDashedBorder(
          radius: Ds.rMd,
          strokeWidth: 1.5,
          child: Container(
            constraints: const BoxConstraints(minHeight: 44),
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    code,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: kMono.copyWith(fontSize: 15, fontWeight: FontWeight.w600, letterSpacing: 1, color: c.tx),
                  ),
                ),
                Text('Copy', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: c.ac)),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// What the cards themselves give: which one to reach for today, and the
/// counted benefits on each - lounge visits left, fuel waiver used.
class CardPerksSection extends StatelessWidget {
  const CardPerksSection({super.key, required this.feed, required this.cards});

  final DealsFeed feed;

  /// The user's credit cards, for adding benefits to.
  final List<Account> cards;

  Future<void> _manage(BuildContext context) => CardBenefitsSheet.open(context, cards: cards);

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final toCheck = feed.benefits.where((benefit) => benefit.needsReview).length;
    final rows = <Widget>[
      if (feed.cardTodayName != null && feed.cardTodayFloatDays != null)
        _PerkLine(
          title: 'Which card today',
          detail: '${feed.cardTodayName}, ${feed.cardTodayFloatDays} days to pay',
          trailing: const DsBadge('Best', tone: DsTone.good),
        ),
      for (final benefit in feed.benefits) _BenefitLine(benefit: benefit),
    ];

    // With no credit card there is nothing to say here at all.
    if (cards.isEmpty && rows.isEmpty) return const SizedBox.shrink();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        DsSectionHeader(
          'Card perks',
          trailing: cards.isEmpty || feed.benefits.isEmpty
              ? null
              : TextButton(
                  onPressed: () => _manage(context),
                  style: TextButton.styleFrom(minimumSize: const Size(48, 44)),
                  child: const Text('Edit'),
                ),
        ),
        const SizedBox(height: 12),
        if (toCheck > 0) ...[
          DsCallout(
            tone: DsTone.ac,
            icon: DsIcons.sparkles,
            title: '$toCheck ${toCheck == 1 ? 'benefit was' : 'benefits were'} filled in by AI from the '
                "card's name. Check ${toCheck == 1 ? 'it' : 'them'} against your card.",
            action: Padding(
              padding: const EdgeInsets.only(top: 4),
              child: OutlinedButton(
                onPressed: () => _manage(context),
                style: OutlinedButton.styleFrom(minimumSize: const Size(64, 36)),
                child: const Text('Check them'),
              ),
            ),
          ),
          const SizedBox(height: kCardGap),
        ],
        if (rows.isNotEmpty)
          DsCard(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
            child: Column(
              children: [
                for (var i = 0; i < rows.length; i++) ...[
                  if (i > 0) Divider(height: 1, thickness: 1, color: c.ln),
                  rows[i],
                ],
              ],
            ),
          ),
        if (cards.isNotEmpty && feed.benefits.isEmpty) ...[
          if (rows.isNotEmpty) const SizedBox(height: kCardGap),
          DsCard(
            dashed: true,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Lounge visits and fuel waiver',
                  style: TextStyle(fontSize: 15, height: 20 / 15, fontWeight: FontWeight.w700, color: c.tx),
                ),
                const SizedBox(height: 2),
                Text(
                  "Add what each card gives and SpendLog counts what is left. AI can fill it in from the card's name.",
                  style: TextStyle(fontSize: 13, height: 18 / 13, color: c.tx2),
                ),
                const SizedBox(height: 10),
                OutlinedButton(onPressed: () => _manage(context), child: const Text('Add card benefits')),
              ],
            ),
          ),
        ],
      ],
    );
  }
}

class _PerkLine extends StatelessWidget {
  const _PerkLine({required this.title, required this.detail, this.trailing, this.badge});

  final String title;
  final String detail;
  final Widget? trailing;
  final Widget? badge;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 56),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Row(
                    children: [
                      Flexible(
                        child: Text(
                          title,
                          style: TextStyle(fontSize: 15, height: 20 / 15, fontWeight: FontWeight.w600, color: c.tx),
                        ),
                      ),
                      if (badge != null) ...[const SizedBox(width: 8), badge!],
                    ],
                  ),
                  Text(detail, style: TextStyle(fontSize: 13, height: 18 / 13, color: c.tx2)),
                ],
              ),
            ),
            if (trailing != null) ...[const SizedBox(width: 8), trailing!],
          ],
        ),
      ),
    );
  }
}

class _BenefitLine extends StatelessWidget {
  const _BenefitLine({required this.benefit});

  final CardBenefit benefit;

  Future<void> _use(BuildContext context) async {
    final problem = await DealsService.instance.useBenefit(benefit);
    if (!context.mounted) return;
    if (problem != null) return _say(context, problem);
    _say(
      context,
      'Marked one used.',
      action: SnackBarAction(label: 'Undo', onPressed: () => DealsService.instance.useBenefit(benefit, undo: true)),
    );
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final canUse = benefit.isCount && (benefit.left ?? 0) > 0;
    return _PerkLine(
      title: benefit.title,
      detail: '${benefit.cardName} · ${benefit.detail}',
      badge: benefit.needsReview ? const DsBadge('To check', tone: DsTone.warn) : null,
      trailing: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            benefit.value,
            style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700, color: c.tx, fontFeatures: Ds.tabular),
          ),
          if (benefit.isCount)
            IconButton(
              tooltip: 'Used one',
              onPressed: canUse ? () => _use(context) : null,
              icon: DsIcon(DsIcons.check, size: 20, color: canUse ? c.ac : c.tx3),
            ),
        ],
      ),
    );
  }
}
