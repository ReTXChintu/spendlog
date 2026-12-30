import type { DealFind } from "./lib/deals";

export type TransactionType = "DEBIT" | "CREDIT";
export type TransactionSource = "SMS" | "EMAIL" | "MANUAL" | "STATEMENT";

export type CategoryDirection = "IN" | "OUT" | "BOTH";

export interface Category {
  id: string;
  name: string;
  icon: string | null;
  color: string | null;
  /** Which way money has to be moving for this to make sense. */
  direction?: CategoryDirection;
  isSystem: boolean;
}

/**
 * The categories that make sense for money moving this way.
 *
 * Sending money out is never income, and a refund is never a way of
 * spending, so offering either is offering a mistake. A category with no
 * direction recorded is shown either way: better a stale one in the list
 * than a category someone added quietly missing from the picker they
 * added it for.
 */
export function categoriesFor(categories: Category[], type: TransactionType): Category[] {
  const wanted = type === "CREDIT" ? "IN" : "OUT";
  return categories.filter((category) => (category.direction ?? "BOTH") !== (wanted === "IN" ? "OUT" : "IN"));
}

/**
 * CARD is a credit card and DEBIT a debit card. They differ everywhere it
 * matters: a credit card has a cycle, a limit, a due date and a statement
 * of its own; a debit card has none of those, because it is a way of
 * reaching a bank account rather than a line of credit.
 */
export type AccountType = "BANK" | "CARD" | "DEBIT" | "UPI" | "CASH";

/** A spelling of an account that a bank uses in one of its message formats. */
export interface AccountAlias {
  bankName: string;
  last4: string | null;
  accountType: AccountType;
}

export interface Account {
  id: string;
  bankName: string;
  last4: string | null;
  accountType: AccountType;
  nickname: string | null;
  aliases: AccountAlias[];
  issuer: string | null;
  cardNetwork: string | null;
  /// A credit card's name as the bank sells it ("HDFC Regalia Gold"), kept
  /// when its benefits are filled in by AI. Missing until then.
  cardProduct?: string | null;
  /// For a debit card, the bank account it draws on.
  linkedAccountId: string | null;
  /// For a credit card on a limit shared with another card: the card that
  /// holds the limit. Its own creditLimitMinor is then ignored.
  sharesLimitWith?: string | null;
  creditLimitMinor: number | null;
  /// The day the card's bill is drawn and the day it falls due. Every card
  /// figure counts from the first - each card on its own cycle.
  statementDay: number | null;
  dueDay: number | null;
  isActive: boolean;
  color: string | null;
  /// Whether a statement password is stored. The value itself never leaves
  /// the server, so this is all a client can know about it.
  hasStatementPassword?: boolean;
  /// THE savings (emergency) account: kept out of money on hand. At most
  /// one per user; marking one unmarks the others.
  isSavings?: boolean;
  /// Pocket money for someone else (a child without UPI): a monthly limit
  /// topped back up on renewDay. Null or missing when it is an ordinary account.
  pocketMoney?: PocketMoneySettings | null;
}

export interface PocketMoneySettings {
  holder: string;
  limitMinor: number;
  /** Day of the month (1-31) the money is topped back up. */
  renewDay: number;
}

/** How a pocket-money month is going. The month runs renewal day to the day before the next. */
export interface PocketMoneyStatus extends PocketMoneySettings {
  from: string;
  to: string;
  /** YYYY-MM-DD */
  renewsOn: string;
  spentMinor: number;
  leftMinor: number;
  transactionCount: number;
  /** What the month just ended used: the top-up that brings it back to the limit. */
  lastMonthSpentMinor: number;
  toppedUpMinor: number;
  renewsToday: boolean;
}

/**
 * An account with everything its own panel shows, from GET
 * /accounts/overview. Assembled on the server because the same figures
 * already feed the dashboard, and four requests per account would be a
 * waterfall for numbers that exist together.
 */
export interface AccountOverview extends Account {
  /// A credit card's own billing cycle and where it stands against its
  /// credit limit. Null for anything that is not a credit card. A card with
  /// no statement day has cycleKnown false and no figures - never the
  /// salary month in their place.
  cycle: {
    cycleKnown: boolean;
    statementOn: string | null;
    dueOn: string | null;
    floatDays: number | null;
    unbilledMinor: number | null;
    billedUnpaidMinor: number | null;
    outstandingMinor: number | null;
    outstandingIsEstimate: boolean;
    creditLimitMinor: number | null;
    usedMinor: number | null;
    availableMinor: number | null;
    state: "ok" | "close" | "over" | "unset";
  } | null;
  /// What this account has spent this month, salary day to salary day.
  /// Optional because a page can outlive the server build that added
  /// it: a browser holds a cached bundle, and a deployment restarts the
  /// two halves seconds apart.
  month?: { spentMinor: number };
  /// The last bill read off a statement - the only figure on the panel
  /// that comes from the bank rather than from adding up messages.
  bill: {
    totalDueMinor: number;
    dueOn: string | null;
    daysUntilDue: number | null;
    isPaid: boolean;
  } | null;
  /// Whether full card details are stored. Like the password, the values
  /// themselves need a PIN and a separate request.
  hasCardDetails: boolean;
  /// What a debit card draws on, named rather than referenced.
  linkedAccount: string | null;
  /// For a bank account, the debit cards that reach it.
  debitCards?: { id: string; name: string; last4: string | null; network: string | null }[];
  /// Bank and cash accounts can carry a starting balance.
  tracksBalance?: boolean;
  /// This month of a pocket-money account. Optional: a cached page can
  /// outlive the server build that added it.
  pocket?: PocketMoneyStatus | null;
  /// What it should hold now, from the starting balance and everything
  /// since. Null until a starting balance is given.
  balance?: {
    openingMinor: number;
    since: string;
    inMinor: number;
    outMinor: number;
    expectedMinor: number;
    transactionCount: number;
  } | null;
}

