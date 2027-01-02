import { Model, Schema, Types, model } from "mongoose";
import {
  ACCOUNT_TYPES,
  BALANCE_CHECKPOINT_SOURCES,
  CATEGORY_DIRECTIONS,
  COMMITMENT_KINDS,
  COUNTED_REASONS,
  EMI_INSTALMENT_STATUSES,
  EMI_PLAN_ORIGINS,
  EMI_PLAN_STATUSES,
  EMI_ROLES,
  LOAN_INSTALMENT_STATUSES,
  LOAN_STATUSES,
  MISSING_CREDIT_ANSWERS,
  MISSING_CREDIT_STATUSES,
  PERK_KINDS,
  BENEFIT_KINDS,
  BENEFIT_PERIODS,
  BenefitKind,
  BenefitPeriod,
  RULE_MATCH_TYPES,
  STATEMENT_KINDS,
  STATEMENT_LINE_KINDS,
  STATEMENT_LINE_RESOLUTIONS,
  STATEMENT_STATUSES,
  STORED_FUND_TXN_KINDS,
  TRANSACTION_SOURCES,
  TRANSACTION_TYPES,
  AccountType,
  BalanceCheckpointSource,
  CategoryDirection,
  CommitmentKind,
  CountedReason,
  EmiInstalmentStatus,
  EmiPlanOrigin,
  EmiPlanStatus,
  EmiRole,
  LoanInstalmentStatus,
  LoanStatus,
  MissingCreditResolution,
  MissingCreditStatus,
  PerkKind,
  RuleMatchType,
  StatementKind,
  StatementLineKind,
  StatementLineResolution,
  StatementStatus,
  StoredFundTxnKind,
  TransactionSource,
  TransactionType,
} from "../types";
import { resolveCountedAmount } from "./counted";
import { LendingFields, LendingInput, contactForMerchant, isPlain, lendingFields, lendingKindOf } from "./lent";
import { istMonthKey } from "../time";
import type { ReferenceKind } from "../parsing/reference";

const REFERENCE_KINDS: ReferenceKind[] = ["RRN", "UTR", "REF", "TXN", "AUTH"];

// Responses are serialized with `id` (a string) rather than Mongo's `_id`,
// which is the shape the web and mobile clients already consume. Virtuals
// are included so relation fields populated below come through too.
const serialization = {
  toJSON: {
    virtuals: true,
    versionKey: false,
    transform: (_doc: unknown, ret: Record<string, unknown>) => {
      delete ret._id;
      return ret;
    },
  },
  toObject: { virtuals: true },
};

/** The voices notifications can speak in; "mix" changes by the day. */
export const NOTE_VOICES = ["mix", "cheeky", "hinglish", "coach"] as const;
export type NoteVoice = (typeof NOTE_VOICES)[number];

export interface UserDoc {
  _id: Types.ObjectId;
  email: string;
  name?: string | null;
  /// From the days owners signed in with Google. Nothing sets it any more;
  /// kept so the accounts it identified stay as they were.
  googleId?: string | null;
  /// Who this is at the shared identity server: the ID token's `sub`. Set
  /// at the first sign-in through it, after which it - not the email,
  /// which can change there - is what finds the account.
  oidcSub?: string | null;
  /// The last ID token the web app was given, so signing out can tell the
  /// identity server whose session to end. Never leaves the server.
  oidcIdToken?: string | null;
  /// What lands each month, and when. Together these define the period the
  /// spending pace is measured over: salary day to salary day, because the
  /// money arrives and then gets spent.
  salaryAmountMinor?: number | null;
  salaryDay?: number | null;
  /// What you allowed yourself to spend in a day, before the monthly
  /// budget replaced it.
  ///
  /// No longer set by anything. Kept, with its history, because the months
  /// scored under it keep the result they had: the savings bucket opens
  /// with the last of them (see budget.bucket.ts), and a figure that was
  /// already on screen is not rewritten by a change of rules. It is also
  /// where a first monthly budget's suggested amount comes from.
  dailyBudgetMinor?: number | null;
  /// Every daily budget there has been, and the IST day it took effect.
  /// Oldest first.
  dailyBudgetHistory?: DailyBudgetChange[];
  /// Every monthly budget there has been, and the salary month it took
  /// effect from. A month is measured against the entry in force for it,
  /// so a change made today applies to this month onwards and leaves the
  /// months already over exactly as they were. Oldest first; empty means
  /// none has ever been set.
  monthlyBudgetHistory?: MonthlyBudgetChange[];
  /// The first month SpendLog will import anything for, as YYYY-MM.
  ///
  /// Somebody who joins on the 13th of September does not want August's
  /// mail read: a half-remembered month they never meant to track would
  /// arrive uncategorised and count against every total. So the ledger
  /// starts on the 1st of the month they joined, and moves back only when
  /// they ask for it.
  ///
  /// It governs *importing*, not the ledger itself. A payment entered by
  /// hand with an old date is somebody saying what happened, and is kept.
  /// Null on an account that predates the field, which reads as the month
  /// that account was created.
  ledgerFrom?: string | null;
  /// A fresh start partway through a month: nothing dated before this
  /// instant is imported, even inside the ledgerFrom month. Set when the
  /// account's history was cleared from a given day, so the messages still
  /// on the phone and in Gmail don't bring it all back.
  ledgerFromAt?: Date | null;
  /// The PIN that unlocks stored card details, as a scrypt hash and its
  /// salt. One PIN covers every card: it guards a screen, not a card, and
  /// nobody wants four of them.
  ///
  /// A PIN is four to six digits, which is a million guesses at worst - so
  /// what actually protects it is the counter beside it rather than the
  /// hash. Never leaves the server in any form; see the toJSON transform.
  vaultPin?: VaultPin | null;
  /// The user's own Gemini API key, encrypted with the same key statement
  /// passwords are. Their key, their quota: SpendLog never pays for or
  /// sees the questions except to forward them. Never leaves the server.
  geminiApiKeyEnc?: string | null;
  /// Last four characters, so settings can say which key is saved.
  geminiApiKeyHint?: string | null;
  /// OWNER is everyone who signed up; KID is a login an owner made for a
  /// child to see their own pocket money. A kid owns no data: everything
  /// they see and change belongs to parentId, and only the pocket-money
  /// accounts in kidAccountIds. Missing means OWNER.
  role?: "OWNER" | "KID";
  parentId?: Types.ObjectId | null;
  /// The voice notifications speak in, as picked on the phone. Null until
  /// one is picked, which reads as the plain wording.
  noteVoice?: NoteVoice | null;
  kidAccountIds?: Types.ObjectId[];
  /// A kid's password, as an scrypt hash and its salt. Owners sign in
  /// through the identity server and have none. Never leaves the server.
  passwordHash?: string | null;
  passwordSalt?: string | null;
  /// Bumped when the password is reset, which ends every session signed
  /// in with the old one.
  tokenVersion?: number;
  /// Wrong passwords in a row, and when sign-in is allowed again.
  failedLogins?: number;
  loginLockedUntil?: Date | null;
  /// This login's phones. An owner's are also woken to read new SMS when a
  /// kid asks for fresh transactions; a kid's only ever get notifications.
  fcmTokens?: { token: string; updatedAt: Date }[];
  /// The last "put it back into savings" said: the day, and how much was
  /// missing. Null when nothing is. See games/savingsGames.pot.ts.
  putBackSaid?: { day: string; minor: number } | null;
  /// When a kid last woke the owner's phone, so it is not more than once
  /// in ten minutes.
  lastSmsPingAt?: Date | null;
  /// Which Gemini model answers. Null means the app's default.
  geminiModel?: string | null;
  /// Whether the day's gold and silver rates are pushed to this user's
  /// phone once IBJA publishes them. Off until they turn it on.
  metalRatesPush?: boolean;
  /// An evening note when a shop reaches four payments in a week. On
  /// unless switched off.
  spendPings?: boolean;
  /// Whether the deals feed may look for offers online, once a day, with
  /// this user's own Gemini key. On unless switched off; it does nothing
  /// without a key.
  findDeals?: boolean;
  /// When that last ran for this user, and why it found nothing if it
  /// could not look - said on the Deals screen, not hidden.
  dealsFoundAt?: Date | null;
  dealsProblem?: string | null;
  /// One-off repairs to this user's data, by name, and the version of
  /// each that has run. Checked at start-up so each runs once per user,
  /// and again only when its version is raised.
  backfills?: Map<string, number>;
  /// Merchants the user said are not subscriptions, as merchant keys, so
  /// "Netflix ₹649 every month - track it?" is not asked again.
  dismissedSubscriptionKeys?: string[];
  createdAt: Date;
  updatedAt: Date;
}

export interface DailyBudgetChange {
  /// YYYY-MM-DD in IST. "0000-01-01" for the amount before any change.
  from: string;
  amountMinor: number;
}

const dailyBudgetChangeSchema = new Schema<DailyBudgetChange>(
  {
    from: { type: String, required: true },
    amountMinor: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

/// What part of a monthly budget one category is allowed.
export interface CategoryLimit {
  categoryId: Types.ObjectId;
  amountMinor: number;
}

export interface MonthlyBudgetChange {
  /// The user month (budget.months.ts) it applies from, as YYYY-MM.
  fromMonthKey: string;
  /// Everything the month may cost - fixed costs and day-to-day alike.
  amountMinor: number;
  /// Parts of the amount set aside for particular categories. Never more
  /// than the amount between them; what they leave over covers every
  /// category without a limit of its own.
  categoryLimits: CategoryLimit[];
}

const categoryLimitSchema = new Schema<CategoryLimit>(
  {
    categoryId: { type: Schema.Types.ObjectId, ref: "Category", required: true },
    amountMinor: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const monthlyBudgetChangeSchema = new Schema<MonthlyBudgetChange>(
  {
    fromMonthKey: { type: String, required: true },
    amountMinor: { type: Number, required: true, min: 0 },
    categoryLimits: { type: [categoryLimitSchema], default: [] },
  },
  { _id: false }
);

export interface PocketMoney {
  /// Whose it is, for "Pocket money · Rahul".
  holder: string;
  limitMinor: number;
  /// Day of the month it is topped back up to the limit.
  renewDay: number;
  /// Payments from here on are the holder's. Missing (set before this was
  /// kept) means all of the account's.
  since?: Date | null;
}

const pocketMoneySchema = new Schema<PocketMoney>(
  {
    holder: { type: String, required: true, trim: true, maxlength: 40 },
    limitMinor: { type: Number, required: true, min: 0 },
    renewDay: { type: Number, required: true, min: 1, max: 31 },
    since: { type: Date, default: null },
  },
  { _id: false }
);

export interface VaultPin {
  hash: string;
  salt: string;
  /// Consecutive wrong answers. Reset by a right one.
  failedAttempts: number;
  /// While this is in the future, no PIN is accepted at all.
  lockedUntil?: Date | null;
}

const vaultPinSchema = new Schema<VaultPin>(
  {
    hash: { type: String, required: true },
    salt: { type: String, required: true },
    failedAttempts: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },
  },
  { _id: false }
);

const userSchema = new Schema<UserDoc>(
  {
    email: { type: String, required: true, unique: true },
    name: { type: String, default: null },
    googleId: { type: String, default: null },
    oidcSub: { type: String, default: null },
    oidcIdToken: { type: String, default: null },
    salaryAmountMinor: { type: Number, default: null, min: 0 },
    salaryDay: { type: Number, default: null, min: 1, max: 31 },
    dailyBudgetMinor: { type: Number, default: null, min: 0 },
    dailyBudgetHistory: { type: [dailyBudgetChangeSchema], default: [] },
    monthlyBudgetHistory: { type: [monthlyBudgetChangeSchema], default: [] },
    ledgerFrom: { type: String, default: null },
    ledgerFromAt: { type: Date, default: null },
    vaultPin: { type: vaultPinSchema, default: null },
    geminiApiKeyEnc: { type: String, default: null },
    geminiApiKeyHint: { type: String, default: null },
    geminiModel: { type: String, default: null },
    metalRatesPush: { type: Boolean, default: false },
    spendPings: { type: Boolean, default: true },
    findDeals: { type: Boolean, default: true },
    dealsFoundAt: { type: Date, default: null },
    dealsProblem: { type: String, default: null },
    role: { type: String, enum: ["OWNER", "KID"], default: "OWNER" },
    noteVoice: { type: String, enum: [...NOTE_VOICES, null], default: null },
    parentId: { type: Schema.Types.ObjectId, ref: "User", default: null, index: true },
    kidAccountIds: { type: [Schema.Types.ObjectId], default: [] },
    passwordHash: { type: String, default: null },
    passwordSalt: { type: String, default: null },
    tokenVersion: { type: Number, default: 0 },
    failedLogins: { type: Number, default: 0 },
    loginLockedUntil: { type: Date, default: null },
    fcmTokens: {
      type: [new Schema({ token: { type: String, required: true }, updatedAt: { type: Date, required: true } }, { _id: false })],
      default: [],
    },
    putBackSaid: { type: new Schema({ day: String, minor: Number }, { _id: false }), default: null },
    lastSmsPingAt: { type: Date, default: null },
    backfills: { type: Map, of: Number, default: undefined },
    dismissedSubscriptionKeys: { type: [String], default: [] },
  },
  {
    timestamps: true,
    ...serialization,
    toJSON: {
      ...serialization.toJSON,
      // The PIN hash is not a thing any client needs, in any shape. Taken
      // out here rather than remembered at each of the several places a
      // user is serialised, because remembering is what eventually fails.
      transform: (doc: unknown, ret: Record<string, unknown>) => {
        serialization.toJSON.transform(doc, ret);
        ret.hasVaultPin = Boolean(ret.vaultPin);
        delete ret.vaultPin;
        ret.hasGeminiKey = Boolean(ret.geminiApiKeyEnc);
        delete ret.geminiApiKeyEnc;
        // A kid's password and an owner's device tokens are nobody's
        // business but the server's.
        delete ret.passwordHash;
        delete ret.passwordSalt;
        delete ret.fcmTokens;
        delete ret.failedLogins;
        delete ret.loginLockedUntil;
        delete ret.tokenVersion;
        delete ret.backfills;
        delete ret.oidcIdToken;
        return ret;
      },
    },
  }
);

// Unique only among users that actually have a Google id. A `sparse` index
// would not work here: sparse skips documents where the field is absent,
// but `default: null` means it is present-and-null, so every account
// without a Google id would collide on null.
userSchema.index(
  { googleId: 1 },
  { unique: true, partialFilterExpression: { googleId: { $type: "string" } } }
);
// The same, for the identity server's subject: one account per person
// there, and any number of accounts (kids, older owners) with none.
userSchema.index(
  { oidcSub: 1 },
  { unique: true, partialFilterExpression: { oidcSub: { $type: "string" } } }
);

export const User = model<UserDoc>("User", userSchema);

/** How a bank names itself in one message format. */
export interface AccountAlias {
  bankName: string;
  last4?: string | null;
  accountType: AccountType;
}

export interface AccountDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  bankName: string;
  last4?: string | null;
  accountType: AccountType;
  nickname?: string | null;
  /// Other {bankName, last4, accountType} tuples that mean this same real
  /// account. One bank writes "HDFC" in an SMS and "HDFC Bank" in an email,
  /// which would otherwise be two accounts; merging moves the loser's
  /// tuple in here so the next message resolves to the survivor instead of
  /// recreating it.
  aliases: AccountAlias[];
  issuer?: string | null;
  cardNetwork?: string | null;
  /// The card as the bank sells it - "HDFC Regalia Gold" - when it has been
  /// said. A nickname is whatever the user calls it; this is what offers
  /// and benefits are published under.
  cardProduct?: string | null;
  /// For a debit card, the bank account it draws on.
  ///
  /// A debit card is a way of reaching an account rather than a pot of its
  /// own, so its spending belongs to that account — which is where the
  /// bank's own statement will show it, and where it has to be counted if
  /// it is to be counted once. A debit card may also stand alone, for one
  /// whose account SpendLog has never seen; then it is its own pot, the
  /// way cash is.
  linkedAccountId?: Types.ObjectId | null;
  /// For a credit card whose limit is one pot shared with another card.
  ///
  /// Two cards from the same bank often draw on a single limit: spend on
  /// either and the other has less. Points at the card that holds the
  /// limit; creditLimitMinor on this one is then ignored. Each card keeps
  /// its own cycle and its own statement - only the bank's ceiling is
  /// shared.
  sharesLimitWith?: Types.ObjectId | null;
  creditLimitMinor?: number | null;
  /// What the card had left of its limit at a known moment, typed in off
  /// the bank's app - the card's answer to a bank account's starting
  /// balance. Everything charged and paid on the card after it is taken
  /// away and added back to say what is left now, which holds even for
  /// purchases SpendLog never saw before that moment. A newer "Avl Lmt" in
  /// one of the bank's own messages takes over from it. On a card that
  /// shares its limit this is kept on the holder, since the bank's figure
  /// is the pot's.
  availableLimitMinor?: number | null;
  availableLimitAt?: Date | null;
  /// Day of month the card statement is generated, and the day it is due.
  /// Each card bills on its own day, and every card figure - what was
  /// spent since the last bill, what is owed, what is left of the limit -
  /// is measured from it. Learned from statements as they arrive.
  statementDay?: number | null;
  dueDay?: number | null;
  /// The password that opens this card's statement PDFs, encrypted. Stored
  /// rather than asked for each month, so a statement can be read the
  /// moment it arrives. Never leaves the server.
  statementPassword?: string | null;
  /// What the account held at a known moment, typed in off the bank's app
  /// or a statement. Everything that moves through the account after it is
  /// added and taken away to say what it should hold now - and a gap
  /// between that and the bank's figure is a transaction SpendLog never
  /// saw. Signed, so an overdrawn account can be said as it is.
  openingBalanceMinor?: number | null;
  openingBalanceAt?: Date | null;
  /// The emergency fund. Its balance is kept, but left out of the money
  /// on hand the dashboard adds up - it is not for spending.
  isSavings?: boolean;
  /// Pocket money for someone who spends from this account - a child with
  /// no UPI of their own - topped back up to a monthly limit on a set day.
  /// Everything on it is theirs to spend: still the user's money, so it
  /// counts in the month and against the monthly budget.
  pocketMoney?: PocketMoney | null;
  /// This bank texts when money leaves and not when it arrives. Said by
  /// the user, never guessed - though the overview suggests it when the
  /// messages look that way. A gap on such an account is read as money in
  /// first, and its statement is asked for once a month.
  noCreditAlerts?: boolean;
  /// Every starting balance a fresh start replaced, newest last, so the
  /// last one can be put back. Kept short: an undo, not an audit trail.
  openingHistory: OpeningHistoryEntry[];
  /// The months (YYYY-MM) whose "upload the statement" to-do was waved
  /// away for this account.
  statementDueDismissed: string[];
  isActive: boolean;
  color?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * A starting balance a fresh start replaced, and what that fresh start
 * cleared away with it - so undoing it puts all of it back, not only the
 * figure.
 */
export interface OpeningHistoryEntry {
  /// Null when the account had no starting balance before.
  minor: number | null;
  at: Date | null;
  replacedAt: Date;
  dismissedMissingCreditIds: Types.ObjectId[];
  seenAlertIds: Types.ObjectId[];
}

const openingHistorySchema = new Schema<OpeningHistoryEntry>(
  {
    minor: { type: Number, default: null },
    at: { type: Date, default: null },
    replacedAt: { type: Date, required: true },
    dismissedMissingCreditIds: { type: [Schema.Types.ObjectId], default: [] },
    seenAlertIds: { type: [Schema.Types.ObjectId], default: [] },
  },
  { _id: false }
);

const accountAliasSchema = new Schema<AccountAlias>(
  {
    bankName: { type: String, required: true },
    last4: { type: String, default: null },
    accountType: { type: String, enum: ACCOUNT_TYPES, required: true },
  },
  { _id: false }
);

const accountSchema = new Schema<AccountDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    bankName: { type: String, required: true },
    last4: { type: String, default: null },
    accountType: { type: String, enum: ACCOUNT_TYPES, required: true },
    nickname: { type: String, default: null },
    aliases: { type: [accountAliasSchema], default: [] },
    issuer: { type: String, default: null },
    cardNetwork: { type: String, default: null },
    cardProduct: { type: String, default: null, trim: true },
    linkedAccountId: { type: Schema.Types.ObjectId, ref: "Account", default: null },
    sharesLimitWith: { type: Schema.Types.ObjectId, ref: "Account", default: null },
    creditLimitMinor: { type: Number, default: null },
    availableLimitMinor: { type: Number, default: null },
    availableLimitAt: { type: Date, default: null },
    statementDay: { type: Number, default: null, min: 1, max: 31 },
    dueDay: { type: Number, default: null, min: 1, max: 31 },
    // AES-256-GCM ciphertext, never the password itself, and never
    // returned by the API. See modules/statements/statements.crypto.ts.
    statementPassword: { type: String, default: null },
    openingBalanceMinor: { type: Number, default: null },
    openingBalanceAt: { type: Date, default: null },
    isSavings: { type: Boolean, default: false },
    pocketMoney: { type: pocketMoneySchema, default: null },
    noCreditAlerts: { type: Boolean, default: false },
    openingHistory: { type: [openingHistorySchema], default: [] },
    statementDueDismissed: { type: [String], default: [] },
    isActive: { type: Boolean, default: true },
    color: { type: String, default: null },
  },
  {
    timestamps: true,
    ...serialization,
    toJSON: {
      ...serialization.toJSON,
      transform: (doc: unknown, ret: Record<string, unknown>) => {
        serialization.toJSON.transform(doc, ret);
        // The ciphertext must not leave the server, even encrypted. What a
        // client needs is whether a password is set, never the value.
        ret.hasStatementPassword = Boolean(ret.statementPassword);
        delete ret.statementPassword;
        return ret;
      },
    },
  }
);

// One row per real-world account, so repeated messages resolve to the same
// Account and self-transfer detection can tell two accounts apart.
accountSchema.index({ userId: 1, bankName: 1, last4: 1, accountType: 1 }, { unique: true });

// Resolving an incoming message checks the aliases as well as the primary
// tuple, so that lookup needs an index of its own.
accountSchema.index({ userId: 1, "aliases.bankName": 1, "aliases.last4": 1, "aliases.accountType": 1 });

export const Account = model<AccountDoc>("Account", accountSchema);

export interface CategoryDoc {
  _id: Types.ObjectId;
  // null = system default category, shared by all users
  userId?: Types.ObjectId | null;
  name: string;
  icon?: string | null;
  color?: string | null;
  /// Which way money has to be moving for this to make sense. BOTH is
  /// the default, so a category someone adds themselves is never
  /// quietly hidden from the picker they added it for.
  direction: CategoryDirection;
  isSystem: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const categorySchema = new Schema<CategoryDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", default: null, index: true },
    name: { type: String, required: true },
    icon: { type: String, default: null },
    color: { type: String, default: null },
    direction: { type: String, enum: CATEGORY_DIRECTIONS, default: "BOTH" },
    isSystem: { type: Boolean, default: false },
  },
  { timestamps: true, ...serialization }
);

