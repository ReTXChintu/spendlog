import { Types } from "mongoose";
import { RewardEvent, Transaction, User } from "../../models";
import { runDailyJob } from "../../jobs/daily";
import { istDayEnd, istDayStart, istToday } from "../../time";
import { sendNotification } from "../family/family.push";
import { weekStart } from "./rewards.rules";
import { SpokenVoice, voiceFor } from "./voice";

/**
 * Spend pings: one note in the evening when a shop has been paid four or
 * more times in a week and was paid again today. It says what happened and
 * nothing more - no advice, no telling off - and each shop is mentioned at
 * most once a week. It can be switched off (User.spendPings).
 */

export const SPEND_PING_HOUR_IST = 20;
export const SPEND_PING_FROM = 4;
const JOB_KEY = "spendPings";

const rupees = (minor: number) => `₹${Math.round(minor / 100).toLocaleString("en-IN")}`;

export interface MerchantWeek {
  merchant: string;
  count: number;
  totalMinor: number;
  paidToday: boolean;
}

/**
 * The shop worth a ping today, if there is one: paid today, four or more
 * times this week, and not already mentioned this week. The busiest wins.
 */
export function pingFor(weeks: readonly MerchantWeek[], alreadySaid: ReadonlySet<string>): MerchantWeek | null {
  const due = weeks
    .filter((w) => w.paidToday && w.count >= SPEND_PING_FROM && !alreadySaid.has(w.merchant.toLowerCase()))
    .sort((a, b) => b.count - a.count || b.totalMinor - a.totalMinor);
  return due[0] ?? null;
}

/** The words for a ping. The count and the total are the same in every voice. */
export function pingNotice(week: MerchantWeek, voice: SpokenVoice): { title: string; body: string } {
  const total = rupees(week.totalMinor);
  switch (voice) {
    case "cheeky":
      return { title: `${week.merchant}, ${week.count} times this week`, body: `${total} so far. Just saying.` };
    case "hinglish":
      return { title: `${week.merchant} iss hafte ${week.count} baar`, body: `${total} ho gaye. Bas bata rahe hain.` };
    default:
      return { title: `${week.count} payments to ${week.merchant} this week`, body: `${total} so far this week.` };
  }
}

/** One person's ping for today, sent if there is one. Returns whether it was. */
export async function pingUser(userId: Types.ObjectId, now = new Date(), today: string = istToday()): Promise<boolean> {
  const monday = weekStart(today);
  const rows = await Transaction.aggregate<{ _id: string; name: string; count: number; totalMinor: number; last: Date }>([
    {
      $match: {
        userId,
        type: "DEBIT",
        isTransfer: false,
        countedAmountMinor: { $gt: 0 },
        merchant: { $nin: [null, ""] },
        occurredAt: { $gte: istDayStart(monday), $lte: istDayEnd(today) },
      },
    },
    {
      $group: {
        _id: { $toLower: "$merchant" },
        name: { $last: "$merchant" },
        count: { $sum: 1 },
        totalMinor: { $sum: "$countedAmountMinor" },
        last: { $max: "$occurredAt" },
      },
    },
  ]);
  const said = await RewardEvent.find({ userId, kind: "PING", day: { $gte: monday } }).select("ref").lean();
  const week = pingFor(
    rows.map((row) => ({
      merchant: row.name,
      count: row.count,
      totalMinor: row.totalMinor,
      paidToday: row.last >= istDayStart(today),
    })),
    new Set(said.map((event) => event.ref.split("|")[1] ?? ""))
  );
  if (!week) return false;

  // Marked first, so two runs at once say it once. It carries no coins.
  const key = `${monday}|${week.merchant.toLowerCase()}`;
  const claim = await RewardEvent.updateOne(
    { userId, kind: "PING", ref: key },
    { $setOnInsert: { userId, kind: "PING", ref: key, coins: 0, day: today, at: now } },
    { upsert: true }
  );
  if (claim.upsertedCount === 0) return false;

  const result = await sendNotification(userId, {
    ...pingNotice(week, await voiceFor(userId, now, 3)),
    data: { type: "SPEND_PING", merchant: week.merchant },
  }).catch(() => ({ sent: false as const }));
  return result.sent === true;
}

/** Every owner who has them on, once an evening. Asked every half hour; runs when due. */
export async function runSpendPings(now = new Date()): Promise<{ ran: boolean; users: number; sent: number }> {
  const run = await runDailyJob(JOB_KEY, { hour: SPEND_PING_HOUR_IST }, now, async () => {
    const owners = await User.find({ role: { $ne: "KID" }, spendPings: { $ne: false }, "fcmTokens.0": { $exists: true } }).select("_id");
    let sent = 0;
    for (const owner of owners) {
      if (await pingUser(owner._id, now).catch(() => false)) sent += 1;
    }
    return { users: owners.length, sent };
  });
  return run.ran ? { ran: true, ...run.result } : { ran: false, users: 0, sent: 0 };
}
