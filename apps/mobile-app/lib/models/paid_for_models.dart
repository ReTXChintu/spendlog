/// What a payment bought, and the bills kept against it - "Paid for" in
/// the editor. Not to be confused with Transaction.paidFor, which is money
/// put down at a counter for somebody who pays it back.
library;

int? _intOrNull(Object? value) => value is num ? value.round() : null;
String? _str(Object? value) => value is String && value.trim().isNotEmpty ? value.trim() : null;

/// One thing bought: a name, and the quantity and price when known.
class TransactionItem {
  final String name;

  /// As written: "2", "5 kg". Free text, because the unit matters.
  final String? quantity;
  final int? amountMinor;

  const TransactionItem({required this.name, this.quantity, this.amountMinor});

  static TransactionItem? maybe(Object? value) {
    if (value is! Map) return null;
    final name = _str(value['name']);
    if (name == null) return null;
    return TransactionItem(
      name: name,
      quantity: _str(value['quantity']),
      amountMinor: _intOrNull(value['amountMinor']),
    );
  }

  static List<TransactionItem> listFrom(Object? value) =>
      (value is List ? value : const []).map(TransactionItem.maybe).whereType<TransactionItem>().toList();

  Map<String, dynamic> toJson() => {'name': name, 'quantity': quantity, 'amountMinor': amountMinor};
}

/// A bill or invoice kept against a payment. The file is on the server;
/// this is what describes it.
class TransactionReceipt {
  final String id;
  final String fileName;
  final String mimeType;
  final int size;

  const TransactionReceipt({required this.id, required this.fileName, required this.mimeType, this.size = 0});

  bool get isImage => mimeType.startsWith('image/');
  bool get isPdf => mimeType == 'application/pdf';

  static TransactionReceipt? maybe(Object? value) {
    if (value is! Map) return null;
    final id = _str(value['id']);
    if (id == null) return null;
    return TransactionReceipt(
      id: id,
      fileName: _str(value['fileName']) ?? 'bill',
      mimeType: _str(value['mimeType']) ?? 'application/octet-stream',
      size: _intOrNull(value['size']) ?? 0,
    );
  }

  static List<TransactionReceipt> listFrom(Object? value) =>
      (value is List ? value : const []).map(TransactionReceipt.maybe).whereType<TransactionReceipt>().toList();
}

/// What was read off a bill: the things on it, and the total, shop and day
/// when it printed them. Nothing is saved until the editor is.
class BillReading {
  final List<TransactionItem> items;
  final int? totalMinor;
  final String? merchant;
  final String? date;

  /// Taken off the items' prices, and added on top of them, as the bill says.
  final int? discountMinor;
  final int? chargesMinor;

  const BillReading({
    required this.items,
    this.totalMinor,
    this.merchant,
    this.date,
    this.discountMinor,
    this.chargesMinor,
  });

  factory BillReading.fromJson(Map<String, dynamic> json) => BillReading(
        items: TransactionItem.listFrom(json['items']),
        totalMinor: _intOrNull(json['totalMinor']),
        merchant: _str(json['merchant']),
        date: _str(json['date']),
        discountMinor: _intOrNull(json['discountMinor']),
        chargesMinor: _intOrNull(json['chargesMinor']),
      );
}

/// "Rice, Oil +2" - the short line a list row shows for what was bought.
String itemsSummary(List<TransactionItem> items) {
  if (items.isEmpty) return '';
  final shown = items.take(2).map((item) => item.name).join(', ');
  return items.length > 2 ? '$shown +${items.length - 2}' : shown;
}