export const Category = model<CategoryDoc>("Category", categorySchema);

export interface CategoryRuleDoc {
  _id: Types.ObjectId;
  // null = system default rule, shared by all users
  userId?: Types.ObjectId | null;
  categoryId: Types.ObjectId;
  matchType: RuleMatchType;
  pattern: string; // stored lowercase
  priority: number;
  createdAt: Date;
  updatedAt: Date;
}

const categoryRuleSchema = new Schema<CategoryRuleDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", default: null, index: true },
    categoryId: { type: Schema.Types.ObjectId, ref: "Category", required: true },
    matchType: { type: String, enum: RULE_MATCH_TYPES, required: true },
    pattern: { type: String, required: true },
    priority: { type: Number, default: 0 },
  },
  { timestamps: true, ...serialization }
);

export const CategoryRule = model<CategoryRuleDoc>("CategoryRule", categoryRuleSchema);

/**
 * One message that reported this transaction. The same payment usually
 * arrives twice — an SMS, then a bank email a few minutes later — and both
 * are kept so the row can say what it was seen by, and so an over-eager
 * merge can be taken apart again.
 */
export interface TransactionSourceEntry {
  source: TransactionSource;
  sourceRef?: string | null;
  rawText?: string | null;
  receivedAt: Date;
  /// The bank's reference this message quoted, and in which numbering
  /// scheme (see parsing/reference.ts). What keeps two same-amount
  /// payments minutes apart from being taken for one.
  reference?: string | null;
  referenceKind?: ReferenceKind | null;
}

/**
 * A bill where only part of the money was really the user's.
 *
 * There is no "who owes what" ledger here on purpose: for most rows "my
 * share was 400" is the whole story, and Splitwise already tracks the rest
 * far better than a second half-hearted copy would.
 */
export interface TransactionSplit {
  myShareMinor: number;
  /** Free text, e.g. "Goa trip", for recognising a run of them later. */
  groupLabel?: string | null;
}

export interface TransactionDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  accountId?: Types.ObjectId | null;
  categoryId?: Types.ObjectId | null;
  amountMinor: number; // always positive; sign is derived from `type`
  currency: string;
  type: TransactionType;
  merchant?: string | null;
  note?: string | null;
  rawText?: string | null; // original SMS body / email snippet
  source: TransactionSource;
  sourceRef?: string | null; // provider message id, for dedup + audit trail
  /// The bank's own reference for the payment (UPI RRN, UTR, Ref No), from
  /// the first message that quoted one, and its numbering scheme. Two rows
  /// with different references of one kind are two payments, however alike.
  reference?: string | null;
  referenceKind?: ReferenceKind | null;
  dedupeKey?: string | null;
  /// The group this was spent in, if any (was `tripId`, still readable and
  /// writable under that name). A label in itself: a meal on holiday is
  /// still a meal. On a payment the user made, only their own share of it
  /// counts, through the split the group writes (groupSplit): everyone
  /// else's is owed back - a contact's through People, a SpendLog user's
  /// through the group's settlement - and never the user's spending.
  groupId?: Types.ObjectId | null;
  /// Who a group expense was for, as member ids - SpendLog users' and
  /// contacts' alike, since both are ObjectIds and never collide. null
  /// means everyone in the group, equally, which is the usual answer; a
  /// list narrows it, and a list of just the payer is how a souvenir stays
  /// out of everyone else's arithmetic. (Was `tripShareWith`.)
  groupShareWith?: Types.ObjectId[] | null;
  /// Each member's part, when it was not split equally: typed by hand, and
  /// adding up to the payment when saved. groupShareWith then names the
  /// same members. See sharesOf in groups.settlement.ts.
  groupShareAmounts?: { memberId: Types.ObjectId; amountMinor: number }[] | null;
  /// The old names of the two above, as Mongoose aliases of them: the same
  /// values, readable and writable either way.
  tripId?: Types.ObjectId | null;
  tripShareWith?: Types.ObjectId[] | null;
  /// Who paid, when it was not the row's owner: a contact of theirs
  /// ("Rahul paid 2,000 for dinner"). Null on every ordinary row. `userId`
  /// is there for the shape's sake and only ever names the owner.
  paidBy?: { contactId?: Types.ObjectId | null; userId?: Types.ObjectId | null } | null;
  /// Money that never went through any of the user's accounts: a group
  /// payment somebody else made. Moves no balance, no passbook, no cash -
  /// accountId stays null and, unlike a payment of unknown account, nobody
  /// is waiting to say which account it was. Only the user's own share
  /// counts as spending (split.myShareMinor), and that share is owed to
  /// whoever paid (people).
  offLedger?: boolean;
  /// The split and people on this row were written by its group - the
  /// contact members' shares of it - rather than typed in. The group keeps
  /// them right as members, amounts and shares change; an edit that types
  /// a different split takes them over.
  groupSplit?: boolean;
  /// Set on a row that stands for the user's share of a group payment
  /// another SpendLog user made: the id of that payment, in the payer's
  /// ledger. Written and kept in step by the group (groups.mirrors.ts),
  /// never by hand - the amount, date and group follow the payer's row,
  /// and only the category is the user's to change. Off the ledger like a
  /// payment a contact made, and counted the same way: the share.
  mirrorOf?: Types.ObjectId | null;
  /// Who paid, by name, on a mirror: the payer as they were named when the
  /// row was last kept in step - or their contact, when one of the payer's
  /// contacts paid. Goes out as paidByName.
  mirrorPayerName?: string | null;
  /// The plan this belongs to, once a purchase has been converted to an
  /// EMI: the purchase itself as PARENT, each monthly payment as
  /// INSTALMENT. Only the parent is kept out of the totals.
  emiPlanId?: Types.ObjectId | null;
  emiRole?: EmiRole | null;
  /// The loan this repays, once picked - by hand, or by matching a debit
  /// against a due instalment the way an EMI's own payment is found. A
  /// loan has no purchase to convert, so there is no PARENT to keep out of
  /// the totals: every transaction linked here counts in full, because a
  /// repayment is the actual spending.
  ///
  /// Kept in step with loanSplits, as the first loan in it, for everything
  /// that only asks "is this a loan repayment at all".
  loanId?: Types.ObjectId | null;
  /// Which loans this repays, and how much of it went to each. One payment
  /// often settles several loans at once; a single-loan repayment is one
  /// entry for the whole amount. Adds up to no more than the payment -
  /// anything left over is a part nobody has said the purpose of yet.
  loanSplits: LoanSplit[];
  /// On a credit that gives money back: how much of it belongs to which
  /// earlier purchases. A single credit often settles several cancelled
  /// orders, and only the allocated part stops counting as income.
  refundOf: RefundAllocation[];
  /// On a purchase: how much of it has since come back. Kept in step by
  /// the refund endpoints rather than set by hand.
  refundedMinor: number;
  /// Who else this was for or from, and how much. See PersonShare.
  people: PersonShare[];
  isTransfer: boolean;
  /// On a transfer between the user's own accounts: the other account.
  /// accountId is the one this row moved money on - money out of it on a
  /// debit, into it on a credit - and this is where it went or came from.
  /// Cash is an account like any other, so a withdrawal is bank -> cash.
  transferAccountId?: Types.ObjectId | null;
  /// The other leg, when both sides of a transfer arrived as their own
  /// messages. Set, the other account's balance already has its own row;
  /// unset, this one row moves both balances.
  transferPairId?: Types.ObjectId | null;
  /// A leg SpendLog wrote itself, because one side of a transfer was marked
  /// and the other account's bank never sent a message for its side. True
  /// only while nobody has vouched for it: a real message adopting it, or a
  /// person editing it, turns it into an ordinary row. See
  /// transactions.transfer.ts.
  autoLeg?: boolean;
  /// The transfer it was written for. Kept after it is confirmed, as a
  /// record of where it came from.
  autoLegOf?: Types.ObjectId | null;
  /// Set on a transfer whose written-in leg was deleted by hand. The person
  /// has said that leg was wrong, so it is not written again; the transfer
  /// falls back to moving the other account by itself, as it did before
  /// legs were written. Cleared when the transfer is pointed somewhere new.
  legDeclined?: boolean;
  /// Money in that is already spoken for: sent for something that will be
  /// bought later (a father's 8,000 for next week's purchase). Not income,
  /// and not in the savings bucket; the purchase, once linked to it like a
  /// refund, costs nothing of the user's own. Cleared once it is no longer
  /// waiting, at which point whatever is left counts as income.
  isEarmarked?: boolean;
  /// Spent out of pocket money, by whoever holds it: none of the user's
  /// own spending. Worked out as the row is written. See models/counted.ts.
  isPocketMoney?: boolean;
  /// The kid who added this, or last changed it, on their pocket money -
  /// shown on the owner's ledger as "by Rahul".
  byKidId?: Types.ObjectId | null;
  byKidName?: string | null;
  /// On a credit: money in that is not to go into the savings bucket.
  ///
  /// On a debit it marks a one-off - a laptop, a flight. The monthly
  /// budget counts it like any other spending, because the money still
  /// left; only the old daily rules kept it out, and they now score just
  /// the one month the savings bucket carries over from them.
  isSpecial: boolean;
  /// Whether this credit is the month's pay. Marked by hand and never
  /// guessed: it lands a day either side of the date it is meant to, and a
  /// month with leave taken in it is smaller than the figure in a profile.
  isSalary?: boolean;
  /// The card whose bill this payment settled. Counts as nothing: every
  /// purchase on that card was already counted the day it happened.
  cardPaymentFor?: Types.ObjectId | null;
  /// On a card bill payment: what the card was credited beyond what left
  /// the bank, when whoever took it (CRED) knocked something off. See
  /// modules/cards/cards.discount.ts.
  cardDiscountMinor?: number | null;
  /// The fixed monthly cost this payment went towards. Unlike a card
  /// bill this is real spending and counts in full - the link is about
  /// knowing the commitment has been met, and by how much.
  commitmentId?: Types.ObjectId | null;
  /// The subscription this payment renewed (Netflix for the month), found
  /// by matching or linked by hand. Real spending, counted in full, and a
  /// fixed cost of the month like a commitment's payment.
  subscriptionId?: Types.ObjectId | null;
  /// The user's month this counts against, when that is not the month it
  /// happened in: the key (YYYY-MM) of a month in budget.months terms.
  ///
  /// Salary that lands on the 13th for a month that opens on the 15th
  /// leaves two days of spending out of the money it was really meant to
  /// come from. Saying so moves the figure without moving the payment:
  /// it is still listed, and still charted, on the day it happened.
  /// Null - the normal case - means the month it falls in.
  countInMonth?: string | null;
  /// Set when only part of this bill was the user's own spending. The rest
  /// is money owed back, and countedAmountMinor drops to the share.
  split?: TransactionSplit | null;
  /// Repaying, or being repaid by, someone the user has split bills with.
  /// It moves real money but is not spending or income — the original
  /// split already accounted for it.
  isSettlement: boolean;
  pending: boolean;
  occurredAt: Date;
  /// Every message that reported this transaction, in the order they
  /// arrived. The top-level source/rawText/sourceRef mirror the first.
  sources: TransactionSourceEntry[];
  /// Whole transactions absorbed by a manual merge, kept verbatim so
  /// unmerging restores them exactly rather than reconstructing a guess.
  mergedFrom: Record<string, unknown>[];
  /// How much of amountMinor counts as money actually spent or received,
  /// and why it differs. Maintained by the hooks below, never set by hand.
  countedAmountMinor: number;
  countedReason: CountedReason;
  /// The statement line this row came from, when it came from one. Both
  /// the provenance the UI shows and the guard that keeps a second
  /// reconciliation of the same statement from adding it again.
  statementId?: Types.ObjectId | null;
  statementLineId?: Types.ObjectId | null;
  /// Set when a person edited the transaction by hand, so the UI can say so
  /// and automatic passes can leave their corrections alone.
  editedAt?: Date | null;
  /// Set when a person changed what kind of transaction this is - its
  /// direction, or whether it is a transfer, a card bill or a settlement.
  /// Narrower than editedAt, which a new category also sets: recognising a
  /// card bill should still fix a row whose category was corrected, and
  /// must never undo someone saying "no, that one was real spending".
  kindEditedAt?: Date | null;
  /// What the bank said the account held after this transaction, where the
  /// message said it ("Avl Bal Rs.12,345.67"). The one figure in the ledger
  /// that comes from the bank rather than from adding up messages, and so
  /// the thing the app's own running balance is checked against. Null when
  /// the message had none, which many banks' messages do not.
  statedBalanceMinor?: number | null;
  /// On a credit card: what the issuer said was left of the limit after
  /// this charge ("Avl Limit: INR 44,021.93"). Not a balance.
  statedAvailableLimitMinor?: number | null;
  /// A row that stands for a difference nobody could explain: the bank
  /// showed one figure, the ledger another, and the gap was written in so
  /// the balance is right again. Counts as spending or income like any
  /// other row, on purpose - a missing three thousand rupees should stay
  /// visible in the month, not be hidden to make a number tidy.
  isAdjustment?: boolean;
  /// Still waiting for the user to say what it was. Cleared when they give
  /// it a category or a merchant, or clear it outright.
  needsExplanation?: boolean;
  /// The message named no account SpendLog could place. accountId is null,
  /// but unlike a cash payment typed in by hand it is not cash: it moves no
  /// balance, because which one it moved is the thing nobody knows. Still
  /// spending, so it still counts in the month.
  accountUnknown?: boolean;
  /// When the AI check last read this row. Set whether or not it found
  /// anything, so each row is read once.
  aiCheckedAt?: Date | null;
  /// What the AI check thinks is wrong with this row, waiting for the user
  /// to delete it, fix it or say it is right. See transactions.aiCheck.ts.
  aiFlag?: AiFlag | null;
  /// Said to be right after a flag, so no later check flags it again.
  aiFlagDismissedAt?: Date | null;
  /// The RDs and FDs this payment went into, and how much into each: one
  /// payment can fund several ("₹3,000 to the agent: ₹2,000 into one RD,
  /// ₹1,000 into another"). Still spending, like any fixed cost; it is
  /// also what each deposit's total grows by. See modules/deposits.
  depositParts: DepositPart[];
  /// The savings goals this money was put aside for, and how much for
  /// each: a transfer into savings, or money in, marked against "PS5 by
  /// October". Not spending either way. See modules/goals.
  goalParts: GoalPart[];
  /// On money in from people: how much of it was each person's part of a
  /// shared fixed cost, for which period ("₹4,000 of Chirayu's ₹6,000 is
  /// October's rent"; the rest is other splits). Their balance on People
  /// goes down by the whole amount either way; this is what says whose
  /// rent is in. See budget.commitmentShares.ts.
  towards: TowardsEntry[];
  /// A purchase of gold or silver: which holding, how many grams, and the
  /// rate per gram they were worked out at (that day's, with GST) - or
  /// typed by hand, when a jeweller's making charges meant fewer grams.
  /// Gold or silver this payment bought, for each holding it bought into.
  /// One payment can be split across several (see MetalBuy.amountMinor).
  /// Was a single `metalBuy`; the virtual of that name still reads the
  /// first, for app versions from before.
  metalBuys: MetalBuy[];
  /// Money that went into an investment SpendLog keeps no holding for: an
  /// IPO application, or anything else the user names (PPF, stocks, ...).
  /// Only says what it was for and how much; nothing's total moves.
  investmentTags: InvestmentTag[];
  /// Paid at the counter for somebody, who pays it back: not spending,
  /// and not a loan either, though it is kept the same way (a split with
  /// none of it the user's, the person owing the rest). People shows it
  /// apart from what was lent, and the shop stays the merchant.
  paidFor?: boolean;
  /// For a gift: who it was for. Real spending; this is only who.
  giftForContactId?: Types.ObjectId | null;
  /// The family members a payment was for, and how much of it each. Only
  /// who: none of them owes anything, and it counts as the user's
  /// spending all the same. See modules/familyMembers.
  forFamily: FamilyPart[];
  /// What a payment bought, line by line ("Paid for" in the editor).
  items: TransactionItem[];
  /// Taken off the items' prices on the bill - a voucher, a coupon, a
  /// discount, cashback used - and added on top of them: taxes charged
  /// separately, delivery and platform fees. So a bill's own prices can be
  /// kept and still come to what was paid: items + charges - discount.
  itemsDiscountMinor: number;
  itemsChargesMinor: number;
  /// Bills and invoices kept against it; the files are on disk.
  receipts: TransactionReceipt[];
  /// Only the day is known, not the time: a row a statement added, which
  /// prints dates alone. occurredAt is that day's midnight, and the apps
  /// show the date without a time.
  timeUnknown?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface MetalBuy {
  holdingId: Types.ObjectId;
  grams: number;
  rateMinor: number | null;
  gramsTyped: boolean;
  /// How much of the payment went into this holding. Null is all of it -
  /// which is what every purchase from before splitting means - and then
  /// it follows the payment's amount when that is corrected.
  amountMinor?: number | null;
}

