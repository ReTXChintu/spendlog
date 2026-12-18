import { Types } from "mongoose";
import { MetalHolding, MetalHoldingDoc, Transaction, TransactionDoc } from "../../models";
import { istDayKey } from "../../time";
import { addDays, daysBetween } from "../funds/funds.math";
import { sipSlots } from "../funds/funds.sip";
import { buyMinor } from "../metals/metals.holdings";
import { cutoffOf, sipRunning } from "../metals/metals.sip";

/**
 * What a payment most likely is, from the last one like it: the same UPI
 * handle (which is what a QR code pays, too), the same fixed cost, the same
 * payee, or - weakest - the same amount from the same account within two
 * months. Its name as the user corrected it, its category, and who in the
 * family it was for, scaled to this amount.
 *
 * Offered, never applied: the person confirms. Most payments repeat - the
 * tea stall's QR every morning, the same 2,500 to the same SIP - and saying
 * what each one is every time is the chore this saves.
 */

export type RepeatReason = "upi" | "fixed_cost" | "payee" | "metal_sip" | "amount";

export interface RepeatSuggestion {
  because: RepeatReason | null;
  fromTransactionId: string | null;
  /// Only when the user renamed the one it is like: "Cigarettes" for a
  /// handle no one could read.
  merchant: string | null;
  categoryId: string | null;
  forFamily: { memberId: string; amountMinor: number }[];
  /// The gold or silver it bought, and how much into each: the last one's,
  /// scaled, or a month's SIP instalment it looks like.
  metalBuys: { holdingId: string; amountMinor: number }[];
}

const NONE: RepeatSuggestion = { because: null, fromTransactionId: null, merchant: null, categoryId: null, forFamily: [], metalBuys: [] };

/// How near a SIP's day a payment of its amount has to be to be offered as
/// that month's instalment. Tighter than the ledger's SAME_INSTALMENT_DAYS:
/// that one settles a payment already marked, this one only guesses.
const SIP_NEAR_DAYS = 5;

const VPA_RE = /\b[\w.-]{2,64}@[\w.-]{2,20}\b/g;
const AMOUNT_WINDOW_MS = 62 * 24 * 60 * 60 * 1000;

