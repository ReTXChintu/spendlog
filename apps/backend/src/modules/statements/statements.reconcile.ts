import { HydratedDocument, Types } from "mongoose";
import { Account, BalanceCheckpoint, CardStatement, CardStatementDoc, Transaction, TransactionDoc } from "../../models";
import { istDayEnd, istDayKey } from "../../time";
import { StatementLineResolution } from "../../types";
import { categorizeTransaction } from "../../parsing/categorizer";
import { groupForOccurredAt } from "../groups/groups.service";
import { countsAsStatementSpend, isLedgerWorthy, looksLikeCardBill } from "./statements.classify";
import { markCardBillPayment, nameCardBill, paysOwnCard } from "../cards/cards.billPayment.service";
import { transactionReference } from "../../parsing/reference";
import { runOncePerUser } from "../../backfill";

/**
 * Matching a statement against the ledger, and adding what is missing.
 *
 * The statement is the bank's own list, so anything on it happened. The
 * ledger only knows what a bank chose to send a message about. The gap
 * between the two is what this finds: the annual fee, the finance charge,
 * the payment made while the phone was off.
 *
 * The danger is the other direction. Most of a statement is already in the
 * ledger, and adding it again would double every figure in the app. So
 * nothing is written until it has failed to match something already there.
 */

/**
 * How far a statement line may sit from the transaction it matches.
 *
 * A statement records the date a transaction *posted*; the alert fired when
 * it *happened*. A weekend between the two is normal, and a long weekend
 * is not rare, so four days is the smallest window that does not produce
 * false "missing" rows - which are the expensive kind of mistake here,
 * because they end up written into the ledger.
 */
const POSTING_DRIFT_DAYS = 4;

/**
 * How late after the line's day a payment may still be the line's. A
 * payment made just after midnight is often printed against the day before
 * (₹1,010 sent at 00:15 on the 15th, on the statement as the 14th), so the
 * day after the line runs on into the small hours of the next.
 */
const LATE_SLACK_MS = 27 * 60 * 60 * 1000;

// The UPI reference as a bank statement prints it in a narration:
// "UPIOUT/665436956255/97-", "UPI IN/628769097616/sylvis-".
const NARRATION_RRN = /(?:^|[\s-])(?:UPI\s*(?:OUT|IN)?|IMPS|MMT)\s*\/\s*(\d{12})(?!\d)/i;

/**
 * The bank's number for the payment a statement line stands for, or null:
 * the UPI reference in a narration, else one labelled the way messages
 * label them. The same number an SMS for the payment quotes, so the line
 * can be matched to it exactly rather than by amount and day.
 */
export function lineReference(description: string): string | null {
  const narration = description.match(NARRATION_RRN);
  if (narration) return narration[1];
  const labelled = transactionReference(description);
  return labelled && (labelled.kind === "RRN" || labelled.kind === "UTR") ? labelled.value : null;
}

/** Whether a transaction carries this reference, on itself or any message for it. */
function carriesReference(transaction: Pick<TransactionDoc, "reference" | "sources">, reference: string): boolean {
  return transaction.reference === reference || transaction.sources.some((source) => source.reference === reference);
}

/** Every reference a transaction carries. */
function referencesOf(transaction: Pick<TransactionDoc, "reference" | "sources">): string[] {
  return [transaction.reference, ...transaction.sources.map((source) => source.reference)].filter(
    (value): value is string => Boolean(value)
  );
}

export interface ReconcileSummary {
  matched: number;
  added: number;
  uncertain: number;
  skipped: number;
  /// Rows the ledger holds for this card and period that the statement
  /// does not list. Reported, never acted on - there is no safe automatic
  /// answer to one, and each has a different cause.
  notOnStatement: { id: string; merchant: string | null; amountMinor: number; occurredAt: Date }[];
  statementSpendMinor: number;
  knownSpendMinor: number;
}

/**
 * Reconcile a parsed statement that has already been saved.
 *
 * Idempotent by construction: a line that has already been resolved is left
 * alone, so running this twice on the same statement adds nothing the
 * second time even if every other guard failed.
 */
