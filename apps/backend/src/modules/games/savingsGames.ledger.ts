import { Types } from "mongoose";
import { Category, GameDetox, Transaction } from "../../models";
import { istDayEnd, istDayKey, istDayStart } from "../../time";
import { UserMonth, userMonths } from "../budget/budget.months";
import { countsInMonth } from "../budget/budget.monthly";
import { DETOX_BASELINE_MONTHS, PaymentRow, SalaryCredit, discretionaryPartOf } from "./savingsGames.spend.rules";

/**
 * What the games without tiles read from the ledger. Each read is made
 * only for a user enrolled in the game asking for it (see
 * savingsGames.amount.ts), never for anyone else.
 */

export interface Payment extends PaymentRow {
  _id: Types.ObjectId;
  occurredAt: Date;
  merchant?: string | null;
  /// The IST day it happened.
  day: string;
}

/**
 * Every payment out that counts as spending (countedAmountMinor above
 * zero, the app's one definition) between two IST days, both included,
 * with what the games need to tell fixed costs from the rest.
 */
export async function paymentsBetween(userId: Types.ObjectId, from: string, to: string): Promise<Payment[]> {
  if (to < from) return [];
  const rows = await Transaction.find({
    userId,
    type: "DEBIT",
    countedAmountMinor: { $gt: 0 },
    occurredAt: { $gte: istDayStart(from), $lte: istDayEnd(to) },
  })
    .select(
      "amountMinor countedAmountMinor offLedger commitmentId subscriptionId emiRole loanId loanSplits depositParts investmentTags occurredAt merchant"
    )
    .sort({ occurredAt: 1 })
    .lean();
  return rows.map((row) => ({ ...(row as unknown as Payment), day: istDayKey(row.occurredAt) }));
}

/** Each day's discretionary spending (see savingsGames.spend.rules.ts). */
export function discretionaryByDay(payments: Payment[]): Map<string, number> {
  const byDay = new Map<string, number>();
  for (const payment of payments) {
    const part = discretionaryPartOf(payment);
    if (part > 0) byDay.set(payment.day, (byDay.get(payment.day) ?? 0) + part);
  }
  return byDay;
}

/** Escapes regex metacharacters so a merchant's name matches only itself. */
function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The match for a detox's merchant or category: the merchant by its name
 * without case, as the merchant list groups them (so "Swiggy" never takes
 * in "Swiggy Instamart"), or the category by id.
 */
export function detoxMatch(detox: Pick<GameDetox, "target" | "merchant" | "categoryId">): Record<string, unknown> {
  return detox.target === "MERCHANT"
    ? { merchant: { $regex: `^${escapeRegex(detox.merchant ?? "")}$`, $options: "i" } }
    : { categoryId: detox.categoryId };
}

/** What counted as spent on a detox's merchant or category between two IST days. */
export async function detoxSpend(
  userId: Types.ObjectId,
  detox: Pick<GameDetox, "target" | "merchant" | "categoryId">,
  from: string,
  to: string
): Promise<number> {
  if (to < from) return 0;
  const [row] = await Transaction.aggregate<{ total: number }>([
    {
      $match: {
        userId,
        type: "DEBIT",
        countedAmountMinor: { $gt: 0 },
        occurredAt: { $gte: istDayStart(from), $lte: istDayEnd(to) },
        ...detoxMatch(detox),
      },
    },
    { $group: { _id: null, total: { $sum: "$countedAmountMinor" } } },
  ]);
  return row?.total ?? 0;
}

/**
 * A detox's baseline months: the last DETOX_BASELINE_MONTHS full months of
 * the user's own (salary to salary, or calendar months without a pay
 * day), each with what it spent on the merchant or category, counted the
 * way every month figure is (countsInMonth).
 */
export async function detoxBaselineMonths(
  userId: Types.ObjectId,
  detox: Pick<GameDetox, "target" | "merchant" | "categoryId">,
  now: Date
): Promise<{ key: string; from: string; to: string; spentMinor: number }[]> {
  const { recent } = await userMonths(userId, now, DETOX_BASELINE_MONTHS + 1);
  const full = recent.slice(1, DETOX_BASELINE_MONTHS + 1);
  return Promise.all(
    full.map(async (month: UserMonth) => {
      const [row] = await Transaction.aggregate<{ total: number }>([
        { $match: { userId, type: "DEBIT", countedAmountMinor: { $gt: 0 }, ...detoxMatch(detox), ...countsInMonth(month) } },
        { $group: { _id: null, total: { $sum: "$countedAmountMinor" } } },
      ]);
      return { key: month.key, from: month.from, to: month.to, spentMinor: row?.total ?? 0 };
    })
  );
}

/** A category the user can see, by id: theirs or a system one. */
export async function categoryOf(userId: Types.ObjectId, categoryId: Types.ObjectId) {
  return Category.findOne({ _id: categoryId, $or: [{ userId: null }, { userId }] }).select("name direction").lean();
}

/**
 * The user's latest salary credits, newest first: credits they marked as
 * salary (Transaction.isSalary - never guessed by the app).
 */
export async function salaryCredits(userId: Types.ObjectId, limit = 6): Promise<SalaryCredit[]> {
  const rows = await Transaction.find({ userId, type: "CREDIT", isSalary: true, offLedger: { $ne: true } })
    .sort({ occurredAt: -1 })
    .limit(limit)
    .select("amountMinor occurredAt")
    .lean();
  return rows.map((row) => ({ day: istDayKey(row.occurredAt), amountMinor: row.amountMinor }));
}
