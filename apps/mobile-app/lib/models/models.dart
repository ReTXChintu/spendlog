import '../utils/format.dart';
import 'budget_models.dart';
import 'deal_models.dart';
import 'family_models.dart';
import 'home_models.dart';
import 'paid_for_models.dart';
import 'passbook_models.dart';
import 'savings_game_models.dart';
import 'savings_goal_models.dart';
import 'subscription_models.dart';

export 'budget_models.dart';
export 'family_models.dart';
export 'home_models.dart';
export 'merchant_models.dart';
export 'paid_for_models.dart';
export 'passbook_models.dart';
export 'savings_game_models.dart';
export 'savings_goal_models.dart';

class Category {
  final String id;
  final String name;
  final String? icon;
  final String? color;

  /// IN | OUT | BOTH - which way money has to be moving for this to make
  /// sense. BOTH by default, so a category someone adds is never quietly
  /// hidden from the picker they added it for.
  final String direction;
  final bool isSystem;

  Category({
    required this.id,
    required this.name,
    this.icon,
    this.color,
    this.direction = 'BOTH',
    required this.isSystem,
  });

  factory Category.fromJson(Map<String, dynamic> json) => Category(
        id: json['id'] as String,
        name: json['name'] as String,
        icon: json['icon'] as String?,
        color: json['color'] as String?,
        direction: json['direction'] as String? ?? 'BOTH',
        isSystem: json['isSystem'] as bool? ?? false,
      );
}

/// A spelling of an account that a bank uses in one of its message formats.
class AccountAlias {
  final String bankName;
  final String? last4;
  final String accountType;

  AccountAlias({required this.bankName, this.last4, required this.accountType});

  factory AccountAlias.fromJson(Map<String, dynamic> json) => AccountAlias(
        bankName: json['bankName'] as String,
        last4: json['last4'] as String?,
        accountType: json['accountType'] as String,
      );

  Map<String, dynamic> toJson() => {
        'bankName': bankName,
        'last4': last4,
        'accountType': accountType,
      };
}

class Account {
  final String id;
  final String bankName;
  final String? last4;
  final String accountType;
  final String? nickname;
  final List<AccountAlias> aliases;
  final String? issuer;
  final String? cardNetwork;

  /// The card as the bank sells it ("HDFC Regalia Gold"), once it has been said.
  final String? cardProduct;

  /// For a debit card, the bank account it draws on. A debit card is a
  /// way of reaching an account rather than a pot of its own, so its
  /// spending belongs to that account.
  final String? linkedAccountId;

  /// For a credit card on a limit shared with another card: the card that
  /// holds the limit. Its own creditLimitMinor is then ignored.
  final String? sharesLimitWith;
  final int? creditLimitMinor;

  /// For a credit card: what its bank app showed as available, and when -
  /// carried forward on the server from there. On a card that shares its
  /// limit it is kept on the holder, so null here.
  final int? availableLimitMinor;
  final DateTime? availableLimitAt;

  /// The day the card's bill is drawn and the day it falls due. Every card
  /// figure is measured from the first - each card on its own cycle.
  final int? statementDay;
  final int? dueDay;
  final bool isActive;

  /// Whether a statement password is stored. The value itself never
  /// leaves the server, so this is all a client can know about it.
  final bool hasStatementPassword;

  /// The one emergency account, kept out of money on hand.
  final bool isSavings;

  /// Set when someone else spends from this account on a monthly limit.
  final PocketMoney? pocketMoney;

  /// This bank texts money out and never money in, so a gap is read as
  /// money in first and its statement is asked for monthly.
  final bool noCreditAlerts;

  /// From the overview: the texts look like a bank that never sends one
  /// for money in. Only a suggestion; [noCreditAlerts] is the user's call.
  final bool suggestNoCreditAlerts;

  /// From the overview, for a bank account: how many debits and credits it
  /// was texted about in the last [textDays] days.
  final int? textDebits;
  final int? textCredits;
  final int textDays;

  /// How many starting balances a fresh start has replaced and can undo.
  final int openingHistoryCount;

  Account({
    required this.id,
    required this.bankName,
    this.last4,
    required this.accountType,
    this.nickname,
    this.aliases = const [],
    this.issuer,
    this.cardNetwork,
    this.cardProduct,
    this.linkedAccountId,
    this.sharesLimitWith,
    this.creditLimitMinor,
    this.availableLimitMinor,
    this.availableLimitAt,
    this.statementDay,
    this.dueDay,
    this.isActive = true,
    this.hasStatementPassword = false,
    this.isSavings = false,
    this.pocketMoney,
    this.noCreditAlerts = false,
    this.suggestNoCreditAlerts = false,
    this.textDebits,
    this.textCredits,
    this.textDays = 90,
    this.openingHistoryCount = 0,
  });

  /// What to call it on screen: the name given to it, else the bank's own.
  String get label {
    final name = (nickname?.trim().isNotEmpty ?? false) ? nickname!.trim() : bankName;
    return last4 != null ? '$name ••$last4' : name;
  }

  factory Account.fromJson(Map<String, dynamic> json) => Account(
        id: json['id'] as String,
        bankName: json['bankName'] as String,
        last4: json['last4'] as String?,
        accountType: json['accountType'] as String,
        nickname: json['nickname'] as String?,
        aliases: (json['aliases'] as List<dynamic>? ?? [])
            .map((a) => AccountAlias.fromJson(a as Map<String, dynamic>))
            .toList(),
        issuer: json['issuer'] as String?,
        cardNetwork: json['cardNetwork'] as String?,
        cardProduct: json['cardProduct'] as String?,
        linkedAccountId: json['linkedAccountId'] as String?,
        sharesLimitWith: json['sharesLimitWith'] as String?,
        creditLimitMinor: json['creditLimitMinor'] as int?,
        availableLimitMinor: json['availableLimitMinor'] as int?,
        availableLimitAt: DateTime.tryParse(json['availableLimitAt'] as String? ?? ''),
        statementDay: json['statementDay'] as int?,
        dueDay: json['dueDay'] as int?,
        isActive: json['isActive'] as bool? ?? true,
        hasStatementPassword: json['hasStatementPassword'] as bool? ?? false,
        isSavings: json['isSavings'] as bool? ?? false,
        pocketMoney: PocketMoney.maybe(json['pocketMoney']),
        noCreditAlerts: json['noCreditAlerts'] as bool? ?? false,
        suggestNoCreditAlerts: json['suggestNoCreditAlerts'] as bool? ?? false,
        textDebits: (json['textMessages'] as Map<String, dynamic>?)?['debits'] as int?,
        textCredits: (json['textMessages'] as Map<String, dynamic>?)?['credits'] as int?,
        textDays: (json['textMessages'] as Map<String, dynamic>?)?['days'] as int? ?? 90,
        openingHistoryCount: (json['openingHistory'] as List<dynamic>? ?? const []).length,
      );
}

/// One message that reported a transaction.
class TransactionSourceEntry {
  final String source;
  final String? sourceRef;
  final String? rawText;
  final DateTime receivedAt;

  TransactionSourceEntry({
    required this.source,
    this.sourceRef,
    this.rawText,
    required this.receivedAt,
  });

  factory TransactionSourceEntry.fromJson(Map<String, dynamic> json) => TransactionSourceEntry(
        source: json['source'] as String,
        sourceRef: json['sourceRef'] as String?,
        rawText: json['rawText'] as String?,
        receivedAt: DateTime.parse(json['receivedAt'] as String),
      );
}

/// The part of a shared bill that was actually the user's own spending.
class TransactionSplit {
  final int myShareMinor;
  final String? groupLabel;

  TransactionSplit({required this.myShareMinor, this.groupLabel});

  factory TransactionSplit.fromJson(Map<String, dynamic> json) => TransactionSplit(
        myShareMinor: json['myShareMinor'] as int,
        groupLabel: json['groupLabel'] as String?,
      );
}

/// Part of a credit, attributed to the purchase it gives money back from.
class RefundAllocation {
  final String transactionId;
  final int amountMinor;

  RefundAllocation({required this.transactionId, required this.amountMinor});

  factory RefundAllocation.fromJson(Map<String, dynamic> json) => RefundAllocation(
        transactionId: json['transactionId'] as String,
        amountMinor: json['amountMinor'] as int,
      );
}

/// One person's part of a transaction. On a payment, what they owe the
/// user for it; on a credit, what they paid back.
class PersonShare {
  final String contactId;
  final int amountMinor;

  /// Of [amountMinor], what settled something kept in Splitwise (or
  /// anywhere outside SpendLog). Left out of who owes whom here.
  final int elsewhereMinor;

  const PersonShare({required this.contactId, required this.amountMinor, this.elsewhereMinor = 0});

  factory PersonShare.fromJson(Map<String, dynamic> json) {
    // A bare id normally, but a populated contact reads the same way.
    final contact = json['contactId'];
    return PersonShare(
      contactId: contact is Map<String, dynamic> ? contact['id'] as String : contact as String,
      amountMinor: json['amountMinor'] as int? ?? 0,
      elsewhereMinor: (json['elsewhereMinor'] as num?)?.round() ?? 0,
    );
  }

  Map<String, dynamic> toJson() => {
        'contactId': contactId,
        'amountMinor': amountMinor,
        if (elsewhereMinor > 0) 'elsewhereMinor': elsewhereMinor,
      };
}

/// One loan's part of a repayment.
class LoanSplit {
  final String loanId;
  final int amountMinor;

  const LoanSplit({required this.loanId, required this.amountMinor});

  factory LoanSplit.fromJson(Map<String, dynamic> json) {
    // A bare id normally, but a populated loan reads the same way.
    final loan = json['loanId'];
    return LoanSplit(
      loanId: loan is Map<String, dynamic> ? loan['id'] as String : loan as String,
      amountMinor: json['amountMinor'] as int? ?? 0,
    );
  }

  /// The splits a server sent, or - from one that predates them - the one
  /// loan the payment names, for all of it.
  static List<LoanSplit> listFrom(Object? json, {String? loanId, required int amountMinor}) {
    final list = (json as List<dynamic>? ?? [])
        .map((split) => LoanSplit.fromJson(split as Map<String, dynamic>))
        .toList();
    if (list.isEmpty && loanId != null) return [LoanSplit(loanId: loanId, amountMinor: amountMinor)];
    return list;
  }

  Map<String, dynamic> toJson() => {'loanId': loanId, 'amountMinor': amountMinor};
}

class Transaction {
  final String id;
  final int amountMinor;
  final String currency;
  final String type; // DEBIT | CREDIT
  final String? merchant;
  final String? note;
  /// The SMS or email this was parsed from, shown on demand so figures the
  /// user never typed can be checked.
  final String? rawText;
  final String source; // SMS | EMAIL | MANUAL
  /// Who this belongs to — the payer, on a shared group.
  final String? userId;
  /// The group this was spent in, if any.
  final String? groupId;
  final String? groupName;
  /// Who a group expense was for. null means everyone in the group,
  /// equally; just the owner's own id is "just mine".
  final List<String>? groupShareWith;

  /// Each member's part, by member id, when it was not split equally.
  final Map<String, int> groupShareAmounts;

  /// The RDs and FDs it went into, by deposit id, and how much into each.
  final Map<String, int> depositParts;

  /// The savings goals it was put aside for, by goal id, and how much for each.
  final Map<String, int> goalParts;

  /// On money paid back: whose part of which shared fixed cost it was.
  final List<TowardsEntry> towards;

  /// Gold or silver bought with it, for each holding it bought into.
  final List<MetalBuy> metalBuys;

  /// The first of them: what a single "bought gold" reads.
  MetalBuy? get metalBuy => metalBuys.isEmpty ? null : metalBuys.first;

  /// An IPO it applied for, or another investment by name.
  final List<InvestmentTag> investmentTags;

  /// On a payment someone else made: which of the user's contacts paid.
  final String? paidByContactId;
  final String? paidByName;

  /// A payment someone else made: it touches no account, passbook or cash.
  final bool offLedger;

  /// Set on my share of a group payment another SpendLog user made: the id
  /// of their payment. Everything but the category follows that payment,
  /// and the row goes when it does.
  final String? mirrorOf;

  /// The split and people on this row are kept by its group (the contacts'
  /// shares), so the editor offers the group's split rather than its own.
  final bool groupSplit;
  /// On a credit: how much of it belongs to which earlier purchases. One
  /// credit often settles several cancelled orders at once.
  final List<RefundAllocation> refundOf;
  /// On a purchase: how much of it has since come back.
  final int refundedMinor;
  final String? emiPlanId;
  /// "PARENT" on the purchase converted to an EMI, "INSTALMENT" on each
  /// monthly payment.
  final String? emiRole;
  final bool isTransfer;

  /// On a transfer between own accounts: the other account. A DEBIT moved
  /// money from [account] to this one; a CREDIT brought it from this one.
  final String? transferAccountId;

  /// Read-only: set when both legs of a transfer are rows of their own.
  final String? transferPairId;

  /// A leg SpendLog wrote in for a transfer because the other bank never
  /// texted its side - or, on a credit card, the payment arriving for a
  /// bill paid from the bank. Turns false once a message turns up for it,
  /// or the user edits it.
  final bool autoLeg;

  /// CREDIT only: money received for a purchase still to come. Not income
  /// until it is no longer waiting.
  final bool isEarmarked;

  /// On a CREDIT: keep this money out of the savings bucket. Means nothing
  /// on a DEBIT any more - every payment counts against the monthly budget,
  /// one-offs included - so the app never sets it on one.
  final bool isSpecial;

  /// Marked by hand: the credit that opens a spending period.
  final bool isSalary;

