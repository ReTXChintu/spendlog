import 'package:flutter/material.dart';
import '../models/models.dart';
import '../services/api_client.dart';
import '../utils/format.dart';
import '../widgets/ds/ds.dart';
import '../widgets/family_sheets.dart';
import '../widgets/state_block.dart';
import 'transactions_screen.dart';

/// The family, and what went on each of them in a month: the user's own
/// month, salary day to salary day, like every other monthly figure.
class FamilyScreen extends StatefulWidget {
  const FamilyScreen({super.key, this.embedded = false});

  /// Inside the Circle tab: the tab's own bar already names the place.
  final bool embedded;

  @override
  State<FamilyScreen> createState() => _FamilyScreenState();
}

class _FamilyScreenState extends State<FamilyScreen> {
  FamilySpend? _spend;
  bool _failed = false;

  /// YYYY-MM, or null for the month running.
  String? _month;
  String? _current;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final json = await ApiClient.instance.get('/family-members${_month == null ? '' : '?month=$_month'}');
      final spend = FamilySpend.maybe(json);
      if (!mounted) return;
      setState(() {
        _spend = spend;
        _current ??= spend?.monthKey;
        _failed = false;
      });
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  static String _shift(String month, int by) {
    final year = int.parse(month.substring(0, 4));
    final index = year * 12 + int.parse(month.substring(5, 7)) - 1 + by;
    return '${index ~/ 12}-${(index % 12 + 1).toString().padLeft(2, '0')}';
  }

  void _go(int by) {
    final shown = _spend?.monthKey;
    if (shown == null) return;
    setState(() => _month = _shift(shown, by));
    _load();
  }

  Future<void> _edit([FamilyMember? member]) async {
    if (await editFamilyMember(context, member) != null) await _load();
  }

  void _open(FamilyMember member) {
    Navigator.of(context).push(MaterialPageRoute<void>(
      builder: (_) => TransactionsScreen(initialFamilyMemberId: member.id, initialMonthKey: _spend?.monthKey),
    ));
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final spend = _spend;
    return Scaffold(
      backgroundColor: c.bg,
      appBar: widget.embedded ? null : AppBar(title: const Text('Family')),
      floatingActionButton: FloatingActionButton.extended(
        heroTag: 'add-family',
        onPressed: () => _edit(),
        icon: const DsIcon(DsIcons.plus, size: 20),
        label: const Text('Add someone'),
      ),
      body: spend == null
          ? (_failed
              ? StateBlock(
                  icon: Icons.wifi_off,
                  warn: true,
                  title: "Couldn't load your family",
                  body: 'The connection failed. Check your internet and try again.',
                  actionLabel: 'Retry',
                  onAction: _load,
                )
              : const Center(child: DsSpinner()))
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 96),
                children: [
                  Row(
                    children: [
                      IconButton(
                        key: const ValueKey('family-month-back'),
                        tooltip: 'Month before',
                        onPressed: () => _go(-1),
                        icon: const DsIcon(DsIcons.chevronLeft, size: 20),
                      ),
                      Expanded(
                        child: Text(
                          spend.monthKey.isEmpty ? '' : formatMonthLabel(spend.monthKey),
                          textAlign: TextAlign.center,
                          style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: c.tx),
                        ),
                      ),
                      IconButton(
                        tooltip: 'Month after',
                        onPressed: spend.monthKey == _current ? null : () => _go(1),
                        icon: const DsIcon(DsIcons.chevronRight, size: 20),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  DsCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const DsLabel('Spent on the family'),
                        const SizedBox(height: 4),
                        Text(formatMoney(spend.totalMinor),
                            style: kNum.copyWith(fontFamily: c.display, fontFamilyFallback: const [Ds.sans], fontSize: 28, height: 34 / 28, fontWeight: FontWeight.w800, color: c.tx)),
                        const SizedBox(height: 4),
                        Text('Still your spending. Nobody owes anything.',
                            style: TextStyle(fontSize: 12, height: 16 / 12, color: c.tx3)),
                      ],
                    ),
                  ),
                  const SizedBox(height: 16),
                  if (spend.members.isEmpty)
                    DsEmpty(
                      icon: DsIcons.users,
                      message: 'Add the people you pay for - Mother, Brother, anyone - and mark any payment as for them.',
                      actionLabel: 'Add someone',
                      onAction: () => _edit(),
                    )
                  else
                    DsCard(
                      padding: EdgeInsets.zero,
                      clip: true,
                      child: Column(
                        children: [
                          for (final (i, member) in ([...spend.members]..sort((a, b) => b.amountMinor - a.amountMinor)).indexed)
                            _MemberRow(
                              member: member,
                              share: spend.totalMinor == 0 ? 0 : member.amountMinor / spend.totalMinor,
                              last: i == spend.members.length - 1,
                              onTap: () => _open(member),
                              onEdit: () => _edit(member),
                            ),
                        ],
                      ),
                    ),
                ],
              ),
            ),
    );
  }
}

class _MemberRow extends StatelessWidget {
  const _MemberRow({required this.member, required this.share, required this.onTap, required this.onEdit, this.last = false});

  final FamilyMember member;
  final double share;
  final VoidCallback onTap;
  final VoidCallback onEdit;
  final bool last;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return InkWell(
      key: ValueKey('family-member-${member.id}'),
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.fromLTRB(16, 12, 4, 12),
        decoration: BoxDecoration(border: last ? null : Border(bottom: BorderSide(color: c.ln))),
        child: Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(member.name, style: TextStyle(fontSize: 15, height: 20 / 15, fontWeight: FontWeight.w600, color: c.tx)),
                  Text(
                    [if (member.relation.isNotEmpty) member.relation, '${member.count} ${member.count == 1 ? 'payment' : 'payments'}'].join(' · '),
                    style: TextStyle(fontSize: 12, height: 16 / 12, color: c.tx3),
                  ),
                  const SizedBox(height: 6),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(2),
                    child: LinearProgressIndicator(value: share, minHeight: 4, backgroundColor: c.sf2, color: c.ac),
                  ),
                ],
              ),
            ),
            const SizedBox(width: 12),
            Text(formatMoneyShort(member.amountMinor),
                style: kNum.copyWith(fontSize: 15, fontWeight: FontWeight.w600, color: c.tx)),
            IconButton(
              tooltip: 'Edit ${member.name}',
              onPressed: onEdit,
              icon: DsIcon(DsIcons.pencil, size: 18, color: c.tx3),
            ),
          ],
        ),
      ),
    );
  }
}
