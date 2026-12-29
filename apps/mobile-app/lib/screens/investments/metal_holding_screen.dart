import 'package:flutter/material.dart';
import '../../models/fund_models.dart';
import '../../models/metal_models.dart';
import '../../models/models.dart' show MetalBuy;
import '../../services/api_client.dart';
import '../../utils/format.dart';
import '../../widgets/ds/ds.dart';
import '../../widgets/funds/fund_form.dart';
import '../../widgets/funds/fund_text.dart';
import '../../widgets/funds/fund_widgets.dart';
import '../../widgets/funds/sip_history.dart';
import '../../widgets/state_block.dart';
import 'link_sheets.dart';
import 'mine_tab.dart';

/// Under a gold or silver SIP's fields: what an instalment buys, and how a
/// real payment takes its place.
const metalSipFootnote = "Each month's instalment buys grams at that day's IBJA rate with 3% GST. Payments to the "
    'seller under "Bought from", or matched to a SIP in Budget, replace the scheduled ones at what was really paid.';

/// "0.0689 g at ₹14,512/g", for a month of the SIP timeline.
String describeMetalMonth(SipPlanMonth month) {
  final grams = month.units;
  final rate = month.nav;
  return switch (month.status) {
    SipMonthStatus.invested when month.covered => 'In the grams held at the start',
    SipMonthStatus.invested => [
        'Bought',
        if (grams != null && rate != null) '${formatGrams(grams)} at ${formatMoneyShort((rate * 100).round())}/g',
        if (month.markedSkipped) 'paid though marked skipped',
      ].join(' · '),
    SipMonthStatus.skipped => 'Skipped',
    SipMonthStatus.paused => 'Paused',
    SipMonthStatus.pendingNav => 'No rate kept for ${formatIsoShortDate(month.due)}',
    _ => 'Upcoming · due ${formatIsoShortDate(month.due)}',
  };
}

/// One gold or silver holding: what it's worth, how it's added to - a SIP,
/// payments to its seller, a SIP from Budget - its SIP month by month, and
/// every line of its history.
class MetalHoldingScreen extends StatefulWidget {
  const MetalHoldingScreen({super.key, required this.holdingId, this.initial});

  final String holdingId;

  /// The list's copy, to draw the header while the page loads.
  final MetalHolding? initial;

  @override
  State<MetalHoldingScreen> createState() => _MetalHoldingScreenState();
}

class _MetalHoldingScreenState extends State<MetalHoldingScreen> {
  MetalHoldingDetail? _detail;
  bool _failed = false;
  String? _error;
  final _busy = <String>{};