export async function reconcileStatement(
  statement: HydratedDocument<CardStatementDoc>
): Promise<ReconcileSummary> {
  const summary: ReconcileSummary = {
    matched: 0,
    added: 0,
    uncertain: 0,
    skipped: 0,
    notOnStatement: [],
    statementSpendMinor: 0,
    knownSpendMinor: 0,
  };

  if (!statement.accountId || statement.lines.length === 0) return summary;

  const window = statementWindow(statement);

  // Everything the ledger already holds for this card over the period the
  // statement covers, read once. A statement runs to a few hundred lines
  // and querying per line would be a few hundred round trips.
  //
  // A bank account's debit cards count as the account. A debit card is a
  // way of reaching an account rather than a pot of its own, so a purchase
  // made on one appears on that account's statement - and if a row filed
  // under the card were invisible here, the statement would decide it was
  // missing and add it a second time.
  const existing = await Transaction.find({
    userId: statement.userId,
    accountId: { $in: await accountAndItsCards(statement.userId, statement.accountId) },
    occurredAt: { $gte: window.from, $lte: window.to },
  }).sort({ occurredAt: 1 });

  // The bank's own number for each line, where its narration prints one.
  for (const line of statement.lines) {
    if (line.reference === undefined || line.reference === null) line.reference = lineReference(line.description);
  }

  // Every payment carrying one of those numbers, on any account: the same
  // UPI payment can be filed under a card while the bank's statement lists
  // it, and a number matches it wherever it was filed.
  const references = [...new Set(statement.lines.map((line) => line.reference).filter(Boolean) as string[])];
  const byReference =
    references.length === 0
      ? []
      : await Transaction.find({
          userId: statement.userId,
          $or: [{ reference: { $in: references } }, { "sources.reference": { $in: references } }],
          occurredAt: { $gte: new Date(window.from.getTime() - 3 * DAY_MS), $lte: new Date(window.to.getTime() + 3 * DAY_MS) },
        });

  // A transaction may be claimed by one line only, so a statement listing
  // the same amount twice cannot match both halves to a single row.
  //
  // Claimed by a line that is still there, that is. Reading a statement
  // again gives it new lines, and what the old ones matched still carries
  // their ids: taken as claimed, every payment on it would be passed over
  // and added a second time.
  const lineIds = new Set(statement.lines.map((line) => line._id.toString()));
  const claimed = new Set<string>();
  for (const transaction of [...existing, ...byReference]) {
    if (!transaction.statementLineId) continue;
    const ours = transaction.statementId?.equals(statement._id) ?? false;
    if (!ours || lineIds.has(transaction.statementLineId.toString())) claimed.add(transaction._id.toString());
  }

  for (const line of statement.lines) {
    if (countsAsStatementSpend(line.kind)) summary.statementSpendMinor += line.amountMinor;

    // Already dealt with by an earlier run. The second guard against
    // double-adding, after the unique index on the statement itself.
    if (line.resolution !== "SKIPPED" || line.transactionId) {
      summary[tally(line.resolution)] += 1;
      continue;
    }

    if (!isLedgerWorthy(line.kind)) {
      summary.skipped += 1;
      continue;
    }

    // First by the bank's number: certain, whatever account the payment
    // was filed under - as long as it is the same money.
    const reference = line.reference ?? null;
    const exact = reference
      ? byReference.find(
          (transaction) =>
            !claimed.has(transaction._id.toString()) &&
            carriesReference(transaction, reference) &&
            transaction.amountMinor === line.amountMinor &&
            transaction.type === line.type
        )
      : undefined;

    // Then by amount and day - never a payment that carries a different
    // number of its own, which is another payment of the same amount.
    const candidates = exact
      ? [exact]
      : existing.filter(
          (transaction) =>
            !claimed.has(transaction._id.toString()) &&
            transaction.amountMinor === line.amountMinor &&
            transaction.type === line.type &&
            withinDrift(transaction.occurredAt, line.date) &&
            !(reference && referencesOf(transaction).length > 0 && !carriesReference(transaction, reference))
        );

    if (candidates.length > 0) {
      // The nearest by date. With more than one there is genuinely nothing
      // to choose between them from the statement's side, so the guess is
      // recorded as a guess rather than presented as a match.
      // The small hours after the line's next day are only let in for a
      // payment the statement dates a day early; with anything else to
      // match, they are some other payment of the same amount.
      const inWindow = candidates.filter((candidate) => candidate.occurredAt.getTime() <= line.date.getTime() + DAY_MS);
      const fitting = inWindow.length > 0 ? inWindow : candidates;
      const best = fitting.reduce((nearest, candidate) =>
        distance(candidate.occurredAt, line.date) < distance(nearest.occurredAt, line.date) ? candidate : nearest
      );

      claimed.add(best._id.toString());
      line.transactionId = best._id;
      line.resolution = fitting.length > 1 ? "UNCERTAIN" : "MATCHED";
      summary[fitting.length > 1 ? "uncertain" : "matched"] += 1;

      // The statement is a third witness to a payment the SMS and the email
      // already reported, and it is the most authoritative of the three. So
      // it joins the sources rather than only being noted on the statement
      // - which is what puts the icon on the row and makes the line
      // readable from the ledger, the same way a raw SMS is.
      recordStatementSource(best, statement, line);

      // The statement names a merchant better than an SMS does, but only
      // gaps are filled and only while nobody has corrected the row by
      // hand - the same rule the duplicate path in ingest.ts follows.
      if (!best.editedAt && !best.merchant) best.merchant = line.description;
      // A bank statement prints the balance after every row. The SMS's
      // figure, where there was one, is the same number from the same
      // bank a month earlier, so it is only filled where it is missing.
      if (best.statedBalanceMinor == null && line.balanceMinor != null) best.statedBalanceMinor = line.balanceMinor;

      await best.save();
      continue;
    }

    const created = await addFromLine(statement, line);
    claimed.add(created._id.toString());
    line.transactionId = created._id;
    line.resolution = "ADDED";
    summary.added += 1;
  }

  // Measured against what was there before this ran, so the figure says
  // what was missing rather than what is there now.
  summary.knownSpendMinor = existing
    .filter((transaction) => transaction.type === "DEBIT" && !transaction.isTransfer)
    .reduce((total, transaction) => total + transaction.amountMinor, 0);

  const onStatement = new Set(
    statement.lines.map((line) => line.transactionId?.toString()).filter(Boolean) as string[]
  );
  summary.notOnStatement = existing
    .filter(
      (transaction) =>
        !onStatement.has(transaction._id.toString()) && transaction.type === "DEBIT" && !transaction.isTransfer
    )
    .map((transaction) => ({
      id: transaction._id.toString(),
      merchant: transaction.merchant ?? null,
      amountMinor: transaction.amountMinor,
      occurredAt: transaction.occurredAt,
    }));

  statement.statementSpendMinor = summary.statementSpendMinor;
  statement.knownSpendMinor = summary.knownSpendMinor;
  statement.reconciledAt = new Date();
  await statement.save();

  await recordClosingBalance(statement);

  return summary;
}

