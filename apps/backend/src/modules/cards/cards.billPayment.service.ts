import { HydratedDocument, Types } from "mongoose";
import { runOncePerUser } from "../../backfill";
import { Account, Transaction, TransactionDoc } from "../../models";
import { AccountType } from "../../types";
import { findAccount, resolveAccount } from "../../parsing/accounts";
import { billPaymentAccount, ParsedTransaction, parseTransactionText } from "../../parsing/parser";
import { transferCategoryId } from "../categories/categories.system";
import {
  BillCard,
  CARD_POSTS_AFTER_DAYS,
  CARD_POSTS_BEFORE_DAYS,
  CardBillMatch,
  recogniseCardBill,
} from "./cards.billPayment";
import { ensureCardBillLeg } from "./cards.billLeg";
import { autoDiscountLimit, AUTO_DISCOUNT_MAX_MINOR, cardSideMinor, looksDiscounted } from "./cards.discount";

/**
 * Marking card bill payments as they arrive, and in what was imported
 * before they were recognised.
 *
 * What a recognised payment becomes:
 *
 *   bank side, card known    cardPaymentFor = that card. Counts nothing
 *                            (CARD_BILL), and the bill reads as paid.
 *   bank side, card unknown  a transfer to an account SpendLog does not
 *                            know. Still counts nothing, and links to no
 *                            card, because a wrong card would mark the
 *                            wrong bill paid. The same shape a transfer
 *                            typed in by hand with no other account has.
 *   card side                a transfer in. Money arriving on a card is not
 *                            income, and must stay out of the savings
 *                            bucket's extra income as much as the totals.
 *
 * The two sides of one payment are then paired (transferPairId), the way
 * detectSelfTransfer pairs a transfer - only over days rather than ten
 * minutes, since an issuer can take two working days to post it. Pairing
 * is also how an unknown card becomes known: the card side says which card
 * the money landed on.
 *
 * All of it is written with save(), so the counted amount is worked out by
 * the same hook as every other write.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** What recognising needs to know about a user's accounts, loaded once. */
export interface CardBillContext {
  cards: BillCard[];
  accountTypeOf: Map<string, AccountType>;
  /// A debit card's bank account, by the card's id.
  ownerOf: Map<string, string>;
}

export async function cardBillContext(userId: Types.ObjectId): Promise<CardBillContext> {
  const accounts = await Account.find({ userId }).select(
    "bankName issuer nickname aliases last4 accountType isActive linkedAccountId"
  );
  return {
    cards: accounts
      .filter((account) => account.accountType === "CARD")
      .map((card) => ({
        id: card._id.toString(),
        bankName: card.bankName,
        issuer: card.issuer ?? null,
        nickname: card.nickname ?? null,
        aliases: card.aliases,
        last4: card.last4 ?? null,
        isActive: card.isActive,
      })),
    accountTypeOf: new Map(accounts.map((account) => [account._id.toString(), account.accountType])),
    ownerOf: new Map(
      accounts
        .filter((account) => account.accountType === "DEBIT" && account.linkedAccountId)
        .map((account) => [account._id.toString(), account.linkedAccountId!.toString()])
    ),
  };
}

/**
 * Whether a debit filed under this account would be paying its own card:
 * filed under the card itself, or under a debit card whose account is that
 * card. Never a bill payment, whatever the words say. A card cannot pay its
 * own bill, so a debit on it is the card being charged - a purchase - and
 * taking it for the bill makes that purchase vanish from every total while
 * marking the bill paid.
 *
 * Checked everywhere cardPaymentFor is set: recognition, pairing, the
 * statement reconciler, the backfills and a person's own edit.
 */
export function paysItself(
  accountId: Types.ObjectId | string | null | undefined,
  cardId: Types.ObjectId | string | null | undefined,
  context: Pick<CardBillContext, "ownerOf">
): boolean {
  if (!accountId || !cardId) return false;
  const account = accountId.toString();
  const card = cardId.toString();
  return account === card || context.ownerOf.get(account) === card;
}

/** paysItself, for a caller with no context loaded: one account read at most. */
export async function paysOwnCard(
  userId: Types.ObjectId,
  accountId: Types.ObjectId | string | null | undefined,
  cardId: Types.ObjectId | string | null | undefined
): Promise<boolean> {
  if (!accountId || !cardId) return false;
  if (accountId.toString() === cardId.toString()) return true;
  if (!Types.ObjectId.isValid(accountId.toString())) return false;
  const account = await Account.findOne({ _id: accountId, userId }).select("accountType linkedAccountId");
  return account?.accountType === "DEBIT" && account.linkedAccountId?.toString() === cardId.toString();
}

