/// The user's family members, what was spent on each, and what a repeat
/// payment most likely is.
library;

int _int(Object? value) => value is num ? value.round() : 0;
String? _str(Object? value) => value is String && value.isNotEmpty ? value : null;

/// One family member's part of a payment made for them. Nobody owes it.
class FamilyPart {
  final String memberId;
  final int amountMinor;

  const FamilyPart({required this.memberId, required this.amountMinor});

  static FamilyPart? maybe(Object? value) {
    if (value is! Map<String, dynamic>) return null;
    final id = _str(value['memberId']);
    final amount = _int(value['amountMinor']);
    if (id == null || amount <= 0) return null;
    return FamilyPart(memberId: id, amountMinor: amount);
  }

  static List<FamilyPart> listFrom(Object? value) =>
      (value is List ? value : const []).map(FamilyPart.maybe).whereType<FamilyPart>().toList();

  Map<String, dynamic> toJson() => {'memberId': memberId, 'amountMinor': amountMinor};
}

/// Someone in the family: a name, how they're related, and - when they are
/// one of the user's contacts - that contact. With what was spent on them
/// in the month asked for.
class FamilyMember {
  final String id;
  final String name;
  final String relation;
  final String? phone;
  final String? contactId;
  final int amountMinor;
  final int count;

  const FamilyMember({
    required this.id,
    required this.name,
    required this.relation,
    this.phone,
    this.contactId,
    this.amountMinor = 0,
    this.count = 0,
  });

  static FamilyMember? maybe(Object? value) {
    if (value is! Map<String, dynamic>) return null;
    final id = _str(value['id']);
    if (id == null) return null;
    return FamilyMember(
      id: id,
      name: _str(value['name']) ?? 'Someone',
      relation: _str(value['relation']) ?? '',
      phone: _str(value['phone']),
      contactId: _str(value['contactId']),
      amountMinor: _int(value['amountMinor']),
      count: _int(value['count']),
    );
  }

  /// "Rashmita · Mother".
  String get label => relation.isEmpty ? name : '$name · $relation';
}

/// What went on each family member in one of the user's months.
class FamilySpend {
  final String monthKey;
  final String from;
  final String to;
  final int totalMinor;
  final List<FamilyMember> members;

  const FamilySpend({this.monthKey = '', this.from = '', this.to = '', this.totalMinor = 0, this.members = const []});

  static FamilySpend? maybe(Object? value) {
    if (value is! Map<String, dynamic>) return null;
    final month = value['month'] is Map<String, dynamic> ? value['month'] as Map<String, dynamic> : const {};
    return FamilySpend(
      monthKey: _str(month['key']) ?? '',
      from: _str(month['from']) ?? '',
      to: _str(month['to']) ?? '',
      totalMinor: _int(value['totalMinor']),
      members: (value['members'] is List ? value['members'] as List : const [])
          .map(FamilyMember.maybe)
          .whereType<FamilyMember>()
          .toList(),
    );
  }
}

/// What a payment most likely is, from the last one like it. Offered only.
class RepeatSuggestion {
  /// "upi", "fixed_cost", "payee" or "amount".
  final String because;
  final String? merchant;
  final String? categoryId;
  final List<FamilyPart> forFamily;

  /// The gold or silver it bought, by holding id: the last one's, or the
  /// SIP instalment it looks like.
  final Map<String, int> metalBuys;

  const RepeatSuggestion({
    required this.because,
    this.merchant,
    this.categoryId,
    this.forFamily = const [],
    this.metalBuys = const {},
  });

  static RepeatSuggestion? maybe(Object? value) {
    if (value is! Map<String, dynamic>) return null;
    final because = _str(value['because']);
    if (because == null) return null;
    return RepeatSuggestion(
      because: because,
      merchant: _str(value['merchant']),
      categoryId: _str(value['categoryId']),
      forFamily: FamilyPart.listFrom(value['forFamily']),
      metalBuys: {
        for (final buy in (value['metalBuys'] is List ? value['metalBuys'] as List : const []))
          if (buy is Map<String, dynamic> && _str(buy['holdingId']) != null && _int(buy['amountMinor']) > 0)
            _str(buy['holdingId'])!: _int(buy['amountMinor']),
      },
    );
  }

  /// "Same UPI as before", for the banner.
  String get reason => switch (because) {
        'upi' => 'Same UPI as before',
        'fixed_cost' => 'Same fixed cost as before',
        'payee' => 'Paid here before',
        'metal_sip' => 'Due on your gold SIP',
        _ => 'Same amount as before',
      };
}