const metalBuySchema = new Schema<MetalBuy>(
  {
    holdingId: { type: Schema.Types.ObjectId, ref: "MetalHolding", required: true },
    grams: { type: Number, required: true, min: 0 },
    rateMinor: { type: Number, default: null },
    gramsTyped: { type: Boolean, default: false },
    amountMinor: { type: Number, default: null, min: 1 },
  },
  { _id: false }
);

export interface TowardsEntry {
  commitmentId: Types.ObjectId;
  contactId: Types.ObjectId;
  /// The commitment period it is for, by its key (its first day).
  periodKey: string;
  amountMinor: number;
}

const towardsEntrySchema = new Schema<TowardsEntry>(
  {
    commitmentId: { type: Schema.Types.ObjectId, ref: "FixedCommitment", required: true },
    contactId: { type: Schema.Types.ObjectId, ref: "Contact", required: true },
    periodKey: { type: String, required: true },
    amountMinor: { type: Number, required: true, min: 1 },
  },
  { _id: false }
);

export const INVESTMENT_TAG_KINDS = ["IPO", "OTHER"] as const;
export type InvestmentTagKind = (typeof INVESTMENT_TAG_KINDS)[number];

export interface InvestmentTag {
  kind: InvestmentTagKind;
  /// The IPO's name as the calendar gives it, or whatever the user calls it.
  name: string;
  amountMinor: number;
}

const investmentTagSchema = new Schema<InvestmentTag>(
  {
    kind: { type: String, enum: INVESTMENT_TAG_KINDS, required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    amountMinor: { type: Number, required: true, min: 1 },
  },
  { _id: false }
);

/**
 * One thing a payment bought: what the editor calls "Paid for". The
 * merchant is who was paid; these are what for - "Rice, 5 kg, ₹450".
 *
 * Only the name is needed. Most of the time a person writes "Breakfast"
 * and nothing else, and a quantity or a price nobody knows is worse left
 * blank than guessed. Named `items` rather than anything with "paid for"
 * in it, because `paidFor` already means money put down at a counter for
 * somebody who pays it back.
 */
export interface TransactionItem {
  name: string;
  /// As written: "2", "5 kg", "1 dozen". Free text, because a unit is
  /// part of what was bought and a number alone would lose it.
  quantity: string | null;
  /// What this line cost, when known, as the bill prints it. Together,
  /// with the bill's charges added and its discount taken off, they never
  /// come to more than the payment; what is left is simply not listed.
  amountMinor: number | null;
}

const transactionItemSchema = new Schema<TransactionItem>(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    quantity: { type: String, default: null, trim: true, maxlength: 40 },
    amountMinor: { type: Number, default: null, min: 0 },
  },
  { _id: false }
);

/**
 * A bill, an invoice or a photo of one, kept against a payment. Only what
 * describes it lives here; the file itself is on disk, encrypted, named by
 * this entry's id (modules/receipts/receipts.files.ts).
 */
export interface TransactionReceipt {
  _id: Types.ObjectId;
  fileName: string;
  mimeType: string;
  size: number;
  uploadedAt: Date;
}

const transactionReceiptSchema = new Schema<TransactionReceipt>(
  {
    fileName: { type: String, required: true, trim: true, maxlength: 200 },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true, min: 0 },
    uploadedAt: { type: Date, required: true, default: () => new Date() },
  },
  { ...serialization }
);

export interface DepositPart {
  depositId: Types.ObjectId;
  amountMinor: number;
}

export interface GoalPart {
  goalId: Types.ObjectId;
  amountMinor: number;
}

const goalPartSchema = new Schema<GoalPart>(
  {
    goalId: { type: Schema.Types.ObjectId, ref: "SavingsGoal", required: true },
    amountMinor: { type: Number, required: true, min: 1 },
  },
  { _id: false }
);

const depositPartSchema = new Schema<DepositPart>(
  {
    depositId: { type: Schema.Types.ObjectId, ref: "Deposit", required: true },
    amountMinor: { type: Number, required: true, min: 1 },
  },
  { _id: false }
);

export const AI_FLAG_KINDS = ["NOT_A_TRANSACTION", "WRONG_AMOUNT", "WRONG_DIRECTION", "DUPLICATE"] as const;
export type AiFlagKind = (typeof AI_FLAG_KINDS)[number];

export interface AiFlag {
  kind: AiFlagKind;
  /// Why, in a sentence the user can act on.
  reason: string;
  /// For a duplicate: the row it repeats.
  duplicateOf?: Types.ObjectId | null;
  flaggedAt: Date;
}

const groupShareAmountSchema = new Schema(
  {
    memberId: { type: Schema.Types.ObjectId, required: true },
    amountMinor: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const aiFlagSchema = new Schema<AiFlag>(
  {
    kind: { type: String, enum: AI_FLAG_KINDS, required: true },
    reason: { type: String, required: true },
    duplicateOf: { type: Schema.Types.ObjectId, ref: "Transaction", default: null },
    flaggedAt: { type: Date, required: true },
  },
  { _id: false }
);

export interface RefundAllocation {
  transactionId: Types.ObjectId;
  amountMinor: number;
}

/** One loan's part of a repayment. See TransactionDoc.loanSplits. */
export interface LoanSplit {
  loanId: Types.ObjectId;
  amountMinor: number;
}

const loanSplitSchema = new Schema<LoanSplit>(
  {
    loanId: { type: Schema.Types.ObjectId, ref: "Loan", required: true },
    amountMinor: { type: Number, required: true, min: 1 },
  },
  { _id: false }
);

const refundAllocationSchema = new Schema<RefundAllocation>(
  {
    transactionId: { type: Schema.Types.ObjectId, ref: "Transaction", required: true },
    amountMinor: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

/**
 * One person's part in a transaction that was not wholly the user's own.
 *
 * On a payment it is what they owe back: their part of a split bill, or
 * money lent outright. On money coming in it is what they paid back. Their
 * running balance is the first less the second, which is the figure that
 * says who still owes what.
 */
export interface PersonShare {
  contactId: Types.ObjectId;
  amountMinor: number;
  /// Of amountMinor, what settled something kept outside SpendLog - most
  /// often a Splitwise balance. Real money between them, so it stays on
  /// the row, but it squares nothing here: who-owes-whom leaves it out.
  /// Zero, or missing on rows from before it existed, is none of it.
  elsewhereMinor?: number;
}

const personShareSchema = new Schema<PersonShare>(
  {
    contactId: { type: Schema.Types.ObjectId, ref: "Contact", required: true },
    amountMinor: { type: Number, required: true, min: 1 },
    elsewhereMinor: { type: Number, default: 0, min: 0 },
  },
  { _id: false }
);

const paidBySchema = new Schema(
  {
    contactId: { type: Schema.Types.ObjectId, ref: "Contact", default: null },
    userId: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  { _id: false }
);

const transactionSplitSchema = new Schema<TransactionSplit>(
  {
    myShareMinor: { type: Number, required: true, min: 0 },
    groupLabel: { type: String, default: null },
  },
  { _id: false }
);

const transactionSourceSchema = new Schema<TransactionSourceEntry>(
  {
    source: { type: String, enum: TRANSACTION_SOURCES, required: true },
    sourceRef: { type: String, default: null },
    rawText: { type: String, default: null },
    receivedAt: { type: Date, required: true },
    reference: { type: String, default: null },
    referenceKind: { type: String, enum: REFERENCE_KINDS, default: null },
  },
  { _id: false }
);

// Absorbed transactions are kept verbatim, so the shape is deliberately
// open: strict:false stores whatever fields the row happened to have,
// which is what makes an unmerge exact rather than a reconstruction.
const mergedSnapshotSchema = new Schema({}, { _id: false, strict: false });

const transactionSchema = new Schema<TransactionDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    accountId: { type: Schema.Types.ObjectId, ref: "Account", default: null },
    categoryId: { type: Schema.Types.ObjectId, ref: "Category", default: null },
    amountMinor: { type: Number, required: true },
    currency: { type: String, default: "INR" },
    type: { type: String, enum: TRANSACTION_TYPES, required: true },
    merchant: { type: String, default: null },
    note: { type: String, default: null },
    rawText: { type: String, default: null },
    source: { type: String, enum: TRANSACTION_SOURCES, required: true },
    sourceRef: { type: String, default: null },
    reference: { type: String, default: null },
    referenceKind: { type: String, enum: REFERENCE_KINDS, default: null },
    dedupeKey: { type: String, default: null },
    // Aliased to the old names, so old clients' `tripId`, old tests and
    // rows written by them keep meaning the same thing.
    groupId: { type: Schema.Types.ObjectId, ref: "Group", default: null, alias: "tripId" },
    groupShareWith: { type: [Schema.Types.ObjectId], default: null, alias: "tripShareWith" },
    groupShareAmounts: { type: [groupShareAmountSchema], default: null },
    paidBy: { type: paidBySchema, default: null },
    offLedger: { type: Boolean, default: false },
    groupSplit: { type: Boolean, default: false },
    mirrorOf: { type: Schema.Types.ObjectId, ref: "Transaction", default: null },
    mirrorPayerName: { type: String, default: null },
    refundOf: { type: [refundAllocationSchema], default: [] },
    refundedMinor: { type: Number, default: 0, min: 0 },
    people: { type: [personShareSchema], default: [] },
    emiPlanId: { type: Schema.Types.ObjectId, ref: "EmiPlan", default: null },
    emiRole: { type: String, enum: EMI_ROLES, default: null },
    loanId: { type: Schema.Types.ObjectId, ref: "Loan", default: null },
    loanSplits: { type: [loanSplitSchema], default: [] },
    isTransfer: { type: Boolean, default: false },
    transferAccountId: { type: Schema.Types.ObjectId, ref: "Account", default: null },
    transferPairId: { type: Schema.Types.ObjectId, ref: "Transaction", default: null },
    autoLeg: { type: Boolean, default: false },
    autoLegOf: { type: Schema.Types.ObjectId, ref: "Transaction", default: null },
    legDeclined: { type: Boolean, default: false },
    isEarmarked: { type: Boolean, default: false },
    isPocketMoney: { type: Boolean, default: false },
    byKidId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    byKidName: { type: String, default: null },
    isSpecial: { type: Boolean, default: false },
    isSalary: { type: Boolean, default: false },
    cardPaymentFor: { type: Schema.Types.ObjectId, ref: "Account", default: null },
    cardDiscountMinor: { type: Number, default: null, min: 0 },
    commitmentId: { type: Schema.Types.ObjectId, ref: "FixedCommitment", default: null },
    subscriptionId: { type: Schema.Types.ObjectId, ref: "Subscription", default: null },
    countInMonth: { type: String, default: null, match: /^\d{4}-\d{2}$/ },
    split: { type: transactionSplitSchema, default: null },
    isSettlement: { type: Boolean, default: false },
    pending: { type: Boolean, default: false },
    occurredAt: { type: Date, required: true },
    editedAt: { type: Date, default: null },
    kindEditedAt: { type: Date, default: null },
    statedBalanceMinor: { type: Number, default: null },
    statedAvailableLimitMinor: { type: Number, default: null },
    isAdjustment: { type: Boolean, default: false },
    needsExplanation: { type: Boolean, default: false },
    accountUnknown: { type: Boolean, default: false },
    aiCheckedAt: { type: Date, default: null },
    aiFlag: { type: aiFlagSchema, default: null },
    aiFlagDismissedAt: { type: Date, default: null },
    depositParts: { type: [depositPartSchema], default: [] },
    goalParts: { type: [goalPartSchema], default: [] },
    towards: { type: [towardsEntrySchema], default: [] },
    metalBuys: { type: [metalBuySchema], default: [] },
    investmentTags: { type: [investmentTagSchema], default: [] },
    timeUnknown: { type: Boolean, default: false },
    paidFor: { type: Boolean, default: false },
    giftForContactId: { type: Schema.Types.ObjectId, ref: "Contact", default: null },
    forFamily: {
      type: [
        new Schema<FamilyPart>(
          {
            memberId: { type: Schema.Types.ObjectId, ref: "FamilyMember", required: true },
            amountMinor: { type: Number, required: true, min: 1 },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    items: { type: [transactionItemSchema], default: [] },
    itemsDiscountMinor: { type: Number, default: 0, min: 0 },
    itemsChargesMinor: { type: Number, default: 0, min: 0 },
    receipts: { type: [transactionReceiptSchema], default: [] },
    sources: { type: [transactionSourceSchema], default: [] },
    mergedFrom: { type: [mergedSnapshotSchema], default: [] },
    countedAmountMinor: { type: Number, default: 0 },
    countedReason: { type: String, enum: COUNTED_REASONS, default: "FULL" },
    // Where a row came from when no message ever announced it. Also what
    // stops a second reconciliation of the same statement adding it twice.
    statementId: { type: Schema.Types.ObjectId, ref: "CardStatement", default: null },
    statementLineId: { type: Schema.Types.ObjectId, default: null },
  },
  { timestamps: true, ...serialization }
);

/**
 * What a plain row in Lent & borrowed has to become before it is written,
 * or null for every other row. See lent.ts for the rule.
 *
 * Shared by the write hooks below and the start-up backfill, so a row
 * mended by either ends up exactly the same. Async because it needs the
 * people category's id and, for a row that names nobody yet, the user's
 * contacts to find the one its merchant is.
 */
export async function lendingPatch(
  row: LendingInput & { _id?: unknown; userId?: unknown }
): Promise<LendingFields | null> {
  // Cheap checks first: most rows are not in the category at all, and
  // finding its id is a query the first time round.
  if (!row.categoryId || !isPlain(row)) return null;
  // Imported here rather than at the top: categories.system reads the
  // models this file defines.
  const { peopleCategoryId } = await import("../modules/categories/categories.system");
  const kind = lendingKindOf(row, await peopleCategoryId());
  if (!kind) return null;
  // A bank loan landing is borrowed money as well, but the loan accounts
  // for it, and it is between the user and a bank, not a person.
  if (kind === "PAID_BACK" && row._id && (await Loan.exists({ disbursedTransactionId: row._id }))) return null;

  const named = (row.people ?? []).length > 0;
  const contacts = named || !row.userId ? [] : await Contact.find({ userId: row.userId }).select("name").lean();
  return lendingFields(row, kind, contactForMerchant(row.merchant, contacts));
}

// Registered before the counted-amount hooks below, which then count the
// row as what it has just become.
transactionSchema.pre("save", async function () {
  const patch = await lendingPatch(this);
  if (patch) Object.assign(this, patch);
});

transactionSchema.pre("findOneAndUpdate", async function () {
  const update = this.getUpdate() as Record<string, unknown> | null;
  if (!update) return;
  const current = await this.model.findOne(this.getQuery()).lean();
  if (!current) return;

  const set = (update.$set as Record<string, unknown>) ?? {};
  const patch = await lendingPatch({ ...current, ...update, ...set } as never);
  if (patch) this.setUpdate({ ...update, $set: { ...set, ...patch } });
});

// A row written with only a loanId - by code that predates loanSplits, or
// before the backfill reached it - is one loan's repayment of the whole
// amount. Either way loanId ends up naming the first loan in the list.
transactionSchema.pre("save", function () {
  if (this.loanId && this.loanSplits.length === 0) {
    this.loanSplits.push({ loanId: this.loanId, amountMinor: this.amountMinor });
  }
  this.loanId = this.loanSplits[0]?.loanId ?? null;
});

/**
 * Whether a payment made from an account on a day is pocket money: the
 * account is, or it is a debit card on one that is.
 */
async function isOnPocketMoney(accountId: unknown, occurredAt: unknown): Promise<boolean> {
  if (!accountId) return false;
  const account = await Account.findById(accountId).select("pocketMoney linkedAccountId").lean();
  const pocket =
    account?.pocketMoney ??
    (account?.linkedAccountId ? (await Account.findById(account.linkedAccountId).select("pocketMoney").lean())?.pocketMoney : null);
  if (!pocket) return false;
  return !pocket.since || new Date(occurredAt as Date) >= pocket.since;
}

// Before the counted-amount hooks, which read it. A row keeps the mark when
// its account stops being pocket money; only moving it to another account
// takes it off.
transactionSchema.pre("save", async function () {
  const moved = this.isNew || this.isModified("accountId");
  if (!moved && !this.isModified("occurredAt")) return;
  const pocket = await isOnPocketMoney(this.accountId, this.occurredAt);
  if (pocket || moved) this.isPocketMoney = pocket;
});

transactionSchema.pre("findOneAndUpdate", async function () {
  const update = this.getUpdate() as Record<string, unknown> | null;
  if (!update) return;
  const set = { ...update, ...((update.$set as Record<string, unknown>) ?? {}) };
  if (set.accountId === undefined && set.occurredAt === undefined) return;
  const current = await this.model.findOne(this.getQuery()).select("accountId occurredAt").lean<{ accountId?: unknown; occurredAt: Date }>();
  if (!current) return;
  const accountId = set.accountId === undefined ? current.accountId : set.accountId;
  const moved = String(accountId ?? "") !== String(current.accountId ?? "");
  const pocket = await isOnPocketMoney(accountId, set.occurredAt ?? current.occurredAt);
  if (pocket || moved) this.setUpdate({ ...update, $set: { ...((update.$set as Record<string, unknown>) ?? {}), isPocketMoney: pocket } });
});

// Keeping the counted amount correct is the whole point of storing it, so
// it is derived on every write rather than at any call site. save() covers
// create(); findOneAndUpdate needs its own hook because it never loads a
// document. Any new write path has to go through one of these.
transactionSchema.pre("save", function (next) {
  Object.assign(this, resolveCountedAmount(this));

  // A row written before it had a sources list, or created by hand, still
  // needs one entry so the clients have a single shape to read.
  if (this.sources.length === 0) {
    this.sources.push({
      source: this.source,
      sourceRef: this.sourceRef ?? null,
      rawText: this.rawText ?? null,
      receivedAt: this.createdAt ?? this.occurredAt,
    });
  }

  next();
});

transactionSchema.pre("findOneAndUpdate", async function (next) {
  const update = this.getUpdate() as Record<string, unknown> | null;
  if (!update) return next();

  // The rule reads fields this update may not mention, so it has to run
  // against the document as it will be once the update lands.
  const current = await this.model.findOne(this.getQuery()).lean();
  if (!current) return next();

  const set = (update.$set as Record<string, unknown>) ?? {};
  const merged = { ...current, ...update, ...set } as Record<string, unknown>;
  const counted = resolveCountedAmount(merged as never);

  this.setUpdate({ ...update, $set: { ...set, ...counted } });
  next();
});

transactionSchema.index({ userId: 1, occurredAt: -1 });
transactionSchema.index({ "goalParts.goalId": 1 }, { partialFilterExpression: { "goalParts.0": { $exists: true } } });
transactionSchema.index({ "depositParts.depositId": 1 }, { partialFilterExpression: { "depositParts.0": { $exists: true } } });
transactionSchema.index({ userId: 1, dedupeKey: 1 });
transactionSchema.index({ sourceRef: 1 });
// A second message about a payment finds it by the bank's reference.
transactionSchema.index({ userId: 1, reference: 1 }, { partialFilterExpression: { reference: { $type: "string" } } });
// Totting up what has come back against a purchase, and finding the
// refunds to unlink when one is deleted.
transactionSchema.index({ "refundOf.transactionId": 1 });
// A person's history, and everyone's balance, both start from here.
transactionSchema.index({ userId: 1, "people.contactId": 1 });
// A group's totals read every member's transactions, so this is not scoped
// by user the way the other indexes are.
transactionSchema.index({ groupId: 1, occurredAt: -1 });
// Every payment towards a loan, for working out where it stands.
transactionSchema.index({ "loanSplits.loanId": 1 });
// One mirror per person per payment, however many times the group is
// brought up to date at once; and the mirrors of a payment, to keep in
// step or take away with it.
transactionSchema.index(
  { mirrorOf: 1, userId: 1 },
  { unique: true, partialFilterExpression: { mirrorOf: { $type: "objectId" } } }
);

// Exposed as `category`/`account` (alongside the raw `categoryId`/`accountId`)
// so populated responses keep the shape the clients already expect.
// What of a loan repayment is not put down to any loan yet: zero on
// anything that is not one. Worked out rather than stored, so it can never
// fall out of step with an amount corrected afterwards.
// The one purchase an app from before splitting knows how to show.
transactionSchema.virtual("metalBuy").get(function () {
  return this.metalBuys?.[0] ?? null;
});

transactionSchema.virtual("loanUnassignedMinor").get(function () {
  const splits = this.loanSplits ?? [];
  if (splits.length === 0) return 0;
  return Math.max(0, this.amountMinor - splits.reduce((sum, split) => sum + split.amountMinor, 0));
});

transactionSchema.virtual("category", {
  ref: "Category",
  localField: "categoryId",
  foreignField: "_id",
  justOne: true,
});

transactionSchema.virtual("account", {
  ref: "Account",
  localField: "accountId",
  foreignField: "_id",
  justOne: true,
});

// So a row can say which group it belongs to without the client having
// to hold a separate list of them.
transactionSchema.virtual("group", {
  ref: "Group",
  localField: "groupId",
  foreignField: "_id",
  justOne: true,
});

// Who paid, by name, on a payment somebody else made.
transactionSchema.virtual("paidByContact", {
  ref: "Contact",
  localField: "paidBy.contactId",
  foreignField: "_id",
  justOne: true,
});

// The populated group goes out as `trip` too, for an app from before
// groups that reads the trip's name off it.
transactionSchema.set("toJSON", {
  ...serialization.toJSON,
  transform: (_doc: unknown, ret: unknown) => {
    const json = ret as Record<string, unknown>;
    delete json._id;
    if (json.group !== undefined) json.trip = json.group;
    // A mirror says who paid itself; the clients read paidByName the way
    // the group's own list gives it.
    if (json.mirrorPayerName && json.paidByName === undefined) json.paidByName = json.mirrorPayerName;
    return json;
  },
});

export const Transaction = model<TransactionDoc>("Transaction", transactionSchema);

export interface EmailConnectionDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  email: string;
  accessToken: string;
  refreshToken: string;
  expiryDate?: Date | null;
  historyId?: string | null;
  lastSyncedAt?: Date | null;
  /// Set when Google refused the saved sign-in - revoked, password changed,
  /// or expired - so the app can say "reconnect Gmail" rather than fail.
  /// Cleared by reconnecting, which saves fresh tokens.
  needsReconnect: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const emailConnectionSchema = new Schema<EmailConnectionDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    email: { type: String, required: true },
    accessToken: { type: String, required: true },
    refreshToken: { type: String, required: true },
    expiryDate: { type: Date, default: null },
    historyId: { type: String, default: null },
    lastSyncedAt: { type: Date, default: null },
    needsReconnect: { type: Boolean, default: false },
  },
  { timestamps: true, ...serialization }
);

emailConnectionSchema.index({ userId: 1, email: 1 }, { unique: true });

export const EmailConnection = model<EmailConnectionDoc>("EmailConnection", emailConnectionSchema);

export interface EmiPlanDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  /// The purchase that was converted. Kept so cancelling a plan can put it
  /// back to counting in full. Null on an EMI that was already running
  /// before SpendLog saw anything - there is no purchase to point at.
  sourceTransactionId?: Types.ObjectId | null;
  /// CONVERTED: made from a purchase SpendLog saw. EXISTING: typed in for
  /// an EMI whose purchase predates tracking, so nothing is kept out of
  /// the totals and only the instalments from here on are real rows.
  origin: EmiPlanOrigin;
  accountId?: Types.ObjectId | null;
  label?: string | null;
  principalMinor: number;
  months: number;
  /// What is actually billed each month. Entered from the statement where
  /// possible, since a computed figure rarely matches to the rupee.
  monthlyAmountMinor: number;
  totalPayableMinor: number;
  interestRatePctAnnual?: number | null;
  /// Charged once, up front. A real transaction of its own, so it is not
  /// part of totalPayable.
  processingFeeMinor?: number | null;
  startDate: Date;
  status: EmiPlanStatus;
  createdAt: Date;
  updatedAt: Date;
}

const emiPlanSchema = new Schema<EmiPlanDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    sourceTransactionId: { type: Schema.Types.ObjectId, ref: "Transaction", default: null },
    origin: { type: String, enum: EMI_PLAN_ORIGINS, default: "CONVERTED" },
    accountId: { type: Schema.Types.ObjectId, ref: "Account", default: null },
    label: { type: String, default: null },
    principalMinor: { type: Number, required: true, min: 1 },
    months: { type: Number, required: true, min: 1, max: 120 },
    monthlyAmountMinor: { type: Number, required: true, min: 1 },
    totalPayableMinor: { type: Number, required: true, min: 1 },
    interestRatePctAnnual: { type: Number, default: null, min: 0 },
    processingFeeMinor: { type: Number, default: null, min: 0 },
    startDate: { type: Date, required: true },
    status: { type: String, enum: EMI_PLAN_STATUSES, default: "ACTIVE" },
  },
  { timestamps: true, ...serialization }
);

// One plan per purchase: converting the same transaction twice would
// double-count the whole thing. Partial, because an EMI typed in for a
// purchase SpendLog never saw has no purchase, and every such plan would
// otherwise collide on null. Named apart from the old non-partial index so
// db.ts can drop that one by name (see dropSupersededIndexes).
emiPlanSchema.index(
  { sourceTransactionId: 1 },
  {
    unique: true,
    name: "sourceTransactionId_1_converted",
    partialFilterExpression: { sourceTransactionId: { $type: "objectId" } },
  }
);

export const EmiPlan = model<EmiPlanDoc>("EmiPlan", emiPlanSchema);

export interface EmiInstalmentDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  planId: Types.ObjectId;
  /// 1-based, so "3 of 12" reads straight off it.
  seq: number;
  dueDate: Date;
  amountMinor: number;
  status: EmiInstalmentStatus;
  /// The real debit, once one has arrived and been matched to it.
  transactionId?: Types.ObjectId | null;
  paidAt?: Date | null;
  /// Paid with no transaction to show for it, because it was paid before
  /// SpendLog was tracking - said so when an existing EMI was added. Never
  /// counted as spending or as money still committed.
  paidBeforeTracking: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const emiInstalmentSchema = new Schema<EmiInstalmentDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    planId: { type: Schema.Types.ObjectId, ref: "EmiPlan", required: true, index: true },
    seq: { type: Number, required: true, min: 1 },
    dueDate: { type: Date, required: true },
    amountMinor: { type: Number, required: true, min: 0 },
    status: { type: String, enum: EMI_INSTALMENT_STATUSES, default: "DUE" },
    transactionId: { type: Schema.Types.ObjectId, ref: "Transaction", default: null },
    paidAt: { type: Date, default: null },
    paidBeforeTracking: { type: Boolean, default: false },
  },
  { timestamps: true, ...serialization }
);