/// What a person is told when they mark a payment as the bill of the card
/// it was made on.
export const PAYS_ITSELF_ERROR =
  "A card's bill cannot be paid from the card itself. Pick the account the money left, or leave the card bill unset.";

/**
 * The problem with a payment as an edit or a new row would leave it, or
 * null when there is none: a debit marked as paying the card it is filed
 * under.
 */
export async function cardPaymentProblem(
  userId: Types.ObjectId,
  row: { type: string; accountId?: Types.ObjectId | string | null; cardPaymentFor?: Types.ObjectId | string | null }
): Promise<string | null> {
  if (row.type !== "DEBIT" || !row.cardPaymentFor) return null;
  return (await paysOwnCard(userId, row.accountId, row.cardPaymentFor)) ? PAYS_ITSELF_ERROR : null;
}

/**
 * Which account a parsed message is filed under, when it is a card bill
 * payment - or null when it is not one, and the parser's own pick stands.
 *
 *   bank side   the bank account debited, never the card it paid. The
 *               card is linked as the bill paid (cardPaymentFor) once the
 *               row exists. A message that does not say which account
 *               paid gets no account, like any other debit naming none.
 *   card side   the card the payment landed on: the user's own card where
 *               the recogniser can name it, otherwise the card the message
 *               describes - never a bank account that happens to share
 *               its last four digits.
 *
 * Decided on the one message being filed, the same way the parser decides
 * everything else about it, so an SMS and the email that follows it land
 * on the same account and are recognised as one.
 */
export async function cardBillAccount(
  userId: Types.ObjectId,
  rawText: string,
  parsed: Pick<ParsedTransaction, "type" | "account">,
  context: CardBillContext
): Promise<{ accountId: Types.ObjectId | null } | null> {
  const match = recogniseCardBill(
    { text: rawText, type: parsed.type, accountType: parsed.account?.accountType ?? null },
    context.cards
  );
  if (!match) return null;

  if (match.side === "PAYMENT_RECEIVED" && match.cardId) return { accountId: new Types.ObjectId(match.cardId) };
  return { accountId: await resolveAccount(userId, billPaymentAccount(rawText, match.side)) };
}

/** Everything that was said about a transaction, as one piece of text. */
function wordsOf(transaction: Pick<TransactionDoc, "rawText" | "merchant" | "sources">): string {
  // "Credit card bill" is the name given once it is known to be one, not
  // evidence of what it is - and "credit card" in a debit's words reads as
  // a purchase made on a card, which would undo the recognition.
  const merchant = transaction.merchant?.trim().toLowerCase() === CARD_BILL_NAME.toLowerCase() ? null : transaction.merchant;
  const texts = [transaction.rawText, ...transaction.sources.map((entry) => entry.rawText), merchant];
  return [...new Set(texts.filter((text): text is string => Boolean(text)))].join(" \n ");
}

/**
 * Whether automatic recognition may decide what this transaction is.
 *
 * Not when a person has said what kind it is, and not when it is already
 * something that excludes being a bill: an EMI or loan instalment, a
 * settlement, a refund, the month's pay, money set aside. A manual row is
 * what someone typed, card link and all, so it is left as they made it.
 */
function mayRecognise(transaction: HydratedDocument<TransactionDoc>): boolean {
  if (transaction.kindEditedAt || transaction.source === "MANUAL") return false;
  if (transaction.isSettlement || transaction.emiRole || transaction.loanId) return false;
  if (transaction.type === "CREDIT") {
    return (
      transaction.refundOf.length === 0 &&
      !transaction.isSalary &&
      !transaction.isEarmarked &&
      transaction.people.length === 0
    );
  }
  return true;
}

function recognise(
  transaction: HydratedDocument<TransactionDoc>,
  context: CardBillContext,
  confirmed = false
): CardBillMatch | null {
  const accountId = transaction.accountId?.toString() ?? null;
  return recogniseCardBill(
    {
      text: wordsOf(transaction),
      type: transaction.type,
      accountId,
      accountType: accountId ? (context.accountTypeOf.get(accountId) ?? null) : null,
      confirmed,
    },
    context.cards
  );
}

/// What a card bill paid from the bank is called once it is known to be
/// one - the name people give them, rather than the payee the message
/// printed ("JUPITER UPI", "CRED Club", "PZ HDFC").
export const CARD_BILL_NAME = "Credit card bill";