  /// The card whose bill this settled. Counts as nothing when set.
  final String? cardPaymentFor;

  /// The family members it was for, and how much of it each.
  final List<FamilyPart> forFamily;

  /// What it bought, line by line ("Paid for" in the editor), and the
  /// bills kept against it. Not [paidFor], which is another thing.
  final List<TransactionItem> items;
  final List<TransactionReceipt> receipts;

  /// What the bill took off the items' prices (a voucher, a coupon) and
  /// added on top of them (taxes charged separately, fees), so the bill's
  /// own prices can be kept and still come to what was paid.
  final int itemsDiscountMinor;
  final int itemsChargesMinor;

  /// On a card bill payment: what the card got beyond what left the bank,
  /// when whoever took it (CRED) knocked something off.
  final int? cardDiscountMinor;

  /// The fixed monthly cost this went towards. Still counts as spending.
  final String? commitmentId;

  /// The subscription this payment renewed. Still counts as spending, and
  /// as a fixed cost of the month like a commitment's payment.
  final String? subscriptionId;

  /// The month (YYYY-MM) this counts against when that is not the month it
  /// happened in - pay that landed early, spent before the month opened.
  /// Null means the month it falls in.
  final String? countInMonth;

  /// The loan this repays. Counts as spending in full - a loan has no
  /// purchase to keep out of the totals the way an EMI's parent does.
  /// The first of [loanSplits] when there are several.
  final String? loanId;

  /// Which loans this repays, and how much went to each. One payment often
  /// settles several loans at once.
  final List<LoanSplit> loanSplits;

  /// The part of a loan repayment not put down to any loan yet.
  final int loanUnassignedMinor;
  final TransactionSplit? split;
  final bool isSettlement;

  /// Who else it was for or from. Only ever set on a split or on settling
  /// up - on anything else nobody owes anybody for it.
  final List<PersonShare> people;
  final bool pending;
  final DateTime occurredAt;
  /// Set when a person corrected the transaction by hand, so the list can
  /// say so rather than implying the figures came straight from the bank.
  final DateTime? editedAt;
  /// Every message that reported this transaction, oldest first.
  final List<TransactionSourceEntry> sources;
  final Category? category;
  final Account? account;

  /// Set when one of the owner's kids added or last changed this, so the
  /// owner's ledger can say who it was.
  final String? byKidId;
  final String? byKidName;

  /// The balance the bank's own message said the account held after this,
  /// when the bank includes one. Many do not, and that is normal.
  final int? statedBalanceMinor;

  /// Written in to match the bank: an "Unexplained difference".
  final bool isAdjustment;

  /// An adjustment nobody has yet said the cause of. Stays in the to-dos.
  final bool needsExplanation;

  /// The message named no account, so this moves no balance until someone
  /// says which it was on - or that it really was cash.
  final bool accountUnknown;

  /// Only the day is known: a row a statement added. Shown without a time.
  final bool timeUnknown;

  /// Paid at the counter for somebody, who pays it back: kept like money
  /// lent, shown apart from it.
  final bool paidFor;

  /// For a gift: the contact it was for.
  final String? giftForContactId;

  Transaction({
    required this.id,
    required this.amountMinor,
    required this.currency,
    required this.type,
    this.merchant,
    this.note,
    this.rawText,
    required this.source,
    this.userId,
    this.groupId,
    this.groupName,
    this.groupShareWith,
    this.groupShareAmounts = const {},
    this.depositParts = const {},
    this.goalParts = const {},
    this.towards = const [],
    this.metalBuys = const [],
    this.investmentTags = const [],
    this.paidByContactId,
    this.paidByName,
    this.offLedger = false,
    this.mirrorOf,
    this.groupSplit = false,
    this.refundOf = const [],
    this.refundedMinor = 0,
    this.emiPlanId,
    this.emiRole,
    required this.isTransfer,
    this.transferAccountId,
    this.transferPairId,
    this.autoLeg = false,
    this.isEarmarked = false,
    this.isSpecial = false,
    this.isSalary = false,
    this.cardPaymentFor,
    this.cardDiscountMinor,
    this.forFamily = const [],
    this.items = const [],
    this.receipts = const [],
    this.itemsDiscountMinor = 0,
    this.itemsChargesMinor = 0,
    this.commitmentId,
    this.subscriptionId,
    this.countInMonth,
    this.loanId,
    this.loanSplits = const [],
    this.loanUnassignedMinor = 0,
    this.split,
    this.isSettlement = false,
    this.people = const [],
    required this.pending,
    required this.occurredAt,
    this.editedAt,
    this.sources = const [],
    this.category,
    this.account,
    this.byKidId,
    this.byKidName,
    this.statedBalanceMinor,
    this.isAdjustment = false,
    this.needsExplanation = false,
    this.accountUnknown = false,
    this.timeUnknown = false,
    this.paidFor = false,
    this.giftForContactId,
  });

  /// The distinct kinds of message behind this row. Older rows predate the
  /// per-message list, so fall back to the single source they carry.
  List<String> get sourceKinds {
    if (sources.isEmpty) return [source];
    final seen = <String>[];
    for (final entry in sources) {
      if (!seen.contains(entry.source)) seen.add(entry.source);
    }
    return seen;
  }

  bool get wasReportedTwice => sources.length > 1;

  /// What a refunded purchase actually cost: the tax and fees that never
  /// came back.
  int get lostMinor => refundedMinor > 0 ? (amountMinor - refundedMinor).clamp(0, amountMinor) : 0;

  factory Transaction.fromJson(Map<String, dynamic> json) => Transaction(
        id: json['id'] as String,
        amountMinor: json['amountMinor'] as int,
        currency: json['currency'] as String? ?? 'INR',
        type: json['type'] as String,
        merchant: json['merchant'] as String?,
        note: json['note'] as String?,
        rawText: json['rawText'] as String?,
        source: json['source'] as String,
        userId: json['userId'] is String ? json['userId'] as String : null,
        // The trip names are what an older server sent; the same values.
        groupId: (json['groupId'] ?? json['tripId']) as String?,
        groupShareWith: ((json['groupShareWith'] ?? json['tripShareWith']) as List<dynamic>?)?.cast<String>(),
        groupShareAmounts: {
          for (final part in (json['groupShareAmounts'] as List<dynamic>? ?? const []))
            if (part is Map<String, dynamic> && part['memberId'] is String && part['amountMinor'] is int)
              part['memberId'] as String: part['amountMinor'] as int,
        },
        depositParts: {
          for (final part in (json['depositParts'] as List<dynamic>? ?? const []))
            if (part is Map<String, dynamic> && part['depositId'] is String && part['amountMinor'] is int)
              part['depositId'] as String: part['amountMinor'] as int,
        },
        goalParts: {
          for (final part in (json['goalParts'] as List<dynamic>? ?? const []))
            if (part is Map<String, dynamic> && part['goalId'] is String && part['amountMinor'] is int)
              part['goalId'] as String: part['amountMinor'] as int,
        },
        // A list from this server; a single one from a server before splitting.
        metalBuys: json['metalBuys'] is List
            ? [
                for (final row in json['metalBuys'] as List)
                  if (row is Map<String, dynamic>) MetalBuy.fromJson(row),
              ]
            : json['metalBuy'] is Map<String, dynamic>
                ? [MetalBuy.fromJson(json['metalBuy'] as Map<String, dynamic>)]
                : const [],
        investmentTags: [
          for (final row in json['investmentTags'] as List? ?? const [])
            if (row is Map<String, dynamic>) InvestmentTag.fromJson(row),
        ],
        towards: (json['towards'] as List<dynamic>? ?? const [])
            .whereType<Map<String, dynamic>>()
            .where((e) => e['commitmentId'] is String && e['contactId'] is String && e['amountMinor'] is int)
            .map((e) => TowardsEntry(
                  commitmentId: e['commitmentId'] as String,
                  contactId: e['contactId'] as String,
                  periodKey: e['periodKey'] as String? ?? '',
                  amountMinor: e['amountMinor'] as int,
                ))
            .toList(),
        groupName: ((json['group'] ?? json['trip']) as Map<String, dynamic>?)?['name'] as String?,
        paidByContactId: (json['paidBy'] as Map<String, dynamic>?)?['contactId'] as String?,
        paidByName: (json['paidByContact'] as Map<String, dynamic>?)?['name'] as String? ??
            json['paidByName'] as String?,
        offLedger: json['offLedger'] == true,
        mirrorOf: json['mirrorOf'] is String ? json['mirrorOf'] as String : null,
        groupSplit: json['groupSplit'] == true,
        refundOf: (json['refundOf'] as List<dynamic>? ?? [])
            .map((a) => RefundAllocation.fromJson(a as Map<String, dynamic>))
            .toList(),
        refundedMinor: json['refundedMinor'] as int? ?? 0,
        emiPlanId: json['emiPlanId'] as String?,
        emiRole: json['emiRole'] as String?,
        isTransfer: json['isTransfer'] as bool? ?? false,
        transferAccountId: json['transferAccountId'] is String ? json['transferAccountId'] as String : null,
        transferPairId: json['transferPairId'] is String ? json['transferPairId'] as String : null,
        autoLeg: json['autoLeg'] == true,
        isEarmarked: json['isEarmarked'] == true,
        isSpecial: json['isSpecial'] as bool? ?? false,
        isSalary: json['isSalary'] as bool? ?? false,
        cardPaymentFor: json['cardPaymentFor'] as String?,
        cardDiscountMinor: (json['cardDiscountMinor'] as num?)?.round(),
        forFamily: FamilyPart.listFrom(json['forFamily']),
        items: TransactionItem.listFrom(json['items']),
        receipts: TransactionReceipt.listFrom(json['receipts']),
        itemsDiscountMinor: (json['itemsDiscountMinor'] as num?)?.round() ?? 0,
        itemsChargesMinor: (json['itemsChargesMinor'] as num?)?.round() ?? 0,
        commitmentId: json['commitmentId'] as String?,
        subscriptionId: json['subscriptionId'] as String?,
        countInMonth: json['countInMonth'] as String?,
        loanId: json['loanId'] as String?,
        loanSplits: LoanSplit.listFrom(json['loanSplits'], loanId: json['loanId'] as String?, amountMinor: json['amountMinor'] as int),
        loanUnassignedMinor: json['loanUnassignedMinor'] as int? ?? 0,
        split: json['split'] != null
            ? TransactionSplit.fromJson(json['split'] as Map<String, dynamic>)
            : null,
        isSettlement: json['isSettlement'] as bool? ?? false,
        people: (json['people'] as List<dynamic>? ?? [])
            .map((p) => PersonShare.fromJson(p as Map<String, dynamic>))
            .toList(),
        pending: json['pending'] as bool? ?? false,
        occurredAt: DateTime.parse(json['occurredAt'] as String),
        editedAt: json['editedAt'] != null ? DateTime.parse(json['editedAt'] as String) : null,
        sources: (json['sources'] as List<dynamic>? ?? [])
            .map((s) => TransactionSourceEntry.fromJson(s as Map<String, dynamic>))
            .toList(),
        category: json['category'] != null ? Category.fromJson(json['category'] as Map<String, dynamic>) : null,
        account: json['account'] != null ? Account.fromJson(json['account'] as Map<String, dynamic>) : null,
        byKidId: json['byKidId'] is String ? json['byKidId'] as String : null,
        byKidName: json['byKidName'] as String?,
        statedBalanceMinor: json['statedBalanceMinor'] is num ? (json['statedBalanceMinor'] as num).round() : null,
        isAdjustment: json['isAdjustment'] == true,
        needsExplanation: json['needsExplanation'] == true,
        accountUnknown: json['accountUnknown'] == true,
        timeUnknown: json['timeUnknown'] == true,
        paidFor: json['paidFor'] == true,
        giftForContactId: json['giftForContactId'] is String ? json['giftForContactId'] as String : null,
      );
}

/// What saving a transfer did to its other side, as the server's
/// `transferLeg` says: paired with a row already on the other account, or
/// a row written in there because that bank sent nothing. A card bill
/// payment's card side comes back the same way, marked [forCardBill].
class TransferLeg {
  /// paired | created
  final String action;
  final String transactionId;
  final String accountName;

  /// DEBIT | CREDIT - which way the money moved that account.
  final String type;
  final int amountMinor;

  /// The money arriving on the card a bill was paid to, rather than the
  /// far side of a transfer.
  final bool forCardBill;

  const TransferLeg({
    required this.action,
    required this.transactionId,
    required this.accountName,
    required this.type,
    required this.amountMinor,
    this.forCardBill = false,
  });

  /// Null when the save did nothing to the other side.
  static TransferLeg? maybe(Object? value) {
    if (value is! Map<String, dynamic>) return null;
    final action = value['action'];
    final id = value['transactionId'];
    if (action is! String || id is! String) return null;
    return TransferLeg(
      action: action,
      transactionId: id,
      accountName: value['accountName'] as String? ?? 'the other account',
      type: value['type'] as String? ?? 'CREDIT',
      amountMinor: (value['amountMinor'] as num?)?.round() ?? 0,
      forCardBill: value['kind'] == 'CARD_BILL',
    );
  }

  bool get created => action == 'created';

  /// "Also recorded ₹3,000 into Federal Bank ••3295", for a snackbar -
  /// or "Also recorded ₹12,000 paid into HDFC ••1377" for a card bill.
  String get message {
    // Whole rupees without the paise, as a person would say it.
    final money = amountMinor % 100 == 0 ? formatMoneyShort(amountMinor) : formatMoney(amountMinor);
    final where = forCardBill
        ? 'paid into $accountName'
        : type == 'CREDIT'
            ? 'into $accountName'
            : 'out of $accountName';
    return created ? 'Also recorded $money $where' : 'Matched with the $money already $where';
  }
}

