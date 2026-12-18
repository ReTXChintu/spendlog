import 'package:flutter/material.dart';
import '../services/api_client.dart';
import '../utils/format.dart';
import 'ds/ds.dart';

/// Blocking: an account, a statement or words in a message, so they never
/// show up in SpendLog again. Always two steps - what it would take away
/// (asked of the server), then the user's yes.

/// What blocking something would take away, as the server worked it out.
class BlockPreview {
  final String kind;
  final String label;
  final List<String> accounts;
  final int count;
  final int totalMinor;
  final DateTime? from;
  final DateTime? to;
  final int statements;

  const BlockPreview({
    required this.kind,
    required this.label,
    this.accounts = const [],
    this.count = 0,
    this.totalMinor = 0,
    this.from,
    this.to,
    this.statements = 0,
  });

  factory BlockPreview.fromJson(Map<String, dynamic> json) {
    final transactions = (json['transactions'] as Map<String, dynamic>?) ?? const {};
    DateTime? date(Object? value) => value is String ? DateTime.tryParse(value) : null;
    return BlockPreview(
      kind: json['kind'] as String? ?? 'ACCOUNT',
      label: json['label'] as String? ?? '',
      accounts: [
        for (final account in (json['accounts'] as List<dynamic>? ?? const []))
          (account as Map<String, dynamic>)['name'] as String? ?? '',
      ],
      count: (transactions['count'] as num?)?.toInt() ?? 0,
      totalMinor: (transactions['totalMinor'] as num?)?.toInt() ?? 0,
      from: date(transactions['from']),
      to: date(transactions['to']),
      statements: (json['statements'] as num?)?.toInt() ?? 0,
    );
  }

  /// "₹12,340, 3 Oct – 15 Dec": the money and the span, in one bracket.
  String get _span {
    final money = formatMoneyShort(totalMinor);
    if (from == null || to == null) return money;
    final first = formatShortDate(from!);
    final last = formatShortDate(to!);
    return first == last ? '$money, $first' : '$money, $first – $last';
  }

  String get _rows => count == 1 ? '1 transaction' : '$count transactions';
  String get _statementsText => statements == 1 ? '1 statement' : '$statements statements';

  /// What will happen, in a sentence or two.
  String get sentence {
    switch (kind) {
      case 'STATEMENT':
        return count == 0
            ? 'This statement will be removed. It added nothing to your transactions. '
                'The mailbox sync won\'t read it again.'
            : 'This statement and the $_rows it added ($_span) will be removed. '
                'The mailbox sync won\'t read it again.';
      case 'ACCOUNT_STATEMENTS':
        final what = statements == 0
            ? 'No statements are on file for it yet.'
            : 'Its $_statementsText${count == 0 ? '' : ' and the $_rows they added ($_span)'} will be removed.';
        return '$what Future statements for it will be skipped. Its payments from SMS and email stay.';
      case 'TEXT':
        return count == 0
            ? 'Nothing in SpendLog says this yet. New messages containing these words will be ignored.'
            : '$_rows from messages containing these words ($_span) will be removed. '
                'New messages containing them will be ignored.';
      default:
        final rows = count == 0
            ? 'Nothing is filed under it yet.'
            : 'Its $_rows ($_span)${statements == 0 ? '' : ' and $_statementsText'} will be removed.';
        final accountsGo = accounts.isEmpty ? '' : ' The account comes off your list.';
        return '$rows$accountsGo New messages about it will be ignored.';
    }
  }
}

/// The confirm dialog for one preview. True when the user said to block.
class BlockConfirmDialog extends StatelessWidget {
  const BlockConfirmDialog({super.key, required this.preview});

  final BlockPreview preview;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return AlertDialog(
      title: Text('Block ${preview.label}?'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(preview.sentence, style: TextStyle(fontSize: 14, height: 20 / 14, color: c.tx)),
          const SizedBox(height: 12),
          Text(
            "Unblocking later won't bring removed transactions back.",
            style: TextStyle(fontSize: 13, height: 18 / 13, color: c.tx3),
          ),
        ],
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('Cancel')),
        FilledButton(
          key: const ValueKey('block-confirm'),
          onPressed: () => Navigator.of(context).pop(true),
          style: FilledButton.styleFrom(backgroundColor: c.critFill, foregroundColor: Colors.white),
          child: const Text('Block'),
        ),
      ],
    );
  }
}

/// Asks what blocking [request] would take away, shows it, and blocks on
/// a yes. True when something was blocked. Problems (already blocked,
/// Cash) are said in a snack bar.
Future<bool> confirmAndBlock(BuildContext context, Map<String, dynamic> request) async {
  final messenger = ScaffoldMessenger.of(context);
  BlockPreview preview;
  try {
    final json = await ApiClient.instance.post('/blocked/preview', request) as Map<String, dynamic>;
    preview = BlockPreview.fromJson(json);
  } catch (error) {
    messenger.showSnackBar(SnackBar(content: Text(error is ApiException ? error.message : "Couldn't check that.")));
    return false;
  }
  if (!context.mounted) return false;

  final sure = await showDialog<bool>(context: context, builder: (_) => BlockConfirmDialog(preview: preview));
  if (sure != true) return false;

  try {
    final result = await ApiClient.instance.post('/blocked', request) as Map<String, dynamic>?;
    final removed = (result?['removed'] as Map<String, dynamic>?)?['transactions'] as int? ?? 0;
    messenger.showSnackBar(SnackBar(
      content: Text(removed == 0
          ? 'Blocked.'
          : 'Blocked. ${removed == 1 ? '1 transaction' : '$removed transactions'} removed.'),
    ));
    return true;
  } catch (error) {
    messenger.showSnackBar(SnackBar(content: Text(error is ApiException ? error.message : "Couldn't block that.")));
    return false;
  }
}

/// For a statement: just this one, or every statement for its account.
/// True when something was blocked.
Future<bool> blockStatement(BuildContext context, String statementId) async {
  final choice = await showModalBottomSheet<String>(
    context: context,
    showDragHandle: true,
    builder: (context) => SafeArea(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          ListTile(
            leading: const Icon(Icons.block),
            title: const Text('Block this statement'),
            subtitle: const Text('Removed with what it added, and never read again.'),
            onTap: () => Navigator.of(context).pop('STATEMENT'),
          ),
          ListTile(
            leading: const Icon(Icons.layers_clear_outlined),
            title: const Text('Block all statements for this account'),
            subtitle: const Text('Future ones are skipped. Its SMS and email payments stay.'),
            onTap: () => Navigator.of(context).pop('ACCOUNT_STATEMENTS'),
          ),
          const SizedBox(height: 8),
        ],
      ),
    ),
  );
  if (choice == null || !context.mounted) return false;
  return confirmAndBlock(context, {'kind': choice, 'statementId': statementId});
}