  String get _path => '/metals/holdings/${widget.holdingId}';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final json = await ApiClient.instance.get(_path) as Map<String, dynamic>;
      if (mounted) {
        setState(() {
          _detail = MetalHoldingDetail.fromJson(json);
          _failed = false;
        });
      }
    } catch (error) {
      if (!mounted) return;
      // Deleted from its editor: nothing left to show.
      if (error is ApiException && error.statusCode == 404) {
        Navigator.of(context).pop();
        return;
      }
      setState(() {
        _failed = true;
        _error = error is ApiException ? error.message : null;
      });
    }
  }

  void _toast(String message) {
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(message)));
  }

  String _explain(Object error, String fallback) => error is ApiException && error.message.isNotEmpty ? error.message : fallback;

  /// Runs a change that answers with the holding's page, and shows it.
  Future<void> _apply(String key, Future<dynamic> Function() call, {String? done, String failed = "Couldn't save that."}) async {
    setState(() => _busy.add(key));
    try {
      final json = await call();
      if (!mounted) return;
      if (json is Map<String, dynamic>) {
        setState(() => _detail = MetalHoldingDetail.fromJson(json));
      } else {
        await _load();
      }
      if (done != null) _toast(done);
    } catch (error) {
      if (mounted) _toast(_explain(error, failed));
    } finally {
      if (mounted) setState(() => _busy.remove(key));
    }
  }

  Future<void> _editHolding() async {
    final holding = _detail?.holding ?? widget.initial;
    if (holding == null) return;
    if (await editMetalHolding(context, holding) && mounted) await _load();
  }

  Future<void> _editSip() async {
    final holding = _detail?.holding ?? widget.initial;
    if (holding == null) return;
    final json = await Navigator.of(context).push<Map<String, dynamic>>(
      MaterialPageRoute(builder: (_) => MetalSipScreen(holding: holding)),
    );
    if (json != null && mounted) setState(() => _detail = MetalHoldingDetail.fromJson(json));
  }

  String get _sipPath => '$_path/sip';

  Future<void> _changeAmount() async {
    final sip = _detail?.holding.sip;
    if (sip == null) return;
    final body = await showDialog<Map<String, dynamic>>(context: context, builder: (_) => SipChangeDialog(sip: sip));
    if (body == null || !mounted) return;
    await _apply(
      'sip-change',
      () => ApiClient.instance.post('$_sipPath/change', body),
      done: 'SIP amount changed from ${sipMonthLabel(body['fromOn'] as String)}',
      failed: "Couldn't change the amount.",
    );
  }

  Future<void> _toggleMonth(SipPlanMonth month) async {
    final label = sipMonthLabel(month.month);
    if (month.linkedTransactionId != null) {
      _toast('A payment stands for $label. Take it off this holding to skip the month.');
      return;
    }
    if (month.covered) {
      _toast('$label is inside the grams held at the start, so skipping it changes nothing.');
      return;
    }
    final key = 'month-${month.month}';
    if (month.isSkipped) {
      // ApiClient.delete drops the body, so the page is fetched again.
      await _apply(
        key,
        () async {
          await ApiClient.instance.delete('$_sipPath/skip/${month.month}');
          return null;
        },
        done: '$label counted again',
        failed: "Couldn't take that skip back.",
      );
    } else {
      await _apply(
        key,
        () => ApiClient.instance.post('$_sipPath/skip', {'month': month.month}),
        done: '$label marked skipped',
        failed: "Couldn't skip that month.",
      );
    }
  }

  Future<void> _pause() async {
    final sip = _detail?.holding.sip;
    if (sip == null) return;
    final body = await showDialog<Map<String, dynamic>>(context: context, builder: (_) => SipPauseDialog(sip: sip));
    if (body == null || !mounted) return;
    await _apply(
      'sip-pause',
      () => ApiClient.instance.post('$_sipPath/pause', body),
      done: 'SIP paused from ${sipMonthLabel(body['fromOn'] as String)}',
      failed: "Couldn't pause the SIP.",
    );
  }

  Future<void> _resume() => _apply(
        'sip-pause',
        () => ApiClient.instance.post('$_sipPath/resume', {}),
        done: 'SIP resumed',
        failed: "Couldn't resume the SIP.",
      );

  Future<void> _connectCommitment() async {
    setState(() => _busy.add('commitment'));
    List<CommitmentSuggestion> commitments;
    try {
      final json = await ApiClient.instance.get('/metals/holdings/commitments') as Map<String, dynamic>;
      commitments = (json['commitments'] as List<dynamic>? ?? const [])
          .whereType<Map<String, dynamic>>()
          // Connected to another holding already: not offered here.
          .where((row) => row['connectedHoldingId'] == null || row['connectedHoldingId'] == widget.holdingId)
          .map(CommitmentSuggestion.maybe)
          .whereType<CommitmentSuggestion>()
          .toList();
    } catch (error) {
      if (mounted) _toast(_explain(error, "Couldn't load your SIPs from Budget."));
      return;
    } finally {
      if (mounted) setState(() => _busy.remove('commitment'));
    }
    if (!mounted) return;
    final picked = await showModalBottomSheet<CommitmentSuggestion>(
      context: context,
      useSafeArea: true,
      builder: (context) => ListView(
        shrinkWrap: true,
        padding: const EdgeInsets.fromLTRB(0, 0, 0, 16),
        children: [
          const DsDragHandle(),
          const Padding(
            padding: EdgeInsets.fromLTRB(16, 0, 16, 8),
            child: DsSheetHeader(
              title: 'Connect a SIP from Budget',
              subtitle: 'Every debit matched to it counts as a purchase here, in grams at its day\'s rate.',
              icon: DsIcons.repeat,
            ),
          ),
          if (commitments.isEmpty)
            const Padding(
              padding: EdgeInsets.all(16),
              child: DsEmpty(
                icon: DsIcons.repeat,
                message: 'No SIPs to connect. Add one under Budget in the menu, as a fixed cost of the kind SIP.',
              ),
            ),
          for (final commitment in commitments)
            ListTile(
              contentPadding: const EdgeInsets.symmetric(horizontal: 16),
              title: Text(commitment.name),
              subtitle: Text(
                '${formatMoneyShort(commitment.amountMinor)}'
                '${commitment.dayOfMonth == null ? '' : ' on ${ordinalDay(commitment.dayOfMonth!)}'}'
                ' · ${commitment.matchedDebits} matched',
              ),
              trailing: commitment.suggestedHoldingId == widget.holdingId ? const FundTag('Likely', tone: TagTone.brand) : null,
              onTap: () => Navigator.of(context).pop(commitment),
            ),
        ],
      ),
    );
    if (picked == null) return;
    await _apply(
      'commitment',
      () => ApiClient.instance.patch('$_path?detail=1', {'commitmentId': picked.commitmentId}),
      done: 'SIP connected',
      failed: "Couldn't connect that SIP.",
    );
  }

  Future<void> _disconnectCommitment() => _apply(
        'commitment',
        () => ApiClient.instance.patch('$_path?detail=1', {'commitmentId': null}),
        done: 'SIP disconnected',
      );

  /// A payment picked from the recent ones, marked as bought into this holding.
  Future<void> _linkAny() async {
    final picked = await pickRecentDebit(context);
    if (picked == null || !mounted) return;
    if (picked.metalBuys.any((buy) => buy.holdingId != widget.holdingId)) {
      _toast('That payment already bought other gold or silver. Open it in Transactions to split it.');
      return;
    }
    await _apply(
      picked.id,
      () async {
        await ApiClient.instance.patch('/transactions/${picked.id}', {
          'metalBuys': [
            {'holdingId': widget.holdingId, 'amountMinor': picked.amountMinor, 'grams': null},
          ],
        });
        return null;
      },
      done: 'Payment counted as a purchase',
      failed: "Couldn't count that payment.",
    );
  }

  /// Takes a payment off this holding; any other holding it bought into keeps its part.
  Future<void> _unlink(MetalEntry entry) async {
    final transactionId = entry.transactionId;
    if (transactionId == null) return;
    await _apply(
      transactionId,
      () async {
        final json = await ApiClient.instance.get('/transactions/$transactionId') as Map<String, dynamic>;
        final buys = (json['metalBuys'] as List<dynamic>? ?? const [])
            .whereType<Map<String, dynamic>>()
            .map(MetalBuy.fromJson)
            .where((buy) => buy.holdingId != widget.holdingId);
        final amount = (json['amountMinor'] as num?)?.round() ?? entry.amountMinor;
        await ApiClient.instance.patch('/transactions/$transactionId', {
          'metalBuys': [
            for (final buy in buys)
              {'holdingId': buy.holdingId, 'amountMinor': buy.amountMinor ?? amount, 'grams': buy.gramsTyped ? buy.grams : null},
          ],
        });
        return null;
      },
      done: 'Taken off this holding',
      failed: "Couldn't take that payment off.",
    );
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final holding = _detail?.holding ?? widget.initial;
    return Scaffold(
      backgroundColor: c.bg,
      appBar: AppBar(
        title: Text(
          holding?.name ?? 'Gold',
          overflow: TextOverflow.ellipsis,
          style: TextStyle(fontWeight: FontWeight.w600, fontSize: 19, height: 24 / 19, color: c.tx),
        ),
        actions: [
          PopupMenuButton<String>(
            tooltip: 'More',
            icon: DsIcon(DsIcons.moreVertical, size: 20, color: c.tx2),
            onSelected: (choice) => switch (choice) {
              'sip' => _editSip(),
              'edit' => _editHolding(),
              'link' => _linkAny(),
              _ => null,
            },
            itemBuilder: (_) => [
              PopupMenuItem(value: 'sip', child: Text(holding?.sip == null ? 'Add a SIP' : 'Edit SIP')),
              const PopupMenuItem(value: 'edit', child: Text('Edit holding')),
              const PopupMenuItem(value: 'link', child: Text('Count a payment')),
            ],
          ),
        ],
      ),
      body: _body(),
    );
  }

  Widget _body() {
    final detail = _detail;
    if (detail == null) {
      if (_failed) {
        return StateBlock(
          icon: Icons.wifi_off,
          warn: true,
          title: "Couldn't load this holding",
          body: _error ?? 'The connection failed. Check your internet and try again.',
          actionLabel: 'Retry',
          onAction: () {
            setState(() => _failed = false);
            _load();
          },
        );
      }
      return const Center(child: DsSpinner());
    }

    final c = context.c;
    final h = detail.holding;
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
        children: [
          _Header(holding: h),
          const SizedBox(height: 24),
          const FundSectionHeader(title: "How it's tracked"),
          const SizedBox(height: 12),
          _TrackedCard(
            holding: h,
            commitmentBusy: _busy.contains('commitment'),
            onEditSip: _editSip,
            onEditHolding: _editHolding,
            onConnect: _connectCommitment,
            onDisconnect: _disconnectCommitment,
          ),
          if (h.sip != null) ...[
            const SizedBox(height: 24),
            const FundSectionHeader(title: 'SIP history'),
            const SizedBox(height: 12),
            SipHistoryCard(
              sip: h.sip!,
              plan: detail.sipPlan,
              paused: sipHasPauseAhead(h.sip!, istToday()),
              busy: _busy,
              describe: describeMetalMonth,
              onChangeAmount: _changeAmount,
              onPause: _pause,
              onResume: _resume,
              onTapMonth: _toggleMonth,
            ),
          ],
          const SizedBox(height: 24),
          FundSectionHeader(title: 'History', count: detail.entries.length),
          const SizedBox(height: 12),
          Align(
            alignment: Alignment.centerLeft,
            child: OutlinedButton.icon(
              style: OutlinedButton.styleFrom(
                minimumSize: const Size(0, 40),
                padding: const EdgeInsets.symmetric(horizontal: 14),
                textStyle: const TextStyle(fontFamily: Ds.sans, fontSize: 14, fontWeight: FontWeight.w600),
              ),
              onPressed: _linkAny,
              icon: const DsIcon(DsIcons.link, size: 18),
              label: const Text('Count a payment'),
            ),
          ),
          const SizedBox(height: 12),
          if (detail.entries.isEmpty)
            DsEmpty(
              icon: DsIcons.list,
              message: 'Nothing yet. Add a SIP, or count the payments that bought ${h.metal} here.',
            )
          else
            FundCard(
              padding: EdgeInsets.zero,
              child: Column(
                children: [
                  for (final (i, entry) in detail.entries.indexed) ...[
                    if (i > 0) Divider(height: 1, color: c.ln),
                    MetalEntryRow(
                      entry: entry,
                      busy: _busy.contains(entry.transactionId),
                      onUnlink: entry.kind == 'PURCHASE' && entry.via == 'link' ? () => _unlink(entry) : null,
                    ),
                  ],
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class _Header extends StatelessWidget {
  const _Header({required this.holding});

  final MetalHolding holding;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final gain = holding.gainMinor;
    return DsCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(holding.subtitle, style: TextStyle(fontSize: 13, height: 18 / 13, color: c.tx3)),
          const SizedBox(height: 6),
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(
              holding.valueMinor == null ? '-' : formatMoney(holding.valueMinor!),
              style: kNum.copyWith(fontFamily: c.display, fontFamilyFallback: const [Ds.sans], fontSize: 30, height: 36 / 30, fontWeight: FontWeight.w800, color: c.tx),
            ),
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 24,
            runSpacing: 8,
            children: [
              DsInlineStat(label: 'Held', value: formatGrams(holding.grams)),
              if (holding.investedMinor != null) DsInlineStat(label: 'Put in', value: formatMoneyShort(holding.investedMinor!)),
              if (gain != null)
                DsInlineStat(
                  label: 'Gain',
                  value: signedMoneyShort(gain),
                  valueColor: gain > 0 ? c.good : (gain < 0 ? c.crit : null),
                ),
              if (holding.monthlySipMinor > 0) DsInlineStat(label: 'SIP', value: perMonth(holding.monthlySipMinor)),
            ],
          ),
          const SizedBox(height: 8),
          Text(
            "At today's IBJA rate for ${holding.isSilver ? 'silver' : holding.purity}, before GST.",
            style: TextStyle(fontSize: 12, height: 16 / 12, color: c.tx3),
          ),
        ],
      ),
    );
  }
}