class DayGroup {
  final String date;
  final int spendMinor;
  final int incomeMinor;
  final List<Transaction> transactions;

  DayGroup({required this.date, required this.spendMinor, required this.incomeMinor, required this.transactions});

  factory DayGroup.fromJson(Map<String, dynamic> json) => DayGroup(
        date: json['date'] as String,
        spendMinor: json['spendMinor'] as int,
        incomeMinor: json['incomeMinor'] as int,
        transactions: (json['transactions'] as List<dynamic>)
            .map((t) => Transaction.fromJson(t as Map<String, dynamic>))
            .toList(),
      );
}

class CategorySpend {
  final String? categoryId;
  final String name;
  final int amountMinor;

  CategorySpend({required this.categoryId, required this.name, required this.amountMinor});

  factory CategorySpend.fromJson(Map<String, dynamic> json) => CategorySpend(
        categoryId: json['categoryId'] as String?,
        name: json['name'] as String,
        amountMinor: json['amountMinor'] as int,
      );
}

class AnalyticsSummary {
  /// The user's month key, YYYY-MM: the month of the pay day that opens it.
  final String month;

  /// Readable span of that month - "15 Sep – 14 Oct 2026", or plain
  /// "September 2026" when no salary day is set. Empty from an older server.
  final String label;

  /// First day of the month, YYYY-MM-DD. Empty from an older server.
  final String from;
  final int totalSpendMinor;
  final int totalIncomeMinor;
  final List<CategorySpend> byCategory;
  final int transactionCount;

  AnalyticsSummary({
    required this.month,
    this.label = '',
    this.from = '',
    required this.totalSpendMinor,
    required this.totalIncomeMinor,
    required this.byCategory,
    required this.transactionCount,
  });

  factory AnalyticsSummary.fromJson(Map<String, dynamic> json) => AnalyticsSummary(
        month: json['month'] as String? ?? '',
        label: json['label'] as String? ?? '',
        from: json['from'] as String? ?? '',
        totalSpendMinor: json['totalSpendMinor'] as int? ?? 0,
        totalIncomeMinor: json['totalIncomeMinor'] as int? ?? 0,
        byCategory: (json['byCategory'] as List<dynamic>? ?? [])
            .map((c) => CategorySpend.fromJson(c as Map<String, dynamic>))
            .toList(),
        transactionCount: json['transactionCount'] as int? ?? 0,
      );
}

/// One of the user's months, as `/analytics/months` lists them.
///
/// Someone paid on the 15th lives from the 15th to the 14th, so "this
/// month" runs pay day to pay day; the key is the month of the pay day that
/// opens it, which is why 2 Oct can still be in "2026-09".
class UserMonth {
  final String month;
  final String from;
  final String to;
  final String label;

  UserMonth({required this.month, required this.from, required this.to, required this.label});

  factory UserMonth.fromJson(Map<String, dynamic> json) => UserMonth(
        month: json['month'] as String? ?? '',
        from: json['from'] as String? ?? '',
        to: json['to'] as String? ?? '',
        label: json['label'] as String? ?? '',
      );
}

/// The list of months to step through, newest first, and which is now.
class UserMonths {
  final bool bySalary;
  final int? salaryDay;
  final String current;
  final List<UserMonth> months;

  UserMonths({required this.bySalary, this.salaryDay, required this.current, required this.months});

  factory UserMonths.fromJson(Map<String, dynamic> json) => UserMonths(
        bySalary: json['bySalary'] as bool? ?? false,
        salaryDay: json['salaryDay'] as int?,
        current: json['current'] as String? ?? '',
        months: (json['months'] as List<dynamic>? ?? [])
            .map((m) => UserMonth.fromJson(m as Map<String, dynamic>))
            .toList(),
      );
}

/// The running balance with everyone the user splits bills with.
class OwedSummary {
  final int balanceMinor;
  final int lentMinor;
  final int settledInMinor;
  final int settledOutMinor;
  final int splitCount;

  OwedSummary({
    required this.balanceMinor,
    required this.lentMinor,
    required this.settledInMinor,
    required this.settledOutMinor,
    required this.splitCount,
  });

  factory OwedSummary.fromJson(Map<String, dynamic> json) => OwedSummary(
        balanceMinor: json['balanceMinor'] as int? ?? 0,
        lentMinor: json['lentMinor'] as int? ?? 0,
        settledInMinor: json['settledInMinor'] as int? ?? 0,
        settledOutMinor: json['settledOutMinor'] as int? ?? 0,
        splitCount: json['splitCount'] as int? ?? 0,
      );
}

/// A shortcut for entering a payment by hand: a name and its usual category.
class MerchantPreset {
  final String id;
  final String merchant;
  final String? categoryId;
  final Category? category;

  MerchantPreset({required this.id, required this.merchant, this.categoryId, this.category});

  factory MerchantPreset.fromJson(Map<String, dynamic> json) => MerchantPreset(
        id: json['id'] as String,
        merchant: json['merchant'] as String,
        categoryId: json['categoryId'] as String?,
        category: json['category'] != null
            ? Category.fromJson(json['category'] as Map<String, dynamic>)
            : null,
      );
}

/// A card, with where it is in its own cycle, what it owes and what is
/// left of its credit limit.
class CardStatus {
  final String accountId;
  final String name;
  final String? last4;
  /// RUPAY | VISA | MASTERCARD | AMEX | DINERS, or null when never set.
  /// Matters at a till rather than in the ledger: a RuPay credit card pays
  /// over UPI and a Visa one does not.
  final String? network;

  /// Whether the card has a cycle at all - a statement day, stored or read
  /// off a statement. Without one the figures below are null.
  final bool cycleKnown;
  final DateTime? statementOn;
  final DateTime? dueOn;
  final int? floatDays;
  final int? creditLimitMinor;

  /// Charged since the last statement, net of refunds.
  final int? unbilledMinor;

  /// What is left to pay of the last bill.
  final int? billedUnpaidMinor;

  /// The two together: what the card owes the bank now, and so what the
  /// credit limit has lost.
  final int? outstandingMinor;

  /// Whether the bill in that figure was printed on a statement or worked
  /// out. Shown as "about" rather than hidden.
  final bool outstandingIsEstimate;

  /// The credit limit, less the outstanding. For a card on a shared limit,
  /// the group's figure. When a figure was stated - typed in, or the bank's
  /// "Avl Lmt" - that figure carried forward instead.
  final int? availableMinor;

  /// "computed" | "you" | "sms": where [availableMinor] comes from.
  final String availableSource;

  /// When the stated figure was true; null when computed.
  final DateTime? availableAsOf;

  /// The other cards this one shares a limit with, named.
  final List<String> sharesLimitWith;

  /// What the whole group has used, when there is one.
  final int? groupUsedMinor;

  /// "ok" | "close" | "over" | "unset" - credit used against the limit:
  /// close from 70%, over from 90%.
  final String state;

  CardStatus({
    required this.accountId,
    required this.name,
    this.last4,
    this.network,
    this.cycleKnown = true,
    this.statementOn,
    this.dueOn,
    this.floatDays,
    this.creditLimitMinor,
    this.unbilledMinor,
    this.billedUnpaidMinor,
    this.outstandingMinor,
    this.outstandingIsEstimate = false,
    this.availableMinor,
    this.availableSource = 'computed',
    this.availableAsOf,
    this.sharesLimitWith = const [],
    this.groupUsedMinor,
    required this.state,
  });

  factory CardStatus.fromJson(Map<String, dynamic> json) => CardStatus(
        accountId: json['accountId'] as String,
        name: json['name'] as String,
        last4: json['last4'] as String?,
        network: json['network'] as String?,
        cycleKnown: json['cycleKnown'] as bool? ?? true,
        statementOn:
            json['statementOn'] != null ? DateTime.parse(json['statementOn'] as String) : null,
        dueOn: json['dueOn'] != null ? DateTime.parse(json['dueOn'] as String) : null,
        floatDays: json['floatDays'] as int?,
        creditLimitMinor: json['creditLimitMinor'] as int?,
        unbilledMinor: json['unbilledMinor'] as int?,
        billedUnpaidMinor: json['billedUnpaidMinor'] as int?,
        outstandingMinor: json['outstandingMinor'] as int?,
        outstandingIsEstimate: json['outstandingIsEstimate'] as bool? ?? false,
        availableMinor: json['availableMinor'] as int?,
        availableSource: json['availableSource'] as String? ?? 'computed',
        availableAsOf: DateTime.tryParse(json['availableAsOf'] as String? ?? ''),
        sharesLimitWith:
            (json['sharesLimitWith'] as List<dynamic>? ?? []).map((name) => name as String).toList(),
        groupUsedMinor: json['groupUsedMinor'] as int?,
        state: json['state'] as String? ?? 'unset',
      );
}

/// What a credit card has left of its limit, as the accounts page shows
/// it: the figure, and - when one was stated, by the user or by the bank's
/// own message - how it got from that figure to now.
class CardAvailability {
  final int? availableMinor;

  /// "computed" | "you" | "sms".
  final String source;
  final DateTime? asOf;

  /// The stated figure, and what was charged (net of refunds) and paid on
  /// the limit since. Null when computed.
  final int? anchorMinor;
  final int? chargedSinceMinor;
  final int? paidSinceMinor;
  final int? creditLimitMinor;

  const CardAvailability({
    this.availableMinor,
    this.source = 'computed',
    this.asOf,
    this.anchorMinor,
    this.chargedSinceMinor,
    this.paidSinceMinor,
    this.creditLimitMinor,
  });

  /// Whether a figure was stated, rather than added up from the card's rows.
  bool get isStated => source != 'computed' && availableMinor != null;

  /// From the card's `cycle` block on the accounts overview. An older
  /// server sends none of the new fields: the figure is then computed.
  factory CardAvailability.fromJson(Map<String, dynamic> json) => CardAvailability(
        availableMinor: json['availableMinor'] as int?,
        source: json['availableSource'] as String? ?? 'computed',
        asOf: DateTime.tryParse(json['availableAsOf'] as String? ?? ''),
        anchorMinor: json['availableLimitAnchorMinor'] as int?,
        chargedSinceMinor: json['chargedSinceAnchorMinor'] as int?,
        paidSinceMinor: json['paidSinceAnchorMinor'] as int?,
        creditLimitMinor: json['creditLimitMinor'] as int?,
      );
}

/// What a warning about a card's credit says, for a card that is close to
/// or over 90% of its limit - the strip, the picker and a new payment on
/// it all say it the same way.
String cardCreditWarning(CardStatus card) {
  final left = card.availableMinor;
  if (left == null) return '${card.name} is close to its credit limit.';
  if (left <= 0) return '${card.name} is at its credit limit.';
  return card.state == 'over'
      ? '${card.name} is nearly out of credit - ${formatMoney(left)} left.'
      : '${card.name} has ${formatMoney(left)} of its credit limit left.';
}

class FixedCommitment {
  final String id;
  final String name;

  /// The figure from now on.
  final int amountMinor;

  /// What this period's payment is measured against. Differs from
  /// amountMinor when the amount was changed after this period's payment
  /// had already gone out: a raise starts with the next payment, and the
  /// one already sent was not short.
  final int thisPeriodAmountMinor;
  final int dayOfMonth;
  final bool isPaid;

  /// What has actually gone out towards it this period, and what is left.
  final int paidMinor;
  final int shortfallMinor;

  /// Part of it sent and part not - the case worth a sentence rather than
  /// an unticked box.
  final bool isPartial;

  /// Who it goes to and what it counts as, prefilled onto a payment
  /// marked against it. A fixed cost is the same merchant and the same
  /// category every month.
  final String? merchant;
  final String? categoryId;
  final String? categoryName;

  /// Who pays the user back for it each month, and how much. Empty for a
  /// fixed cost that is the user's alone.
  final List<CommitmentShare> shares;

  /// This period: each of those people's part, and what of the money they
  /// sent back was put towards it.
  final List<CommitmentShareStatus> shareStatus;

  /// The whole of it this period, before what others pay back.
  /// [thisPeriodAmountMinor] is the user's own part.
  final int? fullAmountMinor;

  /// The period [shareStatus] is for, by its first day - what money put
  /// towards it is recorded against.
  final String? periodKey;

  FixedCommitment({
    required this.id,
    required this.name,
    required this.amountMinor,
    int? thisPeriodAmountMinor,
    required this.dayOfMonth,
    required this.isPaid,
    this.paidMinor = 0,
    this.shortfallMinor = 0,
    this.isPartial = false,
    this.merchant,
    this.categoryId,
    this.categoryName,
    this.shares = const [],
    this.shareStatus = const [],
    this.fullAmountMinor,
    this.periodKey,
  }) : thisPeriodAmountMinor = thisPeriodAmountMinor ?? amountMinor;

  /// Whether others pay the user back for it.
  bool get isShared => shares.isNotEmpty || shareStatus.isNotEmpty;

  /// What the others pay back, together.
  int get othersMinor => shares.fold(0, (sum, share) => sum + share.amountMinor);

  /// Whether this period and the next are different amounts.
  bool get changesNextPeriod => thisPeriodAmountMinor != amountMinor;

  /// "₹2,000 this month · ₹3,000 from next", or just the amount when the
  /// two are the same.
  String get amountLabel => changesNextPeriod
      ? '${formatMoneyShort(thisPeriodAmountMinor)} this month · ${formatMoneyShort(amountMinor)} from next'
      : formatMoney(amountMinor);

