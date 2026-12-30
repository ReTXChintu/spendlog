import 'package:flutter/material.dart';
import '../../models/deal_models.dart';
import '../../models/models.dart';
import '../../services/deals_service.dart';
import '../ds/ds.dart';

String _cardName(Account card) => (card.nickname?.trim().isNotEmpty ?? false) ? card.nickname!.trim() : card.bankName;

/// What to ask about a card by: the bank and what the user calls it.
String _productGuess(Account card) {
  final product = card.cardProduct?.trim() ?? '';
  if (product.isNotEmpty) return product;
  final nickname = card.nickname?.trim() ?? '';
  if (nickname.isEmpty) return card.bankName;
  return nickname.toLowerCase().contains(card.bankName.toLowerCase()) ? nickname : '${card.bankName} $nickname';
}

Widget _sheet(BuildContext context, {required List<Widget> children}) {
  final c = context.c;
  return Padding(
    padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
    child: Container(
      decoration: BoxDecoration(
        color: c.sf,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(Ds.r3xl)),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: children),
    ),
  );
}

/// One card's benefits: fill them in with AI, add one by hand, correct or
/// remove any. A benefit AI suggested carries "To check" until it is saved.
class CardBenefitsSheet extends StatefulWidget {
  const CardBenefitsSheet({super.key, required this.cards, this.accountId});

  /// The user's credit cards.
  final List<Account> cards;

  /// The card to open on; the first one otherwise.
  final String? accountId;

  static Future<void> open(BuildContext context, {required List<Account> cards, String? accountId}) {
    return showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: Colors.transparent,
      builder: (_) => CardBenefitsSheet(cards: cards, accountId: accountId),
    );
  }

  @override
  State<CardBenefitsSheet> createState() => _CardBenefitsSheetState();
}

class _CardBenefitsSheetState extends State<CardBenefitsSheet> {
  late Account _card;
  late final TextEditingController _product;
  bool _asking = false;
  String? _note;
  bool _noteIsProblem = false;

  @override
  void initState() {
    super.initState();
    _card = widget.cards.firstWhere((card) => card.id == widget.accountId, orElse: () => widget.cards.first);
    _product = TextEditingController(text: _productGuess(_card));
  }

  @override
  void dispose() {
    _product.dispose();
    super.dispose();
  }

  void _pick(Account card) {
    setState(() {
      _card = card;
      _product.text = _productGuess(card);
      _note = null;
    });
  }

  Future<void> _suggest() async {
    setState(() {
      _asking = true;
      _note = null;
    });
    final (suggested, problem) = await DealsService.instance.suggest(_card.id, _product.text);
    if (!mounted) return;
    setState(() {
      _asking = false;
      _noteIsProblem = problem != null;
      _note = problem ??
          (suggested == 0
              ? "AI did not find anything it was sure this card gives. Check the card's name, or add one by hand."
              : 'AI filled in $suggested. Check each against your card and tap it to confirm or correct.');
    });
  }