/**
 * Names the bank's side of a bill payment as one, filed under Transfers,
 * in memory. Only while nobody has said anything about the row: a name or
 * category a person gave it is theirs, and a row typed in by hand already
 * says what they wanted it to.
 */
export async function nameCardBill(debit: HydratedDocument<TransactionDoc>): Promise<void> {
  if (debit.type !== "DEBIT" || debit.editedAt || debit.source === "MANUAL") return;
  debit.merchant = CARD_BILL_NAME;
  const transfers = await transferCategoryId();
  if (transfers) debit.categoryId = transfers;
}

/** Marks one side of a bill payment, in memory. Returns whether it changed. */
async function applyMatch(transaction: HydratedDocument<TransactionDoc>, match: CardBillMatch): Promise<boolean> {
  if (transaction.type === "DEBIT" && match.cardId) {
    if (transaction.cardPaymentFor) return false;
    transaction.cardPaymentFor = new Types.ObjectId(match.cardId);
    await nameCardBill(transaction);
    return true;
  }

  // An unknown card, or the card side: a transfer whose other account is
  // not known yet. Pairing may name it shortly.
  if (transaction.isTransfer || transaction.cardPaymentFor) return false;
  transaction.isTransfer = true;
  transaction.transferAccountId = null;
  const transfers = await transferCategoryId();
  if (transfers) transaction.categoryId ??= transfers;
  // Still a bill, whichever card it paid.
  if (transaction.type === "DEBIT") await nameCardBill(transaction);
  return true;
}

/**
 * Pairs one side of a bill payment with the other, when both have been
 * seen. The candidate must itself read as the other side, and name the
 * same card where both name one - two bills of the same amount paid in
 * the same week are not rare, and pairing on the amount alone would mix
 * them up.
 *
 * Equal amounts first. With none, a payment CRED took a few rupees off
 * (cards.discount): the one card payment a little over the debit, when
 * there is exactly one and it is known which card - and the difference is
 * kept on the debit.
 */
