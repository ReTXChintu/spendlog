import { Types } from "mongoose";
import { runDailyJob } from "../../jobs/daily";
import { Account, Transaction, User } from "../../models";
import { IST_OFFSET_MS, istDayEnd, istDayKey, istDayStart } from "../../time";
import { SpokenVoice, voiceFor } from "../rewards/voice";
import { sendNotification } from "./family.push";

/**
 * Pocket money without a category is the kid's job, not the parent's: in
 * the evening the kid's phone says what is still to be named, and the
 * parent hears about it once the next morning, as news. Nothing of the
 * parent's own - points, streaks, budget, no-spend days - waits for it,
 * because pocket money is none of their spending (models/counted.ts).
 */

export const KID_REMINDER_HOUR_IST = 22;
export const PARENT_NOTE_HOUR_IST = 10;
/** Older than this is let go: nobody remembers a snack from last month. */
export const UNNAMED_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The payments out of these pocket-money accounts that nobody has named yet. */
export function unnamedFilter(ownerId: Types.ObjectId, accountIds: Types.ObjectId[], now = new Date()) {
  return {
    userId: ownerId,
    accountId: { $in: accountIds },
    type: "DEBIT",
    isTransfer: { $ne: true },
    categoryId: null,
    occurredAt: { $gte: istDayStart(istDayKey(new Date(now.getTime() - UNNAMED_DAYS * DAY_MS))) },
  };
}

const payments = (count: number) => `${count} ${count === 1 ? "payment" : "payments"}`;

/** What the kid's phone says. */
export function kidNote(count: number): { title: string; body: string } {
  return {
    title: `${payments(count)} to name`,
    body: `Open SpendLog and say what ${count === 1 ? "it was" : "they were"} for.`,
  };
}

/** What the parent's says: once, as news, with nothing for them to do. */
export function parentNote(holder: string, count: number, voice: SpokenVoice): { title: string; body: string } {
  const title = `${holder}: ${payments(count)} not named yet`;
  switch (voice) {
    case "cheeky":
      return { title, body: "Pocket money mysteries. Theirs to solve, not yours." };
    case "hinglish":
      return { title, body: "Pocket money ka hisaab unka kaam hai. Aapka kuch nahi ruka." };
    default:
      return { title, body: "Pocket money from yesterday, for them to name. Nothing of yours waits for it." };
  }
}

/** Each kid with a phone and something to name, told once an evening. */
export async function remindKids(now = new Date()): Promise<number> {
  const kids = await User.find({ role: "KID", "fcmTokens.0": { $exists: true } }).select("parentId kidAccountIds").lean();
  let sent = 0;
  for (const kid of kids) {
    if (!kid.parentId) continue;
    const accounts = await Account.find({ _id: { $in: kid.kidAccountIds ?? [] }, userId: kid.parentId, pocketMoney: { $ne: null } }).select("_id").lean();
    const count = await Transaction.countDocuments(unnamedFilter(kid.parentId, accounts.map((a) => a._id), now));
    if (count === 0) continue;
    const result = await sendNotification(kid._id, { ...kidNote(count), data: { type: "KID_NAME" } }).catch(() => ({ sent: false }));
    if (result.sent) sent += 1;
  }
  return sent;
}

/** Each parent whose pocket money had payments yesterday that are still unnamed. */
export async function tellParents(now = new Date()): Promise<number> {
  const yesterday = istDayKey(new Date(now.getTime() - DAY_MS));
  const accounts = await Account.find({ pocketMoney: { $ne: null }, isActive: { $ne: false } }).select("userId pocketMoney").lean();
  let sent = 0;
  for (const account of accounts) {
    const count = await Transaction.countDocuments({
      ...unnamedFilter(account.userId, [account._id], now),
      occurredAt: { $gte: istDayStart(yesterday), $lte: istDayEnd(yesterday) },
    });
    if (count === 0) continue;
    const voice = await voiceFor(account.userId, now, 4);
    const result = await sendNotification(account.userId, {
      ...parentNote(account.pocketMoney!.holder, count, voice),
      data: { type: "POCKET_UNNAMED", accountId: account._id.toString() },
    }).catch(() => ({ sent: false }));
    if (result.sent) sent += 1;
  }
  return sent;
}

/**
 * Both, each once a day. Asked every half hour; runs when due. A daily job
 * that was missed runs as soon as it can, which for these would be a phone
 * buzzing at night or in class: one missed is skipped until its hour.
 */
export async function runPocketNotes(now = new Date()): Promise<void> {
  const hour = new Date(now.getTime() + IST_OFFSET_MS).getUTCHours();
  if (hour >= KID_REMINDER_HOUR_IST) {
    await runDailyJob("kidNameReminders", { hour: KID_REMINDER_HOUR_IST }, now, () => remindKids(now));
  }
  if (hour >= PARENT_NOTE_HOUR_IST && hour < KID_REMINDER_HOUR_IST) {
    await runDailyJob("pocketUnnamedNotes", { hour: PARENT_NOTE_HOUR_IST }, now, () => tellParents(now));
  }
}