class _TrackedCard extends StatelessWidget {
  const _TrackedCard({
    required this.holding,
    required this.commitmentBusy,
    required this.onEditSip,
    required this.onEditHolding,
    required this.onConnect,
    required this.onDisconnect,
  });

  final MetalHolding holding;
  final bool commitmentBusy;
  final VoidCallback onEditSip;
  final VoidCallback onEditHolding;
  final VoidCallback onConnect;
  final VoidCallback onDisconnect;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final sip = holding.sip;

    Widget line(Object icon, String title, String body, String action, VoidCallback onTap, {bool busy = false, bool last = false}) {
      return Container(
        padding: const EdgeInsets.symmetric(vertical: 12),
        decoration: BoxDecoration(border: last ? null : Border(bottom: BorderSide(color: c.ln))),
        child: Row(
          children: [
            DsIconTile(icon),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title, style: TextStyle(fontSize: 15, height: 20 / 15, fontWeight: FontWeight.w600, color: c.tx)),
                  Text(body, style: kNum.copyWith(fontSize: 13, height: 18 / 13, color: c.tx3)),
                ],
              ),
            ),
            if (busy)
              const Padding(
                padding: EdgeInsets.all(12),
                child: SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)),
              )
            else
              TextButton(onPressed: onTap, child: Text(action)),
          ],
        ),
      );
    }

    return FundCard(
      padding: const EdgeInsets.fromLTRB(16, 4, 8, 4),
      child: Column(
        children: [
          line(
            DsIcons.repeat,
            'SIP',
            sip == null
                ? 'None set'
                : [
                    sipLine(sip),
                    'since ${formatIsoLongDate(sip.startOn)}',
                    if (sip.endOn != null) 'until ${formatIsoLongDate(sip.endOn!)}',
                    if (holding.sipPaused) 'paused' else if (!holding.sipRunning) 'stopped',
                  ].join(' · '),
            sip == null ? 'Add' : 'Edit',
            onEditSip,
          ),
          line(
            Icons.inventory_2_outlined,
            'Held at the start',
            [
              formatGrams(holding.openingGrams),
              if (holding.openingInvestedMinor != null) 'for ${formatMoneyShort(holding.openingInvestedMinor!)}',
              if (holding.openingOn != null) 'on ${formatIsoLongDate(holding.openingOn!)}',
              if (holding.payee != null) 'bought from ${holding.payee}',
            ].join(' · '),
            'Edit',
            onEditHolding,
          ),
          line(
            DsIcons.link,
            'SIP in Budget',
            holding.commitmentId == null
                ? 'Not connected. Connect one and its matched debits count as purchases.'
                : 'Connected: debits matched to it count as purchases.',
            holding.commitmentId == null ? 'Connect' : 'Disconnect',
            holding.commitmentId == null ? onConnect : onDisconnect,
            busy: commitmentBusy,
            last: true,
          ),
        ],
      ),
    );
  }
}

