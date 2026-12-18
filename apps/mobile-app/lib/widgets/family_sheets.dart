import 'package:flutter/material.dart';
import '../models/models.dart';
import '../services/api_client.dart';
import '../utils/format.dart';
import 'ds/ds.dart';
import 'person_picker_sheet.dart';

/// How people usually say it, offered as quick picks. Anything else can be typed.
const familyRelations = ['Mother', 'Father', 'Brother', 'Sister', 'Spouse', 'Son', 'Daughter', 'Grandparent'];

/// Add a family member, or change one. Pops the member as the server saved it,
/// or `true` when it was deleted.
Future<Object?> editFamilyMember(BuildContext context, [FamilyMember? member]) => showModalBottomSheet<Object>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: context.c.sf,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(Ds.r3xl))),
      builder: (_) => _MemberEditor(member: member),
    );

class _MemberEditor extends StatefulWidget {
  const _MemberEditor({this.member});

  final FamilyMember? member;

  @override
  State<_MemberEditor> createState() => _MemberEditorState();
}

class _MemberEditorState extends State<_MemberEditor> {
  late final _name = TextEditingController(text: widget.member?.name ?? '');
  late final _relation = TextEditingController(text: widget.member?.relation ?? '');
  late final _phone = TextEditingController(text: widget.member?.phone ?? '');
  late String? _contactId = widget.member?.contactId;
  String? _contactName;
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    _relation.dispose();
    _phone.dispose();
    super.dispose();
  }

  /// A contact's name and number, filled in.
  Future<void> _fromContact() async {
    final picked = await showPeoplePicker(context, title: 'Which contact?');
    final contact = picked?.firstOrNull;
    if (contact == null || !mounted) return;
    setState(() {
      _contactId = contact.id;
      _contactName = contact.name;
      _name.text = contact.name;
      if ((contact.phone ?? '').isNotEmpty) _phone.text = contact.phone!;
      _error = null;
    });
  }

  Future<void> _save() async {
    final name = _name.text.trim();
    final relation = _relation.text.trim();
    if (name.isEmpty) return setState(() => _error = 'Give them a name, or pick a contact.');
    if (relation.isEmpty) return setState(() => _error = "Say how they're related.");
    setState(() {
      _saving = true;
      _error = null;
    });
    final navigator = Navigator.of(context);
    final body = {
      'name': name,
      'relation': relation,
      'phone': _phone.text.trim().isEmpty ? null : _phone.text.trim(),
      'contactId': _contactId,
    };
    try {
      final existing = widget.member;
      final json = existing == null
          ? await ApiClient.instance.post('/family-members', body)
          : await ApiClient.instance.patch('/family-members/${existing.id}', body);
      navigator.pop(FamilyMember.maybe(json) ?? true);
    } catch (e) {
      if (mounted) {
        setState(() {
          _saving = false;
          _error = e is ApiException && !e.message.startsWith('{') ? e.message : "Couldn't save. Try again.";
        });
      }
    }
  }

  Future<void> _delete() async {
    final member = widget.member!;
    final navigator = Navigator.of(context);
    final sure = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Remove ${member.name}?'),
        content: const Text('Payments marked for them stay as they are, for nobody.'),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('Keep')),
          FilledButton(onPressed: () => Navigator.of(context).pop(true), child: const Text('Remove')),
        ],
      ),
    );
    if (sure != true) return;
    try {
      await ApiClient.instance.delete('/family-members/${member.id}');
      navigator.pop(true);
    } catch (_) {
      if (mounted) setState(() => _error = "Couldn't remove them. Try again.");
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final existing = widget.member;
    return Padding(
      padding: EdgeInsets.fromLTRB(16, 16, 16, 16 + MediaQuery.of(context).viewInsets.bottom),
      child: SingleChildScrollView(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            DsSheetHeader(
              title: existing == null ? 'Add a family member' : 'Edit ${existing.name}',
              subtitle: 'Mark payments as for them. Nobody owes anything.',
              icon: DsIcons.users,
            ),
            const SizedBox(height: 16),
            OutlinedButton.icon(
              key: const ValueKey('family-from-contact'),
              onPressed: _fromContact,
              icon: const DsIcon(DsIcons.users, size: 18),
              label: Text(_contactId == null ? 'Pick from contacts' : 'From contact ${_contactName ?? _name.text}'),
            ),
            const SizedBox(height: 12),
            DsField(
              label: 'Name',
              child: TextField(
                key: const ValueKey('family-name'),
                controller: _name,
                textCapitalization: TextCapitalization.words,
                decoration: const InputDecoration(hintText: 'Rashmita'),
              ),
            ),
            const SizedBox(height: 12),
            DsField(
              label: 'Relation',
              child: TextField(
                key: const ValueKey('family-relation'),
                controller: _relation,
                textCapitalization: TextCapitalization.words,
                decoration: const InputDecoration(hintText: 'Mother'),
                onChanged: (_) => setState(() {}),
              ),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final relation in familyRelations)
                  DsChip(
                    label: relation,
                    height: 32,
                    selected: _relation.text.trim().toLowerCase() == relation.toLowerCase(),
                    onTap: () => setState(() => _relation.text = relation),
                  ),
              ],
            ),
            const SizedBox(height: 12),
            DsField(
              label: 'Phone (optional)',
              child: TextField(
                key: const ValueKey('family-phone'),
                controller: _phone,
                keyboardType: TextInputType.phone,
              ),
            ),
            if (_error != null) ...[
              const SizedBox(height: 12),
              Text(_error!, style: TextStyle(fontSize: 13, height: 18 / 13, fontWeight: FontWeight.w600, color: c.crit)),
            ],
            const SizedBox(height: 16),
            FilledButton(onPressed: _saving ? null : _save, child: Text(existing == null ? 'Add' : 'Save')),
            if (existing != null)
              Align(
                alignment: Alignment.centerRight,
                child: TextButton(
                  onPressed: _saving ? null : _delete,
                  style: TextButton.styleFrom(foregroundColor: c.crit),
                  child: const Text('Remove'),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// Who in the family a payment of [totalMinor] was for, and how much each.
/// Pops the parts chosen - an empty list for nobody - or null when closed.
Future<List<FamilyPart>?> pickFamilyParts(
  BuildContext context, {
  required int totalMinor,
  required List<FamilyMember> members,
  List<FamilyPart> current = const [],
}) =>
    showModalBottomSheet<List<FamilyPart>>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: context.c.sf,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(Ds.r3xl))),
      builder: (_) => _PartsPicker(totalMinor: totalMinor, members: members, current: current),
    );