/** What to call an account on screen: the name given to it, else the bank's. */
export function accountLabel(account: Pick<Account, "bankName" | "last4" | "nickname">): string {
  const name = account.nickname?.trim() || account.bankName;
  return account.last4 ? `${name} ••${account.last4}` : name;
}

/** One message that reported a transaction. */
export interface TransactionSourceEntry {
  source: TransactionSource;
  sourceRef: string | null;
  rawText: string | null;
  receivedAt: string;
}

/** The part of a shared bill that was actually the user's own spending. */
export interface TransactionSplit {
  myShareMinor: number;
  groupLabel: string | null;
}

export type EmiRole = "PARENT" | "INSTALMENT";

export interface EmiInstalment {
  id: string;
  planId: string;
  seq: number;
  dueDate: string;
  amountMinor: number;
  status: "DUE" | "PAID" | "SKIPPED";
  transactionId: string | null;
}

export interface EmiPlan {
  id: string;
  label: string | null;
  principalMinor: number;
  months: number;
  monthlyAmountMinor: number;
  totalPayableMinor: number;
  interestRatePctAnnual: number | null;
  processingFeeMinor: number | null;
  startDate: string;
  status: "ACTIVE" | "CLOSED" | "CANCELLED";
  instalments: EmiInstalment[];
  paidCount: number;
  paidMinor: number;
  remainingMinor: number;
}

/**
 * A loan taken outside a card - see the backend model for why it is not
 * simply an EmiPlan with no purchase behind it: there is no PARENT
 * transaction to keep out of the totals, so every repayment counts in
 * full the moment it is linked.
 */
export interface LoanInstalment {
  id: string;
  loanId: string;
  seq: number;
  dueDate: string;
  amountMinor: number;
  /** PARTIAL: payments reach part of the way into it. */
  status: "DUE" | "PARTIAL" | "PAID" | "SKIPPED";
  /** How much of amountMinor payments cover. */
  paidMinor?: number;
  /** Ticked off by hand rather than covered by a payment. */
  byHand?: boolean;
  transactionId: string | null;
}

/** One loan's part of a repayment. */
export interface LoanSplit {
  loanId: string;
  amountMinor: number;
}

/** Ahead (positive) or behind (negative) on what has fallen due so far. */
export interface LoanTabTotals {
  paidMinor: number;
  dueToDateMinor: number;
  balanceMinor: number;
  aheadMinor: number;
  behindMinor: number;
}

export interface Loan {
  id: string;
  label: string;
  accountId: string | null;
  disbursedTransactionId: string | null;
  principalMinor: number;
  months: number;
  monthlyAmountMinor: number;
  totalPayableMinor: number;
  interestRatePctAnnual: number | null;
  processingFeeMinor: number | null;
  startDate: string;
  status: "ACTIVE" | "CLOSED" | "CANCELLED";
  /** Absent on the dashboard's copy, which only needs where it stands. */
  instalments?: LoanInstalment[];
  paidCount: number;
  /** Everything paid towards it: its share of every payment, plus any
      instalment ticked off by hand. */
  paidMinor: number;
  remainingMinor: number;
  nextDue: {
    seq: number;
    dueDate: string;
    amountMinor: number;
    on?: string;
    alreadyCoveredMinor?: number;
  } | null;
  /** The tab. Absent from an older server. */
  dueToDateMinor?: number;
  balanceMinor?: number;
  aheadMinor?: number;
  behindMinor?: number;
  coveredThrough?: string | null;
  /** Each payment towards it and its share; only on the loans list. */
  payments?: { transactionId: string; occurredAt: string; merchant: string | null; amountMinor: number; totalMinor: number }[];
}

export interface AiSettings {
  hasKey: boolean;
  /** Last four characters of the saved key. The key itself never comes back. */
  keyHint: string | null;
  /** null means the app's default. */
  model: string | null;
  defaultModel: string;
  canStoreKey: boolean;
}

export interface AiMessage {
  role: "user" | "model";
  text: string;
}

export interface EmiUpcoming {
  totalMinor: number;
  instalments: (EmiInstalment & { planId: EmiPlan })[];
}

/** A SpendLog user on a group, as the list endpoints give it. */
export interface GroupMemberRef {
  userId: string;
  joinedAt: string;
}

/** A Contact (someone without a SpendLog account) on a group. */
export interface GroupContactRef {
  contactId: string;
  /** The user whose Contact this is - only their People balance tracks it. */
  addedBy: string;
  joinedAt: string;
}

/**
 * Where a group was planned, when Trippin made it. While `linked`, Trippin
 * owns the name, dates and members and overwrites them on its next
 * change; once unlinked it is an ordinary group that remembers its origin.
 */
export interface GroupSource {
  app: "trippin";
  externalId: string;
  url: string | null;
  linked: boolean;
  linkedAt?: string | null;
  unlinkedAt?: string | null;
}

/**
 * A group: a trip, a flat, an office lunch - payments put in it are split
 * between its members. Active until someone archives it; the dates are
 * optional and only a linked Trippin group adds payments by them.
 */
export interface Group {
  id: string;
  name: string;
  ownerId: string;
  startedAt: string | null;
  endedAt: string | null;
  archivedAt: string | null;
  /** Not archived. */
  isActive: boolean;
  isArchived: boolean;
  /** Dates under way - informational only. */
  isRunning?: boolean;
  /** A linked Trippin group: payments inside its dates are added on their own. */
  autoAdds: boolean;
  joinCode: string;
  source?: GroupSource | null;
  members: GroupMemberRef[];
  contactMembers: GroupContactRef[];
  memberCount: number;
  /** List endpoints only. */
  totalMinor: number;
  transactionCount: number;
  createdAt?: string;
  updatedAt?: string;
}