/** The last balance a bank statement prints, and the day it was true at the end of. */
export function closingBalanceOf(
  statement: Pick<CardStatementDoc, "kind" | "lines">
): { balanceMinor: number; on: Date } | null {
  if (statement.kind !== "BANK") return null;
  const dated = [...statement.lines]
    .filter((line) => line.balanceMinor != null)
    .sort((a, b) => a.date.getTime() - b.date.getTime());
  const last = dated[dated.length - 1];
  if (!last) return null;
  // The balance printed on a day's last row is what the account held once
  // that day's payments were in, so it is true at the end of that day.
  return { balanceMinor: last.balanceMinor!, on: istDayEnd(istDayKey(last.date)) };
}

/**
 * A bank statement's closing balance, kept as a checkpoint for the
 * account's passbook: the bank's own word for what the account held at
 * the end of the period, to set the app's running figure against. One per
 * statement, updated in place when the statement is read again.
 */
async function recordClosingBalance(statement: HydratedDocument<CardStatementDoc>): Promise<void> {
  const closing = closingBalanceOf(statement);
  if (!closing || !statement.accountId) return;

  await BalanceCheckpoint.findOneAndUpdate(
    { userId: statement.userId, statementId: statement._id },
    {
      $set: {
        accountId: statement.accountId,
        on: closing.on,
        balanceMinor: closing.balanceMinor,
        source: "STATEMENT",
        note: statement.fileName ?? statement.subject ?? null,
      },
    },
    { upsert: true, setDefaultsOnInsert: true }
  );
}