  Future<void> _edit(CardBenefit? benefit) {
    return showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: Colors.transparent,
      builder: (_) => BenefitEditSheet(accountId: _card.id, cardName: _cardName(_card), benefit: benefit),
    );
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return _sheet(
      context,
      children: [
        const DsDragHandle(),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 8, 8),
          child: DsSheetHeader(
            title: 'Card benefits',
            subtitle: 'What each card gives, and what is left of it',
            icon: DsIcons.creditCard,
            onClose: () => Navigator.of(context).pop(),
          ),
        ),
        Flexible(
          child: AnimatedBuilder(
            animation: DealsService.instance,
            builder: (context, _) {
              final benefits = (DealsService.instance.value?.benefits ?? const <CardBenefit>[])
                  .where((benefit) => benefit.accountId == _card.id)
                  .toList();
              return ListView(
                shrinkWrap: true,
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 20),
                children: [
                  if (widget.cards.length > 1) ...[
                    SingleChildScrollView(
                      scrollDirection: Axis.horizontal,
                      child: Row(
                        children: [
                          for (final card in widget.cards)
                            Padding(
                              padding: const EdgeInsets.only(right: 8),
                              child: DsChip(
                                label: _cardName(card),
                                selected: card.id == _card.id,
                                height: 44,
                                onTap: () => _pick(card),
                              ),
                            ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 16),
                  ],
                  for (final benefit in benefits)
                    Padding(
                      padding: const EdgeInsets.only(bottom: kCardGap),
                      child: DsCard(
                        padding: const EdgeInsets.fromLTRB(16, 10, 4, 10),
                        onTap: () => _edit(benefit),
                        child: Row(
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Row(
                                    children: [
                                      Flexible(
                                        child: Text(
                                          benefit.title,
                                          style: TextStyle(fontSize: 15, height: 20 / 15, fontWeight: FontWeight.w600, color: c.tx),
                                        ),
                                      ),
                                      if (benefit.needsReview) ...[
                                        const SizedBox(width: 8),
                                        const DsBadge('To check', tone: DsTone.warn),
                                      ],
                                    ],
                                  ),
                                  Text(
                                    '${benefit.value} · ${benefit.detail}',
                                    style: TextStyle(fontSize: 13, height: 18 / 13, color: c.tx2),
                                  ),
                                  if (benefit.notes != null)
                                    Text(benefit.notes!, style: TextStyle(fontSize: 12, height: 16 / 12, color: c.tx3)),
                                ],
                              ),
                            ),
                            IconButton(
                              tooltip: 'Remove ${benefit.title}',
                              onPressed: () => DealsService.instance.removeBenefit(benefit),
                              icon: DsIcon(DsIcons.trash, size: 18, color: c.tx3),
                            ),
                          ],
                        ),
                      ),
                    ),
                  if (benefits.isEmpty)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: Text(
                        'Nothing added for ${_cardName(_card)} yet.',
                        style: TextStyle(fontSize: 14, height: 20 / 14, color: c.tx2),
                      ),
                    ),
                  const SizedBox(height: 4),
                  DsField(
                    label: 'The card, as the bank sells it',
                    help: 'For example HDFC Regalia Gold. AI fills in its benefits from this name. They can be '
                        'wrong for your card, so check each one.',
                    child: TextField(
                      controller: _product,
                      textCapitalization: TextCapitalization.words,
                      decoration: const InputDecoration(hintText: 'Bank and card name'),
                    ),
                  ),
                  const SizedBox(height: 12),
                  FilledButton.icon(
                    onPressed: _asking ? null : _suggest,
                    icon: _asking ? const DsSpinner(size: 16) : const DsIcon(DsIcons.sparkles, size: 18),
                    label: Text(_asking ? 'Asking…' : 'Fill in with AI'),
                  ),
                  const SizedBox(height: 8),
                  OutlinedButton(onPressed: () => _edit(null), child: const Text('Add one by hand')),
                  if (_note != null) ...[
                    const SizedBox(height: 12),
                    DsCallout(
                      tone: _noteIsProblem ? DsTone.crit : DsTone.ac,
                      icon: _noteIsProblem ? DsIcons.alertTriangle : DsIcons.sparkles,
                      title: _note!,
                    ),
                  ],
                ],
              );
            },
          ),
        ),
      ],
    );
  }
}

/// Add a benefit, or correct one. Saving a suggested one confirms it.
class BenefitEditSheet extends StatefulWidget {
  const BenefitEditSheet({super.key, required this.accountId, required this.cardName, this.benefit});

  final String accountId;
  final String cardName;
  final CardBenefit? benefit;

  @override
  State<BenefitEditSheet> createState() => _BenefitEditSheetState();
}

class _BenefitEditSheetState extends State<BenefitEditSheet> {
  late String _kind = widget.benefit?.kind ?? 'COUNT';
  late String _period = widget.benefit?.period ?? 'QUARTER';
  late final _title = TextEditingController(text: widget.benefit?.title ?? '');
  late final _allowance = TextEditingController(text: widget.benefit?.allowance?.toString() ?? '');
  late final _percent = TextEditingController(text: _number(widget.benefit?.percent ?? 1));
  late final _cap = TextEditingController(text: _rupees(widget.benefit?.capMinor));
  late final _min = TextEditingController(text: _rupees(widget.benefit?.minTxnMinor));
  late final _max = TextEditingController(text: _rupees(widget.benefit?.maxTxnMinor));
  bool _saving = false;
  String? _error;

  static String _number(num value) => value == value.roundToDouble() ? value.toInt().toString() : value.toString();
  static String _rupees(int? minor) => minor == null ? '' : _number(minor / 100);

  /// Rupees typed into a field, as paise; null when it is empty or not a number.
  static int? _minor(TextEditingController field) {
    final rupees = double.tryParse(field.text.trim().replaceAll(',', ''));
    return rupees == null || rupees < 0 ? null : (rupees * 100).round();
  }