  factory FixedCommitment.fromJson(Map<String, dynamic> json) => FixedCommitment(
        id: json['id'] as String,
        name: json['name'] as String,
        amountMinor: json['amountMinor'] as int,
        thisPeriodAmountMinor: json['thisPeriodAmountMinor'] as int?,
        dayOfMonth: json['dayOfMonth'] as int,
        isPaid: json['isPaid'] as bool? ?? false,
        paidMinor: json['paidMinor'] as int? ?? 0,
        shortfallMinor: json['shortfallMinor'] as int? ?? 0,
        isPartial: json['isPartial'] as bool? ?? false,
        merchant: json['merchant'] as String?,
        // Populated on the way out, so it arrives as the category itself
        // rather than an id - but a bare id after a save.
        categoryId: json['categoryId'] is Map<String, dynamic>
            ? (json['categoryId'] as Map<String, dynamic>)['id'] as String?
            : json['categoryId'] as String?,
        categoryName: json['categoryId'] is Map<String, dynamic>
            ? (json['categoryId'] as Map<String, dynamic>)['name'] as String?
            : null,
        shares: (json['shares'] as List<dynamic>? ?? const [])
            .whereType<Map<String, dynamic>>()
            .where((s) => s['contactId'] is String && s['amountMinor'] is int)
            .map((s) => CommitmentShare(contactId: s['contactId'] as String, amountMinor: s['amountMinor'] as int))
            .toList(),
        shareStatus: (json['shareStatus'] as List<dynamic>? ?? const [])
            .whereType<Map<String, dynamic>>()
            .map(CommitmentShareStatus.fromJson)
            .toList(),
        fullAmountMinor: json['fullAmountMinor'] as int?,
        periodKey: json['periodKey'] as String?,
      );
}

/// A purchase of gold or silver: which holding, the grams, and the rate per
/// gram (with GST) they were worked out at - null when typed by hand.
class MetalBuy {
  final String holdingId;
  final double grams;
  final int? rateMinor;
  final bool gramsTyped;

  /// How much of the payment went into this holding; null is all of it.
  final int? amountMinor;

  const MetalBuy({
    required this.holdingId,
    required this.grams,
    this.rateMinor,
    this.gramsTyped = false,
    this.amountMinor,
  });

  factory MetalBuy.fromJson(Map<String, dynamic> json) => MetalBuy(
        holdingId: json['holdingId'] as String? ?? '',
        grams: (json['grams'] as num?)?.toDouble() ?? 0,
        rateMinor: json['rateMinor'] as int?,
        gramsTyped: json['gramsTyped'] == true,
        amountMinor: (json['amountMinor'] as num?)?.round(),
      );
}

/// Money into an investment SpendLog keeps no holding for: an IPO
/// application, or anything the user names (PPF, stocks, NPS...).
class InvestmentTag {
  /// IPO | OTHER
  final String kind;
  final String name;
  final int amountMinor;

  const InvestmentTag({required this.kind, required this.name, required this.amountMinor});

  factory InvestmentTag.fromJson(Map<String, dynamic> json) => InvestmentTag(
        kind: json['kind'] == 'IPO' ? 'IPO' : 'OTHER',
        name: json['name'] as String? ?? '',
        amountMinor: (json['amountMinor'] as num?)?.round() ?? 0,
      );
}

/// Part of one person's money back, put towards their part of a shared
/// fixed cost for a period.
class TowardsEntry {
  final String commitmentId;
  final String contactId;
  final String periodKey;
  final int amountMinor;

  const TowardsEntry({
    required this.commitmentId,
    required this.contactId,
    required this.periodKey,
    required this.amountMinor,
  });
}

/// One person's part of a fixed cost, paid back to the user each month.
class CommitmentShare {
  final String contactId;
  final int amountMinor;

  const CommitmentShare({required this.contactId, required this.amountMinor});
}

/// One person's part this period, and how much of it they have sent.
class CommitmentShareStatus {
  final String contactId;
  final String name;
  final int amountMinor;
  final int paidMinor;

  const CommitmentShareStatus({
    required this.contactId,
    required this.name,
    this.amountMinor = 0,
    this.paidMinor = 0,
  });

  bool get isPaid => paidMinor >= amountMinor && amountMinor > 0;
  int get dueMinor => (amountMinor - paidMinor).clamp(0, amountMinor);

  factory CommitmentShareStatus.fromJson(Map<String, dynamic> json) => CommitmentShareStatus(
        contactId: json['contactId'] as String? ?? '',
        name: json['name'] as String? ?? 'Someone',
        amountMinor: json['amountMinor'] as int? ?? 0,
        paidMinor: json['paidMinor'] as int? ?? 0,
      );
}

/// The categories that make sense for money moving this way.
///
/// Sending money out is never income, and a refund is never a way of
/// spending, so offering either is offering a mistake. A category with no
/// direction recorded shows either way.
List<Category> categoriesFor(List<Category> categories, String type) {
  final refused = type == 'CREDIT' ? 'OUT' : 'IN';
  return categories.where((category) => category.direction != refused).toList();
}

/// The fixed costs this month - rent, EMIs, SIPs - ticked off as they go
/// out. Everything else the old salary pace said is now the monthly
/// budget's to say; these still count against that budget like anything
/// else, and the list is what the dashboard's tick boxes are drawn from.
class FixedCosts {
  /// Whether a salary is set, which is what the server needs to know which
  /// month the ticks belong to.
  final bool configured;

  /// What is still to go out this month across them.
  final int commitmentsRemainingMinor;
  final List<FixedCommitment> commitments;

  const FixedCosts({required this.configured, this.commitmentsRemainingMinor = 0, this.commitments = const []});

  factory FixedCosts.fromJson(Map<String, dynamic> json) {
    if (json['configured'] != true) return const FixedCosts(configured: false);
    return FixedCosts(
      configured: true,
      commitmentsRemainingMinor: json['commitmentsRemainingMinor'] as int? ?? 0,
      commitments: (json['commitments'] as List<dynamic>? ?? [])
          .map((c) => FixedCommitment.fromJson(c as Map<String, dynamic>))
          .toList(),
    );
  }
}

/// Where a group was planned, when Trippin made it. While [linked], Trippin
/// owns the name, dates and people, and overwrites them on its next
/// change; once unlinked it is an ordinary group that remembers its origin.
class GroupSource {
  final String app;
  final String externalId;
  final String? url;
  final bool linked;

  GroupSource({required this.app, required this.externalId, this.url, required this.linked});

  factory GroupSource.fromJson(Map<String, dynamic> json) => GroupSource(
        app: json['app'] as String? ?? 'trippin',
        externalId: json['externalId'] as String? ?? '',
        url: json['url'] as String?,
        linked: json['linked'] as bool? ?? false,
      );
}

DateTime? _dateOrNull(Object? value) => value is String ? DateTime.parse(value) : null;

/// People sharing spending: a holiday, flatmates, an office lunch. Active
/// until somebody archives it; its dates, when it has any, are only labels
/// - except on a group linked from Trippin, which takes in the payments
/// made between them by itself ([autoAdds]).
class Group {
  final String id;
  final String name;
  final String? ownerId;
  final DateTime? startedAt;
  final DateTime? endedAt;
  final DateTime? archivedAt;
  final String joinCode;

  /// Not archived. Only active groups are offered in the editor.
  final bool isActive;

  /// Payments inside its dates go on by themselves: a linked Trippin group.
  final bool autoAdds;
  final int totalMinor;
  final int transactionCount;

  /// SpendLog users and contacts together.
  final int memberCount;
  final GroupSource? source;

  Group({
    required this.id,
    required this.name,
    this.ownerId,
    this.startedAt,
    this.endedAt,
    this.archivedAt,
    required this.joinCode,
    required this.isActive,
    this.autoAdds = false,
    this.totalMinor = 0,
    this.transactionCount = 0,
    this.memberCount = 1,
    this.source,
  });

  bool get isArchived => !isActive;

  factory Group.fromJson(Map<String, dynamic> json) {
    final archivedAt = _dateOrNull(json['archivedAt']);
    final members = (json['members'] as List<dynamic>?)?.length;
    final contacts = (json['contactMembers'] as List<dynamic>?)?.length ?? 0;
    return Group(
      id: json['id'] as String,
      name: json['name'] as String,
      ownerId: json['ownerId'] is String ? json['ownerId'] as String : null,
      startedAt: _dateOrNull(json['startedAt']),
      endedAt: _dateOrNull(json['endedAt']),
      archivedAt: archivedAt,
      joinCode: json['joinCode'] as String? ?? '',
      isActive: json['isArchived'] is bool ? !(json['isArchived'] as bool) : (json['isActive'] as bool? ?? archivedAt == null),
      autoAdds: json['autoAdds'] == true,
      totalMinor: json['totalMinor'] as int? ?? 0,
      transactionCount: json['transactionCount'] as int? ?? 0,
      memberCount: json['memberCount'] as int? ?? ((members ?? 1) + contacts),
      source: json['source'] is Map<String, dynamic>
          ? GroupSource.fromJson(json['source'] as Map<String, dynamic>)
          : null,
    );
  }
}

/// Someone in a group: a SpendLog user, or one of somebody's contacts who
/// has no account.
class GroupMember {
  /// The user's id or the contact's id - the id a share names.
  final String id;
  final bool isContact;
  final String name;
  final String? phone;
  final bool isOwner;

  /// The signed-in user.
  final bool isMe;

  /// A contact of the signed-in user's own: their People balance moves
  /// with it.
  final bool isMine;

  /// Who added a contact, for "Asha's contact".
  final String? addedByName;

  GroupMember({
    required this.id,
    required this.isContact,
    required this.name,
    this.phone,
    this.isOwner = false,
    this.isMe = false,
    this.isMine = false,
    this.addedByName,
  });

  factory GroupMember.user(Map<String, dynamic> json) => GroupMember(
        id: (json['userId'] ?? json['id']) as String,
        isContact: false,
        name: json['name'] as String? ?? 'Someone',
        isOwner: json['isOwner'] == true,
        isMe: json['isMe'] == true,
      );

  factory GroupMember.contact(Map<String, dynamic> json) => GroupMember(
        id: (json['contactId'] ?? json['id']) as String,
        isContact: true,
        name: json['name'] as String? ?? 'Someone',
        phone: json['phone'] as String?,
        isMine: json['isMine'] == true,
        addedByName: json['addedByName'] as String?,
      );
}

/// Which way a group's opening balance runs, from whoever set it: the
/// member owes them, or they owe the member.
enum OpeningDirection {
  owesMe('owes_me'),
  iOwe('i_owe');

  const OpeningDirection(this.json);

  /// How the server spells it.
  final String json;

  static OpeningDirection? parse(Object? value) => switch (value) {
        'owes_me' => OpeningDirection.owesMe,
        'i_owe' => OpeningDirection.iOwe,
        _ => null,
      };
}

/// What one member owed another when a group began in SpendLog - "Rahul
/// owes me ₹1,200" on a Flatmates that had been running for a year.
///
/// Always between whoever set it and one member, and only theirs to
/// change. Not spending: it only moves who owes whom - the group's
/// settlement and, with a contact, the setter's People balance.
class GroupOpening {
  final String id;
  final bool isContact;

  /// The member it is with: a contact's id or a user's.
  final String memberId;
  final String memberName;

  /// From the setter's side.
  final OpeningDirection direction;
  final int amountMinor;
  final String? note;
  final String setById;
  final String setByName;

  /// Set by the signed-in user, and so theirs to edit.
  final bool isMine;

  /// Who owes whom, by name: [fromName] owes [toName].
  final String fromName;
  final String toName;

  /// Which way it runs for the signed-in user when they are one of the
  /// two - the mirror of [direction] when somebody else set it - or null.
  final OpeningDirection? viewerDirection;

  GroupOpening({
    required this.id,
    required this.isContact,
    required this.memberId,
    required this.memberName,
    required this.direction,
    required this.amountMinor,
    this.note,
    required this.setById,
    required this.setByName,
    this.isMine = false,
    required this.fromName,
    required this.toName,
    this.viewerDirection,
  });

  factory GroupOpening.fromJson(Map<String, dynamic> json) => GroupOpening(
        id: json['id'] as String? ?? '',
        isContact: json['memberKind'] == 'contact',
        memberId: (json['memberId'] ?? json['contactId'] ?? json['userId']) as String? ?? '',
        memberName: json['memberName'] as String? ?? 'Someone',
        direction: OpeningDirection.parse(json['direction']) ?? OpeningDirection.owesMe,
        amountMinor: json['amountMinor'] as int? ?? 0,
        note: json['note'] as String?,
        setById: json['setBy'] as String? ?? '',
        setByName: json['setByName'] as String? ?? 'Someone',
        isMine: json['isMine'] == true,
        fromName: json['fromName'] as String? ?? 'Someone',
        toName: json['toName'] as String? ?? 'Someone',
        viewerDirection: OpeningDirection.parse(json['viewerDirection']),
      );
}

/// One opening balance as the editor sends it: PUT /groups/:id/openings,
/// or `openingBalances` on a new group.
Map<String, dynamic> openingBody({
  required bool isContact,
  required String memberId,
  required OpeningDirection direction,
  required int amountMinor,
}) =>
    {
      'memberKind': isContact ? 'contact' : 'user',
      if (isContact) 'contactId': memberId else 'userId': memberId,
      'direction': direction.json,
      'amountMinor': amountMinor,
    };

List<GroupOpening> _openingsFrom(Object? json) => (json as List<dynamic>? ?? [])
    .map((o) => GroupOpening.fromJson(o as Map<String, dynamic>))
    .toList();