/**
 * Note on a transaction that a statement also reported it.
 *
 * The same shape the SMS and email paths use, so the clients need no new
 * idea to show it: another entry in sources, with the statement's own line
 * as the raw text. Idempotent, because a statement reconciled twice must
 * not leave the row claiming two witnesses where there was one.
 */
/**
 * An account, and every debit card that draws on it.
 *
 * Only ever a widening: a credit card has no debit cards attached to it
 * and this returns the one id, which is what it always used.
 */
async function accountAndItsCards(
  userId: Types.ObjectId,
  accountId: Types.ObjectId
): Promise<Types.ObjectId[]> {
  const cards = await Account.find({
    userId,
    accountType: "DEBIT",
    linkedAccountId: accountId,
  }).select("_id");

  return [accountId, ...cards.map((card) => card._id)];
}

function recordStatementSource(
  transaction: HydratedDocument<TransactionDoc>,
  statement: HydratedDocument<CardStatementDoc>,
  line: CardStatementDoc["lines"][number]
): void {
  const sourceRef = `${statement.sourceRef}#${line._id.toString()}`;
  if (transaction.sources.some((entry) => entry.sourceRef === sourceRef)) return;

  // One statement is one witness: what an earlier reading of it left goes.
  const stale = transaction.sources.filter(
    (entry) => entry.source === "STATEMENT" && entry.sourceRef?.startsWith(`${statement.sourceRef}#`)
  );
  if (stale.length > 0) transaction.sources = transaction.sources.filter((entry) => !stale.includes(entry));

  transaction.sources.push({
    source: "STATEMENT",
    sourceRef,
    // What the statement itself printed, which is often a better name for
    // the payment than whatever the alert managed.
    rawText: line.description,
    receivedAt: statement.statementDate ?? new Date(),
  });

  transaction.statementId = statement._id;
  transaction.statementLineId = line._id;
}

/** Which counter a resolution already reached belongs in. */
function tally(resolution: StatementLineResolution): "matched" | "added" | "uncertain" | "skipped" {
  if (resolution === "MATCHED") return "matched";
  if (resolution === "ADDED") return "added";
  if (resolution === "UNCERTAIN") return "uncertain";
  return "skipped";
}

const DAY_MS = 24 * 60 * 60 * 1000;

function distance(a: Date, b: Date): number {
  return Math.abs(a.getTime() - b.getTime());
}

function withinDrift(occurredAt: Date, lineDate: Date): boolean {
  // Asymmetric on purpose: a transaction posts on or after the day it
  // happened, never before. A day of slack the other way covers a line
  // dated by the transaction date instead of the posting date.
  const early = lineDate.getTime() - POSTING_DRIFT_DAYS * DAY_MS;
  const late = lineDate.getTime() + LATE_SLACK_MS;
  return occurredAt.getTime() >= early && occurredAt.getTime() <= late;
}

/** The span to look in, widened by the drift the matcher tolerates. */
function statementWindow(statement: HydratedDocument<CardStatementDoc>): { from: Date; to: Date } {
  const dates = statement.lines.map((line) => line.date.getTime());
  const earliest = Math.min(...dates);
  const latest = Math.max(...dates);

  return {
    from: new Date(earliest - POSTING_DRIFT_DAYS * DAY_MS),
    to: new Date(latest + LATE_SLACK_MS),
  };
}

/**
 * A transaction for a line the ledger never had.
 *
 * Added at once and left uncategorised on purpose. A cycle total missing
 * four thousand rupees of fees is wrong now, and stays wrong for as long as
 * a review queue goes unread; adding immediately makes the figure right and
 * puts the question - what was this? - into the "needs a category" filter
 * and the reminders that already exist.
 */
