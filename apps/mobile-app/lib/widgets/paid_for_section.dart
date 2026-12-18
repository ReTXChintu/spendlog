import 'dart:typed_data';

import 'package:flutter/material.dart';

import '../models/models.dart';
import '../services/api_client.dart';
import '../services/receipt_files.dart';
import '../utils/format.dart';
import 'ds/ds.dart';

/// "Paid for": what a payment bought, and the bills that say so.
///
/// "Paid to" is the merchant - the shop, the person, the app. This is the
/// other half: "Rice 5 kg ₹450, Oil", or just "Breakfast". A bill can be
/// photographed, picked from the gallery or attached as a PDF, and read by
/// the user's own Gemini key into lines to check before saving.
///
/// Kept apart from the editor sheet, which is long enough already. The
/// sheet owns a [PaidForController] and asks it, on save, for the lines to
/// send and for any problem with them; bills on a saved payment go to the
/// server the moment they are picked, and those on a new one right after
/// it is created ([PaidForController.uploadPending]).

/// The most bills a payment keeps, the same as the server.
const int maxReceipts = 10;

/// One line being typed.
class PaidForLine {
  final TextEditingController name;
  final TextEditingController quantity;
  final TextEditingController price;

  PaidForLine({String name = '', String quantity = '', String price = ''})
      : name = TextEditingController(text: name),
        quantity = TextEditingController(text: quantity),
        price = TextEditingController(text: price);

  factory PaidForLine.from(TransactionItem item) => PaidForLine(
        name: item.name,
        quantity: item.quantity ?? '',
        price: item.amountMinor == null ? '' : _rupees(item.amountMinor!),
      );

  bool get isBlank => name.text.trim().isEmpty && quantity.text.trim().isEmpty && price.text.trim().isEmpty;

  void dispose() {
    name.dispose();
    quantity.dispose();
    price.dispose();
  }
}

/// 45000 -> "450", 12050 -> "120.50": as a person would type it.
String _rupees(int minor) => minor % 100 == 0 ? '${minor ~/ 100}' : (minor / 100).toStringAsFixed(2);

class PaidForController extends ChangeNotifier {
  PaidForController({
    this.transactionId,
    List<TransactionItem> items = const [],
    List<TransactionReceipt> receipts = const [],
    int discountMinor = 0,
    int chargesMinor = 0,
  })  : lines = items.isEmpty ? [PaidForLine()] : [for (final item in items) PaidForLine.from(item)],
        receipts = [...receipts],
        discount = TextEditingController(text: discountMinor > 0 ? _rupees(discountMinor) : ''),
        charges = TextEditingController(text: chargesMinor > 0 ? _rupees(chargesMinor) : ''),
        showAdjust = discountMinor > 0 || chargesMinor > 0;

  /// Null until the payment exists on the server.
  String? transactionId;

  final List<PaidForLine> lines;
  final List<TransactionReceipt> receipts;

  /// What the bill took off the items' prices - a voucher, a coupon - and
  /// added on top of them: taxes charged separately, fees. The items keep
  /// the bill's own prices; these make them come to what was paid.
  final TextEditingController discount;
  final TextEditingController charges;

  /// Whether the two boxes are shown: when either has something, or the
  /// person asked for them.
  bool showAdjust;

  void openAdjust() {
    showAdjust = true;
    notifyListeners();
  }

  /// Picked for a payment not saved yet; sent once it is.
  final List<PickedReceipt> pending = [];

  /// Bytes already fetched, for the thumbnails and the viewer.
  final Map<String, Uint8List> _bytes = {};
  final Set<String> _fetching = {};

  /// Thumbnails that didn't load, so a rebuild doesn't ask again and again.
  /// Tapping the bill still tries.
  final Set<String> _failed = {};

  bool busy = false;
  String? readingId;
  String? error;
  String? notice;

  /// A shop named on the bill that isn't what "Paid to" says, to offer.
  String? billMerchant;

  /// Whether bills were added to or taken off the server from here, so the
  /// list behind can be told something changed even if Save is not pressed.
  bool changedOnServer = false;