/** A SpendLog user on the group detail. */
export interface GroupUserMember {
  id: string;
  kind: "user";
  userId: string;
  joinedAt: string;
  name: string;
  isOwner: boolean;
  isMe: boolean;
}

/** A Contact on the group detail. */
export interface GroupContactMember {
  id: string;
  kind: "contact";
  contactId: string;
  joinedAt: string;
  name: string;
  phone: string | null;
  addedBy: string;
  addedByName: string | null;
  /** The caller's own Contact: their People balance moves with it. */
  isMine: boolean;
}

/** Which way a group's opening balance runs, from whoever set it. */
export type OpeningDirection = "owes_me" | "i_owe";

/**
 * What one member owed another when a group began in SpendLog - "Rahul
 * owes me ₹1,200" on a Flatmates that was already running. Always between
 * whoever set it and one member, and only theirs to change. Not spending:
 * it only moves who owes whom (the settlement, and with a contact the
 * setter's People balance).
 */
export interface GroupOpening {
  id: string;
  memberKind: GroupMemberKind;
  /** The member it is with: the contact's id or the user's. */
  memberId: string;
  memberName: string;
  contactId: string | null;
  userId: string | null;
  /** From the setter's side. */
  direction: OpeningDirection;
  amountMinor: number;
  note: string | null;
  setBy: string;
  setByName: string;
  setAt: string;
  /** Set by the caller, and so theirs to edit. */
  isMine: boolean;
  /** `fromId` owes `toId`. */
  fromId: string;
  fromName: string;
  toId: string;
  toName: string;
  /** Which way it runs for the caller when they are one of the two, or null. */
  viewerDirection: OpeningDirection | null;
}

/** One opening balance as PUT /groups/:id/openings (or a new group) takes it. */
export interface OpeningInput {
  memberKind: GroupMemberKind;
  contactId?: string;
  userId?: string;
  direction: OpeningDirection;
  amountMinor: number;
}

export interface GroupDetail extends Omit<Group, "members"> {
  members: GroupUserMember[];
  contacts: GroupContactMember[];
  openingBalances?: GroupOpening[];
}

export type GroupMemberKind = "user" | "contact";

export interface GroupSummary {
  group?: Group;
  /** The same object, under its old name. */
  trip?: Group;
  totalMinor: number;
  transactionCount: number;
  dayCount: number;
  perDayMinor: number;
  byMember: { userId: string; kind?: GroupMemberKind; name: string | null; spentMinor: number; count: number }[];
  byCategory: { categoryId: string | null; name: string; amountMinor: number }[];
  openingBalances?: GroupOpening[];
}

export interface GroupSettlement {
  balances: {
    userId: string;
    kind?: GroupMemberKind;
    name: string;
    paidMinor: number;
    shareMinor: number;
    /** Where they stood before any payment, from starting balances. Part of netMinor. */
    openingMinor?: number;
    netMinor: number;
    isMe?: boolean;
  }[];
  transfers: {
    fromUserId: string;
    toUserId: string;
    fromKind?: GroupMemberKind;
    toKind?: GroupMemberKind;
    fromName: string;
    toName: string;
    amountMinor: number;
  }[];
}

/** One of the user's own payments, on no group yet, that could be added to one by hand. */
export interface GroupCandidate {
  id: string;
  occurredAt: string;
  merchant: string | null;
  amountMinor: number;
  accountLabel: string | null;
  categoryName: string | null;
  likelyTravel: boolean;
}

/** A shortcut for entering a payment by hand: a name and its usual category. */
export interface MerchantPreset {
  id: string;
  merchant: string;
  categoryId: string | null;
  category: Category | null;
  useCount: number;
}

export type CardNetwork = "RUPAY" | "VISA" | "MASTERCARD" | "AMEX" | "DINERS";

/** What each network is called on screen. */
export const NETWORK_LABELS: Record<CardNetwork, string> = {
  RUPAY: "RuPay",
  VISA: "Visa",
  MASTERCARD: "Mastercard",
  AMEX: "Amex",
  DINERS: "Diners",
};

export type CardState = "ok" | "close" | "over" | "unset";

/** A card, with where it is in its own cycle, what it owes and what is left of its credit limit. */
export interface CardStatus {
  accountId: string;
  name: string;
  last4: string | null;
  network: CardNetwork | null;
  /// Whether the card has a statement day, stored or read off a statement.
  /// Without one there is no cycle, and the figures below are null - never
  /// the salary month in its place.
  cycleKnown: boolean;
  statementOn: string | null;
  dueOn: string | null;
  floatDays: number | null;
  creditLimitMinor: number | null;
  /// Charged since the last statement, net of refunds.
  unbilledMinor: number | null;
  /// What is left to pay of the last bill.
  billedUnpaidMinor: number | null;
  /// The two together: what the card owes the bank now.
  outstandingMinor: number | null;
  /// Whether the bill in that figure was printed or worked out. Shown as
  /// "about" rather than hidden.
  outstandingIsEstimate: boolean;
  /// The credit limit, less the outstanding. For a card on a shared limit,
  /// the group's figure.
  availableMinor: number | null;
  /// The other cards this one shares a limit with, named.
  sharesLimitWith?: string[];
  /// What the whole group has used, when there is one.
  groupUsedMinor?: number | null;
  /// Credit used against the limit: close from 70%, over from 90%.
  state: CardState;
}

