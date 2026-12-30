import 'package:flutter/material.dart';
import '../../models/deal_models.dart';
import '../../services/deals_service.dart';
import '../ds/ds.dart';

/// "Deals for you": a few cards across the top of Home and Deals, soonest
/// to matter first - a coupon about to run out, something saved for a shop
/// paid often, a lounge visit that will be lost, an offer found online.
///
/// It stays away until the feed has answered and has something to show.
class DealsStrip extends StatelessWidget {
  const DealsStrip({super.key, this.onSeeAll, this.padding = EdgeInsets.zero});

  /// Opens Deals. Left out on the Deals screen itself.
  final VoidCallback? onSeeAll;
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: DealsService.instance,
      builder: (context, _) {
        final strip = DealsService.instance.value?.strip ?? const <DealStripCard>[];
        if (strip.isEmpty) return const SizedBox.shrink();

        return Padding(
          padding: padding,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              DsSectionHeader(
                'Deals for you',
                trailing: onSeeAll == null
                    ? null
                    : TextButton(
                        onPressed: onSeeAll,
                        style: TextButton.styleFrom(minimumSize: const Size(48, 44)),
                        child: const Text('See all'),
                      ),
              ),
              const SizedBox(height: 10),
              // As tall as its tallest card, whatever the text size.
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                clipBehavior: Clip.none,
                child: IntrinsicHeight(
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      for (var i = 0; i < strip.length; i++) ...[
                        if (i > 0) const SizedBox(width: 10),
                        _StripCard(card: strip[i], onTap: onSeeAll),
                      ],
                    ],
                  ),
                ),
              ),
            ],
          ),
        );
      },
    );
  }
}

class _StripCard extends StatelessWidget {
  const _StripCard({required this.card, this.onTap});

  final DealStripCard card;
  final VoidCallback? onTap;

  DsTone get _tone => switch (card.kind) {
        'EXPIRING' => DsTone.warn,
        'BENEFIT' => DsTone.good,
        'FOUND' => DsTone.neutral,
        _ => DsTone.ac,
      };

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return SizedBox(
      width: 224,
      child: Semantics(
        button: onTap != null,
        label: '${card.tag}. ${card.title}. ${card.detail}',
        excludeSemantics: true,
        child: DsCard(
          padding: const EdgeInsets.all(14),
          onTap: onTap,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              DsBadge(card.tag, tone: _tone),
              const SizedBox(height: 8),
              Text(
                card.title,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 15, height: 20 / 15, fontWeight: FontWeight.w700, color: c.tx),
              ),
              const SizedBox(height: 2),
              Text(
                card.detail,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 13, height: 18 / 13, color: c.tx2),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