async function addFromLine(
  statement: HydratedDocument<CardStatementDoc>,
  line: CardStatementDoc["lines"][number]
): Promise<HydratedDocument<TransactionDoc>> {
  const categoryId = await categorizeTransaction({
    userId: statement.userId,
    merchant: line.description,
    rawText: line.description,
  });

  const groupId = await groupForOccurredAt(statement.userId, line.date);

  // A bank statement lists the card bill going out, while the card's own
  // statement lists every purchase behind it. Adding both as spending books
  // the same money twice, and it is the largest row on the page - so where
  // the narration names a card of the user's, the payment is linked to it
  // and counts as nothing. "CC PAYMENT ICICI 2009" against a card ending
  // 2009 is not a guess.
  const named =
    statement.kind === "BANK" && line.type === "DEBIT" && looksLikeCardBill(line.description)
      ? await findCardNamedIn(statement.userId, line.description)
      : null;
  // Never the card the statement is for: a card does not pay its own bill.
  const paidCard = named && !(await paysOwnCard(statement.userId, statement.accountId, named)) ? named : null;

  const created = await Transaction.create({
    userId: statement.userId,
    accountId: statement.accountId,
    categoryId,
    groupId,
    amountMinor: line.amountMinor,
    currency: "INR",
    type: line.type,
    merchant: line.description,
    rawText: line.description,
    source: "STATEMENT",
    cardPaymentFor: paidCard,
    sourceRef: `${statement.sourceRef}#${line._id.toString()}`,
    reference: line.reference ?? null,
    referenceKind: line.reference ? (/^\d{12}$/.test(line.reference) ? "RRN" : "UTR") : null,
    // A statement prints the day alone: the row is at that day's midnight,
    // shown without a time.
    occurredAt: line.date,
    timeUnknown: true,
    statementId: statement._id,
    statementLineId: line._id,
    // The bank's balance after this row, where the statement prints one.
    statedBalanceMinor: line.balanceMinor ?? null,
    sources: [
      {
        source: "STATEMENT",
        sourceRef: `${statement.sourceRef}#${line._id.toString()}`,
        rawText: line.description,
        receivedAt: statement.statementDate ?? new Date(),
        reference: line.reference ?? null,
      },
    ],
  });

  // The narrow check above only links a bill whose card number is printed.
  // One that names the issuer, or goes through CRED, is still a card bill,
  // and is kept out of spending the way an SMS for it would be - linked to
  // a card only when one can be named without guessing.
  // A bill the narration names a card for is called one, the way one an SMS reported is.
  if (paidCard) {
    await nameCardBill(created);
    await created.save();
  }
  if (statement.kind === "BANK" && created.type === "DEBIT") await markCardBillPayment(created);
  return created;
}

/**
 * Undo one added row, for when a statement was reconciled against the wrong
 * card. Leaves matched lines alone - those transactions were not created
 * here and deleting one would throw away a real record.
 */
export async function unpickStatement(userId: Types.ObjectId, statementId: Types.ObjectId): Promise<number> {
  const statement = await CardStatement.findOne({ _id: statementId, userId });
  if (!statement) return 0;

  const added = statement.lines.filter((line) => line.resolution === "ADDED" && line.transactionId);
  await Transaction.deleteMany({
    userId,
    _id: { $in: added.map((line) => line.transactionId) },
    // Belt and braces: only ever deletes rows this statement created.
    statementId: statement._id,
  });

  for (const line of statement.lines) {
    if (line.resolution !== "ADDED") continue;
    line.resolution = "SKIPPED";
    line.transactionId = null;
  }

  statement.reconciledAt = null;
  await statement.save();

  // The closing balance goes with the rows: a statement being taken back
  // was read against the wrong account, and so was its balance.
  await BalanceCheckpoint.deleteMany({ userId, statementId: statement._id });

  return added.length;
}

/**
 * Whether a statement read before matching by reference added a line the
 * ledger already had: a payment from a message carrying the line's own
 * number, or one on the same account just after midnight the next day.
 */
async function addedWhatWasThere(statement: HydratedDocument<CardStatementDoc>): Promise<boolean> {
  for (const line of statement.lines) {
    if (line.resolution !== "ADDED") continue;
    const reference = lineReference(line.description);
    const twin = await Transaction.exists({
      userId: statement.userId,
      _id: { $ne: line.transactionId },
      source: { $in: ["SMS", "EMAIL", "MANUAL"] },
      amountMinor: line.amountMinor,
      type: line.type,
      $or: [
        ...(reference ? [{ reference }, { "sources.reference": reference }] : []),
        {
          accountId: statement.accountId,
          occurredAt: { $gt: new Date(line.date.getTime() + DAY_MS), $lte: new Date(line.date.getTime() + LATE_SLACK_MS) },
        },
      ],
    });
    if (twin) return true;
  }
  return false;
}