async function pairSides(
  transaction: HydratedDocument<TransactionDoc>,
  match: CardBillMatch,
  context: CardBillContext
): Promise<void> {
  if (transaction.transferPairId) return;

  const isDebit = transaction.type === "DEBIT";
  const at = transaction.occurredAt.getTime();
  const ours = isDebit ? cardSideMinor(transaction) : transaction.amountMinor;
  const search = (amountMinor: number | Record<string, number>) => Transaction.find({
    userId: transaction.userId,
    _id: { $ne: transaction._id },
    type: isDebit ? "CREDIT" : "DEBIT",
    amountMinor,
    transferPairId: null,
    kindEditedAt: null,
    occurredAt: isDebit
      ? { $gte: new Date(at - CARD_POSTS_BEFORE_DAYS * DAY_MS), $lte: new Date(at + CARD_POSTS_AFTER_DAYS * DAY_MS) }
      : { $gte: new Date(at - CARD_POSTS_AFTER_DAYS * DAY_MS), $lte: new Date(at + CARD_POSTS_BEFORE_DAYS * DAY_MS) },
  });

  const ourCard = (isDebit ? transaction.cardPaymentFor?.toString() : undefined) ?? match.cardId;
  const fitting = (candidates: HydratedDocument<TransactionDoc>[]) => candidates
    .filter((candidate) => mayRecognise(candidate) || candidate.cardPaymentFor || candidate.isTransfer)
    .map((candidate) => {
      // A debit already linked to a card - by hand, or by a statement -
      // is a payment whatever its words say. One that only probably paid
      // a card (to CRED) is certain once the card says the same amount
      // arrived.
      const other: CardBillMatch | null =
        candidate.type === "DEBIT" && candidate.cardPaymentFor
          ? { side: "PAYMENT", cardId: candidate.cardPaymentFor.toString() }
          : recognise(candidate, context, !isDebit);
      const otherCard = (candidate.type === "DEBIT" ? candidate.cardPaymentFor?.toString() : undefined) ?? other?.cardId;
      return { candidate, other, otherCard };
    })
    .filter(({ candidate, other, otherCard }) => {
      if (!other || other.side === match.side) return false;
      if (ourCard && otherCard && ourCard !== otherCard) return false;
      // A debit on the very card it would be paying is a purchase on it.
      if (paysItself((isDebit ? transaction : candidate).accountId, ourCard ?? otherCard, context)) return false;
      // Already a transfer to somewhere else: someone else's pair.
      if (candidate.isTransfer && candidate.transferAccountId && !candidate.cardPaymentFor) return false;
      return true;
    })
    .sort(
      (a, b) => Math.abs(a.candidate.occurredAt.getTime() - at) - Math.abs(b.candidate.occurredAt.getTime() - at)
    );

  let paired = fitting(await search(ours)).at(0);
  if (!paired && !(isDebit && transaction.cardDiscountMinor != null)) {
    const near = fitting(
      await search(
        isDebit
          ? { $gt: ours, $lte: ours + autoDiscountLimit(ours) }
          : { $lt: ours, $gte: ours - AUTO_DISCOUNT_MAX_MINOR }
      )
    ).filter(({ candidate, otherCard }) => {
      const [paid, credited] = isDebit ? [ours, candidate.amountMinor] : [candidate.amountMinor, ours];
      const told = !isDebit && candidate.cardDiscountMinor != null;
      return Boolean(ourCard ?? otherCard) && !told && looksDiscounted(paid, credited);
    });
    if (near.length === 1) paired = near[0];
  }
  if (!paired) return;

  const debit = isDebit ? transaction : paired.candidate;
  const credit = isDebit ? paired.candidate : transaction;
  const card = ourCard ?? paired.otherCard ?? null;
  if (credit.amountMinor > debit.amountMinor) debit.cardDiscountMinor = credit.amountMinor - debit.amountMinor;

  // The debit side, marked if it was not yet - the CRED case - and given
  // its card if only the card side knew it.
  if (!debit.cardPaymentFor && card) {
    debit.cardPaymentFor = new Types.ObjectId(card);
    await nameCardBill(debit);
  }
  if (!debit.cardPaymentFor && !debit.isTransfer) await applyMatch(debit, { side: "PAYMENT", cardId: null });
  // The other account of each leg - unless it is the leg's own, which
  // happens when the parser filed the bank's message under the card it
  // names. A transfer from a card to itself is no transfer to show.
  const other = (own: Types.ObjectId | null | undefined, there: Types.ObjectId | null | undefined) =>
    there && !(own && own.equals(there)) ? there : null;
  if (debit.isTransfer && !debit.transferAccountId) {
    debit.transferAccountId = other(debit.accountId, card ? new Types.ObjectId(card) : credit.accountId);
  }

  if (!credit.isTransfer) await applyMatch(credit, { side: "PAYMENT_RECEIVED", cardId: card });
  credit.transferAccountId = other(credit.accountId, debit.accountId);

  // Each leg points at the other, so neither balance moves twice.
  debit.transferPairId = credit._id;
  credit.transferPairId = debit._id;
  await Promise.all([debit.save(), credit.save()]);
}

/**
 * Recognises a card bill payment on one transaction, marks it, and pairs
 * it with the other side if that has been seen. Returns whether the
 * transaction is a card bill payment, so the caller can keep it away from
 * matchers that would claim it as something else.
 */
export async function markCardBillPayment(
  transaction: HydratedDocument<TransactionDoc>,
  context?: CardBillContext
): Promise<boolean> {
  if (!mayRecognise(transaction)) return false;

  const known = context ?? (await cardBillContext(transaction.userId));
  // Already a card bill, by hand or by a statement: only the pairing is
  // left to do.
  const match: CardBillMatch | null =
    transaction.type === "DEBIT" && transaction.cardPaymentFor
      ? { side: "PAYMENT", cardId: transaction.cardPaymentFor.toString() }
      : recognise(transaction, known);
  if (!match) return false;
  // A debit on the card it names is that card being charged, however the
  // message reads (see paysItself).
  if (transaction.type === "DEBIT" && paysItself(transaction.accountId, match.cardId, known)) return false;

  if (await applyMatch(transaction, match)) await transaction.save();
  await pairSides(transaction, match, known);
  // No card side that reads as one: a plainer credit on the card, or the
  // card's side written in (see cards.billLeg).
  await ensureCardBillLeg(transaction);
  return true;
}

/// How far apart two "payment received" messages for one payment can be.
export const PAYMENT_TWIN_DAYS = 3;

