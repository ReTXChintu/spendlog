import 'package:flutter/material.dart';
import '../services/api_client.dart';
import '../utils/format.dart';
import '../widgets/block_sheets.dart';
import '../widgets/ds/ds.dart';
import '../widgets/state_block.dart';

/// One thing on the Blocked list.
class BlockedItem {
  final String id;
  final String kind;
  final String label;
  final int removedTransactions;
  final int removedStatements;
  final DateTime? createdAt;

  const BlockedItem({
    required this.id,
    required this.kind,
    required this.label,
    this.removedTransactions = 0,
    this.removedStatements = 0,
    this.createdAt,
  });

  factory BlockedItem.fromJson(Map<String, dynamic> json) => BlockedItem(
        id: json['id'] as String,
        kind: json['kind'] as String? ?? 'ACCOUNT',
        label: json['label'] as String? ?? '',
        removedTransactions: (json['removedTransactions'] as num?)?.toInt() ?? 0,
        removedStatements: (json['removedStatements'] as num?)?.toInt() ?? 0,
        createdAt: json['createdAt'] is String ? DateTime.tryParse(json['createdAt'] as String) : null,
      );

  /// What sort of thing it is, and what blocking it took away.
  String get subtitle {
    final what = switch (kind) {
      'STATEMENT' => 'Statement',
      'ACCOUNT_STATEMENTS' => 'All statements for an account',
      'TEXT' => 'Messages with these words',
      _ => 'Account or card',
    };
    final removed = [
      if (removedTransactions > 0) removedTransactions == 1 ? '1 transaction removed' : '$removedTransactions transactions removed',
      if (removedStatements > 0) removedStatements == 1 ? '1 statement removed' : '$removedStatements statements removed',
    ];
    final when = createdAt == null ? null : 'since ${formatShortDate(createdAt!)}';
    return [what, ...removed, if (when != null) when].join(' · ');
  }
}

/// Settings → Blocked: accounts, statements and messages that never show
/// up in SpendLog. Each can be unblocked, which only stops new ones being
/// dropped; what blocking removed stays removed.
class BlockedScreen extends StatefulWidget {
  const BlockedScreen({super.key});

  static Future<void> open(BuildContext context) =>
      Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const BlockedScreen()));

  @override
  State<BlockedScreen> createState() => _BlockedScreenState();
}