export interface FixedCommitment {
  id: string;
  name: string;
  amountMinor: number;
  dayOfMonth: number;
  kind: "RENT" | "SIP" | "INSURANCE" | "LOAN" | "OTHER";
  /** Who it goes to and what it counts as, prefilled onto a payment. */
  merchant?: string | null;
  categoryId?: string | Category | null;
  isActive: boolean;
  isPaid?: boolean;
  /** What has actually gone out towards it this period. */
  paidMinor?: number;
  shortfallMinor?: number;
  isPartial?: boolean;
  /** What this period costs. Differs from amountMinor only when the amount
      changed after this period was already paid; amountMinor is then what
      the next period will cost. */
  thisPeriodAmountMinor?: number;
}

/** "₹3,000" normally; "₹2,000 this month · ₹3,000 from next" mid-change. */
export function commitmentAmountLabel(
  commitment: Pick<FixedCommitment, "amountMinor" | "thisPeriodAmountMinor">,
  format: (minor: number) => string
): string {
  const now = commitment.thisPeriodAmountMinor ?? commitment.amountMinor;
  return now === commitment.amountMinor
    ? format(commitment.amountMinor)
    : `${format(now)} this month · ${format(commitment.amountMinor)} from next`;
}

export type MonthPaceStatus = "on_track" | "high" | "over";

/**
 * How a month - or one category's share of it - is going.
 *
 * Fixed costs (rent, EMIs, SIPs) count in full like everything else, but
 * they are expected on the day they go out rather than spread over the
 * month, so paying the rent on the 1st is not a fast start.
 */
export interface MonthPace {
  status: MonthPaceStatus;
  dayOfMonth: number;
  daysInMonth: number;
  /** Counting today: money can still be spent today. */
  daysLeft: number;
  /** Negative once it is over. */
  remainingMinor: number;
  /** What can go out each day from here and still cover the fixed costs not yet paid. */
  safeDailyMinor: number;
  expectedSpentMinor: number;
  /** Spent less expected. Positive is ahead of plan. */
  aheadByMinor: number;
  dailyAverageMinor: number;
  projectedSpentMinor: number;
  /** YYYY-MM-DD the money runs out at the current average, when that is inside the month. */
  runOutOn: string | null;
  fixedPaidMinor: number;
  fixedStillDueMinor: number;
}

/** One category's limit inside the monthly budget, and how it is going. */
export interface CategoryBudget {
  categoryId: string;
  name: string;
  icon: string | null;
  color: string | null;
  limitMinor: number;
  spentMinor: number;
  /** Negative once it is over. */
  leftMinor: number;
  isOver: boolean;
  pace: MonthPace | null;
}

/**
 * The monthly budget: one amount for the user's month (salary day to
 * salary day, or the calendar month), everything the month costs held
 * against it, and the category limits that share it out. Whatever is left
 * at month end goes into the savings bucket.
 */
export interface MonthlyBudgetStatus {
  configured: boolean;
  /** Whether a budget has ever been set, even if not for this month. */
  everSet: boolean;
  month: {
    key: string;
    from: string;
    /** Inclusive. */
    to: string;
    label: string;
    bySalary: boolean;
    isCurrent: boolean;
    isClosed: boolean;
    daysInMonth: number;
    /** Null for a month that is not running now. */
    dayOfMonth: number | null;
    daysLeft: number;
  };
  fromMonthKey: string | null;
  budgetMinor: number | null;
  spentMinor: number;
  /** Negative when over. */
  leftMinor: number | null;
  isOver: boolean;
  pace: MonthPace | null;
  categories: CategoryBudget[];
  /** What the limits leave over, which every other category spends from. */
  unassigned: {
    amountMinor: number;
    spentMinor: number;
    leftMinor: number;
    isOver: boolean;
    pace: MonthPace | null;
    categories: { categoryId: string | null; name: string; spentMinor: number }[];
  } | null;
  bucket: { configured: false } | { configured: true; balanceMinor: number; balanceIfMonthEndedNowMinor: number };
  /** The month's biggest payments by what they count. Absent from an older server. */
  topPayments?: TopPayment[];
  /** A starting figure for setting one up, from what recent months cost. */
  suggestedMonthlyMinor: number | null;
}

/** One of a month's biggest payments, on what it counts against the budget. */
export interface TopPayment {
  id: string;
  merchant: string | null;
  categoryName: string | null;
  occurredAt: string;
  /** What left the account, and the part of it that counts: less for a split or a refund. */
  amountMinor: number;
  countedAmountMinor: number;
}

/** What renews: the monthly total, and what this month still takes. */
export interface SubscriptionTotals {
  activeCount: number;
  monthlyMinor: number;
  yearlyMinor: number;
  month: { key?: string; from?: string; to?: string; label: string };
  dueThisMonthMinor: number;
  dueThisMonthCount: number;
  paidThisMonthMinor: number;
  upcomingThisMonthMinor: number;
  alertCount: number;
}

/** The savings bucket: every month's leftover, newest month first. */
export type SavingsBucket =
  | { configured: false; suggestedMonthlyMinor: number | null }
  | {
      configured: true;
      balanceMinor: number;
      /** What the retired daily budget had already put by. */
      openingFromDailyMinor: number;
      firstMonthKey: string;
      balanceIfMonthEndedNowMinor: number;
      months: {
        key: string;
        label: string;
        from: string;
        to: string;
        era: "daily" | "monthly";
        settled: boolean;
        budgetMinor: number;
        spentMinor: number;
        leftMinor: number;
        extraIncomeMinor: number;
        refundedBackMinor: number;
        toBucketMinor: number;
        balanceAfterMinor: number;
      }[];
    };

export interface BudgetProfile {
  salaryAmountMinor: number | null;
  salaryDay: number | null;
}