  int get billCount => receipts.length + pending.length;

  Uint8List? bytesOf(String receiptId) => _bytes[receiptId];

  bool thumbnailFailed(String receiptId) => _failed.contains(receiptId);

  void touch() => notifyListeners();

  void addLine() {
    lines.add(PaidForLine());
    notifyListeners();
  }

  void removeLine(int index) {
    lines.removeAt(index).dispose();
    if (lines.isEmpty) lines.add(PaidForLine());
    notifyListeners();
  }

  /// What the items' prices come to, ignoring any that aren't amounts yet.
  int get itemsMinor => lines.fold<int>(0, (sum, line) => sum + (parseRupees(line.price.text) ?? 0));

  int get discountMinor => parseRupees(discount.text) ?? 0;
  int get chargesMinor => parseRupees(charges.text) ?? 0;

  /// What the list comes to once the bill's charges are added and its
  /// discount taken off - what is set against the payment.
  int get listedMinor => itemsMinor + chargesMinor - discountMinor;

  bool get anyPrice => lines.any((line) => line.price.text.trim().isNotEmpty);

  /// Why these lines can't be saved against [totalMinor], or null.
  String? problem(int totalMinor) {
    for (final line in lines) {
      final name = line.name.text.trim();
      final price = line.price.text.trim();
      if (name.isEmpty && !line.isBlank) return 'Say what each line on Paid for is, or clear it.';
      if (price.isNotEmpty && parseRupees(price) == null) {
        return 'Type the price of $name as an amount, or leave it empty.';
      }
      if (name.length > 120) return '"${name.substring(0, 20)}…" is too long a name for one thing.';
      if (line.quantity.text.trim().length > 40) return "The quantity of $name is too long - say it in a few words.";
    }
    for (final (box, what) in [(discount, 'discount'), (charges, 'charges')]) {
      if (box.text.trim().isNotEmpty && parseRupees(box.text) == null) return 'Type the $what as an amount, or leave it empty.';
    }
    if (discountMinor > itemsMinor + chargesMinor) {
      return 'The discount of ${formatMoney(discountMinor)} is more than the things listed. Check it.';
    }
    if (listedMinor > totalMinor) {
      final adjusted = discountMinor > 0 || chargesMinor > 0 ? ' after the discount and charges' : '';
      return 'The things listed come to ${formatMoney(listedMinor)}$adjusted, but the payment is '
          '${formatMoney(totalMinor)}. Check the prices.';
    }
    return null;
  }

  /// The discount and charges to send with the items - nothing to adjust
  /// when no item is named.
  Map<String, int> adjustBody() {
    final any = lines.any((line) => line.name.text.trim().isNotEmpty);
    return {'itemsDiscountMinor': any ? discountMinor : 0, 'itemsChargesMinor': any ? chargesMinor : 0};
  }

  /// The lines to send, blanks left out.
  List<Map<String, dynamic>> itemsBody() => [
        for (final line in lines)
          if (line.name.text.trim().isNotEmpty)
            TransactionItem(
              name: line.name.text.trim(),
              quantity: line.quantity.text.trim().isEmpty ? null : line.quantity.text.trim(),
              amountMinor: parseRupees(line.price.text),
            ).toJson(),
      ];

  /// Files the person picked: sent now on a saved payment, kept for later
  /// on a new one. More than the limit are left out, with a word why.
  Future<void> add(List<PickedReceipt> files, {int tooBig = 0}) async {
    error = null;
    notice = null;
    final room = maxReceipts - billCount;
    final fitting = <PickedReceipt>[];
    var oversize = tooBig;
    for (final file in files) {
      if (file.bytes.length > maxReceiptBytes) {
        oversize++;
      } else {
        fitting.add(file);
      }
    }
    final taken = fitting.take(room < 0 ? 0 : room).toList();
    if (oversize > 0) {
      error = oversize == 1 ? 'That file is over 10 MB.' : '$oversize files are over 10 MB.';
    } else if (taken.length < fitting.length) {
      error = 'A payment can have up to $maxReceipts bills.';
    }

    final id = transactionId;
    if (id == null) {
      pending.addAll(taken);
      notifyListeners();
      return;
    }

    busy = true;
    notifyListeners();
    for (final file in taken) {
      try {
        await _upload(id, file);
      } catch (e) {
        error = e is ApiException ? e.message : "Couldn't attach ${file.name}.";
        break;
      }
    }
    busy = false;
    notifyListeners();
  }