class _BlockedScreenState extends State<BlockedScreen> {
  List<BlockedItem>? _items;
  bool _failed = false;
  String? _busy;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final json = await ApiClient.instance.get('/blocked') as List<dynamic>;
      if (!mounted) return;
      setState(() {
        _items = [for (final item in json) BlockedItem.fromJson(item as Map<String, dynamic>)];
        _failed = false;
      });
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  Future<void> _unblock(BlockedItem item) async {
    final sure = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Unblock ${item.label}?'),
        content: const Text(
          "New messages and statements about it will be kept again. What blocking removed won't come back.",
        ),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('Keep blocked')),
          FilledButton(onPressed: () => Navigator.of(context).pop(true), child: const Text('Unblock')),
        ],
      ),
    );
    if (sure != true) return;

    setState(() => _busy = item.id);
    try {
      await ApiClient.instance.delete('/blocked/${item.id}');
      await _load();
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(error is ApiException ? error.message : "Couldn't unblock that.")),
        );
      }
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  Future<void> _add() async {
    final choice = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.account_balance_outlined),
              title: const Text('Block an account or card'),
              subtitle: const Text('By its bank and last 4 digits.'),
              onTap: () => Navigator.of(context).pop('ACCOUNT'),
            ),
            ListTile(
              leading: const Icon(Icons.short_text),
              title: const Text('Block messages with some words'),
              subtitle: const Text('Like "via UPI Circle".'),
              onTap: () => Navigator.of(context).pop('TEXT'),
            ),
            const SizedBox(height: 8),
          ],
        ),
      ),
    );
    if (choice == null || !mounted) return;

    final request = choice == 'ACCOUNT'
        ? await showDialog<Map<String, dynamic>>(context: context, builder: (_) => const _AccountDialog())
        : await showDialog<Map<String, dynamic>>(context: context, builder: (_) => const _TextDialog());
    if (request == null || !mounted) return;
    if (await confirmAndBlock(context, request)) await _load();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final items = _items;
    return Scaffold(
      backgroundColor: c.bg,
      appBar: AppBar(title: const Text('Blocked')),
      floatingActionButton: FloatingActionButton.extended(
        heroTag: 'add-blocked',
        onPressed: _add,
        icon: const Icon(Icons.block),
        label: const Text('Block something'),
      ),
      body: items == null
          ? (_failed
              ? StateBlock(
                  icon: Icons.wifi_off,
                  warn: true,
                  title: "Couldn't load the Blocked list",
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
                  Text(
                    'Accounts, statements and messages here never show up in SpendLog. New SMS, '
                    'emails and statements about them are dropped as they arrive.',
                    style: TextStyle(fontSize: 13, height: 18 / 13, color: c.tx3),
                  ),
                  const SizedBox(height: 12),
                  if (items.isEmpty)
                    DsEmpty(
                      icon: Icons.block,
                      message: 'Nothing is blocked. Block an account that isn\'t yours from its screen under '
                          'Accounts, or a statement from Statements.',
                      actionLabel: 'Block something',
                      onAction: _add,
                    )
                  else
                    DsCard(
                      padding: EdgeInsets.zero,
                      clip: true,
                      child: Column(
                        children: [
                          for (final (i, item) in items.indexed)
                            Container(
                              padding: const EdgeInsets.fromLTRB(16, 10, 8, 10),
                              decoration: BoxDecoration(
                                border: i == items.length - 1 ? null : Border(bottom: BorderSide(color: c.ln)),
                              ),
                              child: Row(
                                children: [
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          item.label,
                                          style: TextStyle(
                                            fontSize: 14,
                                            height: 20 / 14,
                                            fontWeight: FontWeight.w500,
                                            color: c.tx,
                                          ),
                                        ),
                                        const SizedBox(height: 2),
                                        Text(item.subtitle, style: TextStyle(fontSize: 12, height: 16 / 12, color: c.tx3)),
                                      ],
                                    ),
                                  ),
                                  TextButton(
                                    onPressed: _busy == item.id ? null : () => _unblock(item),
                                    child: const Text('Unblock'),
                                  ),
                                ],
                              ),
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

/// Bank and last four digits, typed in, for an account SpendLog does not
/// have yet - or one it should never have had.
class _AccountDialog extends StatefulWidget {
  const _AccountDialog();

  @override
  State<_AccountDialog> createState() => _AccountDialogState();
}

class _AccountDialogState extends State<_AccountDialog> {
  final _bank = TextEditingController();
  final _last4 = TextEditingController();
  String? _error;

  @override
  void dispose() {
    _bank.dispose();
    _last4.dispose();
    super.dispose();
  }

  void _submit() {
    final last4 = _last4.text.trim();
    if (!RegExp(r'^\d{4}$').hasMatch(last4)) {
      setState(() => _error = 'Type the last 4 digits.');
      return;
    }
    final bank = _bank.text.trim();
    Navigator.of(context).pop(<String, dynamic>{
      'kind': 'ACCOUNT',
      'last4': last4,
      if (bank.isNotEmpty) 'bankName': bank,
    });
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Block an account or card'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          TextField(
            controller: _bank,
            textCapitalization: TextCapitalization.words,
            decoration: const InputDecoration(labelText: 'Bank', hintText: 'Leave empty for any bank'),
          ),
          const SizedBox(height: 12),
          TextField(
            key: const ValueKey('block-last4'),
            controller: _last4,
            keyboardType: TextInputType.number,
            maxLength: 4,
            decoration: InputDecoration(labelText: 'Last 4 digits', errorText: _error),
            onSubmitted: (_) => _submit(),
          ),
        ],
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Cancel')),
        FilledButton(onPressed: _submit, child: const Text('Next')),
      ],
    );
  }
}

/// Words that mark a message as one never to keep.
class _TextDialog extends StatefulWidget {
  const _TextDialog();

  @override
  State<_TextDialog> createState() => _TextDialogState();
}

class _TextDialogState extends State<_TextDialog> {
  final _text = TextEditingController();
  String? _error;

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  void _submit() {
    final text = _text.text.trim();
    if (text.length < 6) {
      setState(() => _error = 'At least 6 characters, so only those messages match.');
      return;
    }
    Navigator.of(context).pop(<String, dynamic>{'kind': 'TEXT', 'text': text});
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Block messages with some words'),
      content: TextField(
        controller: _text,
        autofocus: true,
        decoration: InputDecoration(
          labelText: 'Messages containing',
          hintText: 'via UPI Circle',
          errorText: _error,
        ),
        onSubmitted: (_) => _submit(),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Cancel')),
        FilledButton(onPressed: _submit, child: const Text('Next')),
      ],
    );
  }
}