/** Words without case, spacing or punctuation, for telling two payees apart. */
const squash = (text: string | null | undefined) => (text ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");

type Payment = Pick<
  TransactionDoc,
  "_id" | "userId" | "type" | "amountMinor" | "merchant" | "rawText" | "sources" | "commitmentId" | "occurredAt" | "accountId"
>;

/**
 * The gold or silver SIP a payment looks like the instalment of: exactly
 * that month's amount, within SIP_NEAR_DAYS of its day, in a month nothing
 * has been marked as paying yet. A jeweller's plan is paid from whichever
 * card has room, and each bank names the shop its own way - so neither the
 * payee nor the account can say it is the same thing again; the plan can.
 */
async function metalSipFor(payment: Payment): Promise<MetalHoldingDoc | null> {
  if (payment.type !== "DEBIT") return null;
  const day = istDayKey(payment.occurredAt);
  const holdings = await MetalHolding.find({ userId: payment.userId, isActive: true, sip: { $ne: null } }).lean<MetalHoldingDoc[]>();
  for (const holding of holdings) {
    const sip = holding.sip!;
    if (!sipRunning(sip, day)) continue;
    const cutoff = cutoffOf({ openingGrams: holding.openingGrams, openingOn: istDayKey(holding.openingAt) });
    const slot = sipSlots(sip, addDays(day, SIP_NEAR_DAYS)).find(
      (slot) =>
        slot.state === "due" &&
        slot.amountMinor === payment.amountMinor &&
        (cutoff === null || slot.due > cutoff) &&
        Math.abs(daysBetween(slot.due, day)) <= SIP_NEAR_DAYS
    );
    if (!slot) continue;
    const paid = await Transaction.exists({
      userId: payment.userId,
      _id: { $ne: payment._id },
      "metalBuys.holdingId": holding._id,
      occurredAt: { $gte: new Date(`${addDays(slot.due, -SIP_NEAR_DAYS)}T00:00:00+05:30`), $lte: new Date(`${addDays(slot.due, SIP_NEAR_DAYS)}T23:59:59.999+05:30`) },
    });
    if (!paid) return holding;
  }
  return null;
}

/** The UPI handles a payment's messages name, lower-cased. */
export function handlesOf(row: Pick<TransactionDoc, "rawText" | "sources">): string[] {
  const text = [row.rawText, ...(row.sources ?? []).map((source) => source.rawText)].filter(Boolean).join(" ");
  return [...new Set((text.match(VPA_RE) ?? []).map((handle) => handle.toLowerCase()))];
}

/** Parts of `parts`, in the same shares of `amountMinor` as they were of `ofMinor`. */
export function scaleParts(
  parts: { memberId: Types.ObjectId | string; amountMinor: number }[],
  ofMinor: number,
  amountMinor: number
): { memberId: string; amountMinor: number }[] {
  const total = parts.reduce((sum, part) => sum + part.amountMinor, 0);
  if (total <= 0 || ofMinor <= 0) return [];
  const whole = Math.min(amountMinor, Math.round((total / ofMinor) * amountMinor));
  let left = whole;
  return parts
    .map((part, index) => {
      const share = index === parts.length - 1 ? left : Math.round((part.amountMinor / total) * whole);
      left -= share;
      return { memberId: part.memberId.toString(), amountMinor: share };
    })
    .filter((part) => part.amountMinor > 0);
}

export async function repeatSuggestion(payment: Payment): Promise<RepeatSuggestion> {
  const earlier = await Transaction.find({
    userId: payment.userId,
    _id: { $ne: payment._id },
    type: payment.type,
    occurredAt: { $lte: payment.occurredAt },
    isTransfer: { $ne: true },
    cardPaymentFor: null,
    isSettlement: { $ne: true },
    $or: [{ categoryId: { $ne: null } }, { "forFamily.0": { $exists: true } }, { "metalBuys.0": { $exists: true } }],
  })
    .sort({ occurredAt: -1 })
    .limit(500)
    .select("merchant rawText sources commitmentId categoryId forFamily metalBuys amountMinor accountId occurredAt editedAt")
    .lean();

  const handles = handlesOf(payment);
  let sipHolding: MetalHoldingDoc | null = null;
  const payee = squash(payment.merchant);
  const match =
    (handles.length > 0 && earlier.find((row) => handlesOf(row).some((handle) => handles.includes(handle))) && "upi") ||
    (payment.commitmentId && earlier.find((row) => row.commitmentId?.equals(payment.commitmentId!)) && "fixed_cost") ||
    (payee.length >= 3 && earlier.find((row) => squash(row.merchant) === payee) && "payee") ||
    ((sipHolding = await metalSipFor(payment)) && "metal_sip") ||
    (payment.accountId &&
      earlier.find(
        (row) =>
          row.amountMinor === payment.amountMinor &&
          row.accountId?.equals(payment.accountId!) &&
          payment.occurredAt.getTime() - row.occurredAt.getTime() <= AMOUNT_WINDOW_MS
      ) &&
      "amount") ||
    null;
  if (!match) return NONE;

  const like = {
    upi: () => earlier.find((row) => handlesOf(row).some((handle) => handles.includes(handle))),
    fixed_cost: () => earlier.find((row) => row.commitmentId?.equals(payment.commitmentId!)),
    payee: () => earlier.find((row) => squash(row.merchant) === payee),
    // The last payment into it, for what to call it; the SIP alone when none.
    metal_sip: () => earlier.find((row) => row.metalBuys?.some((buy) => buy.holdingId.equals(sipHolding!._id))),
    amount: () =>
      earlier.find((row) => row.amountMinor === payment.amountMinor && row.accountId?.equals(payment.accountId!)),
  }[match]();

  const metalBuys = sipHolding
    ? [{ holdingId: sipHolding._id.toString(), amountMinor: payment.amountMinor }]
    : await stillHeld(payment.userId, like!.metalBuys ?? [], like!.amountMinor, payment.amountMinor);
  if (!like) return { ...NONE, because: match, metalBuys };
  const renamed = like.editedAt && like.merchant && squash(like.merchant) !== payee ? like.merchant : null;
  return {
    because: match,
    fromTransactionId: like._id.toString(),
    merchant: renamed,
    categoryId: like.categoryId?.toString() ?? null,
    forFamily: scaleParts(like.forFamily ?? [], like.amountMinor, payment.amountMinor),
    metalBuys,
  };
}

/** The last payment's gold and silver, scaled to this one - only holdings still kept. */
async function stillHeld(
  userId: Types.ObjectId,
  buys: TransactionDoc["metalBuys"],
  ofMinor: number,
  amountMinor: number
): Promise<{ holdingId: string; amountMinor: number }[]> {
  if (buys.length === 0 || amountMinor <= 0) return [];
  const kept = await MetalHolding.find({ userId, isActive: true, _id: { $in: buys.map((buy) => buy.holdingId) } }).select("_id").lean();
  const ids = new Set(kept.map((holding) => holding._id.toString()));
  const parts = buys
    .filter((buy) => ids.has(buy.holdingId.toString()))
    .map((buy) => ({ memberId: buy.holdingId, amountMinor: buyMinor(buy, ofMinor) }));
  return scaleParts(parts, ofMinor, amountMinor).map((part) => ({ holdingId: part.memberId, amountMinor: part.amountMinor }));
}

/**
 * The categories payments to a merchant like this one were filed under,
 * most used first - for filtering the category list while the merchant's
 * name is typed.
 */
export async function categoriesForMerchant(userId: Types.ObjectId, typed: string) {
  const text = typed.trim();
  if (text.length < 2) return [];
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const rows = await Transaction.aggregate<{ _id: Types.ObjectId; count: number }>([
    { $match: { userId, categoryId: { $ne: null }, merchant: { $regex: escaped, $options: "i" } } },
    { $sort: { occurredAt: -1 } },
    { $limit: 400 },
    { $group: { _id: "$categoryId", count: { $sum: 1 } } },
    { $sort: { count: -1 } },
    { $limit: 6 },
  ]);
  return rows.map((row) => ({ categoryId: row._id.toString(), count: row.count }));
}