export type BudgetPace =
  | { configured: false }
  | {
      configured: true;
      periodStart: string;
      periodEnd: string;
      daysLeft: number;
      daysElapsed: number;
      salaryMinor: number;
      /** Whether salaryMinor is what landed, or what was configured. */
      salaryIsActual: boolean;
      salaryPaidOn: string | null;
      commitmentsRemainingMinor: number;
      spentMinor: number;
      remainingMinor: number;
      perDayMinor: number;
      recentPerDayMinor: number;
      state: "ok" | "watch" | "over";
      /** Set when a fixed cost went out for less than its usual amount. */
      shortfallNote: string | null;
      commitments: FixedCommitment[];
    };

export interface Transaction {
  id: string;
  /** Who this belongs to — the payer, on a shared group. */
  userId: string;
  amountMinor: number;
  currency: string;
  type: TransactionType;
  merchant: string | null;
  note: string | null;
  rawText: string | null;
  source: TransactionSource;
  /** On a credit: how much of it belongs to which earlier purchases. */
  refundOf: { transactionId: string; amountMinor: number }[];
  /** On a purchase: how much of it has since come back. */
  refundedMinor: number;
  /** The group this was put in, if any. */
  groupId?: string | null;
  group?: { id: string; name: string } | null;
  /** Who a group expense was for. null means everyone in the group, equally. */
  groupShareWith?: string[] | null;
  /** The same three under their old names, still sent for older apps. */
  tripId?: string | null;
  trip?: { id: string; name: string } | null;
  tripShareWith?: string[] | null;
  /** Who paid, when it wasn't the row's owner. null: the owner paid. */
  paidBy?: { contactId: string | null; userId: string | null } | null;
  paidByContact?: { id: string; name: string } | null;
  /** A payment someone else made: it touches no account, passbook or cash. */
  offLedger?: boolean;
  /** Its split and people are kept by its group (contact members' shares). */
  groupSplit?: boolean;
  emiPlanId: string | null;
  emiRole: EmiRole | null;
  isTransfer: boolean;
  /** On a transfer between own accounts, the other account. On a debit
      the money went from `account` to this; on a credit it came from this. */
  transferAccountId?: string | null;
  /** Read-only: set when both legs of a transfer were found as separate rows. */
  transferPairId?: string | null;
  /** Credit only: money received for a purchase still to come. Not income. */
  isEarmarked?: boolean;
  /// On a payment, a one-off: a rare big purchase, marked so it can be
  /// told apart. It still counts against the monthly budget like
  /// everything else, because the money still left. On money in, it keeps
  /// that money out of the savings bucket.
  isSpecial?: boolean;
  /** Marked by hand: the credit that opens a spending period. */
  isSalary?: boolean;
  /** The card whose bill this settled. Counts as nothing when set. */
  cardPaymentFor?: string | null;
  /** On a card bill: what the card got beyond what left the bank (a discount from CRED, say). */
  cardDiscountMinor?: number | null;
  /** The fixed monthly cost this went towards. Still counts as spending. */
  commitmentId?: string | null;
  /** The loan this repays. Counts as spending in full - a loan has no
      purchase to keep out of the totals the way an EMI's parent does. */
  loanId?: string | null;
  /** Which loans this repays and how much went to each. loanId is the first. */
  loanSplits?: LoanSplit[];
  /** The part of a loan repayment not put down to any loan yet. */
  loanUnassignedMinor?: number;
  split: TransactionSplit | null;
  isSettlement: boolean;
  /** Who else it was for or from. On a payment, what each owes back; on
      money in, what each paid back. */
  people?: PersonShare[];
  /** Paid at a counter for somebody who pays it back: lending, shown apart from it. */
  paidFor?: boolean;
  /** For a gift: the contact it was for. */
  giftForContactId?: string | null;
  /** On a payment: which family members it was for, and how much of it each.
      Nobody owes anything; it is still the user's spending. */
  forFamily?: FamilyShare[];
  /** On a payment: what it was for ("Paid for"), as listed or read off a bill. */
  items?: TransactionItem[];
  /** What the bill took off the items' prices (a voucher, a coupon), in paise. */
  itemsDiscountMinor?: number;
  /** What the bill added on top of them (taxes charged separately, fees), in paise. */
  itemsChargesMinor?: number;
  /** Bills and invoices attached to it: photos or PDFs. */
  receipts?: TransactionReceipt[];
  /** The subscription this payment renewed. */
  subscriptionId?: string | null;
  /** The month's budget it counts against, YYYY-MM, when not its own. */
  countInMonth?: string | null;
  /** What of it went into which RD or FD, savings goal, gold holding; and IPOs or named investments. */
  depositParts?: { depositId: string; amountMinor: number }[];
  goalParts?: { goalId: string; amountMinor: number }[];
  metalBuys?: { holdingId: string; grams: number; rateMinor: number | null; gramsTyped: boolean; amountMinor: number | null }[];
  investmentTags?: { kind: "IPO" | "OTHER"; name: string; amountMinor: number }[];
  /** On money paid back: whose part of which shared fixed cost, for which period. */
  towards?: { commitmentId: string; contactId: string; periodKey: string; amountMinor: number }[];
  pending: boolean;
  occurredAt: string;
  editedAt: string | null;
  /** Every message that reported this transaction, oldest first. */
  sources: TransactionSourceEntry[];
  category: Category | null;
  account: Account | null;
  /** Set when a kid added or last changed this from the phone app. */
  byKidId?: string | null;
  byKidName?: string | null;
}

/** A child's login, made by the owner, for the phone app only. */
export interface Kid {
  id: string;
  name: string;
  email: string;
  /** The pocket money accounts this kid can see and add to. */
  accountIds: string[];
  createdAt: string;
}

export interface KidsResponse {
  kids: Kid[];
  /** False when the server has no Firebase, so a kid's refresh can't wake the owner's phone. */
  pushAvailable: boolean;
}