emiInstalmentSchema.index({ planId: 1, seq: 1 }, { unique: true });
// Matching an incoming debit looks for what is still owed, soonest first.
emiInstalmentSchema.index({ userId: 1, status: 1, dueDate: 1 });

export const EmiInstalment = model<EmiInstalmentDoc>("EmiInstalment", emiInstalmentSchema);

/**
 * A loan taken outside a card - a bank's personal loan, an employer
 * advance, money from a relative - tracked the same way an EMI is: a
 * principal, a term, a monthly figure, and a schedule of instalments each
 * a real payment can be matched to.
 *
 * Kept apart from EmiPlan rather than folded into it, because the one
 * thing that makes an EMI an EMI - a purchase that was converted, with the
 * purchase itself kept out of the totals once its instalments take over -
 * has no equivalent here. A loan's principal very often never arrives as
 * a transaction SpendLog has ever seen at all, so there is nothing to
 * convert and nothing to keep out of anything.
 */
export interface LoanDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  /// Who lent it, or what it was for - "HDFC personal loan", "Dad".
  label: string;
  /// The account the repayments leave from, where there is one. Shown
  /// beside the loan; nothing about counting depends on it.
  accountId?: Types.ObjectId | null;
  /// The credit that was the loan landing, if SpendLog ever saw one.
  /// Entirely informational - a personal loan is very often cash or a
  /// transfer from outside any tracked account, and this is never
  /// required for the schedule below to work.
  disbursedTransactionId?: Types.ObjectId | null;
  principalMinor: number;
  months: number;
  /// What is actually repaid each month. Entered directly where the
  /// paperwork says so, since a computed figure rarely matches to the
  /// rupee once a lender's own rounding is in it.
  monthlyAmountMinor: number;
  totalPayableMinor: number;
  interestRatePctAnnual?: number | null;
  /// Charged once, up front, and not part of totalPayable.
  processingFeeMinor?: number | null;
  startDate: Date;
  status: LoanStatus;
  createdAt: Date;
  updatedAt: Date;
}

const loanSchema = new Schema<LoanDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    label: { type: String, required: true, maxlength: 80 },
    accountId: { type: Schema.Types.ObjectId, ref: "Account", default: null },
    disbursedTransactionId: { type: Schema.Types.ObjectId, ref: "Transaction", default: null },
    principalMinor: { type: Number, required: true, min: 1 },
    months: { type: Number, required: true, min: 1, max: 480 },
    monthlyAmountMinor: { type: Number, required: true, min: 1 },
    totalPayableMinor: { type: Number, required: true, min: 1 },
    interestRatePctAnnual: { type: Number, default: null, min: 0 },
    processingFeeMinor: { type: Number, default: null, min: 0 },
    startDate: { type: Date, required: true },
    status: { type: String, enum: LOAN_STATUSES, default: "ACTIVE" },
  },
  { timestamps: true, ...serialization }
);

export const Loan = model<LoanDoc>("Loan", loanSchema);

export interface LoanInstalmentDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  loanId: Types.ObjectId;
  /// 1-based, so "3 of 12" reads straight off it.
  seq: number;
  dueDate: Date;
  amountMinor: number;
  status: LoanInstalmentStatus;
  /// How much of amountMinor payments cover. Worked out from the loan's
  /// payments, oldest instalment first (see loans.allocation.ts), never
  /// set by hand. The full amount on one ticked off by hand.
  paidMinor: number;
  /// Ticked off as paid by a person rather than covered by a payment on
  /// the ledger - paid before SpendLog was keeping track, or with money it
  /// never saw. Payments flow past it.
  byHand: boolean;
  /// The payment that finished covering it, or the last to reach into it
  /// while it is only partly covered.
  transactionId?: Types.ObjectId | null;
  paidAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const loanInstalmentSchema = new Schema<LoanInstalmentDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    loanId: { type: Schema.Types.ObjectId, ref: "Loan", required: true, index: true },
    seq: { type: Number, required: true, min: 1 },
    dueDate: { type: Date, required: true },
    amountMinor: { type: Number, required: true, min: 0 },
    status: { type: String, enum: LOAN_INSTALMENT_STATUSES, default: "DUE" },
    paidMinor: { type: Number, default: 0, min: 0 },
    byHand: { type: Boolean, default: false },
    transactionId: { type: Schema.Types.ObjectId, ref: "Transaction", default: null },
    paidAt: { type: Date, default: null },
  },
  { timestamps: true, ...serialization }
);

loanInstalmentSchema.index({ loanId: 1, seq: 1 }, { unique: true });
// Matching an incoming debit looks for what is still owed, soonest first.
loanInstalmentSchema.index({ userId: 1, status: 1, dueDate: 1 });

export const LoanInstalment = model<LoanInstalmentDoc>("LoanInstalment", loanInstalmentSchema);

/** A SpendLog user in a group: someone who can open it and add to it. */
export interface GroupMember {
  userId: Types.ObjectId;
  joinedAt: Date;
}

/**
 * Someone in a group who has no SpendLog account: one of a member's own
 * contacts (the People page's), picked off the phone or typed in.
 *
 * Belongs to whoever added them - a Contact is per user - so their share
 * of what *that* member paid is owed to that member and moves that
 * member's People balance, the one balance per person across groups and
 * lending. Everyone else in the group sees them by name, and their shares
 * of other people's payments settle inside the group.
 */
export interface GroupContactMember {
  contactId: Types.ObjectId;
  /// The member whose contact this is.
  addedBy: Types.ObjectId;
  joinedAt: Date;
}

export const OPENING_DIRECTIONS = ["owes_me", "i_owe"] as const;
export type OpeningDirection = (typeof OPENING_DIRECTIONS)[number];

/**
 * What stood between one member and another before the group was in
 * SpendLog: a "Flatmates" that has been running for a year comes in with
 * "Rahul owes me 1,200" and "I owe Priya 450" already true.
 *
 * Always between whoever set it (`setBy`, the "me" of `direction`) and one
 * member - a contact of theirs, or another SpendLog user in the group -
 * and only ever edited by them. Not a transaction, on purpose, the way a
 * clearance is not: no money moved, so nothing counts as spending or
 * income and no account moves. It is money owed, like a contact's own
 * opening balance:
 *
 * - inside the group, it is where the settlement starts from, for both of
 *   them (the other user sees the mirror of it);
 * - with a contact, it also moves the setter's People balance with them,
 *   as their shares of the group's payments do.
 */
export interface GroupOpeningBalance {
  _id: Types.ObjectId;
  memberKind: "contact" | "user";
  /// The member it is with: one of these, by memberKind.
  contactId?: Types.ObjectId | null;
  userId?: Types.ObjectId | null;
  /// From the setter's side: "owes_me" the member owes them, "i_owe" they owe the member.
  direction: OpeningDirection;
  /// Always positive. Which way it goes is `direction`.
  amountMinor: number;
  setBy: Types.ObjectId;
  setAt: Date;
  note?: string | null;
}

/**
 * People who share spending: "Goa trip", "Flatmates", "Office lunch".
 *
 * Grew out of trips (the collection was `trips` until the groups
 * migration copied it here, keeping every id). A group is a label on
 * payments plus the arithmetic of who owes whom. What it changes about a
 * payment is what counts as the payer's spending: their own share only,
 * since everyone else's comes back to them.
 *
 * Nothing is put in a group automatically any more - a payment goes in
 * when someone picks the group for it - with one exception: a group
 * linked from Trippin still takes in everything inside its dates.
 */
export interface GroupDoc {
  _id: Types.ObjectId;
  ownerId: Types.ObjectId;
  name: string;
  /// Optional dates. A trip has them; "Flatmates" does not. Only a group
  /// linked from Trippin acts on them, claiming the payments inside.
  startedAt?: Date | null;
  endedAt?: Date | null;
  /// Set once the owner archives it. A group is active until then,
  /// whatever its dates say: it is where the editor offers to file things.
  archivedAt?: Date | null;
  /// Every SpendLog user who can see it and add to it. The owner is always the first.
  members: GroupMember[];
  /// People without an account, from members' contacts.
  contactMembers: GroupContactMember[];
  /// What members owed each other when the group began here. See GroupOpeningBalance.
  openingBalances: GroupOpeningBalance[];
  /// Shared out of band — read out, or scanned as a QR code — so that
  /// joining needs no email address and no link handling.
  joinCode: string;
  /// Where the group was planned, when somewhere else made it. Null for
  /// one made in SpendLog.
  source?: GroupSource | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * A trip Trippin asked SpendLog to track (see modules/integrations).
 *
 * Trippin owns the name, the dates and the members while `linked` is
 * true, and overwrites them on its next change. Switching tracking off
 * there unlinks rather than deletes: the group and everything on it stay
 * here as an ordinary group, with `linked` false to say where it came from.
 */
export interface GroupSource {
  app: "trippin";
  /// Trippin's own id for the trip.
  externalId: string;
  /// The trip's page in Trippin.
  url?: string | null;
  linked: boolean;
  linkedAt?: Date | null;
  unlinkedAt?: Date | null;
  /// The identity-server subjects Trippin last listed as on the trip.
  /// Only these are ever taken off by a later members change, so someone
  /// who joined here with the code is not removed by Trippin, which never
  /// knew about them.
  memberSubs?: string[];
}

const groupSourceSchema = new Schema<GroupSource>(
  {
    app: { type: String, enum: ["trippin"], required: true },
    externalId: { type: String, required: true },
    url: { type: String, default: null },
    linked: { type: Boolean, default: true },
    linkedAt: { type: Date, default: null },
    unlinkedAt: { type: Date, default: null },
    memberSubs: { type: [String], default: [] },
  },
  { _id: false }
);

const groupMemberSchema = new Schema<GroupMember>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    joinedAt: { type: Date, default: () => new Date() },
  },
  { _id: false }
);

const groupContactMemberSchema = new Schema<GroupContactMember>(
  {
    contactId: { type: Schema.Types.ObjectId, ref: "Contact", required: true },
    addedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    joinedAt: { type: Date, default: () => new Date() },
  },
  { _id: false }
);

// With an id of its own, so the People page can name the row it shows.
const groupOpeningBalanceSchema = new Schema<GroupOpeningBalance>({
  memberKind: { type: String, enum: ["contact", "user"], required: true },
  contactId: { type: Schema.Types.ObjectId, ref: "Contact", default: null },
  userId: { type: Schema.Types.ObjectId, ref: "User", default: null },
  direction: { type: String, enum: OPENING_DIRECTIONS, required: true },
  amountMinor: { type: Number, required: true, min: 1 },
  setBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  setAt: { type: Date, default: () => new Date() },
  note: { type: String, default: null, maxlength: 200 },
});

const groupSchema = new Schema<GroupDoc>(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true },
    startedAt: { type: Date, default: null },
    endedAt: { type: Date, default: null },
    archivedAt: { type: Date, default: null },
    members: { type: [groupMemberSchema], default: [] },
    contactMembers: { type: [groupContactMemberSchema], default: [] },
    openingBalances: { type: [groupOpeningBalanceSchema], default: [] },
    joinCode: { type: String, required: true },
    source: { type: groupSourceSchema, default: null },
  },
  { timestamps: true, collection: "groups", ...serialization }
);