/**
 * The payment already on a card that a "payment received" message is a
 * second report of, if there is one.
 *
 * Issuers say it twice. HDFC texts "PAYMENT OF Rs. 4031.00 RECEIVED
 * TOWARDS YOUR CREDIT CARD" the evening it lands, then "Online Payment of
 * Rs.4031 ... was credited to your card" the next morning: hours apart and
 * worded differently, so the twenty-minute duplicate check never sees it.
 * Taken for a second payment, it marks the bill paid twice over.
 *
 * The twin is a payment credit on the same card - the card's side of a
 * bill paired with its bank debit, one written in for it (autoLeg), or one
 * with no debit at all - of the same amount, within three days. Not when a
 * debit marked for this card, of the same amount, is still waiting for its
 * card side: then two payments were made, and this message is the second
 * one's.
 */
export async function findPaymentTwin(params: {
  userId: Types.ObjectId;
  cardId: Types.ObjectId;
  amountMinor: number;
  occurredAt: Date;
  excludeId?: Types.ObjectId;
}): Promise<HydratedDocument<TransactionDoc> | null> {
  const at = params.occurredAt.getTime();
  const twins = await Transaction.find({
    userId: params.userId,
    ...(params.excludeId ? { _id: { $ne: params.excludeId } } : {}),
    type: "CREDIT",
    accountId: params.cardId,
    amountMinor: params.amountMinor,
    isTransfer: true,
    cardPaymentFor: null,
    "refundOf.0": { $exists: false },
    occurredAt: { $gte: new Date(at - PAYMENT_TWIN_DAYS * DAY_MS), $lte: new Date(at + PAYMENT_TWIN_DAYS * DAY_MS) },
  });
  if (twins.length === 0) return null;

  const waiting = await Transaction.exists({
    userId: params.userId,
    type: "DEBIT",
    cardPaymentFor: params.cardId,
    amountMinor: params.amountMinor,
    transferPairId: null,
    occurredAt: {
      $gte: new Date(at - CARD_POSTS_AFTER_DAYS * DAY_MS),
      $lte: new Date(at + CARD_POSTS_BEFORE_DAYS * DAY_MS),
    },
  });
  if (waiting) return null;

  // The one already paired with its debit, then one whose own words say a
  // payment arrived, then the closest in time.
  const says = (row: HydratedDocument<TransactionDoc>) =>
    recogniseCardBill({ text: wordsOf(row), type: "CREDIT", accountType: "CARD" }, [])?.side === "PAYMENT_RECEIVED";
  const distance = (row: HydratedDocument<TransactionDoc>) => Math.abs(row.occurredAt.getTime() - at);
  const ranked = twins.map((row) => ({ row, paired: Boolean(row.transferPairId), says: says(row) }));
  ranked.sort(
    (a, b) => Number(b.paired) - Number(a.paired) || Number(b.says) - Number(a.says) || distance(a.row) - distance(b.row)
  );
  return ranked[0].row;
}

/// Raised whenever the recogniser learns enough that rows it passed over
/// before deserve another look. Rows it already marked are left alone, so
/// a second run only ever finds what the first could not.
export const CARD_BILL_BACKFILL = "cardBills";
export const CARD_BILL_BACKFILL_VERSION = 1;

/**
 * Runs the recogniser over one user's existing transactions.
 *
 * Only rows still counted as spending or income are looked at: nothing
 * already a transfer or a card bill, and nothing a person has said the
 * kind of (kindEditedAt). Debits first, so each card-side credit finds the
 * bank-side payment it pairs with already marked.
 */
export async function backfillCardBills(userId: Types.ObjectId): Promise<{ payments: number; received: number }> {
  const context = await cardBillContext(userId);
  const unmarked = { userId, isTransfer: false, cardPaymentFor: null, kindEditedAt: null, source: { $ne: "MANUAL" } };

  // Which credits were unmarked before the debits are seen to, since a
  // debit pairs with its credit and marks it on the way.
  const credits = await Transaction.find({ ...unmarked, type: "CREDIT" }).sort({ occurredAt: 1 }).select("_id");

  let payments = 0;
  for await (const debit of Transaction.find({ ...unmarked, type: "DEBIT" }).sort({ occurredAt: 1 }).cursor()) {
    if (await markCardBillPayment(debit, context)) payments += 1;
  }

  let received = 0;
  for (const { _id } of credits) {
    const credit = await Transaction.findById(_id);
    if (!credit) continue;
    // Already paired by its debit above: done, and counted all the same.
    if (credit.isTransfer || (await markCardBillPayment(credit, context))) received += 1;
  }

  return { payments, received };
}