export interface PersonShare {
  contactId: string;
  amountMinor: number;
  /** Of it, what settled something kept in Splitwise: left out of who owes whom. */
  elsewhereMinor?: number;
}

/** Someone money moves between, and where things stand with them. */
export interface Contact {
  id: string;
  name: string;
  phone: string | null;
  /** Positive: they owe you. Negative: you owe them. Includes the
      starting balance below. */
  balanceMinor: number;
  /** What stood between you before any transaction here: money handed
      over before SpendLog. Same sign as balanceMinor. */
  openingBalanceMinor?: number;
  givenMinor: number;
  returnedMinor: number;
  /** Settled without money moving. Same sign as balanceMinor: positive
      cleared what they owed, negative what you owed them. */
  clearedMinor?: number;
  /** What groups say was owed with them when each began here. Same sign,
      and part of balanceMinor - apart from openingBalanceMinor. */
  groupOpeningMinor?: number;
  transactionCount: number;
  lastAt: string | null;
}

/** "Opening balance in Flatmates · Rahul owes you ₹1,200" on the People page. */
export interface ContactGroupOpening {
  id: string;
  groupId: string;
  groupName: string;
  direction: OpeningDirection;
  amountMinor: number;
  /** Signed like a history row: positive when they owe you. */
  effectMinor: number;
  note: string | null;
  setAt: string;
}

/**
 * Part of what was owed, settled some other way than money - they owed
 * ₹1,000 and bought you a ₹999 watch. Moves only the person's balance:
 * no account, no spending, no income.
 */
export interface ContactClearance {
  id: string;
  contactId: string;
  amountMinor: number;
  /** Which way it went: what they owed you, or what you owed them. */
  direction: "OWED_TO_ME" | "OWED_BY_ME";
  note: string | null;
  on: string;
  /** Signed like a history row: negative when it cleared what they owed. */
  effectMinor: number;
}

export interface ContactList {
  owedToYouMinor: number;
  youOweMinor: number;
  contacts: Contact[];
}

export interface ContactDetail extends Contact {
  /** Newest first. amountMinor is signed: positive added to what they owe. */
  history: { transaction: Transaction; amountMinor: number }[];
  /** Newest first. Kept apart from history, which is transactions only. */
  clearances?: ContactClearance[];
  /** Newest first. What groups said was owed with them; changed from the group. */
  groupOpenings?: ContactGroupOpening[];
}

/** The running balance with everyone the user splits bills with. */
export interface OwedSummary {
  balanceMinor: number;
  lentMinor: number;
  settledInMinor: number;
  settledOutMinor: number;
  splitCount: number;
  splits: Transaction[];
}

export interface DayGroup {
  date: string;
  spendMinor: number;
  incomeMinor: number;
  transactions: Transaction[];
}

export interface AnalyticsSummary {
  /** The user's month: salary day to salary day, or the calendar month
      without a pay day. Keyed YYYY-MM by the pay day that opens it. */
  month: string;
  from?: string;
  to?: string;
  /** "15 Sep – 14 Oct 2026", or "September 2026". */
  label?: string;
  totalSpendMinor: number;
  totalIncomeMinor: number;
  byCategory: { categoryId: string | null; name: string; amountMinor: number }[];
  transactionCount: number;
}

/** The user's months, newest first, for stepping through. */
export interface AnalyticsMonths {
  bySalary: boolean;
  salaryDay: number | null;
  current: string;
  months: { month: string; from: string; to: string; label: string }[];
}

/** The system category money with people is filed under. */
export const PEOPLE_CATEGORY_NAME = "Lent & borrowed";

export interface TrendPoint {
  /** The user's month: salary day to salary day, or the calendar month
      without a pay day. Keyed YYYY-MM by the pay day that opens it. */
  month: string;
  from?: string;
  to?: string;
  /** "15 Sep – 14 Oct 2026", or "September 2026". */
  label?: string;
  spendMinor: number;
  incomeMinor: number;
}

export interface EmailConnectionStatus {
  id: string;
  email: string;
  lastSyncedAt: string | null;
  createdAt: string;
  /** Google stopped accepting the saved sign-in; reading mail needs a reconnect. */
  needsReconnect?: boolean;
}

export interface User {
  id: string;
  email: string;
  name: string | null;
}

/**
 * Which card to reach for, one answer per network.
 *
 * Networks matter at a till rather than in the ledger: a RuPay credit card
 * pays over UPI and a Visa one does not.
 */
export interface CardPicks {
  best: CardStatus | null;
  byNetwork: { network: CardNetwork; card: CardStatus }[];
  unknownNetwork: CardStatus[];
}

export type PerkKind = "CARD_OFFER" | "COUPON";

export interface Perk {
  id: string;
  kind: PerkKind;
  title: string;
  accountId: string | Account | null;
  merchants: string[];
  categoryId: string | Category | null;
  percent: number | null;
  flatMinor: number | null;
  maxDiscountMinor: number | null;
  minSpendMinor: number | null;
  startsOn: string | null;
  expiresOn: string | null;
  code: string | null;
  usedAt: string | null;
  /// True for one a model read off a picture that nobody has confirmed. It
  /// is a real perk either way; the flag only says where the figures came
  /// from.
  needsReview?: boolean;
  /** Saved from an offer found online, not read off a picture. */
  foundOnline?: boolean;
  isActive: boolean;
  notes: string | null;
  /** The app or bank it came from: "Google Pay", "CRED", "HDFC Bank"… */
  source?: string | null;
  /** Terms & conditions, as written on the offer. */
  terms?: string | null;
  /** Everything read off the screenshot, kept so a misread can be checked. */
  extractedText?: string | null;
  /** Added by the list and the dashboard, not stored. */
  isLive?: boolean;
  daysLeft?: number | null;
}