/// GET /groups/:id - the group, and everyone in it.
class GroupDetail {
  final Group group;
  final List<GroupMember> users;
  final List<GroupMember> contacts;

  /// What members owed each other when it began here, from the signed-in
  /// user's side.
  final List<GroupOpening> openings;

  GroupDetail({required this.group, required this.users, required this.contacts, this.openings = const []});

  factory GroupDetail.fromJson(Map<String, dynamic> json) => GroupDetail(
        group: Group.fromJson(json),
        users: (json['members'] as List<dynamic>? ?? [])
            .map((m) => GroupMember.user(m as Map<String, dynamic>))
            .toList(),
        contacts: (json['contacts'] as List<dynamic>? ?? [])
            .map((m) => GroupMember.contact(m as Map<String, dynamic>))
            .toList(),
        openings: _openingsFrom(json['openingBalances']),
      );

  /// Who the signed-in user can set a starting balance with: the other
  /// SpendLog users, and their own contacts.
  List<GroupMember> get openingMembers => [...users.where((m) => !m.isMe), ...myContacts];

  /// The ones the signed-in user set.
  List<GroupOpening> get myOpenings => openings.where((o) => o.isMine).toList();

  /// What a SpendLog user has already set between the two of you, if
  /// anything: theirs stands, and a second from this side would count it
  /// twice.
  GroupOpening? openingSetWithMeBy(String userId) =>
      openings.where((o) => !o.isMine && !o.isContact && o.setById == userId && o.viewerDirection != null).firstOrNull;

  List<GroupMember> get everyone => [...users, ...contacts];

  GroupMember? get me => users.where((m) => m.isMe).firstOrNull;

  /// Whether the signed-in user started it, and so can archive or delete it.
  bool get iOwn => me?.isOwner ?? false;

  /// The contacts the signed-in user can say paid for something.
  List<GroupMember> get myContacts => contacts.where((m) => m.isMine).toList();
}

class GroupSummary {
  final Group group;
  final int totalMinor;
  final int transactionCount;
  final int dayCount;
  final int perDayMinor;
  final List<CategorySpend> byCategory;
  final List<GroupMemberSpend> byMember;
  final List<GroupOpening> openings;

  GroupSummary({
    required this.group,
    required this.totalMinor,
    required this.transactionCount,
    required this.dayCount,
    required this.perDayMinor,
    required this.byCategory,
    required this.byMember,
    this.openings = const [],
  });

  factory GroupSummary.fromJson(Map<String, dynamic> json) => GroupSummary(
        group: Group.fromJson((json['group'] ?? json['trip']) as Map<String, dynamic>),
        totalMinor: json['totalMinor'] as int? ?? 0,
        transactionCount: json['transactionCount'] as int? ?? 0,
        dayCount: json['dayCount'] as int? ?? 0,
        perDayMinor: json['perDayMinor'] as int? ?? 0,
        byCategory: (json['byCategory'] as List<dynamic>? ?? [])
            .map((c) => CategorySpend.fromJson(c as Map<String, dynamic>))
            .toList(),
        byMember: (json['byMember'] as List<dynamic>? ?? [])
            .map((m) => GroupMemberSpend.fromJson(m as Map<String, dynamic>))
            .toList(),
        openings: _openingsFrom(json['openingBalances']),
      );
}

/// What one person in a group paid for.
class GroupMemberSpend {
  final String userId;
  final String name;
  final int spentMinor;
  final bool isContact;

  GroupMemberSpend({required this.userId, required this.name, required this.spentMinor, this.isContact = false});

  factory GroupMemberSpend.fromJson(Map<String, dynamic> json) => GroupMemberSpend(
        userId: json['userId'] as String,
        name: json['name'] as String? ?? 'Someone',
        spentMinor: json['spentMinor'] as int? ?? 0,
        isContact: json['kind'] == 'contact',
      );
}

/// Who owes whom in a group, and the payments that square it.
class GroupSettlement {
  final List<GroupBalance> balances;
  final List<GroupTransfer> transfers;

  GroupSettlement({required this.balances, required this.transfers});

  factory GroupSettlement.fromJson(Map<String, dynamic> json) => GroupSettlement(
        balances: (json['balances'] as List<dynamic>? ?? [])
            .map((b) => GroupBalance.fromJson(b as Map<String, dynamic>))
            .toList(),
        transfers: (json['transfers'] as List<dynamic>? ?? [])
            .map((t) => GroupTransfer.fromJson(t as Map<String, dynamic>))
            .toList(),
      );

  GroupBalance? get mine => balances.where((b) => b.isMe).firstOrNull;
}

class GroupBalance {
  final String userId;
  final String name;
  final int paidMinor;
  final int shareMinor;

  /// Where they stood before any payment, from starting balances: positive
  /// owed to them, negative owed by them. Part of [netMinor].
  final int openingMinor;

  /// Positive: they get money back. Negative: they owe.
  final int netMinor;
  final bool isContact;
  final bool isMe;

  GroupBalance({
    required this.userId,
    required this.name,
    required this.paidMinor,
    this.shareMinor = 0,
    this.openingMinor = 0,
    required this.netMinor,
    this.isContact = false,
    this.isMe = false,
  });

  factory GroupBalance.fromJson(Map<String, dynamic> json) => GroupBalance(
        userId: json['userId'] as String,
        name: json['name'] as String? ?? 'Someone',
        paidMinor: json['paidMinor'] as int? ?? 0,
        shareMinor: json['shareMinor'] as int? ?? 0,
        openingMinor: json['openingMinor'] as int? ?? 0,
        netMinor: json['netMinor'] as int? ?? 0,
        isContact: json['kind'] == 'contact',
        isMe: json['isMe'] == true,
      );
}

class GroupTransfer {
  final String fromName;
  final String toName;
  final int amountMinor;

  GroupTransfer({required this.fromName, required this.toName, required this.amountMinor});

  factory GroupTransfer.fromJson(Map<String, dynamic> json) => GroupTransfer(
        fromName: json['fromName'] as String? ?? 'Someone',
        toName: json['toName'] as String? ?? 'Someone',
        amountMinor: json['amountMinor'] as int? ?? 0,
      );
}

/// A payment of the user's own, in no group yet, that could be added to
/// one by hand - the tickets booked and the hotel paid before it started.
class GroupCandidate {
  final String id;
  final DateTime occurredAt;
  final String? merchant;
  final int amountMinor;
  final String? accountLabel;
  final String? categoryName;

  /// Reads like a ticket, a stay or a ride. Only a hint, to put those first.
  final bool likelyTravel;

  GroupCandidate({
    required this.id,
    required this.occurredAt,
    this.merchant,
    required this.amountMinor,
    this.accountLabel,
    this.categoryName,
    this.likelyTravel = false,
  });

  factory GroupCandidate.fromJson(Map<String, dynamic> json) => GroupCandidate(
        id: json['id'] as String,
        occurredAt: DateTime.parse(json['occurredAt'] as String),
        merchant: json['merchant'] as String?,
        amountMinor: json['amountMinor'] as int? ?? 0,
        accountLabel: json['accountLabel'] as String?,
        categoryName: json['categoryName'] as String?,
        likelyTravel: json['likelyTravel'] == true,
      );
}

class EmiPlan {
  final String id;
  final String? label;
  final int principalMinor;
  final int months;
  final int monthlyAmountMinor;
  final int totalPayableMinor;
  final int paidCount;
  final int remainingMinor;
  final String status;

  /// "CONVERTED" when made from a purchase SpendLog saw, "EXISTING" when
  /// typed in for one that predates tracking. An older server sends
  /// neither, and every plan it has was converted.
  final String origin;

  /// The card or bank account it is billed to, with its name for showing.
  final String? accountId;
  final String? accountLabel;
  final DateTime? startDate;
  final List<EmiInstalment> instalments;

  /// The first instalment still due, or null once nothing is.
  final EmiInstalment? nextDue;

  /// Paid with nothing to show for it, because before SpendLog tracked.
  final int paidBeforeTrackingCount;

  /// When SpendLog began importing for this user.
  final DateTime? trackingSince;

  EmiPlan({
    required this.id,
    this.label,
    required this.principalMinor,
    required this.months,
    required this.monthlyAmountMinor,
    required this.totalPayableMinor,
    required this.paidCount,
    required this.remainingMinor,
    required this.status,
    this.origin = 'CONVERTED',
    this.accountId,
    this.accountLabel,
    this.startDate,
    this.instalments = const [],
    this.nextDue,
    this.paidBeforeTrackingCount = 0,
    this.trackingSince,
  });

  bool get isActive => status == 'ACTIVE';
  bool get isExisting => origin == 'EXISTING';
  String get name => (label == null || label!.trim().isEmpty) ? 'EMI' : label!;

  /// The day the last instalment falls due.
  DateTime? get endsOn => instalments.isEmpty ? null : instalments.last.dueDate;

  factory EmiPlan.fromJson(Map<String, dynamic> json) {
    // The list populates the account; a freshly created plan sends its id.
    final account = json['accountId'];
    String? accountId;
    String? accountLabel;
    if (account is Map<String, dynamic>) {
      accountId = account['id'] as String?;
      final nickname = (account['nickname'] as String?)?.trim();
      final last4 = account['last4'] as String?;
      final name = (nickname == null || nickname.isEmpty) ? account['bankName'] as String? ?? 'Account' : nickname;
      accountLabel = last4 == null ? name : '$name ••$last4';
    } else if (account is String) {
      accountId = account;
    }
    final next = json['nextDue'];
    return EmiPlan(
      id: json['id'] as String,
      label: json['label'] as String?,
      principalMinor: json['principalMinor'] as int,
      months: json['months'] as int,
      monthlyAmountMinor: json['monthlyAmountMinor'] as int,
      totalPayableMinor: json['totalPayableMinor'] as int,
      paidCount: json['paidCount'] as int? ?? 0,
      remainingMinor: json['remainingMinor'] as int? ?? 0,
      status: json['status'] as String? ?? 'ACTIVE',
      origin: json['origin'] as String? ?? 'CONVERTED',
      accountId: accountId,
      accountLabel: accountLabel,
      startDate: DateTime.tryParse(json['startDate'] as String? ?? ''),
      instalments: (json['instalments'] as List<dynamic>? ?? [])
          .map((row) => EmiInstalment.fromJson(row as Map<String, dynamic>))
          .toList(),
      nextDue: next is Map<String, dynamic> ? EmiInstalment.fromJson(next) : null,
      paidBeforeTrackingCount: json['paidBeforeTrackingCount'] as int? ?? 0,
      trackingSince: DateTime.tryParse(json['trackingSince'] as String? ?? ''),
    );
  }
}

/// One month of an EMI: due, paid by a debit SpendLog matched, paid before
/// SpendLog was tracking, or skipped when the plan was closed early.
class EmiInstalment {
  final String? id;
  final int seq;
  final DateTime dueDate;
  final int amountMinor;
  final String status;
  final String? transactionId;
  final DateTime? paidAt;
  final bool paidBeforeTracking;

  const EmiInstalment({
    this.id,
    required this.seq,
    required this.dueDate,
    required this.amountMinor,
    this.status = 'DUE',
    this.transactionId,
    this.paidAt,
    this.paidBeforeTracking = false,
  });

  bool get isDue => status == 'DUE';
  bool get isPaid => status == 'PAID';

  factory EmiInstalment.fromJson(Map<String, dynamic> json) => EmiInstalment(
        id: json['id'] as String?,
        seq: json['seq'] as int? ?? 0,
        dueDate: DateTime.parse(json['dueDate'] as String),
        amountMinor: json['amountMinor'] as int? ?? 0,
        status: json['status'] as String? ?? 'DUE',
        transactionId: json['transactionId'] as String?,
        paidAt: DateTime.tryParse(json['paidAt'] as String? ?? ''),
        paidBeforeTracking: json['paidBeforeTracking'] == true,
      );
}

/// A loan taken outside a card. See the backend model for why it is not
/// simply an EmiPlan with no purchase behind it - there is no PARENT
/// transaction here to keep out of the totals, so every repayment counts
/// in full the moment it is linked.
class Loan {
  final String id;
  final String label;
  final int principalMinor;
  final int months;
  final int monthlyAmountMinor;
  final int totalPayableMinor;
  final int paidCount;
  final int remainingMinor;
  final String status;
  final double? interestRatePctAnnual;
  final DateTime? startDate;
  final String? accountId;

  /// The earliest instalment not yet fully covered, or null once nothing
  /// is owed: overdue while behind, the one extra is going into while
  /// ahead.
  final LoanNextDue? nextDue;

  /// The tab: everything paid towards it, against everything that has
  /// fallen due by today. Positive balance is ahead, negative behind.
  final int paidMinor;
  final int dueToDateMinor;
  final int balanceMinor;

  /// The due date (IST, YYYY-MM-DD) of the latest instalment fully
  /// covered, so "ahead" can say how far it reaches.
  final String? coveredThrough;

  /// Only on the loans list, not the dashboard's copy.
  final List<LoanInstalmentRow> instalments;
  final List<LoanPaymentShare> payments;

  Loan({
    required this.id,
    required this.label,
    required this.principalMinor,
    required this.months,
    required this.monthlyAmountMinor,
    required this.totalPayableMinor,
    required this.paidCount,
    required this.remainingMinor,
    required this.status,
    this.interestRatePctAnnual,
    this.startDate,
    this.accountId,
    this.nextDue,
    this.paidMinor = 0,
    this.dueToDateMinor = 0,
    this.balanceMinor = 0,
    this.coveredThrough,
    this.instalments = const [],
    this.payments = const [],
  });

