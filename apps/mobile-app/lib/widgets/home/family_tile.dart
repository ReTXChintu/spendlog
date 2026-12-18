import 'package:flutter/material.dart';
import '../../models/models.dart';
import '../../utils/format.dart';
import '../ds/ds.dart';
import 'home_grid.dart';

/// What went on the family this month, from Home: the total and the
/// three members most spent on.
class FamilyTile extends StatelessWidget {
  const FamilyTile({super.key, required this.family, required this.onTap});

  final FamilySpend family;
  final VoidCallback onTap;

  static const _shown = 3;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final top = ([...family.members]..sort((a, b) => b.amountMinor - a.amountMinor))
        .where((member) => member.amountMinor > 0)
        .take(_shown)
        .toList();
    return HomeTile(
      key: const ValueKey('family-tile'),
      label: 'Family this month',
      icon: DsIcons.home,
      onTap: onTap,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          TileFigure(formatMoney(family.totalMinor)),
          const SizedBox(height: 2),
          Text('spent on them · still your spending',
              style: kNum.copyWith(fontSize: 12, height: 16 / 12, color: c.tx3)),
          if (top.isEmpty) ...[
            const SizedBox(height: 8),
            Text('Nothing marked for the family yet. Open a payment and choose who it was for.',
                style: TextStyle(fontSize: 13, height: 18 / 13, color: c.tx3)),
          ] else ...[
            const SizedBox(height: 10),
            for (final member in top)
              Padding(
                padding: const EdgeInsets.only(bottom: 6),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(member.label,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(fontSize: 13, height: 18 / 13, color: c.tx2)),
                    ),
                    Text(formatMoneyShort(member.amountMinor),
                        style: kNum.copyWith(fontSize: 13, fontWeight: FontWeight.w600, color: c.tx)),
                  ],
                ),
              ),
          ],
        ],
      ),
    );
  }
}