groupSchema.index({ joinCode: 1 }, { unique: true });
// One SpendLog group per Trippin trip, however often it is linked again.
groupSchema.index(
  { "source.app": 1, "source.externalId": 1 },
  { unique: true, partialFilterExpression: { "source.externalId": { $type: "string" } } }
);
// Membership is what authorises reading a group, so it is looked up by it.
groupSchema.index({ "members.userId": 1 });
// A contact's groups, for taking them out when the contact goes.
groupSchema.index({ "contactMembers.contactId": 1 });
// A user's openings with their contacts, for the People page's balances.
groupSchema.index({ "openingBalances.setBy": 1 });
// Deliberately no "one running at a time" index, which trips had: groups
// are not a mode, and "Flatmates" and "Goa" are both open at once.

export const Group = model<GroupDoc>("Group", groupSchema);

/**
 * The names trips went by, kept so code and tests written against them -
 * the Trippin integration's among them - read the same collection. A trip
 * always has a start, which is what its type still says: everything Trippin
 * links is dated, and so is every trip made before groups.
 */
export type TripDoc = Omit<GroupDoc, "startedAt"> & { startedAt: Date };
export const Trip = Group as unknown as Model<TripDoc>;
export type TripMember = GroupMember;
export type TripSource = GroupSource;

/**
 * An event another app in the suite has already sent and had processed.
 *
 * Trippin retries a delivery it did not hear back from, so the same event
 * can arrive twice. Keeping what was answered the first time means a
 * retry gets that answer again rather than doing the work twice. Only
 * kept for a while: a retry comes within minutes, not months.
 */
export interface SuiteEventDoc {
  _id: Types.ObjectId;
  app: string;
  eventId: string;
  type: string;
  /// What the first delivery was answered with.
  response: unknown;
  processedAt: Date;
}

/** How long a processed event is remembered. */
export const SUITE_EVENT_TTL_SECONDS = 30 * 24 * 60 * 60;

const suiteEventSchema = new Schema<SuiteEventDoc>({
  app: { type: String, required: true },
  eventId: { type: String, required: true },
  type: { type: String, required: true },
  response: { type: Schema.Types.Mixed, default: {} },
  processedAt: { type: Date, default: () => new Date() },
});

suiteEventSchema.index({ app: 1, eventId: 1 }, { unique: true });
suiteEventSchema.index({ processedAt: 1 }, { expireAfterSeconds: SUITE_EVENT_TTL_SECONDS });

export const SuiteEvent = model<SuiteEventDoc>("SuiteEvent", suiteEventSchema);

export interface MerchantPresetDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  /// What to put in the merchant field.
  merchant: string;
  /// The category that usually goes with it. Optional: a preset can just
  /// save the typing.
  categoryId?: Types.ObjectId | null;
  /// Used to put the ones reached for most at the front, which is the
  /// difference between a useful row of shortcuts and a wall of them.
  useCount: number;
  lastUsedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const merchantPresetSchema = new Schema<MerchantPresetDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    merchant: { type: String, required: true, trim: true },
    categoryId: { type: Schema.Types.ObjectId, ref: "Category", default: null },
    useCount: { type: Number, default: 0, min: 0 },
    lastUsedAt: { type: Date, default: null },
  },
  { timestamps: true, ...serialization }
);

// One preset per merchant: a second would only be a slower way to pick the
// same thing.
merchantPresetSchema.index({ userId: 1, merchant: 1 }, { unique: true });

merchantPresetSchema.virtual("category", {
  ref: "Category",
  localField: "categoryId",
  foreignField: "_id",
  justOne: true,
});

export const MerchantPreset = model<MerchantPresetDoc>("MerchantPreset", merchantPresetSchema);

export interface FixedCommitmentDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  name: string;
  amountMinor: number;
  dayOfMonth: number;
  kind: CommitmentKind;
  /// Who it goes to, and what it counts as. Carried here so selecting the
  /// commitment on a payment fills both in - a fixed cost is the same
  /// merchant and the same category every month, which is most of the
  /// typing the payment would otherwise need.
  merchant?: string | null;
  categoryId?: Types.ObjectId | null;
  isActive: boolean;
  /// The period this was last ticked off for, as that period's start date
  /// in YYYY-MM-DD. Equal to the current period's start means it is paid.
  ///
  /// Ticked by hand rather than matched to a transaction, which is a
  /// deliberate choice with a cost: a commitment paid but not ticked is
  /// counted twice. Hence the list living where it will be seen.
  paidForPeriod?: string | null;
  /// What the amount was before it last changed, and the period that old
  /// figure still applies to. A SIP raised from 2,000 to 3,000 after this
  /// month's 2,000 has gone out is met for this month; the 3,000 starts
  /// with the next one. Once that period is over this pair means nothing.
  previousAmountMinor?: number | null;
  previousAmountPeriod?: string | null;
  /// Who pays the user back for it each month, and how much: rent of
  /// ₹11,500 with flatmates paying ₹4,000, ₹4,000 and ₹3,000 is ₹500 of the
  /// user's own. The payment that goes out for it is split that way (see
  /// budget.commitmentShares.ts), and only the user's own part is what it
  /// costs them - commitmentAmountFor.
  shares: CommitmentShare[];
  createdAt: Date;
  updatedAt: Date;
}

export interface CommitmentShare {
  contactId: Types.ObjectId;
  amountMinor: number;
}

/** What a commitment comes to in the period with this key, the whole of it. */
export function commitmentFullAmountFor(
  commitment: Pick<FixedCommitmentDoc, "amountMinor" | "previousAmountMinor" | "previousAmountPeriod">,
  periodKey: string
): number {
  return commitment.previousAmountPeriod === periodKey && commitment.previousAmountMinor != null
    ? commitment.previousAmountMinor
    : commitment.amountMinor;
}

/**
 * What a commitment costs the user in the period with this key: the whole
 * of it less what others pay them back for it. The figure everything that
 * counts spending measures it by - the payment for it is split down to the
 * same part.
 */
export function commitmentAmountFor(
  commitment: Pick<FixedCommitmentDoc, "amountMinor" | "previousAmountMinor" | "previousAmountPeriod"> & {
    shares?: CommitmentShare[] | null;
  },
  periodKey: string
): number {
  const others = (commitment.shares ?? []).reduce((sum, share) => sum + share.amountMinor, 0);
  return Math.max(0, commitmentFullAmountFor(commitment, periodKey) - others);
}

const commitmentShareSchema = new Schema<CommitmentShare>(
  {
    contactId: { type: Schema.Types.ObjectId, ref: "Contact", required: true },
    amountMinor: { type: Number, required: true, min: 1 },
  },
  { _id: false }
);

const fixedCommitmentSchema = new Schema<FixedCommitmentDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true },
    amountMinor: { type: Number, required: true, min: 0 },
    dayOfMonth: { type: Number, required: true, min: 1, max: 31 },
    kind: { type: String, enum: COMMITMENT_KINDS, default: "OTHER" },
    merchant: { type: String, default: null, trim: true },
    categoryId: { type: Schema.Types.ObjectId, ref: "Category", default: null },
    isActive: { type: Boolean, default: true },
    paidForPeriod: { type: String, default: null },
    previousAmountMinor: { type: Number, default: null, min: 0 },
    previousAmountPeriod: { type: String, default: null },
    shares: { type: [commitmentShareSchema], default: [] },
  },
  { timestamps: true, ...serialization }
);

export const FixedCommitment = model<FixedCommitmentDoc>(
  "FixedCommitment",
  fixedCommitmentSchema
);

/**
 * Something that renews - Netflix, a gym, the broadband - and what it
 * costs each time. Lives beside the fixed costs rather than inside them:
 * a fixed cost is ticked off or paid against by hand, a subscription is
 * matched to the charge that lands and watched for the one that does not.
 * Both are fixed costs of the month to the budget (budget.monthly.ts).
 *
 * The schedule is worked out from anchorOn and the frequency
 * (subscriptions.schedule.ts); nextRenewalOn is the first renewal not yet
 * settled in `renewals`, and moves on as each is matched, marked paid,
 * skipped, or given up on as missed.
 */
export const SUBSCRIPTION_STATUSES = ["active", "trial", "paused", "cancelled"] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];
export const SUBSCRIPTION_PAY_METHODS = ["card", "upi", "bank", "wallet", "cash"] as const;
export type SubscriptionPayMethod = (typeof SUBSCRIPTION_PAY_METHODS)[number];
export const RENEWAL_STATUSES = ["paid", "missed", "skipped"] as const;
export type RenewalStatus = (typeof RENEWAL_STATUSES)[number];

/** One renewal that has come due, and what became of it. */
export interface SubscriptionRenewal {
  /// The day it was due, YYYY-MM-DD in IST.
  dueOn: string;
  status: RenewalStatus;
  /// The payment that renewed it, when one was found or linked. Paid
  /// with none is cash, or a payment SpendLog never saw.
  transactionId?: Types.ObjectId | null;
  amountMinor?: number | null;
  paidOn?: string | null;
}

export interface SubscriptionPrice {
  amountMinor: number;
  /// The day this price applied from.
  fromOn: string;
}

export interface SubscriptionShare {
  contactId: Types.ObjectId;
  amountMinor: number;
}

export interface SubscriptionDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  name: string;
  amountMinor: number;
  currency: string;
  /// Renews every `every` `unit`s: 1 month, 3 months, 2 weeks, 45 days.
  every: number;
  unit: "day" | "week" | "month" | "year";
  /// The day the schedule is counted from. The start date, until the next
  /// renewal is moved by hand or the frequency changes, when it becomes
  /// that renewal - so "renews on the 5th" stays on the 5th.
  anchorOn: string;
  /// The first renewal not yet settled, YYYY-MM-DD.
  nextRenewalOn: string;
  startedOn: string;
  /// A free trial's last day. The first charge comes at nextRenewalOn.
  trialEndsOn?: string | null;
  payMethod?: SubscriptionPayMethod | null;
  accountId?: Types.ObjectId | null;
  categoryId?: Types.ObjectId | null;
  notes?: string | null;
  status: SubscriptionStatus;
  pausedOn?: string | null;
  cancelledOn?: string | null;
  /// Every price it has had, oldest first; the last is amountMinor.
  priceHistory: SubscriptionPrice[];
  /// Who shares it and for how much of each charge. Their parts go on the
  /// matched payment as people, so People knows what they owe.
  sharedWith: SubscriptionShare[];
  /// How many days before a renewal (and a trial's end) to say so. 0 is never.
  remindDaysBefore: number;
  /// Merchant keys (see merchantKey) the charges have come under, so the
  /// next one is recognised however the bank spells it.
  merchantKeys: string[];
  renewals: SubscriptionRenewal[];
  /// The renewal dates already said something about, so each is once.
  lastRemindedOn?: string | null;
  lastNudgedOn?: string | null;
  trialRemindedOn?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const subscriptionRenewalSchema = new Schema<SubscriptionRenewal>(
  {
    dueOn: { type: String, required: true },
    status: { type: String, enum: RENEWAL_STATUSES, required: true },
    transactionId: { type: Schema.Types.ObjectId, ref: "Transaction", default: null },
    amountMinor: { type: Number, default: null },
    paidOn: { type: String, default: null },
  },
  { _id: false }
);

const subscriptionPriceSchema = new Schema<SubscriptionPrice>(
  {
    amountMinor: { type: Number, required: true, min: 0 },
    fromOn: { type: String, required: true },
  },
  { _id: false }
);

const subscriptionShareSchema = new Schema<SubscriptionShare>(
  {
    contactId: { type: Schema.Types.ObjectId, ref: "Contact", required: true },
    amountMinor: { type: Number, required: true, min: 1 },
  },
  { _id: false }
);

const subscriptionSchema = new Schema<SubscriptionDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true },
    amountMinor: { type: Number, required: true, min: 0 },
    currency: { type: String, default: "INR" },
    every: { type: Number, required: true, min: 1 },
    unit: { type: String, enum: ["day", "week", "month", "year"], required: true },
    anchorOn: { type: String, required: true },
    nextRenewalOn: { type: String, required: true },
    startedOn: { type: String, required: true },
    trialEndsOn: { type: String, default: null },
    payMethod: { type: String, enum: SUBSCRIPTION_PAY_METHODS, default: null },
    accountId: { type: Schema.Types.ObjectId, ref: "Account", default: null },
    categoryId: { type: Schema.Types.ObjectId, ref: "Category", default: null },
    notes: { type: String, default: null },
    status: { type: String, enum: SUBSCRIPTION_STATUSES, default: "active" },
    pausedOn: { type: String, default: null },
    cancelledOn: { type: String, default: null },
    priceHistory: { type: [subscriptionPriceSchema], default: [] },
    sharedWith: { type: [subscriptionShareSchema], default: [] },
    remindDaysBefore: { type: Number, default: 2, min: 0, max: 30 },
    merchantKeys: { type: [String], default: [] },
    renewals: { type: [subscriptionRenewalSchema], default: [] },
    lastRemindedOn: { type: String, default: null },
    lastNudgedOn: { type: String, default: null },
    trialRemindedOn: { type: String, default: null },
  },
  { timestamps: true, ...serialization }
);

subscriptionSchema.index({ userId: 1, status: 1, nextRenewalOn: 1 });

export const Subscription = model<SubscriptionDoc>("Subscription", subscriptionSchema);

/**
 * The month's summary pushed to the phone the morning after pay day
 * (budget.digest.ts), recorded so each month's is sent once.
 */
export interface MonthlyDigestDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  /// The month summarised, by its key.
  monthKey: string;
  sentAt?: Date | null;
  /// Nothing to say: a month with no spending in it was passed over.
  skipped?: boolean;
  title?: string | null;
  body?: string | null;
  createdAt: Date;
}

const monthlyDigestSchema = new Schema<MonthlyDigestDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    monthKey: { type: String, required: true },
    sentAt: { type: Date, default: null },
    skipped: { type: Boolean, default: false },
    title: { type: String, default: null },
    body: { type: String, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false }, ...serialization }
);
monthlyDigestSchema.index({ userId: 1, monthKey: 1 }, { unique: true });

export const MonthlyDigest = model<MonthlyDigestDoc>("MonthlyDigest", monthlyDigestSchema);

/**
 * One row of a credit card statement, with what reconciling made of it.
 *
 * Kept after the fact rather than thrown away once processed: it is the
 * only record of why a transaction nobody remembers is in the ledger, and
 * it is what makes re-reading the same statement a no-op.
 */
export interface StatementLine {
  _id: Types.ObjectId;
  /// The date the statement prints against the line. That is the posting
  /// date, which is not always the day the money was spent - see the
  /// tolerance in statements.reconcile.ts.
  date: Date;
  description: string;
  amountMinor: number;
  type: TransactionType;
  kind: StatementLineKind;
  resolution: StatementLineResolution;
  transactionId?: Types.ObjectId | null;
  /// The running balance the statement prints after this row. Only a bank
  /// statement has one; it is the bank's own figure, and the transaction
  /// the line becomes carries it as statedBalanceMinor.
  balanceMinor?: number | null;
  /// The bank's number for the payment, where the narration prints one -
  /// "UPIOUT/665436956255/…" is UPI's reference, the same number its SMS
  /// quotes. What the line is matched to the ledger by, first.
  reference?: string | null;
}

const statementLineSchema = new Schema<StatementLine>({
  date: { type: Date, required: true },
  description: { type: String, required: true },
  amountMinor: { type: Number, required: true, min: 0 },
  type: { type: String, enum: TRANSACTION_TYPES, required: true },
  kind: { type: String, enum: STATEMENT_LINE_KINDS, required: true },
  resolution: { type: String, enum: STATEMENT_LINE_RESOLUTIONS, default: "SKIPPED" },
  transactionId: { type: Schema.Types.ObjectId, ref: "Transaction", default: null },
  balanceMinor: { type: Number, default: null },
  reference: { type: String, default: null },
});

export interface CardStatementDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  /// Null while the statement could not be tied to a card - either it is
  /// still locked, or the card it belongs to is not in the app.
  accountId?: Types.ObjectId | null;
  /// Gmail message id and attachment id together. Provenance, and
  /// deliberately no longer an identity - see mailKey.
  sourceRef: string;
  /// What actually identifies a statement: the mail it arrived in, and the
  /// name of the file on it. Unique per user, which is what makes a
  /// repeated sync cost nothing.
  ///
  /// sourceRef was doing this job and could not do it. Gmail's attachmentId
  /// is an opaque token handed out per fetch rather than a stable name for
  /// the attachment, so every sync built a different sourceRef for the same
  /// file, matched nothing, and read the statement again from scratch -
  /// adding every transaction on it a second and a third time.
  mailKey?: string | null;
  /// A SHA-256 of the PDF, and the backstop for what mailKey cannot see:
  /// the same statement re-sent in a genuinely different mail.
  fileHash?: string | null;
  subject?: string | null;
  fileName?: string | null;
  /// Whether this is a card statement or a bank one. The model is still
  /// called CardStatement, and the collection with it, because renaming
  /// would move every document for no gain a reader of this line does
  /// not already get from the field itself.
  kind: StatementKind;
  /// Which reader read it. Worth storing: "generic" against a bank that
  /// has its own reader means the layout changed, and a short list of
  /// lines is the symptom either way.
  issuer?: string | null;
  status: StatementStatus;
  /// Why it could not be read, in words meant for the person who has to
  /// fix it rather than for a log.
  problem?: string | null;
  periodStart?: Date | null;
  periodEnd?: Date | null;
  statementDate?: Date | null;
  dueDate?: Date | null;
  /// When the mail carrying this statement arrived. The only date a
  /// statement that could not be read has, and so the only thing that can
  /// put it in order next to the ones that could.
  receivedAt?: Date | null;
  /// The month this statement is filed under, as YYYY-MM in IST. Derived
  /// on save from whichever date it has, so that grouping a card's
  /// statements by month is a field lookup rather than a rule that every
  /// caller has to remember and apply the same way.
  monthKey?: string | null;
  /// The text the PDF extracted to, exactly as the readers saw it. Kept so
  /// a statement can be looked at again - and argued with - without
  /// fetching the mail a second time.
  rows?: string[];
  /// The size of the stored PDF, in bytes. Null when there is no file: the
  /// bytes live on disk, and this is how a listing knows one is there
  /// without going to look.
  fileBytes?: number | null;
  totalDueMinor?: number | null;
  /// Whether totalDueMinor came from a person rather than a reader - typed
  /// in because nothing was printed, or corrected because what was read
  /// was wrong. Kept apart from the value itself so a resync knows not to
  /// quietly put the wrong figure back: the whole point of typing it in
  /// was that the read was wrong.
  totalDueIsManual?: boolean;
  minimumDueMinor?: number | null;
  /// Part of the bill covered by something other than money leaving an
  /// account - cashback, reward points, a fee waived by the bank. The
  /// bank's own statement nets this in already; SpendLog cannot, because
  /// it only ever sees the payment that actually moved and that payment is
  /// smaller by exactly this much. Marked by hand, since nothing arrives
  /// to say so on its own.
  waivedMinor?: number | null;
  /// What the gap was, in the user's own words - "50 cashback", "goodwill
  /// waiver". Shown beside the figure so a covered gap reads as accounted
  /// for rather than as a mystery five months from now.
  waivedNote?: string | null;
  lines: Types.DocumentArray<StatementLine>;
  /// Sum of the lines that are real spending, and what the ledger already
  /// held for the same card and period before this ran. The gap between
  /// the two is the thing the whole feature exists to find.
  statementSpendMinor: number;
  knownSpendMinor: number;
  reconciledAt?: Date | null;
  /// When the user was told this statement had come in, so it is said once
  /// however often the mailbox is read. See statements.notify.ts.
  notifiedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const cardStatementSchema = new Schema<CardStatementDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    accountId: { type: Schema.Types.ObjectId, ref: "Account", default: null },
    sourceRef: { type: String, required: true },
    mailKey: { type: String, default: null },
    fileHash: { type: String, default: null },
    kind: { type: String, enum: STATEMENT_KINDS, default: "CARD" },
    subject: { type: String, default: null },
    fileName: { type: String, default: null },
    issuer: { type: String, default: null },
    status: { type: String, enum: STATEMENT_STATUSES, required: true },
    problem: { type: String, default: null },
    periodStart: { type: Date, default: null },
    periodEnd: { type: Date, default: null },
    statementDate: { type: Date, default: null },
    dueDate: { type: Date, default: null },
    receivedAt: { type: Date, default: null },
    monthKey: { type: String, default: null },
    rows: { type: [String], default: [] },
    fileBytes: { type: Number, default: null },
    totalDueMinor: { type: Number, default: null },
    totalDueIsManual: { type: Boolean, default: false },
    minimumDueMinor: { type: Number, default: null },
    waivedMinor: { type: Number, default: null, min: 0 },
    waivedNote: { type: String, default: null, maxlength: 120 },
    lines: { type: [statementLineSchema], default: [] },
    statementSpendMinor: { type: Number, default: 0 },
    knownSpendMinor: { type: Number, default: 0 },
    reconciledAt: { type: Date, default: null },
    notifiedAt: { type: Date, default: null },
  },
  { timestamps: true, ...serialization }
);