  int get aheadMinor => balanceMinor > 0 ? balanceMinor : 0;
  int get behindMinor => balanceMinor < 0 ? -balanceMinor : 0;

  factory Loan.fromJson(Map<String, dynamic> json) {
    final next = json['nextDue'];
    final start = json['startDate'] as String?;

    return Loan(
      id: json['id'] as String,
      label: json['label'] as String? ?? 'Loan',
      principalMinor: json['principalMinor'] as int? ?? 0,
      months: json['months'] as int? ?? 0,
      monthlyAmountMinor: json['monthlyAmountMinor'] as int? ?? 0,
      totalPayableMinor: json['totalPayableMinor'] as int? ?? 0,
      paidCount: json['paidCount'] as int? ?? 0,
      remainingMinor: json['remainingMinor'] as int? ?? 0,
      status: json['status'] as String? ?? 'ACTIVE',
      interestRatePctAnnual: (json['interestRatePctAnnual'] as num?)?.toDouble(),
      startDate: start == null ? null : DateTime.tryParse(start),
      // Populated with the account on the loans list, a bare id elsewhere.
      accountId: json['accountId'] is Map<String, dynamic>
          ? (json['accountId'] as Map<String, dynamic>)['id'] as String?
          : json['accountId'] as String?,
      nextDue: next is Map<String, dynamic> ? LoanNextDue.fromJson(next) : null,
      paidMinor: json['paidMinor'] as int? ?? 0,
      dueToDateMinor: json['dueToDateMinor'] as int? ?? 0,
      balanceMinor: json['balanceMinor'] as int? ?? 0,
      coveredThrough: json['coveredThrough'] as String?,
      instalments: (json['instalments'] as List<dynamic>? ?? [])
          .map((row) => LoanInstalmentRow.fromJson(row as Map<String, dynamic>))
          .toList(),
      payments: (json['payments'] as List<dynamic>? ?? [])
          .map((row) => LoanPaymentShare.fromJson(row as Map<String, dynamic>))
          .toList(),
    );
  }
}

/// The next instalment on a loan: which one, when, and how much - and how
/// much of it is already in hand.
class LoanNextDue {
  final int seq;
  final DateTime dueDate;
  final int amountMinor;
  final int alreadyCoveredMinor;

  LoanNextDue({
    required this.seq,
    required this.dueDate,
    required this.amountMinor,
    this.alreadyCoveredMinor = 0,
  });

  int get shortMinor => amountMinor - alreadyCoveredMinor;

  factory LoanNextDue.fromJson(Map<String, dynamic> json) => LoanNextDue(
        seq: json['seq'] as int? ?? 0,
        dueDate: DateTime.tryParse(json['dueDate'] as String? ?? '') ?? DateTime.now(),
        amountMinor: json['amountMinor'] as int? ?? 0,
        alreadyCoveredMinor: json['alreadyCoveredMinor'] as int? ?? 0,
      );
}

/// One instalment on a loan's schedule. PARTIAL is paid in part, and owes
/// [shortMinor] still.
class LoanInstalmentRow {
  final int seq;
  final DateTime dueDate;
  final int amountMinor;
  final int paidMinor;

  /// DUE, PARTIAL, PAID or SKIPPED.
  final String status;

  LoanInstalmentRow({
    required this.seq,
    required this.dueDate,
    required this.amountMinor,
    required this.paidMinor,
    required this.status,
  });

  int get shortMinor => status == 'PAID' ? 0 : amountMinor - paidMinor;

  factory LoanInstalmentRow.fromJson(Map<String, dynamic> json) {
    final status = json['status'] as String? ?? 'DUE';
    final amount = json['amountMinor'] as int? ?? 0;
    return LoanInstalmentRow(
      seq: json['seq'] as int? ?? 0,
      dueDate: DateTime.tryParse(json['dueDate'] as String? ?? '') ?? DateTime.now(),
      amountMinor: amount,
      // An older server has no paidMinor; a paid row was paid in full.
      paidMinor: json['paidMinor'] as int? ?? (status == 'PAID' ? amount : 0),
      status: status,
    );
  }
}

/// A payment towards a loan, and this loan's share of it.
class LoanPaymentShare {
  final String transactionId;
  final DateTime occurredAt;
  final String? merchant;
  final int amountMinor;

  /// The whole payment, of which [amountMinor] went to this loan.
  final int totalMinor;

  LoanPaymentShare({
    required this.transactionId,
    required this.occurredAt,
    this.merchant,
    required this.amountMinor,
    required this.totalMinor,
  });

  bool get isShared => totalMinor > amountMinor;

  factory LoanPaymentShare.fromJson(Map<String, dynamic> json) => LoanPaymentShare(
        transactionId: json['transactionId'] as String? ?? '',
        occurredAt: DateTime.tryParse(json['occurredAt'] as String? ?? '') ?? DateTime.now(),
        merchant: json['merchant'] as String?,
        amountMinor: json['amountMinor'] as int? ?? 0,
        totalMinor: json['totalMinor'] as int? ?? 0,
      );
}

/// Ahead or behind across every running loan.
class LoanTotals {
  final int paidMinor;
  final int dueToDateMinor;
  final int balanceMinor;

  const LoanTotals({this.paidMinor = 0, this.dueToDateMinor = 0, this.balanceMinor = 0});

  factory LoanTotals.fromJson(Map<String, dynamic>? json) => LoanTotals(
        paidMinor: json?['paidMinor'] as int? ?? 0,
        dueToDateMinor: json?['dueToDateMinor'] as int? ?? 0,
        balanceMinor: json?['balanceMinor'] as int? ?? 0,
      );
}

/// What each running loan has owing for a payment on a given day, from
/// GET /loans/split-suggestion.
class LoanSplitSuggestion {
  final List<LoanDue> loans;
  final int totalDueMinor;
  final int remainderMinor;

  /// Every set of loans whose dues add up to the amount, within a rupee.
  final List<List<String>> matches;

  LoanSplitSuggestion({
    required this.loans,
    required this.totalDueMinor,
    required this.remainderMinor,
    this.matches = const [],
  });

  factory LoanSplitSuggestion.fromJson(Map<String, dynamic> json) => LoanSplitSuggestion(
        loans: (json['loans'] as List<dynamic>? ?? [])
            .map((row) => LoanDue.fromJson(row as Map<String, dynamic>))
            .toList(),
        totalDueMinor: json['totalDueMinor'] as int? ?? 0,
        remainderMinor: json['remainderMinor'] as int? ?? 0,
        matches: (json['matches'] as List<dynamic>? ?? [])
            .map((match) => ((match as Map<String, dynamic>)['loanIds'] as List<dynamic>).cast<String>())
            .toList(),
      );
}

class LoanDue {
  final String loanId;
  final String label;
  final int dueMinor;
  final int balanceMinor;

  LoanDue({required this.loanId, required this.label, required this.dueMinor, required this.balanceMinor});

  factory LoanDue.fromJson(Map<String, dynamic> json) => LoanDue(
        loanId: json['loanId'] as String,
        label: json['label'] as String? ?? 'Loan',
        dueMinor: json['dueMinor'] as int? ?? 0,
        balanceMinor: json['balanceMinor'] as int? ?? 0,
      );
}

class EmailConnectionStatus {
  final String id;
  final String email;
  final DateTime? lastSyncedAt;

  /// Google stopped accepting the saved sign-in; reading mail needs a reconnect.
  final bool needsReconnect;

  EmailConnectionStatus({required this.id, required this.email, this.lastSyncedAt, this.needsReconnect = false});

  factory EmailConnectionStatus.fromJson(Map<String, dynamic> json) => EmailConnectionStatus(
        id: json['id'] as String,
        email: json['email'] as String,
        lastSyncedAt: json['lastSyncedAt'] != null ? DateTime.parse(json['lastSyncedAt'] as String) : null,
        needsReconnect: json['needsReconnect'] as bool? ?? false,
      );
}

/// What each network is called on screen.
const Map<String, String> networkLabels = {
  'RUPAY': 'RuPay',
  'VISA': 'Visa',
  'MASTERCARD': 'Mastercard',
  'AMEX': 'Amex',
  'DINERS': 'Diners',
};

/// Which card to reach for, one answer per network.
class CardPicks {
  final CardStatus? best;
  final List<({String network, CardStatus card})> byNetwork;
  final List<CardStatus> unknownNetwork;

  CardPicks({this.best, this.byNetwork = const [], this.unknownNetwork = const []});

  factory CardPicks.fromJson(Map<String, dynamic> json) => CardPicks(
        best: json['best'] != null ? CardStatus.fromJson(json['best'] as Map<String, dynamic>) : null,
        byNetwork: (json['byNetwork'] as List<dynamic>? ?? []).map((row) {
          final entry = row as Map<String, dynamic>;
          return (
            network: entry['network'] as String,
            card: CardStatus.fromJson(entry['card'] as Map<String, dynamic>),
          );
        }).toList(),
        unknownNetwork: (json['unknownNetwork'] as List<dynamic>? ?? [])
            .map((card) => CardStatus.fromJson(card as Map<String, dynamic>))
            .toList(),
      );
}

/// Something that makes a purchase cheaper.
///
/// A card offer stands until the bank changes it; a coupon is spent once
/// and then gone. One class for both, because every lookup wants both.
class Perk {
  final String id;

  /// CARD_OFFER | COUPON
  final String kind;
  final String title;
  final String? accountId;
  final String? cardName;
  final List<String> merchants;
  final num? percent;
  final int? flatMinor;
  final int? maxDiscountMinor;
  final int? minSpendMinor;
  final DateTime? expiresOn;
  final String? code;
  final DateTime? usedAt;

  /// True for one a model read off a picture that nobody has confirmed.
  /// It is a real perk either way; the flag only says where the figures
  /// came from.
  final bool needsReview;
  final bool isActive;
  final String? notes;
  final bool isLive;
  final int? daysLeft;

  /// The app or bank it came from ("Google Pay", "CRED", "HDFC Bank").
  final String? source;

  /// The terms and conditions, as written.
  final String? terms;

  /// Everything read off the screenshot it came from, kept so the small
  /// print the form has no field for is still there to check.
  final String? extractedText;

  Perk({
    required this.id,
    required this.kind,
    required this.title,
    this.accountId,
    this.cardName,
    this.merchants = const [],
    this.percent,
    this.flatMinor,
    this.maxDiscountMinor,
    this.minSpendMinor,
    this.expiresOn,
    this.code,
    this.usedAt,
    this.needsReview = false,
    this.isActive = true,
    this.notes,
    this.isLive = true,
    this.daysLeft,
    this.source,
    this.terms,
    this.extractedText,
  });

  bool get isCoupon => kind == 'COUPON';

  /// What it is worth, in the words the small print uses.
  String get worth {
    if (flatMinor != null) return formatMoney(flatMinor!);
    if (percent != null) return '$percent%';
    return '';
  }

  factory Perk.fromJson(Map<String, dynamic> json) {
    // accountId arrives populated from the list and the lookup, and as a
    // bare id from a save. Both have to read back the same way.
    final account = json['accountId'];
    final nickname = account is Map<String, dynamic> ? account['nickname'] as String? : null;

    return Perk(
      id: json['id'] as String,
      kind: json['kind'] as String,
      title: json['title'] as String,
      accountId: account is Map<String, dynamic> ? account['id'] as String? : account as String?,
      cardName: account is Map<String, dynamic>
          ? ((nickname?.trim().isNotEmpty ?? false) ? nickname : account['bankName'] as String?)
          : null,
      merchants: (json['merchants'] as List<dynamic>? ?? []).map((m) => m as String).toList(),
      percent: json['percent'] as num?,
      flatMinor: json['flatMinor'] as int?,
      maxDiscountMinor: json['maxDiscountMinor'] as int?,
      minSpendMinor: json['minSpendMinor'] as int?,
      expiresOn: json['expiresOn'] != null ? DateTime.parse(json['expiresOn'] as String) : null,
      code: json['code'] as String?,
      usedAt: json['usedAt'] != null ? DateTime.parse(json['usedAt'] as String) : null,
      needsReview: json['needsReview'] as bool? ?? false,
      isActive: json['isActive'] as bool? ?? true,
      notes: json['notes'] as String?,
      isLive: json['isLive'] as bool? ?? true,
      daysLeft: json['daysLeft'] as int?,
      source: json['source'] as String?,
      terms: json['terms'] as String?,
      extractedText: json['extractedText'] as String?,
    );
  }
}

/// A perk that applies where you are standing, and how it got there.
class PerkMatch extends Perk {
  /// MERCHANT | CATEGORY | ANYWHERE - most specific first.
  final String reach;

  /// Null until there is an amount to apply a percentage to.
  final int? valueMinor;
  final CardStatus? card;

  PerkMatch({
    required super.id,
    required super.kind,
    required super.title,
    required this.reach,
    this.valueMinor,
    this.card,
    super.merchants,
    super.percent,
    super.flatMinor,
    super.maxDiscountMinor,
    super.minSpendMinor,
    super.expiresOn,
    super.code,
    super.daysLeft,
  });

  factory PerkMatch.fromJson(Map<String, dynamic> json) {
    final base = Perk.fromJson(json);
    return PerkMatch(
      id: base.id,
      kind: base.kind,
      title: base.title,
      reach: json['reach'] as String? ?? 'ANYWHERE',
      valueMinor: json['valueMinor'] as int?,
      card: json['card'] != null ? CardStatus.fromJson(json['card'] as Map<String, dynamic>) : null,
      merchants: base.merchants,
      percent: base.percent,
      flatMinor: base.flatMinor,
      maxDiscountMinor: base.maxDiscountMinor,
      minSpendMinor: base.minSpendMinor,
      expiresOn: base.expiresOn,
      code: base.code,
      daysLeft: base.daysLeft,
    );
  }
}