  Future<void> _upload(String id, PickedReceipt file) async {
    final json = await ApiClient.instance.upload(
      '/transactions/$id/receipts?name=${Uri.encodeQueryComponent(file.name)}',
      file.bytes,
      contentType: file.mimeType,
    );
    final receipt = TransactionReceipt.maybe(json);
    if (receipt == null) return;
    receipts.add(receipt);
    _bytes[receipt.id] = file.bytes;
    changedOnServer = true;
  }

  /// The bills picked before the payment existed, sent now it does.
  /// Returns what went wrong, one sentence a file, for the sheet to say.
  Future<List<String>> uploadPending(String id) async {
    transactionId = id;
    final failures = <String>[];
    for (final file in [...pending]) {
      try {
        await _upload(id, file);
        pending.remove(file);
      } catch (e) {
        failures.add('${file.name}: ${e is ApiException ? e.message : "couldn't be attached"}');
      }
    }
    return failures;
  }

  void removePending(PickedReceipt file) {
    pending.remove(file);
    notifyListeners();
  }

  Future<void> remove(TransactionReceipt receipt) async {
    final id = transactionId;
    if (id == null) return;
    busy = true;
    error = null;
    notifyListeners();
    try {
      await ApiClient.instance.delete('/transactions/$id/receipts/${receipt.id}');
      receipts.removeWhere((one) => one.id == receipt.id);
      _bytes.remove(receipt.id);
      changedOnServer = true;
    } catch (e) {
      error = e is ApiException ? e.message : "Couldn't remove that bill.";
    }
    busy = false;
    notifyListeners();
  }

  /// The file itself, fetched once with the session's token.
  Future<Uint8List?> fetch(TransactionReceipt receipt) async {
    final have = _bytes[receipt.id];
    if (have != null) return have;
    final id = transactionId;
    if (id == null || _fetching.contains(receipt.id)) return null;
    _fetching.add(receipt.id);
    try {
      final bytes = Uint8List.fromList(await ApiClient.instance.bytes('/transactions/$id/receipts/${receipt.id}'));
      _bytes[receipt.id] = bytes;
      _failed.remove(receipt.id);
      notifyListeners();
      return bytes;
    } catch (_) {
      _failed.add(receipt.id);
      return null;
    } finally {
      _fetching.remove(receipt.id);
    }
  }

  /// What was bought, read off one bill and put in the lines - in place
  /// of them when none were typed, after them otherwise. Nothing is saved
  /// until the sheet is.
  Future<void> read(TransactionReceipt receipt, {required int paymentMinor, required String merchant}) async {
    final id = transactionId;
    if (id == null) return;
    readingId = receipt.id;
    error = null;
    notice = null;
    billMerchant = null;
    notifyListeners();
    try {
      final json = await ApiClient.instance.post('/transactions/$id/receipts/${receipt.id}/read');
      final reading = BillReading.fromJson(json as Map<String, dynamic>);
      final fresh = [for (final item in reading.items) PaidForLine.from(item)];
      final replace = lines.every((line) => line.isBlank);
      if (replace) {
        for (final line in lines) {
          line.dispose();
        }
        lines.clear();
      }
      lines.addAll(fresh);
      // The bill's own discount and charges, when it printed any - over
      // what was there only when the lines were replaced too.
      final readDiscount = reading.discountMinor;
      final readCharges = reading.chargesMinor;
      if (readDiscount != null && (replace || discount.text.trim().isEmpty)) discount.text = _rupees(readDiscount);
      if (readCharges != null && (replace || charges.text.trim().isEmpty)) charges.text = _rupees(readCharges);
      if (readDiscount != null || readCharges != null) showAdjust = true;
      final count = fresh.length == 1 ? '1 item' : '${fresh.length} items';
      final total = reading.totalMinor;
      notice = [
        '${replace ? 'Filled in' : 'Added'} $count from the bill. Check them before saving.',
        if (total != null && total != paymentMinor)
          'The bill says ${formatMoney(total)}; the payment is ${formatMoney(paymentMinor)}.',
      ].join(' ');
      final named = reading.merchant;
      if (named != null && named.toLowerCase() != merchant.trim().toLowerCase()) billMerchant = named;
    } catch (e) {
      error = e is ApiException ? e.message : "Couldn't read that bill.";
    }
    readingId = null;
    notifyListeners();
  }

  @override
  void dispose() {
    for (final line in lines) {
      line.dispose();
    }
    discount.dispose();
    charges.dispose();
    super.dispose();
  }
}

/// The section itself: the lines, the running total, the bills.
class PaidForSection extends StatelessWidget {
  const PaidForSection({
    super.key,
    required this.controller,
    required this.totalMinor,
    required this.merchant,
    required this.onUseMerchant,
    this.enabled = true,
  });

