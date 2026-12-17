import { Types } from "mongoose";
import { Account, Transaction, TransactionDoc } from "../../models";
import { accountLabel } from "../accounts/accounts.label";
import { CARD_POSTS_AFTER_DAYS, CARD_POSTS_BEFORE_DAYS, mayBeCardPayment } from "./cards.billPayment";

/**
 * A card bill paid for a little less than the card was credited.
 *
 * CRED took ₹13,475.83 from the bank and the card received ₹13,488.83: it
 * had knocked ₹13 off, and the two sides of one payment no longer had the
 * same amount. So the debit carries the difference (cardDiscountMinor),
 * and wherever the card's side of it is meant - the row it pairs with, the
 * row written in for it, what the bill has had paid towards it - that is
 * the debit and its discount together.
 *
 * The discount is not income and never touches the account's balance: the
 * bank let go of what it says it did.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/// The most that is taken for a discount without being told: a hundred
/// rupees, and one per cent. What CRED gives is a few rupees; anything
/// more is as likely to be somebody else's payment.
export const AUTO_DISCOUNT_MAX_MINOR = 100_00;
export const AUTO_DISCOUNT_MAX_SHARE = 0.01;

/** What the card was credited for a bill payment: what was paid, and what was knocked off it. */
export function cardSideMinor(debit: Pick<TransactionDoc, "amountMinor" | "cardPaymentFor" | "cardDiscountMinor">): number {
  return debit.amountMinor + (debit.cardPaymentFor ? (debit.cardDiscountMinor ?? 0) : 0);
}

/** The most a debit of this amount could have been discounted by, for a match nobody confirmed. */
export function autoDiscountLimit(paidMinor: number): number {
  return Math.min(AUTO_DISCOUNT_MAX_MINOR, Math.floor(paidMinor * AUTO_DISCOUNT_MAX_SHARE));
}

/** Whether a card credited this much could be a discounted payment of that much. */
export function looksDiscounted(paidMinor: number, creditedMinor: number): boolean {
  const off = creditedMinor - paidMinor;
  return off > 0 && off <= autoDiscountLimit(paidMinor);
}

export interface CardCredit {
  transactionId: string;
  cardId: string;
  cardName: string;
  occurredAt: Date;
  amountMinor: number;
  /// What it is over the payment by: the discount, if this is its other side.
  discountMinor: number;
}

/// How far over the payment a credit may be and still be offered. Wide:
/// a person is choosing, and a coupon can be worth a few hundred.
const OFFER_MAX_MINOR = 1000_00;
const OFFER_MAX_SHARE = 0.1;

/**
 * The payments the user's cards received around a debit that could be its
 * other side: at least as much as was paid, not already another payment's,
 * and not money coming back. Nearest in amount first.
 */
export async function cardCreditsFor(
  userId: Types.ObjectId,
  debit: Pick<TransactionDoc, "_id" | "amountMinor" | "occurredAt">
): Promise<CardCredit[]> {
  const cards = await Account.find({ userId, accountType: "CARD" }).select("bankName nickname last4");
  const at = debit.occurredAt.getTime();
  const most = debit.amountMinor + Math.max(OFFER_MAX_MINOR, Math.round(debit.amountMinor * OFFER_MAX_SHARE));
  const rows = await Transaction.find({
    userId,
    type: "CREDIT",
    accountId: { $in: cards.map((card) => card._id) },
    amountMinor: { $gte: debit.amountMinor, $lte: most },
    occurredAt: {
      $gte: new Date(at - CARD_POSTS_BEFORE_DAYS * DAY_MS),
      $lte: new Date(at + CARD_POSTS_AFTER_DAYS * DAY_MS),
    },
    isTransfer: true,
    autoLeg: { $ne: true },
    "refundOf.0": { $exists: false },
    $or: [{ transferPairId: null }, { transferPairId: debit._id }],
  });

  return rows
    .filter((row) => mayBeCardPayment([row.rawText, row.merchant].filter(Boolean).join(" ")))
    .map((row) => ({
      transactionId: row._id.toString(),
      cardId: row.accountId!.toString(),
      cardName: accountLabel(cards.find((card) => card._id.equals(row.accountId!))!),
      occurredAt: row.occurredAt,
      amountMinor: row.amountMinor,
      discountMinor: row.amountMinor - debit.amountMinor,
    }))
    .sort(
      (a, b) =>
        a.discountMinor - b.discountMinor || Math.abs(a.occurredAt.getTime() - at) - Math.abs(b.occurredAt.getTime() - at)
    )
    .slice(0, 5);
}
