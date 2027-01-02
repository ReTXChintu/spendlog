import { Types } from "mongoose";
import { runOncePerUser } from "../../backfill";
import { Account, AccountDoc, PocketMoney, Transaction } from "../../models";
import { resolveCountedAmount } from "../../models/counted";
import { istDayKey } from "../../time";
import { cycleFor } from "../cards/cards.cycle";

/**
 * Where a pocket-money account stands this month.
 *
 * Its month runs from the renewal day to the day before the next one -
 * the same shape as a card's billing cycle, so the same arithmetic. On
 * renewal day it is topped back up to the limit, so what has to go in is
 * whatever was spent in the month just ended.
 */
export interface PocketStatus {
  holder: string;
  limitMinor: number;
  renewDay: number;
  /// This month: from the last renewal to the day before the next.
  from: string;
  to: string;
  renewsOn: string;
  spentMinor: number;
  leftMinor: number;
  transactionCount: number;
  /// What the month just ended used, which is what renewal day needs put
  /// back in.
  lastMonthSpentMinor: number;
  /// Whether money already went in this month - a top-up recorded as
  /// money into this account since the renewal day.
  toppedUpMinor: number;
  /// Renewal day is today: time to top up.
  renewsToday: boolean;
}

async function spentOn(accountId: Types.ObjectId, userId: Types.ObjectId, start: Date, end: Date) {
  const [row] = await Transaction.aggregate<{ spent: number; count: number; topped: number }>([
    { $match: { userId, accountId, occurredAt: { $gte: start, $lt: end } } },
    {
      $group: {
        _id: null,
        // The whole amount, not the counted one: a top-up is a transfer
        // and counts as nothing, but it is still money into the account.
        spent: { $sum: { $cond: [{ $eq: ["$type", "DEBIT"] }, "$amountMinor", 0] } },
        topped: { $sum: { $cond: [{ $eq: ["$type", "CREDIT"] }, "$amountMinor", 0] } },
        count: { $sum: { $cond: [{ $eq: ["$type", "DEBIT"] }, 1, 0] } },
      },
    },
  ]);
  return { spent: row?.spent ?? 0, topped: row?.topped ?? 0, count: row?.count ?? 0 };
}

export async function pocketStatus(
  userId: Types.ObjectId,
  account: Pick<AccountDoc, "_id" | "pocketMoney">,
  now = new Date()
): Promise<PocketStatus | null> {
  const pocket = account.pocketMoney;
  if (!pocket) return null;

  const cycle = cycleFor({ statementDay: pocket.renewDay }, now)!;
  const previous = cycleFor({ statementDay: pocket.renewDay }, new Date(cycle.start.getTime() - 1))!;
  const [current, last] = await Promise.all([
    spentOn(account._id, userId, cycle.start, now.getTime() < cycle.statementOn.getTime() ? new Date(now.getTime() + 1) : cycle.statementOn),
    spentOn(account._id, userId, previous.start, cycle.start),
  ]);

  return {
    holder: pocket.holder,
    limitMinor: pocket.limitMinor,
    renewDay: pocket.renewDay,
    from: istDayKey(cycle.start),
    to: istDayKey(cycle.endsOn),
    renewsOn: istDayKey(cycle.statementOn),
    spentMinor: current.spent,
    leftMinor: Math.max(0, pocket.limitMinor - current.spent),
    transactionCount: current.count,
    lastMonthSpentMinor: last.spent,
    toppedUpMinor: current.topped,
    renewsToday: istDayKey(cycle.start) === istDayKey(now),
  };
}

/** Every pocket-money account's status, by account id. */
export async function pocketStatuses(
  userId: Types.ObjectId,
  accounts: Pick<AccountDoc, "_id" | "pocketMoney">[],
  now = new Date()
): Promise<Map<string, PocketStatus>> {
  const rows = await Promise.all(
    accounts
      .filter((account) => account.pocketMoney)
      .map(async (account) => [account._id.toString(), await pocketStatus(userId, account, now)] as const)
  );
  return new Map(rows.filter((row): row is readonly [string, PocketStatus] => row[1] !== null));
}

/**
 * What to keep for pocket money just set on an account. Turned on, it
 * starts with the allowance's month running now: what the user spent from
 * the account before that stays theirs. Edited, it keeps when it started.
 */
export function pocketToKeep(
  input: Pick<PocketMoney, "holder" | "limitMinor" | "renewDay">,
  before: PocketMoney | null | undefined,
  now = new Date()
): PocketMoney {
  return { ...input, since: before ? (before.since ?? null) : cycleFor({ statementDay: input.renewDay }, now)!.start };
}

/**
 * Marks the payments already on the user's pocket-money accounts, which
 * then count as nothing of theirs - after an account is made pocket money,
 * or another is merged into one. New payments are marked as they are
 * written (models/index.ts). Safe to run again. Returns how many changed.
 */
export async function markPocketMoney(userId: Types.ObjectId): Promise<number> {
  const accounts = await Account.find({ userId }).select("pocketMoney linkedAccountId").lean();
  const pockets = new Map(accounts.filter((a) => a.pocketMoney).map((a) => [a._id.toString(), a.pocketMoney!]));
  let changed = 0;
  for (const account of accounts) {
    const pocket = account.pocketMoney ?? pockets.get(account.linkedAccountId?.toString() ?? "");
    if (!pocket) continue;
    const rows = await Transaction.find({
      userId,
      accountId: account._id,
      isPocketMoney: { $ne: true },
      ...(pocket.since ? { occurredAt: { $gte: pocket.since } } : {}),
    }).lean();
    for (const row of rows) {
      const counted = resolveCountedAmount({ ...row, isPocketMoney: true });
      await Transaction.updateOne({ _id: row._id }, { $set: { isPocketMoney: true, ...counted } });
      changed += 1;
    }
  }
  return changed;
}

/** Pocket money spent before it stopped counting as the user's own. */
export async function runPocketMoneyBackfill(): Promise<{ users: number; changed: number }> {
  const result = await runOncePerUser("pocketMoney", 1, markPocketMoney);
  if (result.changed > 0) console.log(`Pocket money: ${result.changed} payments no longer count as their owners' spending.`);
  return result;
}
