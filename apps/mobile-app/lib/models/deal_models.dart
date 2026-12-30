import 'models.dart';

/// One card on the strip across the top of Home and Deals. The words are
/// the server's, so the phone and the web say the same thing.
class DealStripCard {
  /// EXPIRING | FOR_YOU | FOUND | BENEFIT | CARD
  final String kind;
  final String tag;
  final String title;
  final String detail;

  const DealStripCard({required this.kind, required this.tag, required this.title, required this.detail});

  factory DealStripCard.fromJson(Map<String, dynamic> json) => DealStripCard(
        kind: json['kind'] as String? ?? '',
        tag: json['tag'] as String? ?? '',
        title: json['title'] as String? ?? '',
        detail: json['detail'] as String? ?? '',
      );
}

/// An offer found online. Nobody has checked it: it is shown apart, with
/// where it was read, until it is saved or dismissed.
class DealFind {
  final String id;

  /// CARD_OFFER | COUPON
  final String kind;
  final String title;
  final String? merchant;
  final String? cardName;
  final String? code;
  final int? daysLeft;
  final String? sourceName;
  final String? sourceUrl;

  const DealFind({
    required this.id,
    required this.kind,
    required this.title,
    this.merchant,
    this.cardName,
    this.code,
    this.daysLeft,
    this.sourceName,
    this.sourceUrl,
  });

  factory DealFind.fromJson(Map<String, dynamic> json) => DealFind(
        id: json['id'] as String,
        kind: json['kind'] as String? ?? 'COUPON',
        title: json['title'] as String? ?? '',
        merchant: json['merchant'] as String?,
        cardName: json['cardName'] as String?,
        code: json['code'] as String?,
        daysLeft: (json['daysLeft'] as num?)?.toInt(),
        sourceName: json['sourceName'] as String?,
        sourceUrl: json['sourceUrl'] as String?,
      );
}

/// Something a card gives that is counted: lounge visits ticked off by
/// hand (COUNT), or a fuel surcharge waiver worked out from fuel payments
/// (FUEL).
class CardBenefit {
  final String id;
  final String accountId;
  final String cardName;

  /// COUNT | FUEL
  final String kind;
  final String title;

  /// MONTH | QUARTER | YEAR
  final String period;
  final int? allowance;
  final num? percent;
  final int? capMinor;
  final int? minTxnMinor;
  final int? maxTxnMinor;

  /// True for one a model suggested that nobody has confirmed.
  final bool needsReview;
  final String? notes;
  final int? used;
  final int? left;

  /// The figure on the right of the row, and the line under the title.
  final String value;
  final String detail;

  const CardBenefit({
    required this.id,
    required this.accountId,
    required this.cardName,
    required this.kind,
    required this.title,
    required this.period,
    this.allowance,
    this.percent,
    this.capMinor,
    this.minTxnMinor,
    this.maxTxnMinor,
    this.needsReview = false,
    this.notes,
    this.used,
    this.left,
    this.value = '',
    this.detail = '',
  });

  bool get isCount => kind == 'COUNT';

  factory CardBenefit.fromJson(Map<String, dynamic> json) => CardBenefit(
        id: json['id'] as String,
        accountId: json['accountId'] as String? ?? '',
        cardName: json['cardName'] as String? ?? '',
        kind: json['kind'] as String? ?? 'COUNT',
        title: json['title'] as String? ?? '',
        period: json['period'] as String? ?? 'QUARTER',
        allowance: (json['allowance'] as num?)?.toInt(),
        percent: json['percent'] as num?,
        capMinor: (json['capMinor'] as num?)?.toInt(),
        minTxnMinor: (json['minTxnMinor'] as num?)?.toInt(),
        maxTxnMinor: (json['maxTxnMinor'] as num?)?.toInt(),
        needsReview: json['needsReview'] as bool? ?? false,
        notes: json['notes'] as String?,
        used: (json['used'] as num?)?.toInt(),
        left: (json['left'] as num?)?.toInt(),
        value: json['value'] as String? ?? '',
        detail: json['detail'] as String? ?? '',
      );
}

/// Whether offers are looked for online, and how the last look went.
class DealFinderState {
  /// There is a Gemini key to look with.
  final bool available;
  final bool enabled;
  final DateTime? lookedAt;
  final String? problem;

  const DealFinderState({this.available = false, this.enabled = true, this.lookedAt, this.problem});

  factory DealFinderState.fromJson(Map<String, dynamic> json) => DealFinderState(
        available: json['available'] as bool? ?? false,
        enabled: json['enabled'] as bool? ?? true,
        lookedAt: json['lookedAt'] != null ? DateTime.parse(json['lookedAt'] as String).toLocal() : null,
        problem: json['problem'] as String?,
      );
}

/// The Deals feed, as one read.
class DealsFeed {
  final List<DealStripCard> strip;

  /// The card with the longest to pay today, and how long.
  final String? cardTodayName;
  final int? cardTodayFloatDays;

  /// The shops paid most, offered as one-tap answers to "Where are you paying?"
  final List<String> places;
  final List<Perk> expiring;
  final List<DealFind> found;
  final List<CardBenefit> benefits;
  final DealFinderState finder;

  const DealsFeed({
    this.strip = const [],
    this.cardTodayName,
    this.cardTodayFloatDays,
    this.places = const [],
    this.expiring = const [],
    this.found = const [],
    this.benefits = const [],
    this.finder = const DealFinderState(),
  });

  factory DealsFeed.fromJson(Map<String, dynamic> json) {
    final card = json['cardToday'] as Map<String, dynamic>?;
    List<T> list<T>(String key, T Function(Map<String, dynamic>) read) =>
        (json[key] as List<dynamic>? ?? []).map((item) => read(item as Map<String, dynamic>)).toList();

    return DealsFeed(
      strip: list('strip', DealStripCard.fromJson),
      cardTodayName: card?['name'] as String?,
      cardTodayFloatDays: (card?['floatDays'] as num?)?.toInt(),
      places: (json['places'] as List<dynamic>? ?? []).map((place) => place as String).toList(),
      expiring: list('expiring', Perk.fromJson),
      found: list('found', DealFind.fromJson),
      benefits: list('benefits', CardBenefit.fromJson),
      finder: DealFinderState.fromJson(json['finder'] as Map<String, dynamic>? ?? const {}),
    );
  }
}