/// The answer to "I am at Gucci - do I have anything?"
class PerkLookup {
  final String query;
  final List<PerkMatch> matches;

  /// Only set when it is a different card from the one the offer names:
  /// two pieces of advice naming one card reads as noise.
  final CardStatus? floatAlternative;
  final String verdict;

  /// Offers found online for this shop. Shown under the answer, never in
  /// it: nobody has checked them.
  final List<DealFind> found;

  PerkLookup({
    required this.query,
    required this.matches,
    this.floatAlternative,
    required this.verdict,
    this.found = const [],
  });

  factory PerkLookup.fromJson(Map<String, dynamic> json) => PerkLookup(
        query: json['query'] as String? ?? '',
        matches: (json['matches'] as List<dynamic>? ?? [])
            .map((m) => PerkMatch.fromJson(m as Map<String, dynamic>))
            .toList(),
        found: (json['found'] as List<dynamic>? ?? [])
            .map((f) => DealFind.fromJson(f as Map<String, dynamic>))
            .toList(),
        floatAlternative: json['floatAlternative'] != null
            ? CardStatus.fromJson(json['floatAlternative'] as Map<String, dynamic>)
            : null,
        verdict: json['verdict'] as String? ?? '',
      );
}

class MerchantSpend {
  final String merchant;
  final int amountMinor;
  final int count;

  MerchantSpend({required this.merchant, required this.amountMinor, required this.count});

  factory MerchantSpend.fromJson(Map<String, dynamic> json) => MerchantSpend(
        merchant: json['merchant'] as String,
        amountMinor: json['amountMinor'] as int,
        count: json['count'] as int? ?? 0,
      );
}

class CategoryChange {
  final String? categoryId;
  final String name;
  final int amountMinor;
  final int previousMinor;
  final int changeMinor;

  CategoryChange({
    this.categoryId,
    required this.name,
    required this.amountMinor,
    required this.previousMinor,
    required this.changeMinor,
  });

  factory CategoryChange.fromJson(Map<String, dynamic> json) => CategoryChange(
        categoryId: json['categoryId'] as String?,
        name: json['name'] as String,
        amountMinor: json['amountMinor'] as int? ?? 0,
        previousMinor: json['previousMinor'] as int? ?? 0,
        changeMinor: json['changeMinor'] as int? ?? 0,
      );
}

class MonthComparison {
  final String label;
  final String previousMonth;

  /// Readable already ("15 Aug – 14 Sep 2026"); older servers sent a bare
  /// YYYY-MM key here, which the screen still copes with.
  final String previousMonthLabel;
  final int totalSpendMinor;
  final int previousSpendMinor;
  final int changeMinor;
  final List<CategoryChange> categories;

  MonthComparison({
    this.label = '',
    this.previousMonth = '',
    required this.previousMonthLabel,
    required this.totalSpendMinor,
    required this.previousSpendMinor,
    required this.changeMinor,
    required this.categories,
  });

  factory MonthComparison.fromJson(Map<String, dynamic> json) => MonthComparison(
        label: json['label'] as String? ?? '',
        previousMonth: json['previousMonth'] as String? ?? '',
        previousMonthLabel: json['previousMonthLabel'] as String? ?? '',
        totalSpendMinor: json['totalSpendMinor'] as int? ?? 0,
        previousSpendMinor: json['previousSpendMinor'] as int? ?? 0,
        changeMinor: json['changeMinor'] as int? ?? 0,
        categories: (json['categories'] as List<dynamic>? ?? [])
            .map((c) => CategoryChange.fromJson(c as Map<String, dynamic>))
            .toList(),
      );
}

/// This month so far, against the same point in the last one.
///
/// Day-for-day rather than month-for-month: on the 8th, a whole previous
/// month is not a comparison, it is a number three times larger.
///
/// "Month" is the user's own - pay day to pay day when a salary day is
/// set - so [dayOfMonth] counts from that pay day, not from the 1st.
class MonthSoFar {
  final String month;
  final String label;
  final int dayOfMonth;
  final int spentMinor;
  final int previousMinor;
  final int changeMinor;

  MonthSoFar({
    this.month = '',
    this.label = '',
    required this.dayOfMonth,
    required this.spentMinor,
    required this.previousMinor,
    required this.changeMinor,
  });

  factory MonthSoFar.fromJson(Map<String, dynamic> json) => MonthSoFar(
        month: json['month'] as String? ?? '',
        label: json['label'] as String? ?? '',
        dayOfMonth: json['dayOfMonth'] as int? ?? 1,
        spentMinor: json['spentMinor'] as int? ?? 0,
        previousMinor: json['previousMinor'] as int? ?? 0,
        changeMinor: json['changeMinor'] as int? ?? 0,
      );
}

class StuckStatement {
  final String id;
  final String status;
  final String? problem;

  StuckStatement({required this.id, required this.status, this.problem});

  factory StuckStatement.fromJson(Map<String, dynamic> json) => StuckStatement(
        id: json['id'] as String,
        status: json['status'] as String,
        problem: json['problem'] as String?,
      );
}

/// A card bill that has been read from a statement and not yet paid.
///
/// A statement is the first moment the app can know what a bill actually
/// is, rather than estimating it from the transactions it happened to see.
class UpcomingBill {
  final String statementId;
  final String cardName;
  final int totalDueMinor;

  /// Negative once the due date has gone past.
  final int? daysUntilDue;

  UpcomingBill({
    required this.statementId,
    required this.cardName,
    required this.totalDueMinor,
    this.daysUntilDue,
  });

  factory UpcomingBill.fromJson(Map<String, dynamic> json) => UpcomingBill(
        statementId: json['statementId'] as String,
        cardName: json['cardName'] as String? ?? 'A card',
        totalDueMinor: json['totalDueMinor'] as int? ?? 0,
        daysUntilDue: json['daysUntilDue'] as int?,
      );

  String get whenDue {
    final days = daysUntilDue;
    if (days == null) return '';
    if (days < 0) return ' - ${days.abs()} days overdue';
    if (days == 0) return ' - due today';
    return ' - due in $days days';
  }
}

/// Everything the landing screen needs, in one request.
class DashboardData {
  /// The fixed costs and which have gone out, for the tick list. Sent as
  /// `pace`, from when it came with the salary pace.
  final FixedCosts fixedCosts;

  /// The month against its budget: spent, left, the pace, the category
  /// limits and the savings bucket.
  final MonthlyBudgetStatus budget;

  /// What renews: the monthly total and what this month takes.
  final SubscriptionTotals subscriptions;

  /// Every card and bank account as a face, for the wallet on Home.
  final Wallet wallet;
  final List<CardStatus> cards;
  final CardPicks picks;
  final int needsCategoryYesterday;
  final int needsCategoryMonth;

  /// Entries the AI check thinks were read wrong, waiting to be looked at.
  final int flaggedEntries;
  final int emiCount;
  final int emiMonthlyMinor;
  final int emiRemainingMinor;
  final int loanCount;
  final int loanMonthlyMinor;
  final int loanRemainingMinor;

  /// Ahead or behind across every running loan.
  final LoanTotals loanTotals;

  /// Each active loan, soonest due first.
  final List<Loan> loans;
  final int owedBalanceMinor;
  final List<Perk> expiringPerks;
  final List<StuckStatement> stuckStatements;
  final List<UpcomingBill> bills;
  final MonthSoFar monthSoFar;

  /// Bank and cash, the savings account kept out of the total.
  final MoneyOnHand money;

  /// Money received for purchases still to come.
  final Earmarks earmarks;

  /// The open savings goals: what each has and needs a month.
  final SavingsGoalList savingsGoals;

  /// Savings-plan rules being broken this month.
  final List<PlanRule> planWarnings;

  /// Each pocket-money account and where it stands this month.
  final List<PocketStatus> pocketMoney;

  /// What the savings games have put away, and what has to go back.
  final List<SavingsPot> savingsPots;

  /// Things about the balances to act on: an account the bank disagrees
  /// with, a difference written in and not yet explained, payments no
  /// account could be placed for. Only the kinds this build can open.
  final List<BalanceTodo> todos;

  /// What went on each family member this month. Null with no family added.
  final FamilySpend? family;

  DashboardData({
    required this.fixedCosts,
    MonthlyBudgetStatus? budget,
    this.subscriptions = const SubscriptionTotals(),
    Wallet? wallet,
    required this.cards,
    required this.picks,
    required this.needsCategoryYesterday,
    required this.needsCategoryMonth,
    this.flaggedEntries = 0,
    required this.emiCount,
    required this.emiMonthlyMinor,
    required this.emiRemainingMinor,
    required this.loanCount,
    required this.loanMonthlyMinor,
    required this.loanRemainingMinor,
    this.loanTotals = const LoanTotals(),
    required this.loans,
    required this.owedBalanceMinor,
    required this.expiringPerks,
    required this.stuckStatements,
    required this.bills,
    required this.monthSoFar,
    MoneyOnHand? money,
    Earmarks? earmarks,
    this.savingsGoals = const SavingsGoalList(),
    this.planWarnings = const [],
    this.pocketMoney = const [],
    this.savingsPots = const [],
    this.todos = const [],
    this.family,
  })  : budget = budget ?? const MonthlyBudgetStatus(),
        wallet = wallet ?? const Wallet(),
        money = money ?? MoneyOnHand(),
        earmarks = earmarks ?? Earmarks();

  factory DashboardData.fromJson(Map<String, dynamic> json) {
    final needs = json['needsCategory'] as Map<String, dynamic>? ?? {};
    final emis = json['emis'] as Map<String, dynamic>? ?? {};
    final loans = json['loans'] as Map<String, dynamic>? ?? {};
    final statements = json['statements'] as Map<String, dynamic>? ?? {};

    return DashboardData(
      fixedCosts: FixedCosts.fromJson(json['pace'] as Map<String, dynamic>? ?? {}),
      budget: MonthlyBudgetStatus.fromJson(json['budget'] as Map<String, dynamic>? ?? {}),
      subscriptions: SubscriptionTotals.fromJson(json['subscriptions'] as Map<String, dynamic>?),
      wallet: Wallet.fromJson(json['wallet'] as Map<String, dynamic>?),
      cards: (json['cards'] as List<dynamic>? ?? [])
          .map((card) => CardStatus.fromJson(card as Map<String, dynamic>))
          .toList(),
      picks: CardPicks.fromJson(json['picks'] as Map<String, dynamic>? ?? {}),
      needsCategoryYesterday: needs['yesterday'] as int? ?? 0,
      needsCategoryMonth: needs['month'] as int? ?? 0,
      flaggedEntries: json['flaggedEntries'] as int? ?? 0,
      emiCount: emis['count'] as int? ?? 0,
      emiMonthlyMinor: emis['monthlyMinor'] as int? ?? 0,
      emiRemainingMinor: emis['remainingMinor'] as int? ?? 0,
      loanCount: loans['count'] as int? ?? 0,
      loanMonthlyMinor: loans['monthlyMinor'] as int? ?? 0,
      loanRemainingMinor: loans['remainingMinor'] as int? ?? 0,
      loanTotals: LoanTotals.fromJson(loans['totals'] as Map<String, dynamic>?),
      loans: (loans['loans'] as List<dynamic>? ?? [])
          .map((loan) => Loan.fromJson(loan as Map<String, dynamic>))
          .toList(),
      owedBalanceMinor: (json['owed'] as Map<String, dynamic>? ?? {})['balanceMinor'] as int? ?? 0,
      expiringPerks: (json['expiringPerks'] as List<dynamic>? ?? [])
          .map((perk) => Perk.fromJson(perk as Map<String, dynamic>))
          .toList(),
      stuckStatements: (statements['stuck'] as List<dynamic>? ?? [])
          .map((s) => StuckStatement.fromJson(s as Map<String, dynamic>))
          .toList(),
      bills: (json['bills'] as List<dynamic>? ?? [])
          .map((bill) => UpcomingBill.fromJson(bill as Map<String, dynamic>))
          .toList(),
      monthSoFar: MonthSoFar.fromJson(json['monthSoFar'] as Map<String, dynamic>? ?? {}),
      money: MoneyOnHand.fromJson(json['money'] as Map<String, dynamic>? ?? {}),
      earmarks: Earmarks.fromJson(json['earmarks'] as Map<String, dynamic>? ?? {}),
      savingsGoals: SavingsGoalList.fromJson(json['savingsGoals'] as Map<String, dynamic>?),
      planWarnings: (json['planWarnings'] as List<dynamic>? ?? [])
          .map((w) => PlanRule.fromJson(w as Map<String, dynamic>))
          .toList(),
      savingsPots: SavingsPot.listFrom(json['savingsPots']),
      pocketMoney: (json['pocketMoney'] as List<dynamic>? ?? [])
          .map((p) => PocketStatus.fromJson(p as Map<String, dynamic>))
          .toList(),
      todos: (json['todos'] as List<dynamic>? ?? [])
          .whereType<Map<String, dynamic>>()
          .map(BalanceTodo.fromJson)
          .where((todo) => todo.isKnown)
          .toList(),
      family: FamilySpend.maybe(json['family']),
    );
  }
}

/// Whether the AI assistant has a Gemini key to use, and which model.
///
/// The key itself never comes back - only its last four characters, so
/// somebody with two keys can tell which one is saved.
class AiSettings {
  final bool hasKey;
  final String? keyHint;

  /// null means the server's default.
  final String? model;
  final String defaultModel;