/**
 * The month a statement is filed under.
 *
 * Its own date where it has one, then the close of its billing period,
 * then the day its mail arrived - the same order the list sorts in, so a
 * statement never appears under one month and sorts as though it were in
 * another. A statement too broken to have any of the three is filed under
 * no month and shows up on its own, which is the honest answer.
 */
function monthKeyFor(fields: {
  statementDate?: Date | null;
  periodEnd?: Date | null;
  receivedAt?: Date | null;
}): string | null {
  const dated = fields.statementDate ?? fields.periodEnd ?? fields.receivedAt;
  return dated ? istMonthKey(new Date(dated)) : null;
}

cardStatementSchema.pre("save", function (next) {
  this.monthKey = monthKeyFor(this);
  next();
});

// Every statement the sync writes arrives through findOneAndUpdate with an
// upsert, so deriving this on save alone would have meant deriving it
// almost never.
cardStatementSchema.pre("findOneAndUpdate", async function (next) {
  const update = (this.getUpdate() as Record<string, unknown> | null) ?? {};
  const set = (update.$set as Record<string, unknown>) ?? {};

  // The dates this reads may be ones the update is setting or ones it is
  // leaving alone, so it has to run against the document as it will be.
  const current = (await this.model.findOne(this.getQuery()).lean()) ?? {};
  const merged = { ...current, ...set } as Parameters<typeof monthKeyFor>[0];

  this.set("monthKey", monthKeyFor(merged));
  next();
});

// One statement per attachment. A sync that runs twice finds this rather
// than creating a second copy, which is the whole defence against a
// statement being reconciled - and its missing lines added - more than once.
//
// Partial rather than sparse, which on a compound index is not the same
// thing at all: sparse skips a document only when *every* indexed field is
// missing, and userId never is - so two statements with no fileHash would
// both index a null and the second would be rejected. The two that have
// none are the attachment too large to be a statement and the one that
// would not download, and neither is rare enough to lose.
cardStatementSchema.index(
  { userId: 1, mailKey: 1 },
  { unique: true, partialFilterExpression: { mailKey: { $type: "string" } } }
);
cardStatementSchema.index(
  { userId: 1, fileHash: 1 },
  { unique: true, partialFilterExpression: { fileHash: { $type: "string" } } }
);
// Kept non-unique. It was the identity and was not stable enough to be one,
// so it is now what it should always have been: a record of where a
// statement came from.
cardStatementSchema.index({ userId: 1, sourceRef: 1 });
cardStatementSchema.index({ userId: 1, statementDate: -1 });
// The shape the statements screen asks for: one card's statements, newest
// month first.
cardStatementSchema.index({ userId: 1, accountId: 1, monthKey: -1 });

export const CardStatement = model<CardStatementDoc>("CardStatement", cardStatementSchema);

/**
 * Something that makes a purchase cheaper, and the answer to "I am at
 * Gucci - do I have anything?"
 *
 * One collection for two kinds, because every lookup wants both and
 * ranking them against each other is the point. A card offer stands until
 * the bank changes it; a coupon is spent once and then gone.
 */
export interface PerkDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  kind: PerkKind;
  title: string;
  /// The card this is on. An offer without one is not an offer; a coupon
  /// without one works on any card.
  accountId?: Types.ObjectId | null;
  /// Merchant patterns, stored lowercase. Empty means it is not tied to a
  /// merchant - which, with no category either, means it applies anywhere.
  merchants: string[];
  categoryId?: Types.ObjectId | null;
  /// One or the other. A percentage is how card offers are written; a flat
  /// amount is how most coupons are.
  percent?: number | null;
  flatMinor?: number | null;
  /// The cap the small print puts on a percentage, and the floor under it.
  maxDiscountMinor?: number | null;
  minSpendMinor?: number | null;
  startsOn?: Date | null;
  expiresOn?: Date | null;
  code?: string | null;
  /// Coupons only. Set means spent, and it stops appearing.
  usedAt?: Date | null;
  /// True for one a model read off a picture that nobody has confirmed.
  ///
  /// It is a real perk either way - it shows up, it answers a lookup, it
  /// can be used. The flag only says where the figures came from, so a
  /// screen can offer them for a glance rather than presenting a machine's
  /// reading of small print as though somebody had typed it.
  needsReview?: boolean;
  /// True for one saved from an offer found online, so a screen can say
  /// that and not "read off a picture".
  foundOnline?: boolean;
  isActive: boolean;
  notes?: string | null;
  /// Where it came from: the app that gave it - Google Pay, PhonePe,
  /// Paytm, CRED - or the bank, when it says.
  source?: string | null;
  /// The terms and conditions, as printed.
  terms?: string | null;
  /// Everything that could be read off the screenshot, kept so the coupon
  /// can be checked against what it actually said.
  extractedText?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const perkSchema = new Schema<PerkDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    kind: { type: String, enum: PERK_KINDS, required: true },
    title: { type: String, required: true, trim: true },
    accountId: { type: Schema.Types.ObjectId, ref: "Account", default: null },
    merchants: { type: [String], default: [] },
    categoryId: { type: Schema.Types.ObjectId, ref: "Category", default: null },
    percent: { type: Number, default: null, min: 0, max: 100 },
    flatMinor: { type: Number, default: null, min: 0 },
    maxDiscountMinor: { type: Number, default: null, min: 0 },
    minSpendMinor: { type: Number, default: null, min: 0 },
    startsOn: { type: Date, default: null },
    expiresOn: { type: Date, default: null },
    code: { type: String, default: null, trim: true },
    usedAt: { type: Date, default: null },
    needsReview: { type: Boolean, default: false },
    foundOnline: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    notes: { type: String, default: null, trim: true },
    source: { type: String, default: null, trim: true },
    terms: { type: String, default: null },
    extractedText: { type: String, default: null },
  },
  { timestamps: true, ...serialization }
);

// Patterns are matched case-insensitively, so they are stored folded once
// here rather than lowercased at every comparison.
perkSchema.pre("save", function (next) {
  this.merchants = this.merchants.map((merchant) => merchant.trim().toLowerCase()).filter(Boolean);
  next();
});

perkSchema.index({ userId: 1, isActive: 1, expiresOn: 1 });

export const Perk = model<PerkDoc>("Perk", perkSchema);

/**
 * The full details of a card, kept so they can be read back.
 *
 * A deliberate line is drawn here. The number, its expiry, the name
 * embossed on it and a free-text note are stored; the CVV is not, and
 * there is no field for one. A CVV is the single thing that turns a
 * stolen number into a transaction someone else can make, it is the one
 * value every card scheme forbids keeping, and it is three digits its
 * owner already knows. Storing it would buy nothing and risk everything.
 *
 * Every stored field is ciphertext. What sits in the clear is only what
 * the screen shows while locked: the last four digits and the network,
 * both of which SpendLog already knows from the account.
 */
export interface CardVaultDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  accountId: Types.ObjectId;
  /// iv.tag.ciphertext, base64, one field each. Separate rather than one
  /// blob so a note can be changed without rewriting the card number.
  /// The card number, or for a bank account the account number.
  number: string;
  expiry?: string | null;
  /// The name on the card, or the account holder's name.
  nameOnCard?: string | null;
  /// A bank account's branch code. Not secret in itself, but it sits next
  /// to the account number and is only any use with it.
  ifsc?: string | null;
  note?: string | null;
  /// Shown while locked, and the only part that is not encrypted.
  last4: string;
  createdAt: Date;
  updatedAt: Date;
}

const cardVaultSchema = new Schema<CardVaultDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    accountId: { type: Schema.Types.ObjectId, ref: "Account", required: true },
    number: { type: String, required: true },
    expiry: { type: String, default: null },
    nameOnCard: { type: String, default: null },
    ifsc: { type: String, default: null },
    note: { type: String, default: null },
    last4: { type: String, required: true },
  },
  {
    timestamps: true,
    ...serialization,
    toJSON: {
      ...serialization.toJSON,
      // Nothing encrypted here is ever serialised by accident. A vault is
      // only read through the route that checks the PIN first, and that
      // route builds its own response out of the decrypted values.
      transform: (doc: unknown, ret: Record<string, unknown>) => {
        serialization.toJSON.transform(doc, ret);
        for (const secret of ["number", "expiry", "nameOnCard", "ifsc", "note"]) delete ret[secret];
        return ret;
      },
    },
  }
);

// One set of details per card.
cardVaultSchema.index({ userId: 1, accountId: 1 }, { unique: true });

export const CardVault = model<CardVaultDoc>("CardVault", cardVaultSchema);

/**
 * A batch of coupon screenshots, being read.
 *
 * One at a time and in the background, because the model takes tens of
 * seconds an image and runs on the same cores as everything else. The job
 * is a document rather than a variable so a client can close the page,
 * come back, and still be told what happened - and so a restart leaves
 * evidence rather than silence.
 */
export type PerkImportStatus = "QUEUED" | "RUNNING" | "DONE" | "FAILED";

export interface PerkImportItem {
  /// What the picture was called, so a failure can name it.
  fileName: string;
  /// Where the bytes are while they wait their turn. Deleted once the job
  /// is over, whether it worked or not.
  path: string;
  status: PerkImportStatus;
  /// The perk it became, or why it did not.
  perkId?: Types.ObjectId | null;
  problem?: string | null;
}

export interface PerkImportDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  status: PerkImportStatus;
  items: Types.DocumentArray<PerkImportItem>;
  /// Why the whole job stopped, as opposed to one picture in it.
  problem?: string | null;
  startedAt?: Date | null;
  finishedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const perkImportItemSchema = new Schema<PerkImportItem>(
  {
    fileName: { type: String, default: "" },
    path: { type: String, required: true },
    status: { type: String, enum: ["QUEUED", "RUNNING", "DONE", "FAILED"], default: "QUEUED" },
    perkId: { type: Schema.Types.ObjectId, ref: "Perk", default: null },
    problem: { type: String, default: null },
  },
  { _id: true }
);

const perkImportSchema = new Schema<PerkImportDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    status: { type: String, enum: ["QUEUED", "RUNNING", "DONE", "FAILED"], default: "QUEUED" },
    items: { type: [perkImportItemSchema], default: [] },
    problem: { type: String, default: null },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true, ...serialization }
);

// The one a client asks about is nearly always the newest.
perkImportSchema.index({ userId: 1, createdAt: -1 });

export const PerkImport = model<PerkImportDoc>("PerkImport", perkImportSchema);

/**
 * An offer found online for one of the user's cards or usual shops.
 *
 * Not a perk: nobody has checked it, and the page it came from may be out
 * of date. It is shown apart, with where it was found, until the user
 * saves it (it becomes a Perk) or dismisses it (it stays, so the next
 * day's search does not bring it back).
 */
export interface DealFindDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  /// What makes two finds the same offer: the shop, the code and the
  /// figure, folded. Unique for a user.
  key: string;
  kind: PerkKind;
  title: string;
  merchant?: string | null;
  accountId?: Types.ObjectId | null;
  percent?: number | null;
  flatMinor?: number | null;
  maxDiscountMinor?: number | null;
  minSpendMinor?: number | null;
  code?: string | null;
  expiresOn?: Date | null;
  /// The site it was read on, and the page.
  sourceName?: string | null;
  sourceUrl?: string | null;
  foundAt: Date;
  dismissedAt?: Date | null;
  savedPerkId?: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const dealFindSchema = new Schema<DealFindDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    key: { type: String, required: true },
    kind: { type: String, enum: PERK_KINDS, required: true },
    title: { type: String, required: true, trim: true },
    merchant: { type: String, default: null, trim: true },
    accountId: { type: Schema.Types.ObjectId, ref: "Account", default: null },
    percent: { type: Number, default: null, min: 0, max: 100 },
    flatMinor: { type: Number, default: null, min: 0 },
    maxDiscountMinor: { type: Number, default: null, min: 0 },
    minSpendMinor: { type: Number, default: null, min: 0 },
    code: { type: String, default: null, trim: true },
    expiresOn: { type: Date, default: null },
    sourceName: { type: String, default: null, trim: true },
    sourceUrl: { type: String, default: null },
    foundAt: { type: Date, required: true },
    dismissedAt: { type: Date, default: null },
    savedPerkId: { type: Schema.Types.ObjectId, ref: "Perk", default: null },
  },
  { timestamps: true, ...serialization }
);

dealFindSchema.index({ userId: 1, key: 1 }, { unique: true });

export const DealFind = model<DealFindDoc>("DealFind", dealFindSchema);

/**
 * Something a credit card gives its holder that is counted, not saved: so
 * many lounge visits a quarter, a fuel surcharge waived up to a cap.
 *
 * COUNT is ticked off by the user, since no bank message says a lounge was
 * visited. FUEL is worked out from the card's own fuel payments. One read
 * off the card's name by a model carries needsReview until it is confirmed.
 */
export interface CardBenefitDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  accountId: Types.ObjectId;
  kind: BenefitKind;
  title: string;
  period: BenefitPeriod;
  /// COUNT: how many a period.
  allowance?: number | null;
  /// FUEL: the share of a fuel payment waived, the most a period, and the
  /// size a payment has to be for the waiver to apply.
  percent?: number | null;
  capMinor?: number | null;
  minTxnMinor?: number | null;
  maxTxnMinor?: number | null;
  /// COUNT: when each was used.
  uses: Date[];
  needsReview: boolean;
  notes?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const cardBenefitSchema = new Schema<CardBenefitDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    accountId: { type: Schema.Types.ObjectId, ref: "Account", required: true },
    kind: { type: String, enum: BENEFIT_KINDS, required: true },
    title: { type: String, required: true, trim: true },
    period: { type: String, enum: BENEFIT_PERIODS, required: true },
    allowance: { type: Number, default: null, min: 0 },
    percent: { type: Number, default: null, min: 0, max: 100 },
    capMinor: { type: Number, default: null, min: 0 },
    minTxnMinor: { type: Number, default: null, min: 0 },
    maxTxnMinor: { type: Number, default: null, min: 0 },
    uses: { type: [Date], default: [] },
    needsReview: { type: Boolean, default: false },
    notes: { type: String, default: null, trim: true },
  },
  { timestamps: true, ...serialization }
);

cardBenefitSchema.index({ userId: 1, accountId: 1 });

export const CardBenefit = model<CardBenefitDoc>("CardBenefit", cardBenefitSchema);

/**
 * Someone the user lends to, splits with, or is paid back by.
 *
 * Picked off the phone's contacts or typed in, and kept here rather than
 * read from the phone each time: a person's balance has to be the same
 * person on the web as on the phone, and a contact renamed on the phone
 * should not orphan what they owe.
 */
export interface ContactDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  name: string;
  /// Digits only, the last ten for an Indian number, so the same person
  /// picked twice - once as +91 98xxx, once as 098xxx - is found again.
  phone?: string | null;
  /// What stood between the user and this person before any transaction
  /// here said so - money handed over long before SpendLog. Positive: they
  /// owe the user. Negative: the user owes them. Everything since is added
  /// on top of it.
  openingBalanceMinor: number;
  createdAt: Date;
  updatedAt: Date;
}

const contactSchema = new Schema<ContactDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    phone: { type: String, default: null },
    openingBalanceMinor: { type: Number, default: 0 },
  },
  { timestamps: true, ...serialization }
);

contactSchema.index(
  { userId: 1, phone: 1 },
  { unique: true, partialFilterExpression: { phone: { $type: "string" } } }
);

export const Contact = model<ContactDoc>("Contact", contactSchema);

/** One family member's part of a payment made for them. */
export interface FamilyPart {
  memberId: Types.ObjectId;
  amountMinor: number;
}

/**
 * Someone in the user's family that payments are made for: a name and how
 * they are related, and - when they are one of the user's contacts too -
 * that contact. Nothing is ever owed by them; this is only so the user
 * knows where the money went.
 */
export interface FamilyMemberDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  name: string;
  /// "Mother", "Brother", ... as the user puts it.
  relation: string;
  phone?: string | null;
  contactId?: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const familyMemberSchema = new Schema<FamilyMemberDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    relation: { type: String, required: true, trim: true, maxlength: 40 },
    phone: { type: String, default: null },
    contactId: { type: Schema.Types.ObjectId, ref: "Contact", default: null },
  },
  { timestamps: true, ...serialization }
);

export const FamilyMember = model<FamilyMemberDoc>("FamilyMember", familyMemberSchema);

/**
 * Part or all of what stood between the user and a person, settled some
 * other way than money: they owed 1,000 and bought the user a 999 watch.
 *
 * Not a transaction, on purpose. Nothing left or reached any account, so
 * there is nothing to count as spending or income and nothing for an
 * account's balance to move by - only the person's balance moves, towards
 * zero.
 */
export interface ContactClearanceDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  contactId: Types.ObjectId;
  /// Always positive. Which way it went is `direction`.
  amountMinor: number;
  /// Fixed when it is recorded, from the balance it cleared: what they
  /// owed (OWED_TO_ME) or what the user owed them (OWED_BY_ME). Later
  /// transactions can carry the balance past zero, and an old clearance
  /// must not change sides when they do.
  direction: ContactClearanceDirection;
  note?: string | null;
  /// The day it was settled, which is not always the day it was written down.
  on: Date;
  createdAt: Date;
  updatedAt: Date;
}

export const CLEARANCE_DIRECTIONS = ["OWED_TO_ME", "OWED_BY_ME"] as const;
export type ContactClearanceDirection = (typeof CLEARANCE_DIRECTIONS)[number];

const contactClearanceSchema = new Schema<ContactClearanceDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    contactId: { type: Schema.Types.ObjectId, ref: "Contact", required: true },
    amountMinor: { type: Number, required: true, min: 1 },
    direction: { type: String, enum: CLEARANCE_DIRECTIONS, required: true },
    note: { type: String, default: null, maxlength: 200 },
    on: { type: Date, required: true },
  },
  { timestamps: true, ...serialization }
);

contactClearanceSchema.index({ userId: 1, contactId: 1, on: -1 });

export const ContactClearance = model<ContactClearanceDoc>("ContactClearance", contactClearanceSchema);