/**
 * Reads a statement against the ledger again, from scratch, keeping what
 * the user said about the rows it added - their category, note and name.
 * For a statement read before lines were matched by the bank's number,
 * which added payments the ledger already had. Left alone when one of its
 * added rows has been tied to anything more (a group, a split, a fixed
 * cost): those are the user's to sort out. Returns how many fewer rows the
 * statement adds now.
 */
export async function rematchStatement(statement: HydratedDocument<CardStatementDoc>): Promise<number> {
  const addedIds = statement.lines.filter((line) => line.resolution === "ADDED" && line.transactionId).map((line) => line.transactionId!);
  const added = await Transaction.find({ _id: { $in: addedIds }, statementId: statement._id, source: "STATEMENT" });
  const tied = added.some(
    (row) =>
      row.groupId ||
      row.split ||
      row.people.length > 0 ||
      row.commitmentId ||
      row.loanId ||
      (row.loanSplits?.length ?? 0) > 0 ||
      row.depositParts.length > 0 ||
      (row.goalParts?.length ?? 0) > 0 ||
      row.metalBuys.length > 0 ||
      row.towards.length > 0 ||
      row.isSettlement
  );
  if (tied) return 0;

  // What the user said about each added row, by its line.
  const said = new Map<string, { categoryId: TransactionDoc["categoryId"]; note: string | null; merchant: string | null; editedAt: Date | null }>();
  for (const line of statement.lines) {
    const row = added.find((candidate) => line.transactionId?.equals(candidate._id));
    if (!row || !row.editedAt) continue;
    said.set(line._id.toString(), {
      categoryId: row.categoryId ?? null,
      note: row.note ?? null,
      merchant: row.merchant ?? null,
      editedAt: row.editedAt,
    });
  }

  // Undone: the rows it added go, and the rows it matched forget it.
  await Transaction.deleteMany({ _id: { $in: added.map((row) => row._id) } });
  for (const line of statement.lines) {
    if (line.resolution !== "ADDED" && line.transactionId) {
      const matched = await Transaction.findById(line.transactionId);
      if (matched) {
        const sourceRef = `${statement.sourceRef}#${line._id.toString()}`;
        matched.sources = matched.sources.filter((source) => source.sourceRef !== sourceRef) as typeof matched.sources;
        if (matched.statementLineId?.equals(line._id)) {
          matched.statementId = null;
          matched.statementLineId = null;
        }
        await matched.save();
      }
    }
    line.resolution = "SKIPPED";
    line.transactionId = null;
    line.reference = null;
  }
  statement.reconciledAt = null;
  await statement.save();

  await reconcileStatement(statement);

  // What was said about a row stays with it: on the row added again, or on
  // the payment the line turned out to be, where that has nothing of its own.
  for (const [lineId, before] of said) {
    const line = statement.lines.find((candidate) => candidate._id.toString() === lineId);
    if (!line?.transactionId) continue;
    const row = await Transaction.findById(line.transactionId);
    if (!row) continue;
    if (row.source === "STATEMENT") {
      row.categoryId = before.categoryId;
      row.note = before.note;
      row.merchant = before.merchant;
      row.editedAt = before.editedAt;
    } else {
      if (!row.categoryId && before.categoryId) row.categoryId = before.categoryId;
      if (!row.note && before.note) row.note = before.note;
    }
    await row.save();
  }

  const addedNow = statement.lines.filter((line) => line.resolution === "ADDED").length;
  return addedIds.length - addedNow;
}

export const STATEMENT_REMATCH_BACKFILL = "statementReferenceMatch";
export const STATEMENT_REMATCH_BACKFILL_VERSION = 1;