  /// False when the server has no encryption secret to store keys with.
  final bool canStoreKey;

  AiSettings({
    required this.hasKey,
    this.keyHint,
    this.model,
    required this.defaultModel,
    required this.canStoreKey,
  });

  factory AiSettings.fromJson(Map<String, dynamic> json) {
    final model = json['model'] as String?;
    return AiSettings(
      hasKey: json['hasKey'] as bool? ?? false,
      keyHint: json['keyHint'] as String?,
      model: model == null || model.isEmpty ? null : model,
      defaultModel: json['defaultModel'] as String? ?? '',
      canStoreKey: json['canStoreKey'] as bool? ?? true,
    );
  }
}

/// A Gemini model the saved key can use.
class AiModel {
  final String id;
  final String name;

  AiModel({required this.id, required this.name});

  factory AiModel.fromJson(Map<String, dynamic> json) => AiModel(
        id: json['id'] as String,
        name: json['name'] as String? ?? json['id'] as String,
      );
}

/// One turn of a conversation with the assistant. `role` is "user" or
/// "model", which is what Gemini itself calls the two sides.
class AiMessage {
  final String role;
  final String text;

  /// The assistant's answer never arrived; `text` is why.
  final bool failed;

  /// What the assistant looked up to answer, for a line under the answer.
  final List<String> lookups;

  const AiMessage({
    required this.role,
    required this.text,
    this.failed = false,
    this.lookups = const [],
  });

  bool get isUser => role == 'user';

  Map<String, dynamic> toJson() => {'role': role, 'text': text};
}

/// Someone money moves between, and where the two of you stand.
///
/// Kept on the server rather than read off the phone each time, so the
/// same person on the web and on the phone has the same balance.
class Contact {
  final String id;
  final String name;
  final String? phone;

  /// Positive: they owe you. Negative: you owe them. Includes the
  /// starting balance below, so it is the whole answer.
  final int balanceMinor;

  /// What stood between you before SpendLog - money lent last year, say -
  /// so a balance doesn't have to begin at zero. Same signs as above.
  final int openingBalanceMinor;

  /// Lent to them or paid for them, all told.
  final int givenMinor;

  /// Of [givenMinor], what was paid at a counter for them rather than lent.
  final int paidForMinor;

  /// What has come back from them.
  final int returnedMinor;

  /// Settled without money moving - see [ContactClearance]. Same signs as
  /// the balance: positive cleared what they owed, negative what you owed.
  final int clearedMinor;

  /// What groups say was owed with them when each began in SpendLog. Same
  /// signs as the balance, and part of it - apart from [openingBalanceMinor].
  final int groupOpeningMinor;

  /// Money they sent towards their part of a fixed cost you haven't paid
  /// yet - rent sent a few days early. Not owed back, so already out of
  /// the balance; said so the balance reads as what it is.
  final int aheadMinor;
  final int transactionCount;
  final DateTime? lastAt;

  Contact({
    required this.id,
    required this.name,
    this.phone,
    this.balanceMinor = 0,
    this.openingBalanceMinor = 0,
    this.givenMinor = 0,
    this.paidForMinor = 0,
    this.returnedMinor = 0,
    this.clearedMinor = 0,
    this.groupOpeningMinor = 0,
    this.aheadMinor = 0,
    this.transactionCount = 0,
    this.lastAt,
  });

  bool get owesYou => balanceMinor > 0;
  bool get youOwe => balanceMinor < 0;

  factory Contact.fromJson(Map<String, dynamic> json) => Contact(
        id: json['id'] as String,
        name: json['name'] as String? ?? 'Someone',
        phone: json['phone'] as String?,
        balanceMinor: json['balanceMinor'] as int? ?? 0,
        openingBalanceMinor: json['openingBalanceMinor'] as int? ?? 0,
        givenMinor: json['givenMinor'] as int? ?? 0,
        paidForMinor: json['paidForMinor'] as int? ?? 0,
        returnedMinor: json['returnedMinor'] as int? ?? 0,
        clearedMinor: json['clearedMinor'] as int? ?? 0,
        groupOpeningMinor: json['groupOpeningMinor'] as int? ?? 0,
        aheadMinor: (json['aheadMinor'] as num?)?.round() ?? 0,
        transactionCount: json['transactionCount'] as int? ?? 0,
        lastAt: json['lastAt'] != null ? DateTime.tryParse(json['lastAt'] as String) : null,
      );
}

/// Everyone, with the two totals that answer "who owes what".
class ContactBalance {
  final int owedToYouMinor;
  final int youOweMinor;
  final List<Contact> contacts;

  ContactBalance({this.owedToYouMinor = 0, this.youOweMinor = 0, this.contacts = const []});

  factory ContactBalance.fromJson(Map<String, dynamic> json) => ContactBalance(
        owedToYouMinor: json['owedToYouMinor'] as int? ?? 0,
        youOweMinor: json['youOweMinor'] as int? ?? 0,
        contacts: (json['contacts'] as List<dynamic>? ?? [])
            .map((c) => Contact.fromJson(c as Map<String, dynamic>))
            .toList(),
      );
}

/// One transaction a person is on, and their part of it: positive when it
/// added to what they owe, negative when it paid some of it back.
class ContactHistoryEntry {
  final Transaction transaction;
  final int amountMinor;

  ContactHistoryEntry({required this.transaction, required this.amountMinor});

  factory ContactHistoryEntry.fromJson(Map<String, dynamic> json) => ContactHistoryEntry(
        transaction: Transaction.fromJson(json['transaction'] as Map<String, dynamic>),
        amountMinor: json['amountMinor'] as int? ?? 0,
      );
}

/// Part of what was owed, settled some other way than money - they owed
/// ₹1,000 and bought you a ₹999 watch. Moves only the person's balance: no
/// account, no spending, no income.
class ContactClearance {
  final String id;
  final int amountMinor;

  /// What they owed you, or what you owed them.
  final bool clearedTheirs;
  final String? note;
  final DateTime on;

  /// Signed like a history entry: negative when it cleared what they owed.
  final int effectMinor;

  ContactClearance({
    required this.id,
    required this.amountMinor,
    required this.clearedTheirs,
    this.note,
    required this.on,
    required this.effectMinor,
  });

  factory ContactClearance.fromJson(Map<String, dynamic> json) {
    final amount = json['amountMinor'] as int? ?? 0;
    final theirs = json['direction'] != 'OWED_BY_ME';
    return ContactClearance(
      id: json['id'] as String,
      amountMinor: amount,
      clearedTheirs: theirs,
      note: json['note'] as String?,
      on: DateTime.tryParse(json['on'] as String? ?? '') ?? DateTime.now(),
      effectMinor: json['effectMinor'] as int? ?? (theirs ? -amount : amount),
    );
  }
}

/// What a group said was owed with this person when it began in SpendLog:
/// "Opening balance in Flatmates · Rahul owes you ₹1,200". Changed from
/// the group, not here.
class ContactGroupOpening {
  final String id;
  final String groupId;
  final String groupName;
  final int amountMinor;
  final String? note;
  final DateTime setAt;

  /// Signed like a history entry: positive when they owe you.
  final int effectMinor;

  ContactGroupOpening({
    required this.id,
    required this.groupId,
    required this.groupName,
    required this.amountMinor,
    this.note,
    required this.setAt,
    required this.effectMinor,
  });

  bool get theyOwe => effectMinor > 0;

  factory ContactGroupOpening.fromJson(Map<String, dynamic> json) {
    final amount = json['amountMinor'] as int? ?? 0;
    return ContactGroupOpening(
      id: json['id'] as String? ?? '',
      groupId: json['groupId'] as String? ?? '',
      groupName: json['groupName'] as String? ?? 'a group',
      amountMinor: amount,
      note: json['note'] as String?,
      setAt: DateTime.tryParse(json['setAt'] as String? ?? '') ?? DateTime.now(),
      effectMinor: json['effectMinor'] as int? ?? (json['direction'] == 'i_owe' ? -amount : amount),
    );
  }
}

class ContactDetail {
  final Contact contact;
  final List<ContactHistoryEntry> history;

  /// Newest first. Kept apart from [history], which is transactions only.
  final List<ContactClearance> clearances;

  /// What groups said was owed with them when each began. Apart too.
  final List<ContactGroupOpening> groupOpenings;

  ContactDetail({
    required this.contact,
    this.history = const [],
    this.clearances = const [],
    this.groupOpenings = const [],
  });

  factory ContactDetail.fromJson(Map<String, dynamic> json) => ContactDetail(
        contact: Contact.fromJson(json),
        history: (json['history'] as List<dynamic>? ?? [])
            .map((h) => ContactHistoryEntry.fromJson(h as Map<String, dynamic>))
            .toList(),
        clearances: (json['clearances'] as List<dynamic>? ?? [])
            .map((c) => ContactClearance.fromJson(c as Map<String, dynamic>))
            .toList(),
        groupOpenings: (json['groupOpenings'] as List<dynamic>? ?? [])
            .map((o) => ContactGroupOpening.fromJson(o as Map<String, dynamic>))
            .toList(),
      );
}

/// What a bank or cash account should hold now: the balance typed in,
/// plus everything seen moving through it since.
class ExpectedBalance {
  final int openingMinor;
  final DateTime since;
  final int inMinor;
  final int outMinor;
  final int expectedMinor;
  final int transactionCount;

  /// Of [expectedMinor], money the bank's figures say came in that nobody
  /// has explained yet - counted in provisionally, not as income.
  final int provisionalMinor;

  /// How far this is from the bank's latest figure, when it is off by more
  /// than rounding. Null when in step, or when the bank has never said.
  final BalanceDrift? drift;

  ExpectedBalance({
    required this.openingMinor,
    required this.since,
    this.inMinor = 0,
    this.outMinor = 0,
    required this.expectedMinor,
    this.transactionCount = 0,
    this.provisionalMinor = 0,
    this.drift,
  });

  factory ExpectedBalance.fromJson(Map<String, dynamic> json) => ExpectedBalance(
        openingMinor: json['openingMinor'] as int? ?? 0,
        since: DateTime.tryParse(json['since'] as String? ?? '') ?? DateTime.now(),
        inMinor: json['inMinor'] as int? ?? 0,
        outMinor: json['outMinor'] as int? ?? 0,
        expectedMinor: json['expectedMinor'] as int? ?? 0,
        transactionCount: json['transactionCount'] as int? ?? 0,
        provisionalMinor: json['provisionalMinor'] as int? ?? 0,
        drift: BalanceDrift.maybe(json['drift']),
      );
}

/// One stretch of an account's history: a card's statement cycle, or a
/// salary-to-salary month for anything without one. Days are IST and
/// inclusive at both ends.
class AccountCycle {
  final String from;
  final String to;
  final bool current;
  final int spentMinor;
  final int count;

  AccountCycle({
    required this.from,
    required this.to,
    this.current = false,
    this.spentMinor = 0,
    this.count = 0,
  });

  factory AccountCycle.fromJson(Map<String, dynamic> json) => AccountCycle(
        from: json['from'] as String,
        to: json['to'] as String,
        current: json['current'] as bool? ?? false,
        spentMinor: json['spentMinor'] as int? ?? 0,
        count: json['count'] as int? ?? 0,
      );
}

/// `GET /accounts/:id/cycles` — newest first. [byStatement] is false for
/// an account that is not a credit card, whose cycles are pay months
/// instead. A credit card with no billing date has none at all
/// ([cycleKnown] false) - never the pay month in their place.
class AccountCycles {
  final bool byStatement;
  final bool cycleKnown;
  final List<AccountCycle> cycles;

  AccountCycles({required this.byStatement, this.cycleKnown = true, required this.cycles});

  factory AccountCycles.fromJson(Map<String, dynamic> json) => AccountCycles(
        byStatement: json['byStatement'] as bool? ?? false,
        cycleKnown: json['cycleKnown'] as bool? ?? true,
        cycles: (json['cycles'] as List<dynamic>? ?? const [])
            .map((c) => AccountCycle.fromJson(c as Map<String, dynamic>))
            .toList(),
      );
}

/// What the gap between the bank's figure and the expected one most
/// likely means, in a sentence.
String describeBalanceCheck({required int expectedMinor, required int bankMinor}) {
  final gap = bankMinor - expectedMinor;
  if (gap == 0) return 'Matches — nothing missing.';
  if (gap < 0) {
    return "${formatMoney(-gap)} less than expected — likely a payment SpendLog hasn't seen.";
  }
  return '${formatMoney(gap)} more than expected — likely money in that hasn\'t been recorded, '
      'or a payment counted twice.';
}

/// A payment one of the user's cards received, offered as the other side of
/// a bill payment - with the discount it would mean.
class CardCredit {
  final String transactionId;
  final String cardId;
  final String cardName;
  final DateTime? occurredAt;
  final int amountMinor;
  final int discountMinor;

  const CardCredit({
    required this.transactionId,
    required this.cardId,
    required this.cardName,
    this.occurredAt,
    required this.amountMinor,
    this.discountMinor = 0,
  });

  static CardCredit? maybe(Object? value) {
    if (value is! Map<String, dynamic>) return null;
    final id = value['transactionId'];
    final cardId = value['cardId'];
    final amount = value['amountMinor'];
    if (id is! String || cardId is! String || amount is! num) return null;
    return CardCredit(
      transactionId: id,
      cardId: cardId,
      cardName: value['cardName'] as String? ?? 'Card',
      occurredAt: DateTime.tryParse(value['occurredAt'] as String? ?? ''),
      amountMinor: amount.round(),
      discountMinor: (value['discountMinor'] as num?)?.round() ?? 0,
    );
  }
}