/**
 * The assistant's read of the user's spending, kept for the day.
 *
 * Generated at most once a day unless asked for again: it costs the user's
 * own Gemini quota, and the figures it reads do not move much in an hour.
 */
export interface AiInsightDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  /// The IST day it was made for, YYYY-MM-DD.
  day: string;
  text: string;
  model: string;
  createdAt: Date;
  updatedAt: Date;
}

const aiInsightSchema = new Schema<AiInsightDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    day: { type: String, required: true },
    text: { type: String, required: true },
    model: { type: String, required: true },
  },
  { timestamps: true, ...serialization }
);
aiInsightSchema.index({ userId: 1, day: -1 });

export const AiInsight = model<AiInsightDoc>("AiInsight", aiInsightSchema);

/** One rule of a savings plan. A cap makes it something that can be checked. */
export interface SavingsRule {
  text: string;
  /// The category it watches, by name, when it is about one.
  category?: string | null;
  /// What the category should stay under in a month, when there is a number.
  monthlyCapMinor?: number | null;
}

/**
 * A savings plan the assistant wrote from the user's own spending: a short
 * summary and a handful of rules, the ones with a category and a cap
 * checked against each month as it goes.
 */
export interface SavingsPlanDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  summary: string;
  /// What the plan aims to put aside each month, if it says.
  monthlyTargetMinor?: number | null;
  rules: SavingsRule[];
  model: string;
  createdAt: Date;
  updatedAt: Date;
}

const savingsRuleSchema = new Schema<SavingsRule>(
  {
    text: { type: String, required: true },
    category: { type: String, default: null },
    monthlyCapMinor: { type: Number, default: null, min: 0 },
  },
  { _id: false }
);

const savingsPlanSchema = new Schema<SavingsPlanDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    summary: { type: String, required: true },
    monthlyTargetMinor: { type: Number, default: null },
    rules: { type: [savingsRuleSchema], default: [] },
    model: { type: String, required: true },
  },
  { timestamps: true, ...serialization }
);

export const SavingsPlan = model<SavingsPlanDoc>("SavingsPlan", savingsPlanSchema);

/**
 * The last IPO calendar fetched from IPO Guru, shared by every user.
 *
 * One document. Kept in the database rather than in memory because the
 * free key allows ten calls a day, and a PM2 restart that forgot the last
 * fetch would spend another one. Rows are stored as the server already
 * shaped them (ipos.guru.ts), so nothing here knows IPO Guru's format.
 */
export interface IpoCacheDoc {
  _id: Types.ObjectId;
  key: string;
  rows: unknown[];
  /// When rows were last fetched successfully. Null before the first.
  fetchedAt: Date | null;
  /// The friendly message from the last failed fetch, cleared by a success.
  lastError: string | null;
  lastErrorAt: Date | null;
}

const ipoCacheSchema = new Schema<IpoCacheDoc>({
  key: { type: String, required: true, unique: true },
  rows: { type: [Schema.Types.Mixed], default: [] },
  fetchedAt: { type: Date, default: null },
  lastError: { type: String, default: null },
  lastErrorAt: { type: Date, default: null },
});

export const IpoCache = model<IpoCacheDoc>("IpoCache", ipoCacheSchema);

/** An amount a SIP ran at from a month on (funds.sip.ts). */
export interface FundSipStep {
  /// YYYY-MM-DD; only the month counts.
  fromOn: string;
  amountMinor: number;
  /// The SIP day from then on, when the mandate moved to another date.
  dayOfMonth?: number | null;
}

/** Months with no instalment, from one to another, or until resumed. */
export interface FundSipPause {
  fromOn: string;
  toOn?: string | null;
}

/**
 * A monthly SIP as the user set it up with the fund house, with its
 * history: every change of amount, and the months skipped or paused.
 */
export interface FundSip {
  /// What it started at, the same as the first step's. A row stored
  /// before steps existed has only this, and reads as that one step.
  amountMinor: number;
  dayOfMonth: number;
  /// YYYY-MM-DD, IST. The first instalment is the first SIP day on or after it.
  startOn: string;
  /// The last day an instalment can fall on, when it has stopped or will.
  endOn?: string | null;
  active: boolean;
  /// Oldest first, the first from startOn.
  steps?: FundSipStep[];
  /// YYYY-MM, each a month with no instalment.
  skips?: string[];
  pauses?: FundSipPause[];
}

/**
 * What the user's app or statement said they held on a day: everything up
 * to and including that day, in one figure. Instalments on or before it
 * are inside it and never added again.
 */
export interface FundOpening {
  units: number;
  investedMinor: number;
  asOf: string;
  /// When they started investing, if they know. Only used to place the
  /// invested amount in time for XIRR; see funds.math.ts.
  firstOn?: string | null;
}

/**
 * One mutual fund scheme the user holds, in one folio.
 *
 * Units are never stored here. They are worked out on every read from the
 * opening snapshot, the SIP schedule and the linked debits (funds.math.ts),
 * so changing a SIP's start date or linking a debit can't leave a stale
 * total behind.
 */
export interface FundHoldingDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  /// AMFI's scheme code, the key mfapi.in and NAVAll.txt both use.
  schemeCode: number;
  schemeName: string;
  fundHouse: string;
  /// AMFI's own wording, e.g. "Equity Scheme - Flexi Cap Fund".
  category: string;
  isDirect: boolean;
  isGrowth: boolean;
  folio?: string | null;
  sip?: FundSip | null;
  opening?: FundOpening | null;
  /// A fixed commitment of kind SIP whose matched debits count as this
  /// holding's instalments - connected by the user, never guessed.
  commitmentId?: Types.ObjectId | null;
  /// What each purchase loses before it buys units - stamp duty, a
  /// platform's fee - as the user sets it: so much a purchase, or a
  /// percentage of it. Null is nothing.
  purchaseCharge?: FundCharge | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface FundCharge {
  /// So much off every purchase, in paise.
  fixedMinor?: number | null;
  /// Or this percentage of it.
  percent?: number | null;
}

const fundChargeSchema = new Schema<FundCharge>(
  {
    fixedMinor: { type: Number, default: null, min: 1 },
    percent: { type: Number, default: null, min: 0 },
  },
  { _id: false }
);

const fundSipStepSchema = new Schema<FundSipStep>(
  {
    fromOn: { type: String, required: true },
    amountMinor: { type: Number, required: true, min: 1 },
    dayOfMonth: { type: Number, default: null, min: 1, max: 31 },
  },
  { _id: false }
);

const fundSipPauseSchema = new Schema<FundSipPause>(
  {
    fromOn: { type: String, required: true },
    toOn: { type: String, default: null },
  },
  { _id: false }
);

const fundSipSchema = new Schema<FundSip>(
  {
    amountMinor: { type: Number, required: true, min: 1 },
    dayOfMonth: { type: Number, required: true, min: 1, max: 31 },
    startOn: { type: String, required: true },
    endOn: { type: String, default: null },
    active: { type: Boolean, default: true },
    // No default: a row without steps is one the backfill hasn't reached
    // (funds.backfill.ts), and every reader treats it as one step anyway.
    steps: { type: [fundSipStepSchema], default: undefined },
    skips: { type: [String], default: undefined },
    pauses: { type: [fundSipPauseSchema], default: undefined },
  },
  { _id: false }
);

const fundOpeningSchema = new Schema<FundOpening>(
  {
    units: { type: Number, required: true, min: 0 },
    investedMinor: { type: Number, required: true, min: 0 },
    asOf: { type: String, required: true },
    firstOn: { type: String, default: null },
  },
  { _id: false }
);

const fundHoldingSchema = new Schema<FundHoldingDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    schemeCode: { type: Number, required: true },
    schemeName: { type: String, required: true },
    fundHouse: { type: String, default: "" },
    category: { type: String, default: "" },
    isDirect: { type: Boolean, default: false },
    isGrowth: { type: Boolean, default: true },
    folio: { type: String, default: null, trim: true },
    sip: { type: fundSipSchema, default: null },
    opening: { type: fundOpeningSchema, default: null },
    commitmentId: { type: Schema.Types.ObjectId, ref: "FixedCommitment", default: null },
    purchaseCharge: { type: fundChargeSchema, default: null },
  },
  { timestamps: true, ...serialization }
);
fundHoldingSchema.index({ userId: 1, schemeCode: 1, folio: 1 }, { unique: true });

export const FundHolding = model<FundHoldingDoc>("FundHolding", fundHoldingSchema);

/**
 * Something the user told us happened to a holding: a debit linked to it,
 * a one-off purchase, or a redemption. Scheduled SIP instalments and the
 * opening snapshot are not stored - they are worked out from the holding
 * itself, which is how a linked debit can stand in for the instalment of
 * the same month without anything having to be deleted.
 */
export interface FundTxnDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  holdingId: Types.ObjectId;
  kind: StoredFundTxnKind;
  /// YYYY-MM-DD, IST.
  on: string;
  amountMinor: number;
  /// Given for a redemption, or a purchase whose units are known. Otherwise
  /// worked out from the NAV on the day.
  units?: number | null;
  /// On LINKED: the debit. Its own date and amount are what count, so an
  /// edit to the transaction flows through.
  transactionId?: Types.ObjectId | null;
  /// On LINKED: how much of the debit bought this fund, when one payment
  /// went into several. Null is all of it - every link from before - and
  /// then the payment's own amount is what counts.
  partMinor?: number | null;
  createdAt: Date;
  updatedAt: Date;
}

const fundTxnSchema = new Schema<FundTxnDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    holdingId: { type: Schema.Types.ObjectId, ref: "FundHolding", required: true, index: true },
    kind: { type: String, enum: STORED_FUND_TXN_KINDS, required: true },
    on: { type: String, required: true },
    amountMinor: { type: Number, required: true, min: 0 },
    units: { type: Number, default: null },
    transactionId: { type: Schema.Types.ObjectId, ref: "Transaction", default: null },
    partMinor: { type: Number, default: null, min: 1 },
  },
  { timestamps: true, ...serialization }
);
// A debit can be split across funds, but is linked to each one once.
fundTxnSchema.index(
  { userId: 1, transactionId: 1, holdingId: 1 },
  { unique: true, partialFilterExpression: { transactionId: { $type: "objectId" } } }
);

export const FundTxn = model<FundTxnDoc>("FundTxn", fundTxnSchema);

/**
 * One scheme's NAV history from mfapi.in, shared by every user who holds
 * it. Two parallel arrays, oldest first, because a fund can have twenty
 * years of trading days and an array of objects is three times the size.
 */
export interface FundNavDoc {
  _id: Types.ObjectId;
  schemeCode: number;
  schemeName: string;
  fundHouse: string;
  schemeType: string;
  category: string;
  isin: string | null;
  /// YYYY-MM-DD, ascending.
  days: string[];
  navs: number[];
  fetchedAt: Date | null;
  lastError: string | null;
  lastErrorAt: Date | null;
}

const fundNavSchema = new Schema<FundNavDoc>({
  schemeCode: { type: Number, required: true, unique: true },
  schemeName: { type: String, default: "" },
  fundHouse: { type: String, default: "" },
  schemeType: { type: String, default: "" },
  category: { type: String, default: "" },
  isin: { type: String, default: null },
  days: { type: [String], default: [] },
  navs: { type: [Number], default: [] },
  fetchedAt: { type: Date, default: null },
  lastError: { type: String, default: null },
  lastErrorAt: { type: Date, default: null },
});

export const FundNav = model<FundNavDoc>("FundNav", fundNavSchema);

/**
 * Shared, server-wide fund data that isn't one scheme's: the category peer
 * table built from AMFI's files ("peers"), and the daily refresh's guard
 * ("daily"). Same shape as IpoCache, for the same reason - a restart must
 * not forget that today's fetch already happened.
 */
export interface FundCacheDoc {
  _id: Types.ObjectId;
  key: string;
  data: unknown;
  fetchedAt: Date | null;
  lastError: string | null;
  lastErrorAt: Date | null;
  /// Set by whichever process is running the job, so a second one (PM2
  /// cluster, or a restart mid-run) leaves it alone.
  claimedAt: Date | null;
}

const fundCacheSchema = new Schema<FundCacheDoc>({
  key: { type: String, required: true, unique: true },
  data: { type: Schema.Types.Mixed, default: null },
  fetchedAt: { type: Date, default: null },
  lastError: { type: String, default: null },
  lastErrorAt: { type: Date, default: null },
  claimedAt: { type: Date, default: null },
});

export const FundCache = model<FundCacheDoc>("FundCache", fundCacheSchema);

/**
 * Something to save up for: a target amount by a date, met by the holdings
 * put towards it plus anything already saved elsewhere.
 */
export interface GoalDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  name: string;
  targetMinor: number;
  /// YYYY-MM-DD, IST.
  targetOn: string;
  holdingIds: Types.ObjectId[];
  /// Money already put aside outside the linked holdings - a savings
  /// account, an FD.
  savedMinor: number;
  createdAt: Date;
  updatedAt: Date;
}

const goalSchema = new Schema<GoalDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true },
    targetMinor: { type: Number, required: true, min: 1 },
    targetOn: { type: String, required: true },
    holdingIds: { type: [Schema.Types.ObjectId], default: [] },
    savedMinor: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true, ...serialization }
);

export const Goal = model<GoalDoc>("Goal", goalSchema);

/**
 * One day's IBJA gold and silver rates, the same for every user: gold per
 * 10 g and silver per kg in whole rupees, as IBJA quotes them. The latest
 * quote of the day (PM once out); for a day only known from IBJA's history
 * the quote is "CLOSE" and 18K is not given. See modules/metals.
 */
export interface MetalRateDoc {
  _id: Types.ObjectId;
  /// YYYY-MM-DD, IST.
  day: string;
  gold999: number | null;
  gold916: number | null;
  gold750: number | null;
  silver999: number | null;
  session: "AM" | "PM" | "CLOSE";
  /// When the day's notification went out, so it goes once.
  notifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const metalRateSchema = new Schema<MetalRateDoc>(
  {
    day: { type: String, required: true, unique: true },
    gold999: { type: Number, default: null },
    gold916: { type: Number, default: null },
    gold750: { type: Number, default: null },
    silver999: { type: Number, default: null },
    session: { type: String, enum: ["AM", "PM", "CLOSE"], required: true },
    notifiedAt: { type: Date, default: null },
  },
  { timestamps: true, ...serialization }
);

export const MetalRate = model<MetalRateDoc>("MetalRate", metalRateSchema);

export const METAL_PURITIES = ["24K", "22K", "18K", "SILVER"] as const;
export type MetalPurity = (typeof METAL_PURITIES)[number];
export const METAL_HOLDING_KINDS = ["DIGITAL", "JEWELLERY", "OTHER"] as const;

/**
 * Gold or silver the user owns, kept in grams: what they held when they
 * started (openingGrams, and what it cost them if they know), plus every
 * purchase since - a payment marked as one, its grams worked out from that
 * day's rate (see modules/metals/metals.holdings.ts). Valued every day at
 * IBJA's rate for its purity.
 */
export interface MetalHoldingDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  name: string;
  purity: MetalPurity;
  kind: (typeof METAL_HOLDING_KINDS)[number];
  openingGrams: number;
  /// What the opening grams cost, when known. Without it the gain is only
  /// worked out on purchases made since.
  openingInvestedMinor: number | null;
  openingAt: Date;
  /// Who a purchase is paid to ("SafeGold", the jeweller), as the bank
  /// names them: a payment to them is put down as a purchase by itself.
  payee: string | null;
  /// A monthly SIP into it, kept exactly as a fund's is (funds.sip.ts):
  /// each month's instalment buys grams at that day's rate with GST, and a
  /// real payment for it replaces it. See modules/metals/metals.sip.ts.
  sip?: FundSip | null;
  /// A fixed commitment of kind SIP whose matched debits count as this
  /// holding's purchases - connected by the user, never guessed.
  commitmentId?: Types.ObjectId | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const metalHoldingSchema = new Schema<MetalHoldingDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true },
    purity: { type: String, enum: METAL_PURITIES, required: true },
    kind: { type: String, enum: METAL_HOLDING_KINDS, default: "OTHER" },
    openingGrams: { type: Number, required: true, min: 0 },
    openingInvestedMinor: { type: Number, default: null, min: 0 },
    openingAt: { type: Date, required: true },
    payee: { type: String, default: null, trim: true },
    sip: { type: fundSipSchema, default: null },
    commitmentId: { type: Schema.Types.ObjectId, ref: "FixedCommitment", default: null },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, ...serialization }
);

export const MetalHolding = model<MetalHoldingDoc>("MetalHolding", metalHoldingSchema);

export const DEPOSIT_KINDS = ["RD", "FD"] as const;
export type DepositKind = (typeof DEPOSIT_KINDS)[number];

/**
 * A recurring or fixed deposit, kept as a running total - no interest, no
 * maturity date, by the user's choice. The total is what they last said
 * it was (baselineMinor, as of baselineAt) plus every payment put into it
 * since; saying a new total moves the baseline, the way an account's
 * opening balance works.
 */
export interface DepositDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  name: string;
  kind: DepositKind;
  /// Where it is held: the bank, the post office, an agent.
  institution: string | null;
  /// What goes in each month, on an RD. Shown beside it; the total only
  /// grows by payments actually put in.
  monthlyMinor: number | null;
  baselineMinor: number;
  baselineAt: Date;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const depositSchema = new Schema<DepositDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true },
    kind: { type: String, enum: DEPOSIT_KINDS, required: true },
    institution: { type: String, default: null, trim: true },
    monthlyMinor: { type: Number, default: null, min: 0 },
    baselineMinor: { type: Number, required: true, min: 0 },
    baselineAt: { type: Date, required: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, ...serialization }
);

export const Deposit = model<DepositDoc>("Deposit", depositSchema);

/** Money added to a goal by hand, or taken out of it (negative). */
export interface GoalAdjustment {
  amountMinor: number;
  on: Date;
  note: string | null;
}

const goalAdjustmentSchema = new Schema<GoalAdjustment>(
  {
    amountMinor: { type: Number, required: true },
    on: { type: Date, required: true },
    note: { type: String, default: null, trim: true },
  },
  { _id: false }
);

/**
 * Something small being saved up for - a PS5 by next October. The money
 * sits in a savings account; the goal is what part of it is spoken for.
 * What it has is openingMinor, plus transfers marked for it (a
 * transaction's goalParts), plus adjustments typed in by hand.
 */
export interface SavingsGoalDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  name: string;
  targetMinor: number;
  /// The day it is wanted by, YYYY-MM-DD.
  targetOn: string;
  /// The savings account the money is kept in. Shown on it as spoken for.
  accountId: Types.ObjectId | null;
  /// Already put aside when the goal was made.
  openingMinor: number;
  adjustments: GoalAdjustment[];
  /// False once bought or given up: kept for the record, no longer spoken for.
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const savingsGoalSchema = new Schema<SavingsGoalDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true },
    targetMinor: { type: Number, required: true, min: 1 },
    targetOn: { type: String, required: true },
    accountId: { type: Schema.Types.ObjectId, ref: "Account", default: null },
    openingMinor: { type: Number, default: 0, min: 0 },
    adjustments: { type: [goalAdjustmentSchema], default: [] },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, ...serialization }
);

export const SavingsGoal = model<SavingsGoalDoc>("SavingsGoal", savingsGoalSchema);

/**
 * The assistant's read of the user's funds, kept for the day like
 * AiInsight. Stored already validated: every fund in it is one the
 * server offered.
 */
export interface FundAdviceDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  /// The IST day it was made for, YYYY-MM-DD.
  day: string;
  advice: unknown;
  model: string;
  createdAt: Date;
  updatedAt: Date;
}