class _PartsPicker extends StatefulWidget {
  const _PartsPicker({required this.totalMinor, required this.members, required this.current});

  final int totalMinor;
  final List<FamilyMember> members;
  final List<FamilyPart> current;

  @override
  State<_PartsPicker> createState() => _PartsPickerState();
}

class _PartsPickerState extends State<_PartsPicker> {
  late final List<FamilyMember> _members = [...widget.members];
  late final Map<String, TextEditingController> _boxes = {
    for (final member in _members) member.id: TextEditingController(),
  };
  late final Set<String> _picked = {for (final part in widget.current) part.memberId};

  /// Amounts typed by hand: kept when someone else is ticked or unticked.
  final Set<String> _typed = {};
  String? _error;

  @override
  void initState() {
    super.initState();
    for (final part in widget.current) {
      _boxes[part.memberId]?.text = _rupees(part.amountMinor);
      _typed.add(part.memberId);
    }
  }

  @override
  void dispose() {
    for (final box in _boxes.values) {
      box.dispose();
    }
    super.dispose();
  }

  static String _rupees(int minor) => minor % 100 == 0 ? '${minor ~/ 100}' : (minor / 100).toStringAsFixed(2);

  /// What is left after the typed amounts, shared equally by the rest.
  void _share() {
    final typedMinor = _picked
        .where(_typed.contains)
        .fold<int>(0, (sum, id) => sum + (parseRupees(_boxes[id]!.text) ?? 0));
    final rest = _picked.where((id) => !_typed.contains(id)).toList();
    if (rest.isEmpty) return;
    final left = (widget.totalMinor - typedMinor).clamp(0, widget.totalMinor);
    final each = left ~/ rest.length;
    for (final (index, id) in rest.indexed) {
      final share = index == rest.length - 1 ? left - each * (rest.length - 1) : each;
      _boxes[id]!.text = _rupees(share);
    }
  }