export type PerkReach = "MERCHANT" | "CATEGORY" | "ANYWHERE";

export interface PerkMatch extends Perk {
  reach: PerkReach;
  /** Null until there is an amount to apply a percentage to. */
  valueMinor: number | null;
  card: CardStatus | null;
}

export interface PerkLookup {
  query: string;
  matches: PerkMatch[];
  /// Offers found online for this shop. Nobody has checked them, so they
  /// are listed under the answer and never change it.
  found?: DealFind[];
  bestForFloat: CardStatus | null;
  /** Only set when it is a different card from the one the offer names. */
  floatAlternative: CardStatus | null;
  verdict: string;
}

export interface MerchantSpend {
  merchant: string;
  amountMinor: number;
  count: number;
}

export interface MonthComparison {
  /** The user's month: salary day to salary day, or the calendar month
      without a pay day. Keyed YYYY-MM by the pay day that opens it. */
  month: string;
  from?: string;
  to?: string;
  /** "15 Sep – 14 Oct 2026", or "September 2026". */
  label?: string;
  previousMonth?: string;
  previousMonthLabel: string;
  totalSpendMinor: number;
  previousSpendMinor: number;
  changeMinor: number;
  categories: {
    categoryId: string | null;
    name: string;
    amountMinor: number;
    previousMinor: number;
    changeMinor: number;
  }[];
}

export interface MonthSoFar {
  /** The user's month: salary day to salary day, or the calendar month
      without a pay day. Keyed YYYY-MM by the pay day that opens it. */
  month: string;
  from?: string;
  to?: string;
  /** "15 Sep – 14 Oct 2026", or "September 2026". */
  label?: string;
  /** Day N of the user's month, the salary day being day 1. */
  dayOfMonth: number;
  spentMinor: number;
  previousMinor: number;
  changeMinor: number;
}

/** A payment a card received that could be a bill payment's other side. */
export interface CardCredit {
  transactionId: string;
  cardId: string;
  cardName: string;
  occurredAt: string;
  amountMinor: number;
  discountMinor: number;
}

/** A card bill that has been read from a statement and not yet paid. */
export interface UpcomingBill {
  statementId: string;
  accountId: string;
  cardName: string;
  totalDueMinor: number;
  minimumDueMinor: number | null;
  statementDate: string | null;
  dueDate: string | null;
  /** Negative once the due date has gone past. */
  daysUntilDue: number | null;
  paidMinor: number;
  isPaid: boolean;
}

/** Everything the landing screen needs, in one request. */
export interface DashboardData {
  today: string;
  pace: BudgetPace;
  /// The monthly budget. Optional because a page can outlive the server
  /// build that added it.
  budget?: MonthlyBudgetStatus;
  /// What renews, for its line beside the budget. Optional, like budget.
  subscriptions?: SubscriptionTotals;
  /// Every card and bank account as a face, for the wallet. Optional, like budget.
  wallet?: { cards: CardFace[]; banks: BankFace[] };
  cards: CardStatus[];
  picks: CardPicks;
  needsCategory: { yesterday: number; month: number };
  emis: { count: number; monthlyMinor: number; remainingMinor: number; plans: EmiPlan[] };
  loans: { count: number; monthlyMinor: number; remainingMinor: number; totals?: LoanTabTotals; loans: Loan[] };
  owed: { balanceMinor: number };
  expiringPerks: Perk[];
  statements: {
    stuckCount: number;
    stuck: { id: string; status: string; problem: string | null; subject: string | null }[];
  };
  monthSoFar: MonthSoFar;
  bills: UpcomingBill[];
  /// Optional, like budget: a cached page can outlive the server build.
  money?: MoneyOnHand;
  earmarks?: EarmarkSummary;
  planWarnings?: PlanRule[];
  pocketMoney?: (PocketMoneyStatus & { accountId: string; name: string })[];
  /// What went on each family member this month. Null with no family added.
  family?: FamilySpend | null;
}

/**
 * A credit card as its face on the dashboard shows it.
 *
 * Only ever the last four digits: the full number, expiry and name on the
 * card come from the vault, one PIN at a time, and are never part of this.
 */
export interface CardFace {
  accountId: string;
  name: string;
  bankName: string;
  issuer: string | null;
  network: CardNetwork | null;
  last4: string | null;
  color: string | null;
  statementDay: number | null;
  dueDay: number | null;
  /** Whether statementDay was read off the newest statement rather than set. */
  statementDayInferred: boolean;
  /** No statement day, no cycle: the figures that need one are null. */
  cycleKnown: boolean;
  creditLimitMinor: number | null;
  /** What is left to pay of the last bill. */
  billedUnpaidMinor: number | null;
  /** Charged since the last statement, net of refunds. */
  unbilledMinor: number | null;
  /** The two together: what the card owes now. */
  outstandingMinor: number | null;
  outstandingIsEstimate: boolean;
  /** The outstanding; the whole group's on a shared limit. */
  usedMinor: number | null;
  availableMinor: number | null;
  sharesLimitWith: string[];
  cycleStart: string | null;
  cycleEnd: string | null;
  /** When the cycle now running will be billed. */
  statementOn: string | null;
  /** The last bill: the statement, or an estimate from the cycle just closed. */
  lastStatement: {
    amountMinor: number;
    minimumDueMinor: number | null;
    statementOn: string | null;
    dueOn: string | null;
    paidMinor: number;
    owedMinor: number | null;
    isPaid: boolean | null;
    isEstimate: boolean;
    fromStatement: boolean;
  } | null;
  billIsPaid: boolean | null;
  /** The unpaid bill's due date, else the one the running cycle falls due on. */
  nextDueOn: string | null;
  daysToDue: number | null;
  /** Credit used against the limit: close from 70%, over from 90%. */
  state: CardState;
  hasCardDetails: boolean;
}