const fundAdviceSchema = new Schema<FundAdviceDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    day: { type: String, required: true },
    advice: { type: Schema.Types.Mixed, required: true },
    model: { type: String, required: true },
  },
  { timestamps: true, ...serialization }
);
fundAdviceSchema.index({ userId: 1, day: -1 });

export const FundAdvice = model<FundAdviceDoc>("FundAdvice", fundAdviceSchema);

/**
 * The bank's own figure for what an account held at a moment, from
 * somewhere other than a transaction's SMS: a bank statement's closing
 * balance, or a number typed in off the bank's app.
 *
 * Read by the passbook exactly as a stated balance on a transaction is -
 * the app's running balance at that moment is compared with it, and a gap
 * is a transaction SpendLog never saw. It has no amount of its own and
 * moves nothing; it only says what was true.
 */
export interface BalanceCheckpointDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  accountId: Types.ObjectId;
  /// The instant the balance was true at. Everything on or before it is
  /// in the figure.
  on: Date;
  balanceMinor: number;
  source: BalanceCheckpointSource;
  /// The statement it was read off, so re-reading that statement updates
  /// this rather than adding a second, and forgetting it takes this with it.
  statementId?: Types.ObjectId | null;
  note?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const balanceCheckpointSchema = new Schema<BalanceCheckpointDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    accountId: { type: Schema.Types.ObjectId, ref: "Account", required: true },
    on: { type: Date, required: true },
    balanceMinor: { type: Number, required: true },
    source: { type: String, enum: BALANCE_CHECKPOINT_SOURCES, required: true },
    statementId: { type: Schema.Types.ObjectId, ref: "CardStatement", default: null },
    note: { type: String, default: null, maxlength: 120 },
  },
  { timestamps: true, ...serialization }
);
balanceCheckpointSchema.index({ userId: 1, accountId: 1, on: 1 });
// One checkpoint per statement, however many times it is reconciled.
balanceCheckpointSchema.index(
  { userId: 1, statementId: 1 },
  { unique: true, partialFilterExpression: { statementId: { $type: "objectId" } } }
);

export const BalanceCheckpoint = model<BalanceCheckpointDoc>("BalanceCheckpoint", balanceCheckpointSchema);

/**
 * The nightly check found an account's running balance off from the
 * bank's latest figure for it, and said so.
 *
 * One alert per distinct gap: the same account, the same drift, measured at
 * the same stated row, is one problem however many nights it is still
 * there. A new stated balance or a different gap is a new alert.
 */
export interface BalanceAlertDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  accountId: Types.ObjectId;
  /// The bank's figure less the app's, at the stated row. Negative when
  /// the app shows more than the bank.
  driftMinor: number;
  statedMinor: number;
  expectedMinor: number;
  /// When the bank's figure was true.
  statedAt: Date;
  /// Where the drift was first seen to begin, where the passbook can say.
  since?: Date | null;
  seenAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const balanceAlertSchema = new Schema<BalanceAlertDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    accountId: { type: Schema.Types.ObjectId, ref: "Account", required: true },
    driftMinor: { type: Number, required: true },
    statedMinor: { type: Number, required: true },
    expectedMinor: { type: Number, required: true },
    statedAt: { type: Date, required: true },
    since: { type: Date, default: null },
    seenAt: { type: Date, default: null },
  },
  { timestamps: true, ...serialization }
);
balanceAlertSchema.index({ userId: 1, seenAt: 1, createdAt: -1 });
balanceAlertSchema.index({ userId: 1, accountId: 1, statedAt: 1, driftMinor: 1 }, { unique: true });

export const BalanceAlert = model<BalanceAlertDoc>("BalanceAlert", balanceAlertSchema);

/**
 * Money that came into an account without SpendLog seeing it: between two
 * of the bank's own figures for the account, the balance rose by more than
 * the rows in between explain.
 *
 * Not a transaction. Until the user says what it was it counts as nothing
 * - not income, not in the savings bucket - and lives only as a to-do and
 * as a provisional line in the passbook, so the running balance there
 * agrees with the bank. Answering it writes the real row.
 *
 * One per gap between two particular stated figures (key), so finding the
 * same gap again finds this rather than adding a second.
 */
export interface MissingCreditDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  accountId: Types.ObjectId;
  amountMinor: number;
  /// The window the money arrived in: after the first figure, up to and
  /// including the moment of the second.
  after: Date;
  before: Date;
  /// The two figures. A transaction whose message stated a balance, a
  /// checkpoint, or - for the first - the starting balance (both null).
  afterTransactionId?: Types.ObjectId | null;
  afterCheckpointId?: Types.ObjectId | null;
  beforeTransactionId?: Types.ObjectId | null;
  beforeCheckpointId?: Types.ObjectId | null;
  /// The two figures as one string, unique per account.
  key: string;
  status: MissingCreditStatus;
  /// How it was answered, or gap_closed when rows added since explain it.
  resolvedAs?: MissingCreditResolution | null;
  resolvedTransactionId?: Types.ObjectId | null;
  /// "user", or "fresh_start" when a fresh start made it moot.
  dismissedReason?: string | null;
  closedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const missingCreditSchema = new Schema<MissingCreditDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    accountId: { type: Schema.Types.ObjectId, ref: "Account", required: true },
    amountMinor: { type: Number, required: true, min: 1 },
    after: { type: Date, required: true },
    before: { type: Date, required: true },
    afterTransactionId: { type: Schema.Types.ObjectId, ref: "Transaction", default: null },
    afterCheckpointId: { type: Schema.Types.ObjectId, ref: "BalanceCheckpoint", default: null },
    beforeTransactionId: { type: Schema.Types.ObjectId, ref: "Transaction", default: null },
    beforeCheckpointId: { type: Schema.Types.ObjectId, ref: "BalanceCheckpoint", default: null },
    key: { type: String, required: true },
    status: { type: String, enum: MISSING_CREDIT_STATUSES, default: "open" },
    resolvedAs: { type: String, enum: [...MISSING_CREDIT_ANSWERS, "gap_closed"], default: null },
    resolvedTransactionId: { type: Schema.Types.ObjectId, ref: "Transaction", default: null },
    dismissedReason: { type: String, default: null },
    closedAt: { type: Date, default: null },
  },
  { timestamps: true, ...serialization }
);
missingCreditSchema.index({ accountId: 1, key: 1 }, { unique: true });
missingCreditSchema.index({ userId: 1, status: 1, before: -1 });

export const MissingCredit = model<MissingCreditDoc>("MissingCredit", missingCreditSchema);

/**
 * When a daily job last ran, and whether a process is running it now.
 *
 * The guard that makes a job once a day however often it is asked and
 * however many times PM2 restarts the server: the same shape the fund
 * refresh keeps for itself in FundCache, for jobs that have no cache of
 * their own to keep it in.
 */
export interface JobRunDoc {
  key: string;
  ranAt?: Date | null;
  claimedAt?: Date | null;
  lastError?: string | null;
}

const jobRunSchema = new Schema<JobRunDoc>({
  key: { type: String, required: true, unique: true },
  ranAt: { type: Date, default: null },
  claimedAt: { type: Date, default: null },
  lastError: { type: String, default: null },
});

export const JobRun = model<JobRunDoc>("JobRun", jobRunSchema);

/**
 * A savings game: a way of putting money into the savings account a
 * little at a time (see modules/games). The tile games (the 365 Challenge,
 * the 52-week ladder) run a calendar year, tile n worth n units times the
 * multiplier; the others (no-spend days, round-up jar, leftover sweep,
 * merchant detox, raise matching) ask for amounts and run until left.
 *
 * What is paid is never typed in. It is the transfers into the game's
 * account during its span, each claiming what it paid for (a
 * SavingsGameClaim), worked out from the ledger whenever the game is read
 * - so a transfer deleted or corrected anywhere puts its tiles back.
 *
 * Every game is opt-in: this document is the user's enrolment, made when
 * they press Start. Without one, nothing about the game runs for them -
 * no matching, no suggestions, no reminders. Leaving (leftAt) stops all
 * of it and freezes the game as it stood, its claims kept unless the user
 * chose to release them.
 */
// The one list of kinds the schema accepts, in the order the games list
// shows them; what each is lives in modules/games/savingsGames.rules.ts
// (GAME_KINDS). The tile games (a board of tiles, one game a calendar
// year) come first; the rest ask for amounts ("transfer ₹X") and run
// from the day they are started until the user leaves.
export const SAVINGS_GAME_KINDS = [
  "DAY_365",
  "WEEK_52",
  "NO_SPEND",
  "ROUND_UP",
  "LEFTOVER_SWEEP",
  "MERCHANT_DETOX",
  "RAISE_MATCH",
] as const;
export type SavingsGameKind = (typeof SAVINGS_GAME_KINDS)[number];

/// How a transfer came to be claimed: it was the amount of a plan, of
/// exactly one open tile, a split the user accepted, or what they chose.
/// ACCEPTED: on a game without tiles, counted as it was, for no plan.
export const GAME_CLAIM_HOWS = ["PLAN", "EXACT", "SPLIT", "CHOSEN", "ACCEPTED"] as const;
export type GameClaimHow = (typeof GAME_CLAIM_HOWS)[number];

/// A plan is open until a transfer of its total pays it, the user cancels
/// it, or a tile in it is paid some other way.
export const GAME_PLAN_STATUSES = ["OPEN", "PAID", "CANCELLED"] as const;
export type GamePlanStatus = (typeof GAME_PLAN_STATUSES)[number];

/**
 * "Transfer ₹X to savings": an amount a game asked for, which a transfer
 * of exactly that amount pays. Tiles on a tile game; a game that asks for
 * an amount without tiles (a round-up, a sweep) leaves them empty.
 */
export interface GamePlan {
  _id: Types.ObjectId;
  tiles: number[];
  /// What to transfer for it; a transfer of exactly this pays it.
  totalMinor: number;
  status: GamePlanStatus;
  /// The transfer that paid it.
  transactionId?: Types.ObjectId | null;
  /// On a game without tiles, what the plan is for, so the game can tell
  /// whether it already asked: "sweep:2027-03" for March's leftover,
  /// "raise:2027-04", "nospend:2027-05-02", "roundup:2027-05-09:0",
  /// "detox:<id>:0". Null on a tile game's plans.
  key?: string | null;
  /// How the app names it ("March's leftover").
  label?: string | null;
  createdAt: Date;
  closedAt?: Date | null;
}

/// A round-up step in force from a day: payments that day on round up to
/// the next multiple of stepMinor.
export interface RoundUpStep {
  from: string;
  stepMinor: number;
}

/**
 * What a game without tiles was set up with. Each kind reads only its own
 * fields; the rest stay unset.
 */
export interface SavingsGameSettings {
  /// NO_SPEND: no-spend days aimed for in a calendar month.
  monthlyTarget?: number | null;
  /// NO_SPEND: offer to move the average day's spending on a day with none.
  suggestMove?: boolean | null;
  /// ROUND_UP: the step, and every change of it, oldest first. A payment
  /// rounds up by the step in force on its day.
  roundSteps?: RoundUpStep[];
  /// RAISE_MATCH: the share of the raise saved each month, in percent.
  sharePercent?: number | null;
  /// RAISE_MATCH: the salary before and after the raise, a month's worth.
  oldSalaryMinor?: number | null;
  newSalaryMinor?: number | null;
  /// RAISE_MATCH: found in the salary credits, or typed in by the user.
  raiseSource?: "DETECTED" | "MANUAL" | null;
  /// RAISE_MATCH: the first of the user's months (budget.months key) whose
  /// share is asked for.
  raiseFromMonth?: string | null;
}

export const DETOX_TARGETS = ["MERCHANT", "CATEGORY"] as const;
export type DetoxTarget = (typeof DETOX_TARGETS)[number];

/**
 * MERCHANT_DETOX: 30 days with a cap on one merchant or one category. The
 * baseline is worked out once, at the start, so it does not drift with
 * the spending it is measured against.
 */
export interface GameDetox {
  _id: Types.ObjectId;
  target: DetoxTarget;
  /// The merchant, as the merchant list names it; matched without case.
  merchant?: string | null;
  categoryId?: Types.ObjectId | null;
  /// The merchant or category name, as it read at the start.
  label: string;
  /// At most this much in the 30 days; 0 is quitting it outright.
  capMinor: number;
  /// First and last day (YYYY-MM-DD, IST), both included: 30 days.
  startOn: string;
  endOn: string;
  /// Average spend on it a month over the three full months before.
  baselineMinor: number;
  /// Stopped early by the user.
  stoppedAt?: Date | null;
  createdAt: Date;
}

export interface SavingsGameDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  kind: SavingsGameKind;
  /// A tile game: the calendar year it runs, 1 January to 31 December.
  /// Any other: the year it was started (it runs until left).
  year: number;
  /// Each tile is worth this many times its base value. Changeable only
  /// while nothing is paid. 1 on a game without tiles.
  multiplier: number;
  /// The savings account the money goes into.
  accountId: Types.ObjectId;
  /// The day it was started (YYYY-MM-DD, IST), or 1 January for a game
  /// started the year before. Transfers from before it are not claimed by
  /// themselves; they wait in "not counted yet" for the user to say.
  startedOn: string;
  plans: GamePlan[];
  /// Transfers into savings the user said are not for this game.
  ignoredTransactionIds: Types.ObjectId[];
  /// A game without tiles: how it was set up.
  settings?: SavingsGameSettings;
  /// MERCHANT_DETOX: every detox, running or done.
  detoxes?: GameDetox[];
  /// When the user left the game. Set, it is frozen: read-only history,
  /// matched against nothing, suggesting nothing.
  leftAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const gamePlanSchema = new Schema<GamePlan>({
  tiles: { type: [Number], default: [] },
  totalMinor: { type: Number, required: true, min: 1 },
  status: { type: String, enum: GAME_PLAN_STATUSES, default: "OPEN" },
  transactionId: { type: Schema.Types.ObjectId, ref: "Transaction", default: null },
  key: { type: String, default: null },
  label: { type: String, default: null },
  createdAt: { type: Date, required: true },
  closedAt: { type: Date, default: null },
});

const gameSettingsSchema = new Schema<SavingsGameSettings>(
  {
    monthlyTarget: { type: Number, default: null, min: 1, max: 31 },
    suggestMove: { type: Boolean, default: null },
    roundSteps: { type: [new Schema<RoundUpStep>({ from: String, stepMinor: Number }, { _id: false })], default: undefined },
    sharePercent: { type: Number, default: null, min: 1, max: 100 },
    oldSalaryMinor: { type: Number, default: null, min: 0 },
    newSalaryMinor: { type: Number, default: null, min: 0 },
    raiseSource: { type: String, enum: ["DETECTED", "MANUAL"], default: null },
    raiseFromMonth: { type: String, default: null },
  },
  { _id: false }
);

const gameDetoxSchema = new Schema<GameDetox>({
  target: { type: String, enum: DETOX_TARGETS, required: true },
  merchant: { type: String, default: null },
  categoryId: { type: Schema.Types.ObjectId, ref: "Category", default: null },
  label: { type: String, required: true },
  capMinor: { type: Number, required: true, min: 0 },
  startOn: { type: String, required: true },
  endOn: { type: String, required: true },
  baselineMinor: { type: Number, required: true, min: 0 },
  stoppedAt: { type: Date, default: null },
  createdAt: { type: Date, required: true },
});

const savingsGameSchema = new Schema<SavingsGameDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    kind: { type: String, enum: SAVINGS_GAME_KINDS, required: true },
    year: { type: Number, required: true },
    multiplier: { type: Number, required: true, min: 1, max: 100 },
    accountId: { type: Schema.Types.ObjectId, ref: "Account", required: true },
    startedOn: { type: String, required: true },
    plans: { type: [gamePlanSchema], default: [] },
    ignoredTransactionIds: { type: [Schema.Types.ObjectId], default: [] },
    settings: { type: gameSettingsSchema, default: () => ({}) },
    detoxes: { type: [gameDetoxSchema], default: [] },
    leftAt: { type: Date, default: null },
  },
  { timestamps: true, ...serialization }
);
// One game of each kind a year. (A game without tiles is kept to one of
// its kind altogether by the route that starts it.)
savingsGameSchema.index({ userId: 1, kind: 1, year: 1 }, { unique: true });

export const SavingsGame = model<SavingsGameDoc>("SavingsGame", savingsGameSchema);

/**
 * A transfer into savings counted by a savings game, and what it paid
 * there: tiles on a tile game, or just the amount on a game without them.
 *
 * Its own collection, unique by transaction, so one transfer is only ever
 * counted by one game, whichever kind. Every game reads the transfers into
 * its account less those another game holds (see transfersInto).
 */
export interface SavingsGameClaimDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  gameId: Types.ObjectId;
  transactionId: Types.ObjectId;
  tiles: number[];
  /// The transfer's amount when it was claimed. A transfer whose amount
  /// has changed since lets its tiles go.
  amountMinor: number;
  how: GameClaimHow;
  planId?: Types.ObjectId | null;
  /// The transfer's IST day and how it read, kept so a game the user has
  /// left can still show its history without reading the ledger.
  on: string;
  label: string;
  claimedAt: Date;
}

const savingsGameClaimSchema = new Schema<SavingsGameClaimDoc>({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  gameId: { type: Schema.Types.ObjectId, ref: "SavingsGame", required: true, index: true },
  transactionId: { type: Schema.Types.ObjectId, ref: "Transaction", required: true, unique: true },
  tiles: { type: [Number], default: [] },
  amountMinor: { type: Number, required: true, min: 1 },
  how: { type: String, enum: GAME_CLAIM_HOWS, required: true },
  planId: { type: Schema.Types.ObjectId, default: null },
  on: { type: String, required: true },
  label: { type: String, default: "Transfer" },
  claimedAt: { type: Date, required: true },
});

export const SavingsGameClaim = model<SavingsGameClaimDoc>("SavingsGameClaim", savingsGameClaimSchema);

// ---------------------------------------------------------------------------
// Rewards
// ---------------------------------------------------------------------------

/// PING is not a reward: it marks that a shop was mentioned this week, so
/// it is not mentioned again. It carries no coins.
export const REWARD_EVENT_KINDS = ["CHECKIN", "NAMED", "SORTED", "SAVED", "LOGGED", "FREEZE", "PING"] as const;
export type RewardEventKind = (typeof REWARD_EVENT_KINDS)[number];

/**
 * One line in somebody's coin ledger: coins earned for a job done, or
 * spent on a streak freeze (a negative amount).
 *
 * Everything else about rewards - the balance, the streak, the level, the
 * badges - is added up from these whenever it is asked for, so there is no
 * second figure to drift out of step. `ref` is what the coins were for
 * (a day, a transaction), and the three together are unique: the same job
 * is never paid twice, however many times it is reported.
 */
export interface RewardEventDoc {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  kind: RewardEventKind;
  ref: string;
  coins: number;
  /// The IST day it counts on.
  day: string;
  at: Date;
}

const rewardEventSchema = new Schema<RewardEventDoc>({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  kind: { type: String, enum: REWARD_EVENT_KINDS, required: true },
  ref: { type: String, required: true },
  coins: { type: Number, required: true },
  day: { type: String, required: true },
  at: { type: Date, required: true },
});
rewardEventSchema.index({ userId: 1, kind: 1, ref: 1 }, { unique: true });
rewardEventSchema.index({ userId: 1, day: 1 });

export const RewardEvent = model<RewardEventDoc>("RewardEvent", rewardEventSchema);
