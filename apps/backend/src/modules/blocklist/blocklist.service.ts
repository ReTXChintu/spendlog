import { Types } from "mongoose";
import {
  Account,
  AccountDoc,
  BalanceAlert,
  BalanceCheckpoint,
  CardStatement,
  CardStatementDoc,
  CardVault,
  MissingCredit,
  Transaction,
} from "../../models";
import { AccountType } from "../../types";
import { accountLabel } from "../accounts/accounts.label";
import { removeMirrorsOf } from "../groups/groups.mirrors";
import { splitsOf } from "../loans/loans.allocation";
import { reallocateLoan } from "../loans/loans.splits";
import { forgetReceiptFiles } from "../receipts/receipts.routes";
import { deleteStatementFile } from "../statements/statements.files";
import { unpickStatement } from "../statements/statements.reconcile";
import { syncRefundTotal } from "../transactions/transactions.routes";
import { releaseLegs } from "../transactions/transactions.transfer";
import { forgetBlockedCache, ruleCoversAccount, textIsBlocked } from "./blocklist.match";
import { BlockKind, BlockedItem, BlockedItemDoc } from "./blocklist.model";

/**
 * Blocking something, in two steps: what it would take away (the plan,
 * shown to the user first), then doing it.
 *
 * The plan is worked out again on confirm rather than trusted from the
 * client, so what goes is what is there at that moment.
 */

export type BlockRequest =
  | { kind: "ACCOUNT"; accountId?: string; bankName?: string | null; last4?: string | null; accountType?: AccountType | null }
  | { kind: "STATEMENT"; statementId: string }
  | { kind: "ACCOUNT_STATEMENTS"; accountId?: string; statementId?: string }
  | { kind: "TEXT"; text: string };

export class BlockError extends Error {
  constructor(
    message: string,
    readonly status: number = 400
  ) {
    super(message);
  }
}

/** What blocking would take away. The part a client is shown. */
export interface BlockPreview {
  kind: BlockKind;
  label: string;
  /// Accounts that would be removed (ACCOUNT only).
  accounts: { id: string; name: string }[];
  transactions: {
    count: number;
    /// Every row's amount, whichever way it went.
    totalMinor: number;
    debitMinor: number;
    creditMinor: number;
    from: Date | null;
    to: Date | null;
  };
  statements: number;
}

type Rule = Pick<
  BlockedItemDoc,
  "bankName" | "last4" | "accountType" | "aliases" | "statementPassword" | "mailKey" | "fileHash" | "sourceRef" | "text"
>;

interface BlockPlan extends BlockPreview {
  rule: Partial<Rule>;
  transactionIds: Types.ObjectId[];
  statementIds: Types.ObjectId[];
  accountIds: Types.ObjectId[];
}

const MONTH = (at: Date) => at.toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

function typeWord(type: AccountType | null | undefined): string {
  if (type === "CARD") return "card";
  if (type === "DEBIT") return "debit card";
  if (type === "UPI") return "UPI";
  return "account";
}

function statementLabel(statement: CardStatementDoc, account: Pick<AccountDoc, "nickname" | "bankName" | "last4"> | null): string {
  const whose = account ? accountLabel(account) : statement.issuer || statement.fileName || "Statement";
  const when = statement.statementDate ?? statement.periodEnd ?? statement.receivedAt ?? null;
  return when ? `${whose} statement, ${MONTH(when)}` : `${whose} statement`;
}

/** Every row created by these statements, the way unpickStatement finds them. */
async function rowsAddedBy(userId: Types.ObjectId, statements: CardStatementDoc[]) {
  const ids = statements.flatMap((statement) =>
    statement.lines.filter((line) => line.resolution === "ADDED" && line.transactionId).map((line) => line.transactionId!)
  );
  if (ids.length === 0) return [];
  return Transaction.find({ userId, _id: { $in: ids }, statementId: { $in: statements.map((s) => s._id) } })
    .select("_id amountMinor type occurredAt")
    .lean();
}