  void _toggle(String id) {
    setState(() {
      _error = null;
      if (!_picked.remove(id)) {
        _picked.add(id);
      } else {
        _typed.remove(id);
        _boxes[id]!.clear();
      }
      _share();
    });
  }

  int get _assigned => _picked.fold<int>(0, (sum, id) => sum + (parseRupees(_boxes[id]!.text) ?? 0));

  Future<void> _addMember() async {
    final added = await editFamilyMember(context);
    if (added is! FamilyMember || !mounted) return;
    setState(() {
      _members.add(added);
      _boxes[added.id] = TextEditingController();
      _picked.add(added.id);
      _share();
    });
  }

  void _done() {
    final parts = [
      for (final id in _picked)
        if ((parseRupees(_boxes[id]!.text) ?? 0) > 0) FamilyPart(memberId: id, amountMinor: parseRupees(_boxes[id]!.text)!),
    ];
    final total = parts.fold<int>(0, (sum, part) => sum + part.amountMinor);
    if (total > widget.totalMinor) {
      setState(() => _error = "That's ${formatMoney(total)}, more than the ${formatMoney(widget.totalMinor)} paid.");
      return;
    }
    Navigator.of(context).pop(parts);
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final left = widget.totalMinor - _assigned;
    return Padding(
      padding: EdgeInsets.fromLTRB(16, 16, 16, 16 + MediaQuery.of(context).viewInsets.bottom),
      child: SingleChildScrollView(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            DsSheetHeader(
              title: 'Who was this for?',
              subtitle: '${formatMoney(widget.totalMinor)} · nobody owes anything, this is only where it went.',
              icon: DsIcons.users,
            ),
            const SizedBox(height: 12),
            for (final member in _members)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Row(
                  children: [
                    Expanded(
                      child: CheckboxListTile(
                        key: ValueKey('family-pick-${member.id}'),
                        contentPadding: EdgeInsets.zero,
                        controlAffinity: ListTileControlAffinity.leading,
                        value: _picked.contains(member.id),
                        onChanged: (_) => _toggle(member.id),
                        title: Text(member.name, style: TextStyle(fontSize: 15, color: c.tx)),
                        subtitle: member.relation.isEmpty
                            ? null
                            : Text(member.relation, style: TextStyle(fontSize: 12, color: c.tx3)),
                      ),
                    ),
                    SizedBox(
                      width: 110,
                      child: TextField(
                        key: ValueKey('family-amount-${member.id}'),
                        controller: _boxes[member.id],
                        enabled: _picked.contains(member.id),
                        keyboardType: const TextInputType.numberWithOptions(decimal: true),
                        style: kNum.copyWith(fontSize: 15, color: c.tx),
                        decoration: const InputDecoration(prefixText: '₹ ', isDense: true),
                        onChanged: (_) => setState(() {
                          _typed.add(member.id);
                          _error = null;
                          _share();
                        }),
                      ),
                    ),
                  ],
                ),
              ),
            TextButton.icon(
              key: const ValueKey('family-add-member'),
              onPressed: _addMember,
              icon: const DsIcon(DsIcons.plus, size: 18),
              label: Text(_members.isEmpty ? 'Add a family member' : 'Add someone else'),
            ),
            if (_picked.isNotEmpty && left > 0)
              Text('${formatMoney(left)} of it was for nobody in particular.',
                  style: TextStyle(fontSize: 12, height: 16 / 12, color: c.tx3)),
            if (_error != null) ...[
              const SizedBox(height: 8),
              Text(_error!, style: TextStyle(fontSize: 13, height: 18 / 13, fontWeight: FontWeight.w600, color: c.crit)),
            ],
            const SizedBox(height: 12),
            Row(
              children: [
                if (widget.current.isNotEmpty)
                  TextButton(onPressed: () => Navigator.of(context).pop(const <FamilyPart>[]), child: const Text('For nobody')),
                const Spacer(),
                FilledButton(key: const ValueKey('family-done'), onPressed: _done, child: const Text('Done')),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