  final PaidForController controller;
  final int totalMinor;

  /// What "Paid to" says now, so a shop named on a bill is offered only
  /// when it differs.
  final String merchant;
  final ValueChanged<String> onUseMerchant;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: controller,
      builder: (context, _) => _build(context),
    );
  }

  Widget _build(BuildContext context) {
    final c = context.c;
    final paid = controller;
    final listed = paid.listedMinor;
    final over = listed > totalMinor;
    final saved = paid.receipts;
    final canAct = enabled && !paid.busy && paid.readingId == null;

    return Padding(
      padding: const EdgeInsets.only(top: 14),
      child: DsField(
        label: 'Paid for',
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (var i = 0; i < paid.lines.length; i++) ...[
              if (i > 0) const SizedBox(height: 8),
              _lineRow(context, i),
            ],
            if (paid.showAdjust) ...[
              const SizedBox(height: 8),
              _adjustRow(context, 'Discount', 'Voucher, coupon, cashback', paid.discount, 'paid-for-discount', '− ₹'),
              const SizedBox(height: 8),
              _adjustRow(context, 'Charges', 'Taxes added, fees, delivery', paid.charges, 'paid-for-charges', '+ ₹'),
            ],
            Wrap(
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                TextButton.icon(
                  key: const ValueKey('paid-for-add-item'),
                  onPressed: enabled && paid.lines.length < 100 ? paid.addLine : null,
                  icon: DsIcon(DsIcons.plus, size: 16, color: enabled ? c.ac : c.tx3),
                  label: const Text('Add item'),
                ),
                if (!paid.showAdjust)
                  TextButton(
                    key: const ValueKey('paid-for-add-adjust'),
                    onPressed: enabled ? paid.openAdjust : null,
                    // Compact, so it sits beside "Add item" rather than a line below.
                    style: TextButton.styleFrom(
                      padding: const EdgeInsets.symmetric(horizontal: 10),
                      minimumSize: const Size(0, 48),
                    ),
                    child: const Text('Discount or charges'),
                  ),
              ],
            ),
            Row(
              children: [
                Expanded(
                  child: paid.anyPrice
                      ? Text(
                          '${formatMoney(listed)} of ${formatMoney(totalMinor)} listed',
                          key: const ValueKey('paid-for-listed'),
                          textAlign: TextAlign.right,
                          maxLines: 2,
                          style: kNum.copyWith(fontSize: 12, height: 16 / 12, color: over ? c.crit : c.tx3),
                        )
                      : const SizedBox.shrink(),
                ),
              ],
            ),
            if (saved.isNotEmpty || paid.pending.isNotEmpty) ...[
              const SizedBox(height: 4),
              SizedBox(
                height: 76,
                child: ListView(
                  scrollDirection: Axis.horizontal,
                  children: [
                    for (final receipt in saved) _savedTile(context, receipt),
                    for (final file in paid.pending) _pendingTile(context, file),
                    if (paid.busy) const SizedBox(width: 72, child: Center(child: DsSpinner())),
                  ],
                ),
              ),
            ],
            const SizedBox(height: 4),
            Wrap(
              spacing: 4,
              children: [
                _attachButton(context, 'paid-for-take-photo', 'Take photo', canAct, () async {
                  final photo = await ReceiptFiles.instance.takePhoto();
                  if (photo != null) await paid.add([photo]);
                }),
                _attachButton(context, 'paid-for-choose-photo', 'Choose photo', canAct, () async {
                  await paid.add(await ReceiptFiles.instance.choosePhotos());
                }),
                _attachButton(context, 'paid-for-attach-file', 'Attach bill or invoice', canAct, () async {
                  final picked = await ReceiptFiles.instance.chooseFiles();
                  await paid.add(picked.files, tooBig: picked.tooBig);
                }),
              ],
            ),
            if (saved.isNotEmpty)
              Align(
                alignment: Alignment.centerLeft,
                child: OutlinedButton.icon(
                  key: const ValueKey('paid-for-read'),
                  onPressed: canAct ? () => _read(context) : null,
                  icon: paid.readingId != null
                      ? const DsSpinner(size: 16)
                      : DsIcon(DsIcons.sparkles, size: 16, color: canAct ? c.ac : c.tx3),
                  label: Text(paid.readingId != null ? 'Reading the bill…' : 'Read products from the bill'),
                ),
              )
            else if (paid.pending.isNotEmpty)
              Text(
                'Attached when you save. Open it again after saving to read the products off it.',
                style: TextStyle(fontSize: 12, height: 17 / 12, color: c.tx3),
              ),
            if (paid.notice != null) ...[
              const SizedBox(height: 8),
              DsCallout(
                key: const ValueKey('paid-for-notice'),
                tone: DsTone.good,
                title: paid.notice!,
                action: paid.billMerchant == null
                    ? null
                    : TextButton(
                        onPressed: () {
                          onUseMerchant(paid.billMerchant!);
                          paid.billMerchant = null;
                          paid.touch();
                        },
                        child: Text('Use “${paid.billMerchant}” as Paid to'),
                      ),
              ),
            ],
            if (paid.error != null) ...[
              const SizedBox(height: 8),
              Text(
                paid.error!,
                key: const ValueKey('paid-for-error'),
                style: TextStyle(fontSize: 12, height: 16 / 12, color: c.crit),
              ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _lineRow(BuildContext context, int index) {
    final c = context.c;
    final line = controller.lines[index];
    final first = index == 0;
    InputDecoration box(String hint) => InputDecoration(
          hintText: hint,
          isDense: true,
          contentPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 12),
        );
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(
          child: TextField(
            key: ValueKey('paid-for-name-$index'),
            controller: line.name,
            enabled: enabled,
            maxLength: 120,
            buildCounter: _noCounter,
            textCapitalization: TextCapitalization.sentences,
            onChanged: (_) => controller.touch(),
            style: TextStyle(color: c.tx, fontSize: 14),
            decoration: box(first ? 'What did you buy?' : 'Item'),
          ),
        ),
        const SizedBox(width: 6),
        SizedBox(
          width: 64,
          child: TextField(
            key: ValueKey('paid-for-qty-$index'),
            controller: line.quantity,
            enabled: enabled,
            maxLength: 40,
            buildCounter: _noCounter,
            onChanged: (_) => controller.touch(),
            style: TextStyle(color: c.tx, fontSize: 14),
            decoration: box('Qty'),
          ),
        ),
        const SizedBox(width: 6),
        SizedBox(
          width: 84,
          child: TextField(
            key: ValueKey('paid-for-price-$index'),
            controller: line.price,
            enabled: enabled,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            onChanged: (_) => controller.touch(),
            style: kNum.copyWith(color: c.tx, fontSize: 14),
            decoration: box('₹ Price'),
          ),
        ),
        if (controller.lines.length > 1 || !line.isBlank)
          IconButton(
            key: ValueKey('paid-for-remove-$index'),
            tooltip: 'Remove this line',
            visualDensity: VisualDensity.compact,
            onPressed: enabled ? () => controller.removeLine(index) : null,
            icon: DsIcon(DsIcons.x, size: 16, color: c.tx3),
          ),
      ],
    );
  }

  /// "Discount  [Voucher, coupon, cashback]  [− ₹ 500]" - lined up with
  /// the items' prices, so the list reads down to what was paid.
  Widget _adjustRow(BuildContext context, String label, String hint, TextEditingController box, String key, String prefix) {
    final c = context.c;
    return Row(
      children: [
        Expanded(
          child: Text.rich(
            TextSpan(children: [
              TextSpan(text: label, style: TextStyle(color: c.tx, fontSize: 14, fontWeight: FontWeight.w600)),
              TextSpan(text: '  $hint', style: TextStyle(color: c.tx3, fontSize: 12)),
            ]),
            maxLines: 2,
          ),
        ),
        const SizedBox(width: 6),
        SizedBox(
          width: 96,
          child: TextField(
            key: ValueKey(key),
            controller: box,
            enabled: enabled,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            onChanged: (_) => controller.touch(),
            style: kNum.copyWith(color: c.tx, fontSize: 14),
            decoration: InputDecoration(
              hintText: '0',
              prefixText: '$prefix ',
              isDense: true,
              contentPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 12),
            ),
          ),
        ),
        // Where a line's remove button sits, so the boxes line up with the prices.
        const SizedBox(width: 40),
      ],
    );
  }

  static Widget? _noCounter(BuildContext context,
          {required int currentLength, required bool isFocused, required int? maxLength}) =>
      null;

  Widget _attachButton(BuildContext context, String key, String label, bool enabled, Future<void> Function() pick) {
    return TextButton(
      key: ValueKey(key),
      onPressed: enabled && controller.billCount < maxReceipts
          ? () async {
              try {
                await pick();
              } catch (_) {
                controller.error = "Couldn't open that. Check SpendLog may use the camera and your files.";
                controller.touch();
              }
            }
          : null,
      child: Text(label),
    );
  }

  Widget _tileFrame(BuildContext context,
      {required Key key, required Widget child, required String label, VoidCallback? onTap, VoidCallback? onRemove}) {
    final c = context.c;
    return Padding(
      padding: const EdgeInsets.only(right: 8, top: 4),
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          Semantics(
            button: onTap != null,
            label: label,
            child: InkWell(
              key: key,
              onTap: onTap,
              borderRadius: BorderRadius.circular(Ds.rMd),
              child: Container(
                width: 64,
                height: 64,
                clipBehavior: Clip.antiAlias,
                decoration: BoxDecoration(
                  color: c.sunk,
                  borderRadius: BorderRadius.circular(Ds.rMd),
                  border: Border.all(color: c.ln2),
                ),
                child: child,
              ),
            ),
          ),
          if (onRemove != null)
            Positioned(
              right: -8,
              top: -8,
              child: IconButton(
                tooltip: 'Remove this bill',
                visualDensity: VisualDensity.compact,
                style: IconButton.styleFrom(
                    backgroundColor: c.sf, side: BorderSide(color: c.ln2), minimumSize: const Size(28, 28)),
                padding: EdgeInsets.zero,
                onPressed: enabled && !controller.busy ? onRemove : null,
                icon: DsIcon(DsIcons.x, size: 14, color: c.tx2),
              ),
            ),
        ],
      ),
    );
  }

  Widget _fileFace(BuildContext context, String name, {bool pdf = false}) {
    final c = context.c;
    return Padding(
      padding: const EdgeInsets.all(4),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Text(pdf ? 'PDF' : 'Photo', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: c.tx2)),
          Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 10, color: c.tx3)),
        ],
      ),
    );
  }

  Widget _savedTile(BuildContext context, TransactionReceipt receipt) {
    final bytes = controller.bytesOf(receipt.id);
    if (receipt.isImage && bytes == null && !controller.thumbnailFailed(receipt.id)) controller.fetch(receipt);
    return _tileFrame(
      context,
      key: ValueKey('receipt-${receipt.id}'),
      label: 'Bill ${receipt.fileName}',
      onTap: () => _open(context, receipt),
      onRemove: () => _confirmRemove(context, receipt),
      child: receipt.isImage && bytes != null
          ? Image.memory(bytes,
              fit: BoxFit.cover, errorBuilder: (context, _, __) => _fileFace(context, receipt.fileName))
          : _fileFace(context, receipt.fileName, pdf: receipt.isPdf),
    );
  }

  Widget _pendingTile(BuildContext context, PickedReceipt file) {
    return _tileFrame(
      context,
      key: ValueKey('pending-${file.name}'),
      label: 'Bill ${file.name}, attached when you save',
      onTap: file.isImage ? () => _showImage(context, file.bytes) : null,
      onRemove: () => controller.removePending(file),
      child: file.isImage
          ? Image.memory(file.bytes, fit: BoxFit.cover, errorBuilder: (context, _, __) => _fileFace(context, file.name))
          : _fileFace(context, file.name, pdf: true),
    );
  }

  Future<void> _open(BuildContext context, TransactionReceipt receipt) async {
    final messenger = ScaffoldMessenger.of(context);
    final bytes = await controller.fetch(receipt);
    if (!context.mounted) return;
    if (bytes == null) {
      messenger.showSnackBar(const SnackBar(content: Text("Couldn't open that bill.")));
    } else if (receipt.isImage) {
      _showImage(context, bytes);
    } else if (!await ReceiptFiles.instance.openPdf(receipt.id, bytes)) {
      messenger.showSnackBar(const SnackBar(content: Text('No app on this phone opens a PDF.')));
    }
  }

  void _showImage(BuildContext context, Uint8List bytes) {
    showDialog<void>(
      context: context,
      builder: (context) => Dialog(
        insetPadding: const EdgeInsets.all(12),
        clipBehavior: Clip.antiAlias,
        child: Stack(
          children: [
            ConstrainedBox(
              constraints: const BoxConstraints(minWidth: 240, minHeight: 240),
              child: InteractiveViewer(
                maxScale: 6,
                child: Image.memory(
                  bytes,
                  fit: BoxFit.contain,
                  errorBuilder: (context, _, __) => const Padding(
                    padding: EdgeInsets.fromLTRB(20, 56, 20, 20),
                    child: Text("This picture can't be shown on this phone."),
                  ),
                ),
              ),
            ),
            Positioned(
              right: 4,
              top: 4,
              child: IconButton.filledTonal(
                tooltip: 'Close',
                onPressed: () => Navigator.of(context).pop(),
                icon: const DsIcon(DsIcons.x, size: 18),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _confirmRemove(BuildContext context, TransactionReceipt receipt) async {
    final sure = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Remove this bill?'),
        content: Text('${receipt.fileName} will be deleted from SpendLog.'),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('Keep')),
          TextButton(onPressed: () => Navigator.of(context).pop(true), child: const Text('Remove')),
        ],
      ),
    );
    if (sure == true) await controller.remove(receipt);
  }

  /// One bill is read straight away; with several, the person picks.
  Future<void> _read(BuildContext context) async {
    final saved = controller.receipts;
    TransactionReceipt? receipt = saved.length == 1 ? saved.first : null;
    receipt ??= await showModalBottomSheet<TransactionReceipt>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Padding(
              padding: EdgeInsets.fromLTRB(16, 0, 16, 8),
              child: DsLabel('Which bill?'),
            ),
            for (final one in saved)
              ListTile(
                title: Text(one.fileName, maxLines: 1, overflow: TextOverflow.ellipsis),
                subtitle: Text(one.isPdf ? 'PDF' : 'Photo'),
                onTap: () => Navigator.of(context).pop(one),
              ),
          ],
        ),
      ),
    );
    if (receipt == null) return;
    await controller.read(receipt, paymentMinor: totalMinor, merchant: merchant);
  }
}