function summarise(rows: { amountMinor: number; type: string; occurredAt: Date }[]): BlockPreview["transactions"] {
  let debitMinor = 0;
  let creditMinor = 0;
  let from: Date | null = null;
  let to: Date | null = null;
  for (const row of rows) {
    if (row.type === "CREDIT") creditMinor += row.amountMinor;
    else debitMinor += row.amountMinor;
    if (!from || row.occurredAt < from) from = row.occurredAt;
    if (!to || row.occurredAt > to) to = row.occurredAt;
  }
  return { count: rows.length, totalMinor: debitMinor + creditMinor, debitMinor, creditMinor, from, to };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function findAccount(userId: Types.ObjectId, id: string | undefined) {
  if (!id || !Types.ObjectId.isValid(id)) throw new BlockError("Pick an account.");
  const account = await Account.findOne({ _id: id, userId });
  if (!account) throw new BlockError("Not found", 404);
  return account;
}

async function findStatement(userId: Types.ObjectId, id: string | undefined) {
  if (!id || !Types.ObjectId.isValid(id)) throw new BlockError("Pick a statement.");
  const statement = await CardStatement.findOne({ _id: id, userId });
  if (!statement) throw new BlockError("Not found", 404);
  return statement;
}

/**
 * What blocking would do. Throws BlockError for a request that cannot be
 * blocked (Cash, a number already blocked, a phrase too short to be safe).
 */
export async function planBlock(userId: Types.ObjectId, request: BlockRequest): Promise<BlockPlan> {
  if (request.kind === "ACCOUNT") return planAccount(userId, request);
  if (request.kind === "STATEMENT") return planStatement(userId, request.statementId);
  if (request.kind === "ACCOUNT_STATEMENTS") return planAccountStatements(userId, request);
  return planText(userId, request.text);
}

async function planAccount(
  userId: Types.ObjectId,
  request: Extract<BlockRequest, { kind: "ACCOUNT" }>
): Promise<BlockPlan> {
  let rule: Partial<Rule>;
  let label: string;

  if (request.accountId) {
    const account = await findAccount(userId, request.accountId);
    // Cash is where a pocket's payments go, never something a bank texts
    // about, so there is nothing to block.
    if (account.accountType === "CASH") throw new BlockError("Cash can't be blocked.");
    rule = {
      bankName: account.bankName,
      last4: account.last4 ?? null,
      accountType: account.accountType,
      aliases: account.aliases.map((alias) => ({ bankName: alias.bankName, last4: alias.last4 ?? null, accountType: alias.accountType })),
      statementPassword: account.statementPassword ?? null,
    };
    label = `${accountLabel(account)} (${typeWord(account.accountType)})`;
  } else {
    const last4 = request.last4?.trim() ?? "";
    if (!/^\d{4}$/.test(last4)) throw new BlockError("Type the last 4 digits of the account or card.");
    const bankName = request.bankName?.trim() || null;
    rule = { bankName, last4, accountType: request.accountType ?? null, aliases: [] };
    label = `${bankName ?? "Any bank"} ••${last4}${request.accountType ? ` (${typeWord(request.accountType)})` : ""}`;
  }

  const blocked = await BlockedItem.find({ userId, kind: "ACCOUNT" }).lean();
  const probe = { bankName: rule.bankName ?? "", last4: rule.last4 ?? null, accountType: (rule.accountType ?? "BANK") as AccountType };
  if (blocked.some((existing) => ruleCoversAccount(existing, probe))) {
    throw new BlockError("That account is already blocked.", 409);
  }

  // Every account the rule covers, by its own identity or any alias: one
  // real account the app knew under two spellings goes as one.
  const candidates = await Account.find({ userId, accountType: { $ne: "CASH" } });
  const covers = (account: { bankName: string; last4?: string | null; accountType: AccountType }) =>
    ruleCoversAccount(rule, { bankName: account.bankName, last4: account.last4 ?? null, accountType: account.accountType });
  const accounts = candidates.filter(
    (account) =>
      account._id.toString() === request.accountId ||
      covers(account) ||
      account.aliases.some((alias) => covers(alias))
  );
  const accountIds = accounts.map((account) => account._id);

  const [rows, statements] = await Promise.all([
    accountIds.length
      ? Transaction.find({ userId, accountId: { $in: accountIds }, mirrorOf: null }).select("_id amountMinor type occurredAt").lean()
      : Promise.resolve([]),
    accountIds.length ? CardStatement.find({ userId, accountId: { $in: accountIds } }).select("_id").lean() : Promise.resolve([]),
  ]);

  return {
    kind: "ACCOUNT",
    label,
    rule,
    accounts: accounts.map((account) => ({ id: account._id.toString(), name: accountLabel(account) })),
    transactions: summarise(rows),
    statements: statements.length,
    transactionIds: rows.map((row) => row._id),
    statementIds: statements.map((statement) => statement._id),
    accountIds,
  };
}

async function planStatement(userId: Types.ObjectId, statementId: string): Promise<BlockPlan> {
  const statement = await findStatement(userId, statementId);
  const account = statement.accountId ? await Account.findOne({ _id: statement.accountId, userId }) : null;
  const rows = await rowsAddedBy(userId, [statement]);

  return {
    kind: "STATEMENT",
    label: statementLabel(statement, account),
    rule: { mailKey: statement.mailKey ?? null, fileHash: statement.fileHash ?? null, sourceRef: statement.sourceRef },
    accounts: [],
    transactions: summarise(rows),
    statements: 1,
    transactionIds: rows.map((row) => row._id),
    statementIds: [statement._id],
    accountIds: [],
  };
}

async function planAccountStatements(
  userId: Types.ObjectId,
  request: Extract<BlockRequest, { kind: "ACCOUNT_STATEMENTS" }>
): Promise<BlockPlan> {
  let account;
  if (request.accountId) {
    account = await findAccount(userId, request.accountId);
  } else {
    const statement = await findStatement(userId, request.statementId);
    if (!statement.accountId) {
      throw new BlockError("This statement isn't linked to an account. Block just this statement instead.");
    }
    account = await findAccount(userId, statement.accountId.toString());
  }
  if (!account.last4) throw new BlockError("This account has no number to know its statements by.");

  const blocked = await BlockedItem.find({ userId, kind: "ACCOUNT_STATEMENTS", last4: account.last4 }).lean();
  if (blocked.some((existing) => !existing.accountType || existing.accountType === account.accountType)) {
    throw new BlockError("Statements for this account are already blocked.", 409);
  }

  const statements = await CardStatement.find({ userId, accountId: account._id });
  const rows = await rowsAddedBy(userId, statements);

  return {
    kind: "ACCOUNT_STATEMENTS",
    label: `Statements for ${accountLabel(account)}`,
    rule: {
      bankName: account.bankName,
      last4: account.last4,
      accountType: account.accountType,
      aliases: account.aliases.map((alias) => ({ bankName: alias.bankName, last4: alias.last4 ?? null, accountType: alias.accountType })),
    },
    accounts: [],
    transactions: summarise(rows),
    statements: statements.length,
    transactionIds: rows.map((row) => row._id),
    statementIds: statements.map((statement) => statement._id),
    accountIds: [],
  };
}

async function planText(userId: Types.ObjectId, raw: string): Promise<BlockPlan> {
  const text = (raw ?? "").replace(/\s+/g, " ").trim();
  // Short words are in every bank's messages: "UPI" alone would empty the app.
  if (text.length < 6) throw new BlockError("Type at least 6 characters, so only those messages are matched.");
  if (text.length > 120) throw new BlockError("Keep it under 120 characters.");

  if (await BlockedItem.exists({ userId, kind: "TEXT", text: new RegExp(`^${escapeRegex(text)}$`, "i") })) {
    throw new BlockError("Messages with these words are already blocked.", 409);
  }

  const pattern = new RegExp(escapeRegex(text).replace(/ /g, "\\s+"), "i");
  const found = await Transaction.find({
    userId,
    mirrorOf: null,
    $or: [{ rawText: pattern }, { "sources.rawText": pattern }],
  })
    .select("_id amountMinor type occurredAt rawText sources.rawText")
    .lean();
  // The same test ingest uses, so what is shown is what would have been
  // dropped had it been blocked then.
  const rows = found.filter(
    (row) =>
      textIsBlocked(text, row.rawText ?? "") || (row.sources ?? []).some((source) => textIsBlocked(text, source.rawText ?? ""))
  );

  return {
    kind: "TEXT",
    label: `Messages containing "${text}"`,
    rule: { text },
    accounts: [],
    transactions: summarise(rows),
    statements: 0,
    transactionIds: rows.map((row) => row._id),
    statementIds: [],
    accountIds: [],
  };
}

/** The part of a plan a client sees. */
export function previewOf(plan: BlockPlan): BlockPreview {
  const { kind, label, accounts, transactions, statements } = plan;
  return { kind, label, accounts, transactions, statements };
}

/**
 * Block it: remember the rule first, so nothing new about it is stored
 * while the old is being taken away, then remove what the plan found.
 */
export async function applyBlock(
  userId: Types.ObjectId,
  request: BlockRequest
): Promise<{ item: InstanceType<typeof BlockedItem>; removed: { transactions: number; statements: number; accounts: number } }> {
  const plan = await planBlock(userId, request);

  const item = await BlockedItem.create({ userId, kind: plan.kind, label: plan.label, ...plan.rule });
  forgetBlockedCache(userId);

  let transactions = 0;
  for (const id of plan.transactionIds) {
    // A statement's rows go with their statement below, the way deleting a
    // statement takes them; everything else as if deleted by hand.
    if (plan.kind === "STATEMENT" || plan.kind === "ACCOUNT_STATEMENTS") continue;
    if (await removeTransaction(userId, id)) transactions += 1;
  }

  let statements = 0;
  for (const id of plan.statementIds) {
    const taken = await unpickStatement(userId, id);
    if (plan.kind === "STATEMENT" || plan.kind === "ACCOUNT_STATEMENTS") transactions += taken;
    const deleted = await CardStatement.findOneAndDelete({ _id: id, userId });
    if (deleted) {
      statements += 1;
      // Its PDF goes with it, as when a statement is deleted by hand.
      await deleteStatementFile(id);
    }
  }

  for (const accountId of plan.accountIds) await removeAccount(userId, accountId);

  item.removedTransactions = transactions;
  item.removedStatements = statements;
  await item.save();

  return { item, removed: { transactions, statements, accounts: plan.accountIds.length } };
}

/**
 * One transaction gone, with everything DELETE /transactions/:id does on
 * the way out: other members' shares, the other leg of a transfer, loans
 * it paid towards, its bills, and refunds either side of it. Kept in step
 * with that route by calling the same functions in the same order.
 *
 * Returns false when it was already gone - the other leg of a transfer
 * deleted with its partner, say.
 */
export async function removeTransaction(userId: Types.ObjectId, id: Types.ObjectId): Promise<boolean> {
  const deleted = await Transaction.findOneAndDelete({ _id: id, userId, mirrorOf: null });
  if (!deleted) return false;

  await removeMirrorsOf([deleted._id]);
  await releaseLegs(deleted);
  for (const split of splitsOf(deleted)) await reallocateLoan(split.loanId);
  if (deleted.receipts?.length) await forgetReceiptFiles(userId, deleted.receipts);
  for (const allocation of deleted.refundOf) {
    await syncRefundTotal(allocation.transactionId, userId);
  }
  await Transaction.updateMany(
    { userId, "refundOf.transactionId": deleted._id },
    { $pull: { refundOf: { transactionId: deleted._id } } }
  );
  return true;
}

/**
 * The blocked account itself, and what the app was keeping about it:
 * balance alerts, money it thought had come in unseen, balances read off
 * its statements, its saved card details.
 */
async function removeAccount(userId: Types.ObjectId, accountId: Types.ObjectId): Promise<void> {
  await Promise.all([
    BalanceAlert.deleteMany({ userId, accountId }),
    MissingCredit.deleteMany({ userId, accountId }),
    BalanceCheckpoint.deleteMany({ userId, accountId }),
    CardVault.deleteMany({ userId, accountId }),
  ]);
  // Anything left pointing at it - another member's share of a payment,
  // which is theirs to remove - loses the account, as on DELETE /accounts.
  await Transaction.updateMany({ userId, accountId }, { $set: { accountId: null } });
  await Account.updateMany({ userId, linkedAccountId: accountId }, { $set: { linkedAccountId: null } });
  await Account.updateMany({ userId, sharesLimitWith: accountId }, { $set: { sharesLimitWith: null } });
  await Account.deleteOne({ _id: accountId, userId, accountType: { $ne: "CASH" } });
}

/** Unblock: new messages about it are kept again. Nothing removed comes back. */
export async function unblock(userId: Types.ObjectId, id: string): Promise<boolean> {
  if (!Types.ObjectId.isValid(id)) return false;
  const deleted = await BlockedItem.findOneAndDelete({ _id: id, userId });
  forgetBlockedCache(userId);
  return Boolean(deleted);
}

export async function listBlocked(userId: Types.ObjectId) {
  return BlockedItem.find({ userId }).sort({ createdAt: -1 });
}