/** Each user's statements that added what the ledger already had, read again. */
export async function runStatementRematchBackfill(): Promise<{ users: number; changed: number }> {
  return runOncePerUser(STATEMENT_REMATCH_BACKFILL, STATEMENT_REMATCH_BACKFILL_VERSION, async (userId) => {
    // Every row a statement added knows its day and not its time.
    await Transaction.updateMany({ userId, source: "STATEMENT", timeUnknown: { $ne: true } }, { $set: { timeUnknown: true } });
    let changed = 0;
    const statements = await CardStatement.find({ userId, "lines.resolution": "ADDED" });
    for (const statement of statements) {
      if (await addedWhatWasThere(statement)) changed += await rematchStatement(statement);
    }
    return changed;
  });
}

/**
 * A card of the user's whose last four digits appear in a narration.
 *
 * Deliberately narrow: it wants the digits themselves, not a bank name,
 * because two cards from the same bank would both answer to the name and
 * linking a bill to the wrong one is worse than not linking it at all.
 */
async function findCardNamedIn(userId: Types.ObjectId, description: string): Promise<Types.ObjectId | null> {
  const cards = await Account.find({ userId, accountType: "CARD", last4: { $ne: null } }).select("last4");

  const named = cards.filter((card) => card.last4 && new RegExp(`\\b${card.last4}\\b`).test(description));
  return named.length === 1 ? named[0]._id : null;
}

/**
 * Say by hand what a statement line is, when the matcher got it wrong.
 *
 * The matcher works on amount, direction, account and a few days either
 * way. It never reads the merchant, so renaming one cannot break it - but
 * two payments of the same amount in the same week are genuinely
 * indistinguishable from the statement's side, and only a person knows
 * which was which.
 *
 *   link   this line is that transaction after all
 *   add    it is not any of them, so put it in as its own row
 *   ignore it is not worth a row at all
 *   reset  undo whatever was decided and let the matcher try again
 *
 * Anything the line previously added is taken back first, so changing one's
 * mind never leaves a stray row behind.
 */
export async function resolveLineByHand(params: {
  userId: Types.ObjectId;
  statementId: Types.ObjectId;
  lineId: string;
  action: "link" | "add" | "ignore" | "reset";
  transactionId?: string;
}): Promise<{ resolution: StatementLineResolution } | null> {
  const statement = await CardStatement.findOne({ _id: params.statementId, userId: params.userId });
  if (!statement) return null;

  const line = statement.lines.id(params.lineId);
  if (!line) return null;

  // Whatever this line put in the ledger comes out before anything else,
  // so no path below can leave an orphan.
  if (line.resolution === "ADDED" && line.transactionId) {
    await Transaction.deleteOne({
      userId: params.userId,
      _id: line.transactionId,
      statementId: statement._id,
    });
  }

  line.transactionId = null;
  line.resolution = "SKIPPED";

  if (params.action === "link") {
    const target = await Transaction.findOne({ _id: params.transactionId, userId: params.userId });
    if (!target) return null;

    line.transactionId = target._id;
    line.resolution = "MATCHED";
    recordStatementSource(target, statement, line);
    await target.save();
  } else if (params.action === "add") {
    const created = await addFromLine(statement, line);
    line.transactionId = created._id;
    line.resolution = "ADDED";
  }
  // "ignore" leaves it skipped; "reset" leaves it skipped too, and the next
  // reconcile will pick it up again because that is what SKIPPED means.

  await statement.save();
  return { resolution: line.resolution };
}

/**
 * Transactions a statement line could plausibly be, for choosing between.
 *
 * Wider than the matcher's own window on purpose: this is asked precisely
 * when the automatic answer was wrong, so holding it to the same bounds
 * would offer the same wrong shortlist.
 */
export async function candidatesForLine(
  userId: Types.ObjectId,
  statementId: Types.ObjectId,
  lineId: string
): Promise<HydratedDocument<TransactionDoc>[]> {
  const statement = await CardStatement.findOne({ _id: statementId, userId });
  const line = statement?.lines.id(lineId);
  if (!statement || !line) return [];

  const window = 10 * DAY_MS;
  return Transaction.find({
    userId,
    type: line.type,
    occurredAt: {
      $gte: new Date(line.date.getTime() - window),
      $lte: new Date(line.date.getTime() + window),
    },
  })
    .sort({ occurredAt: -1 })
    .limit(40)
    .populate("category")
    .populate("account");
}