/// One line of history: what, when, how many grams at what rate, and how much.
class MetalEntryRow extends StatelessWidget {
  const MetalEntryRow({super.key, required this.entry, this.busy = false, this.onUnlink});

  final MetalEntry entry;
  final bool busy;
  final VoidCallback? onUnlink;

  static String title(MetalEntry entry) => switch (entry.kind) {
        'OPENING' => 'Held at the start',
        'SIP_SCHEDULED' => 'SIP instalment (scheduled)',
        _ when entry.via == 'commitment' => 'SIP debit, from Budget',
        _ => entry.merchant ?? 'Payment',
      };

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final (Object icon, DsTone tone) = switch (entry.kind) {
      'OPENING' => (Icons.inventory_2_outlined, DsTone.neutral),
      'SIP_SCHEDULED' => (DsIcons.repeat, DsTone.ac),
      _ => (DsIcons.link, DsTone.ac),
    };
    final rate = entry.rateMinor;
    final detail = [
      formatIsoLongDate(entry.on),
      if (entry.grams > 0) formatGrams(entry.grams),
      if (rate != null && entry.grams > 0) 'at ${formatMoneyShort(rate)}/g',
      if (entry.gramsTyped) 'grams typed',
    ].join(' · ');

    final row = Padding(
      padding: EdgeInsets.fromLTRB(16, 12, onUnlink != null ? 4 : 16, 12),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          DsIconTile(icon, tone: tone, size: 36),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title(entry), style: TextStyle(fontSize: 14, height: 20 / 14, fontWeight: FontWeight.w500, color: c.tx)),
                Text(detail, style: kNum.copyWith(fontSize: 12, height: 16 / 12, color: c.tx3)),
                if (entry.pending) ...[
                  const SizedBox(height: 6),
                  const FundTag('No rate for that day', tone: TagTone.warn),
                ] else if (entry.note != null) ...[
                  const SizedBox(height: 2),
                  Text(entry.note!, style: TextStyle(fontSize: 12, height: 16 / 12, color: c.tx3)),
                ],
              ],
            ),
          ),
          const SizedBox(width: 8),
          Padding(
            padding: const EdgeInsets.only(top: 1),
            child: Text(
              entry.kind == 'OPENING' && entry.amountMinor == 0 ? formatGrams(entry.grams) : formatMoney(entry.amountMinor),
              style: kNum.copyWith(fontSize: 14, height: 20 / 14, fontWeight: FontWeight.w600, color: c.tx),
            ),
          ),
          if (busy)
            const Padding(
              padding: EdgeInsets.fromLTRB(12, 2, 12, 0),
              child: SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)),
            )
          else if (onUnlink != null)
            IconButton(
              tooltip: 'Take off this holding',
              visualDensity: VisualDensity.compact,
              icon: Icon(Icons.link_off, size: 18, color: c.tx3),
              onPressed: onUnlink,
            ),
        ],
      ),
    );
    // Inside the grams held at the start: shown, but greyed, since it's not counted twice.
    return entry.counted || entry.pending ? row : Opacity(opacity: 0.5, child: row);
  }
}