/**
 * The backfill, for every user it has not run for at this version (see
 * backfill.ts).
 *
 * Called once at server start and left to run in the background: it only
 * ever moves rows from counted to not counted, so a request served while
 * it runs sees a figure that is at worst the old one. Safe to run twice,
 * as runOncePerUser needs - a marked row is no longer looked at.
 */
export async function runCardBillBackfill(): Promise<{ users: number; changed: number }> {
  return runOncePerUser(CARD_BILL_BACKFILL, CARD_BILL_BACKFILL_VERSION, async (userId) => {
    const { payments, received } = await backfillCardBills(userId);
    return payments + received;
  });
}

/// Bill payments imported before cardBillAccount existed, still filed
/// where the parser alone put them.
export const CARD_BILL_ACCOUNT_BACKFILL = "cardBillAccounts";
export const CARD_BILL_ACCOUNT_BACKFILL_VERSION = 1;

/** A leg's other account - unless it is the leg's own. */
function otherThan(
  own: Types.ObjectId | null | undefined,
  there: Types.ObjectId | null | undefined
): Types.ObjectId | null {
  return there && !(own && own.equals(there)) ? there : null;
}

function sameAccount(a: Types.ObjectId | null | undefined, b: Types.ObjectId | null | undefined): boolean {
  return a && b ? a.equals(b) : !a && !b;
}

/**
 * Moves one user's already-imported bill payments onto the account they
 * belong to: the bank's debit off the card it paid, the card's "payment
 * received" off the bank account that shared its digits.
 *
 * Each row's own message is parsed again and filed the way ingest now
 * files it, so a row moves only to where it would have gone had it arrived
 * today. And only a row nobody can have meant to put there:
 *
 *   - from an SMS or an email, so the parser chose its account. A
 *     statement's rows are filed under the statement's account, and one
 *     matched to a statement has had its account confirmed by it;
 *   - never edited (editedAt), since there is no marker narrower than that
 *     for the account, and a person's choice outranks a parse;
 *   - still on the account the parser picks for it today. Anywhere else,
 *     something other than the parser put it there.
 *
 * A row moved off one leg of a pair takes the other leg's transferAccountId
 * with it, so each leg keeps naming the other's account. Safe to run twice:
 * a moved row is where it would be filed, and is left there.
 */
export async function backfillCardBillAccounts(userId: Types.ObjectId): Promise<number> {
  const context = await cardBillContext(userId);
  // Ids first and each row read fresh: moving one leg rewrites its pair,
  // which may be a row still to come.
  const ids = await Transaction.find({
    userId,
    source: { $in: ["SMS", "EMAIL"] },
    editedAt: null,
    kindEditedAt: null,
    statementId: null,
  })
    .sort({ occurredAt: 1 })
    .select("_id");

  let moved = 0;
  for (const { _id } of ids) {
    const row = await Transaction.findById(_id);
    const text = row?.rawText ?? row?.sources[0]?.rawText;
    if (!row || !text) continue;

    const parsed = parseTransactionText(text);
    if (!parsed || parsed.type !== row.type) continue;
    if (!sameAccount(await findAccount(userId, parsed.account), row.accountId)) continue;

    const routed = await cardBillAccount(userId, text, parsed, context);
    if (!routed || sameAccount(routed.accountId, row.accountId)) continue;
    // Never onto the card the debit is marked as paying.
    if (row.type === "DEBIT" && paysItself(routed.accountId, row.cardPaymentFor, context)) continue;

    row.accountId = routed.accountId;
    const partner = row.transferPairId ? await Transaction.findById(row.transferPairId) : null;
    // What each leg names as the other account. A debit that paid a card
    // names the card; otherwise it is whatever the other leg is filed under.
    const across = (leg: HydratedDocument<TransactionDoc>, other: HydratedDocument<TransactionDoc> | null) =>
      otherThan(
        leg.accountId,
        (leg.type === "DEBIT" ? leg.cardPaymentFor : null) ?? (other ? other.accountId : leg.transferAccountId)
      );
    if (row.isTransfer) row.transferAccountId = across(row, partner);
    await row.save();

    if (partner?.isTransfer) {
      partner.transferAccountId = across(partner, row);
      await partner.save();
    }
    moved += 1;
  }
  return moved;
}

/** The backfill above, for every user it has not run for (see backfill.ts). */
export async function runCardBillAccountBackfill(): Promise<{ users: number; changed: number }> {
  return runOncePerUser(CARD_BILL_ACCOUNT_BACKFILL, CARD_BILL_ACCOUNT_BACKFILL_VERSION, backfillCardBillAccounts);
}