/** A bank account or cash, as its tile on the dashboard shows it. */
export interface BankFace {
  accountId: string;
  name: string;
  bankName: string;
  accountType: "BANK" | "CASH";
  last4: string | null;
  color: string | null;
  /** Null until a starting balance is set. */
  balanceMinor: number | null;
  /** The emergency fund: shown last, its balance behind a tap. */
  isSavings: boolean;
  pocket: PocketMoneyStatus | null;
  debitCards: { accountId: string; last4: string | null; network: CardNetwork | null; hasCardDetails: boolean }[];
  hasCardDetails: boolean;
}

/** Bank and cash balances. onHandMinor leaves the savings account out. */
export interface MoneyOnHand {
  accounts: {
    id: string;
    name: string;
    last4: string | null;
    accountType: "BANK" | "CASH";
    isSavings: boolean;
    /** Null until a starting balance is set. */
    balanceMinor: number | null;
  }[];
  onHandMinor: number;
  inBankMinor: number;
  cashMinor: number | null;
  savingsMinor: number | null;
  untracked: number;
}

/** Money received for a purchase still to come, not yet spent. */
export interface EarmarkSummary {
  count: number;
  totalMinor: number;
  items: {
    id: string;
    merchant: string | null;
    note: string | null;
    occurredAt: string;
    amountMinor: number;
    spentMinor: number;
    leftMinor: number;
  }[];
}

/** One rule of the AI savings plan, with how this month is going on it. */
export interface PlanRule {
  text: string;
  category: string | null;
  monthlyCapMinor: number | null;
  spentMinor?: number;
  expectedSoFarMinor?: number;
  state: "ok" | "watch" | "over";
}

export interface SavingsPlan {
  summary: string;
  monthlyTargetMinor: number | null;
  model: string;
  updatedAt: string;
  month: { from: string; to: string };
  rules: PlanRule[];
  warnings: PlanRule[];
}

export interface AiInsight {
  day: string;
  text: string;
  model: string;
  updatedAt: string;
}

export interface DailySpend {
  day: string;
  spendMinor: number;
  incomeMinor: number;
}

export interface WeekdaySpend {
  day: string;
  amountMinor: number;
  count: number;
  averageMinor: number;
}

export interface AccountSpend {
  accountId: string;
  name: string;
  accountType: string;
  amountMinor: number;
  count: number;
}

/** An account's billing cycles, newest first. */
export interface AccountCycles {
  /** True for a card with a statement day; otherwise the user's months. */
  byStatement: boolean;
  /** False for a credit card with no billing date: no cycles at all, never pay months in their place. */
  cycleKnown?: boolean;
  cycles: { from: string; to: string; current: boolean; spentMinor: number; count: number }[];
}

/** The group a transaction is in, read off the new fields or, from an older server, the old ones. */
export function groupOf(transaction: Transaction): { id: string; name: string } | null {
  return transaction.group ?? transaction.trip ?? null;
}

export function groupIdOf(transaction: Transaction | null | undefined): string | null {
  if (!transaction) return null;
  return transaction.groupId ?? transaction.tripId ?? groupOf(transaction)?.id ?? null;
}

export function groupShareOf(transaction: Transaction | null | undefined): string[] | null {
  if (!transaction) return null;
  return transaction.groupShareWith ?? transaction.tripShareWith ?? null;
}

/** Someone in the user's family that payments can be marked as for. */
export interface FamilyMember {
  id: string;
  name: string;
  /** "Mother", "Brother", or anything typed. */
  relation: string;
  phone: string | null;
  /** The contact they were added from, if any. */
  contactId: string | null;
}

/** One thing a payment was for: "Rice", "5 kg", ₹450. Quantity and price are optional. */
export interface TransactionItem {
  name: string;
  /** Free text: "2", "5 kg", "1 dozen". */
  quantity: string | null;
  /** In paise. */
  amountMinor: number | null;
}

/** A bill or invoice attached to a payment. The file itself needs the session to fetch. */
export interface TransactionReceipt {
  id: string;
  fileName: string;
  mimeType: string;
  /** Bytes. */
  size: number;
  uploadedAt: string;
}

/** POST /transactions/:id/receipts/:receiptId/read: what a bill says. Nothing is saved. */
export interface ReceiptReading {
  items: TransactionItem[];
  totalMinor: number | null;
  merchant: string | null;
  /** YYYY-MM-DD. */
  date: string | null;
  /** Taken off the items' prices, and added on top of them, as the bill says. */
  discountMinor?: number | null;
  chargesMinor?: number | null;
  paymentMinor: number;
  model: string;
}

/** How much of one payment was for one family member. */
export interface FamilyShare {
  memberId: string;
  amountMinor: number;
}

/** A family member, with what was spent on them in a month. */
export interface FamilyMemberSpend extends FamilyMember {
  amountMinor: number;
  /** Payments that were (partly) for them. */
  count: number;
}

/** GET /family-members: everyone, with the month's spending on each. */
export interface FamilySpend {
  /** The user's month: key YYYY-MM; from and to YYYY-MM-DD, to inclusive. */
  month: { key: string; from: string; to: string };
  totalMinor: number;
  members: FamilyMemberSpend[];
}

/** What a payment most likely is, from the last one like it. Offered, never applied. */
export interface RepeatSuggestion {
  because: "upi" | "fixed_cost" | "payee" | "metal_sip" | "amount" | null;
  fromTransactionId: string | null;
  merchant: string | null;
  categoryId: string | null;
  forFamily: FamilyShare[];
  /** The gold or silver it bought; marked from the app. */
  metalBuys?: { holdingId: string; amountMinor: number }[];
}