/// A holding's SIP on its own - to add, change, or remove. Pops the
/// holding's page as the server sends it back.
class MetalSipScreen extends StatefulWidget {
  const MetalSipScreen({super.key, required this.holding});

  final MetalHolding holding;

  @override
  State<MetalSipScreen> createState() => _MetalSipScreenState();
}

class _MetalSipScreenState extends State<MetalSipScreen> {
  late final _fields = FundFormFields(sip: widget.holding.sip);
  bool _saving = false;
  String? _error;

  bool get _exists => widget.holding.sip != null;

  @override
  void initState() {
    super.initState();
    _fields.runsSip = true;
    _fields.sipStart ??= istToday();
  }

  @override
  void dispose() {
    _fields.dispose();
    super.dispose();
  }

  Future<void> _send(Map<String, dynamic> body) async {
    setState(() {
      _saving = true;
      _error = null;
    });
    final navigator = Navigator.of(context);
    try {
      final json = await ApiClient.instance.patch('/metals/holdings/${widget.holding.id}?detail=1', body);
      navigator.pop(json is Map<String, dynamic> ? json : null);
    } catch (error) {
      if (mounted) {
        setState(() {
          _saving = false;
          _error = error is ApiException ? error.message : "Couldn't save that.";
        });
      }
    }
  }