  @override
  void dispose() {
    for (final field in [_title, _allowance, _percent, _cap, _min, _max]) {
      field.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    final title = _title.text.trim();
    final count = int.tryParse(_allowance.text.trim());
    if (title.isEmpty) return setState(() => _error = 'Give it a name, such as Domestic lounge visits.');
    if (_kind == 'COUNT' && (count == null || count < 1)) {
      return setState(() => _error = 'Say how many it gives ${_perPeriod(_period)}.');
    }

    setState(() {
      _saving = true;
      _error = null;
    });
    final fields = <String, dynamic>{
      if (widget.benefit == null) 'accountId': widget.accountId,
      'kind': _kind,
      'title': title,
      'period': _period,
      'allowance': _kind == 'COUNT' ? count : null,
      'percent': _kind == 'FUEL' ? (double.tryParse(_percent.text.trim()) ?? 1) : null,
      'capMinor': _kind == 'FUEL' ? _minor(_cap) : null,
      'minTxnMinor': _kind == 'FUEL' ? _minor(_min) : null,
      'maxTxnMinor': _kind == 'FUEL' ? _minor(_max) : null,
    };
    final problem = await DealsService.instance.saveBenefit(fields, id: widget.benefit?.id);
    if (!mounted) return;
    if (problem == null) return Navigator.of(context).pop();
    setState(() {
      _saving = false;
      _error = problem;
    });
  }

  static String _perPeriod(String period) => switch (period) {
        'MONTH' => 'a month',
        'YEAR' => 'a year',
        _ => 'a quarter',
      };

  @override
  Widget build(BuildContext context) {
    final suggested = widget.benefit?.needsReview ?? false;
    const money = TextInputType.numberWithOptions(decimal: true);

    return _sheet(
      context,
      children: [
        const DsDragHandle(),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 8, 8),
          child: DsSheetHeader(
            title: widget.benefit == null ? 'Add a benefit' : 'Edit benefit',
            subtitle: widget.cardName,
            icon: DsIcons.creditCard,
            onClose: () => Navigator.of(context).pop(),
          ),
        ),
        Flexible(
          child: ListView(
            shrinkWrap: true,
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 20),
            children: [
              if (suggested) ...[
                const DsCallout(
                  tone: DsTone.ac,
                  icon: DsIcons.sparkles,
                  title: "AI filled this in from the card's name. Correct anything that is off, then save to confirm it.",
                ),
                const SizedBox(height: 16),
              ],
              DsSegmented<String>(
                segments: const [('COUNT', 'Counted'), ('FUEL', 'Fuel waiver')],
                selected: _kind,
                height: 44,
                onChanged: (kind) => setState(() {
                  _kind = kind;
                  if (_title.text.trim().isEmpty && kind == 'FUEL') _title.text = 'Fuel surcharge waiver';
                  if (kind == 'FUEL' && widget.benefit == null) _period = 'MONTH';
                }),
              ),
              const SizedBox(height: 16),
              DsField(
                label: 'Name',
                child: TextField(
                  controller: _title,
                  textCapitalization: TextCapitalization.sentences,
                  decoration: InputDecoration(hintText: _kind == 'COUNT' ? 'Domestic lounge visits' : 'Fuel surcharge waiver'),
                ),
              ),
              const SizedBox(height: 16),
              const DsLabel('Starts again every'),
              const SizedBox(height: 6),
              DsSegmented<String>(
                segments: const [('MONTH', 'Month'), ('QUARTER', 'Quarter'), ('YEAR', 'Year')],
                selected: _period,
                height: 44,
                onChanged: (period) => setState(() => _period = period),
              ),
              const SizedBox(height: 16),
              if (_kind == 'COUNT')
                DsField(
                  label: 'How many ${_perPeriod(_period)}',
                  help: 'Tick one off on Deals each time you use it.',
                  child: TextField(
                    controller: _allowance,
                    keyboardType: TextInputType.number,
                    decoration: const InputDecoration(hintText: '3'),
                  ),
                )
              else ...[
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: DsField(
                        label: 'Waived',
                        child: TextField(
                          controller: _percent,
                          keyboardType: money,
                          decoration: const InputDecoration(suffixText: '%'),
                        ),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: DsField(
                        label: 'Most ${_perPeriod(_period)}',
                        child: TextField(
                          controller: _cap,
                          keyboardType: money,
                          decoration: const InputDecoration(prefixText: '₹ ', hintText: '100'),
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 16),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: DsField(
                        label: 'Smallest fuel payment',
                        child: TextField(
                          controller: _min,
                          keyboardType: money,
                          decoration: const InputDecoration(prefixText: '₹ ', hintText: '400'),
                        ),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: DsField(
                        label: 'Largest',
                        child: TextField(
                          controller: _max,
                          keyboardType: money,
                          decoration: const InputDecoration(prefixText: '₹ ', hintText: '5000'),
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Text(
                  'Worked out from fuel paid on this card. Leave a box empty if the card has no such limit.',
                  style: TextStyle(fontSize: 12, height: 16 / 12, color: context.c.tx3),
                ),
              ],
              if (_error != null) ...[
                const SizedBox(height: 12),
                DsCallout(tone: DsTone.crit, icon: DsIcons.alertTriangle, title: _error!),
              ],
              const SizedBox(height: 16),
              FilledButton(
                onPressed: _saving ? null : _save,
                child: Text(_saving ? 'Saving…' : (suggested ? 'Looks right, save' : 'Save')),
              ),
            ],
          ),
        ),
      ],
    );
  }
}