  Future<void> _save() async {
    final check = _fields.data.check(istToday());
    if (!check.ok) {
      setState(() => _error = check.error);
      return;
    }
    await _send({'sip': check.sip});
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final opening = widget.holding.openingOn;
    final start = _fields.sipStart;
    final coveredByStart =
        widget.holding.openingGrams > 0 && opening != null && start != null && start.compareTo(opening) <= 0;
    return Scaffold(
      backgroundColor: c.bg,
      appBar: AppBar(title: Text(_exists ? 'Edit SIP' : 'Add a SIP')),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
        children: [
          Text(
            widget.holding.name,
            style: TextStyle(fontSize: 17, height: 24 / 17, fontWeight: FontWeight.w600, color: c.tx),
          ),
          const SizedBox(height: 12),
          ToggleSection(
            icon: DsIcons.repeat,
            title: 'SIP',
            subtitle: 'An amount each month on the same day, with any changes along the way.',
            on: true,
            onChanged: null,
            child: SipFields(
              fields: _fields,
              showActive: _exists,
              footnote: metalSipFootnote,
              onChanged: () => setState(() {}),
            ),
          ),
          if (coveredByStart) ...[
            const SizedBox(height: 12),
            DsCallout(
              tone: DsTone.neutral,
              title: 'Instalments up to ${formatIsoLongDate(opening)} are inside the '
                  '${formatGrams(widget.holding.openingGrams)} you held then, so only later ones add grams.',
            ),
          ],
          if (_error != null) ...[
            const SizedBox(height: 12),
            DsCallout(tone: DsTone.crit, title: _error!),
          ],
          const SizedBox(height: 20),
          FilledButton(
            onPressed: _saving ? null : _save,
            child: _saving
                ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                : const Text('Save'),
          ),
          if (_exists) ...[
            const SizedBox(height: 8),
            TextButton.icon(
              style: TextButton.styleFrom(foregroundColor: c.crit, minimumSize: const Size(48, 48)),
              onPressed: _saving ? null : () => _send({'sip': null}),
              icon: const DsIcon(DsIcons.trash, size: 18),
              label: const Text('Remove the SIP'),
            ),
            Text(
              'Removing it drops every scheduled instalment. To keep what went in, turn off "Still running" instead.',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 12, height: 16 / 12, color: c.tx3),
            ),
          ],
        ],
      ),
    );
  }
}
