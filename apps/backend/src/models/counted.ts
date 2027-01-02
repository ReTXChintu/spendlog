import { CountedReason } from "../types";

/**
 * The fields the counted-amount rule looks at. Deliberately a plain shape
 * rather than a Mongoose document, so the rule can be applied to a document
 * being saved, to the merge of a document and a pending update, and to a
 * plain object in a test.
 *
 * The split, settlement and EMI fields do not exist on the schema yet —
 * they arrive with the features that need them. Until then those branches
 * are simply never taken, which is why the rule can be written once and
 * left alone.
 */
export interface CountedInput {
  amountMinor: number;
  isTransfer?: boolean | null;
  /**
   * The card whose bill this payment settled. Every purchase on that card
   * was counted the day it happened, so the bill is that same money
   * reaching the bank a month later, not new spending.
   *
   * Recognised from the bank's message as it arrives (see
   * modules/cards/cards.billPayment.ts), or marked by hand. A bill payment
   * often produces one message only, from the bank being debited, and the
   * card's own "payment received" can land days later - which is why
   * detectSelfTransfer, with its ten-minute window, cannot find it.
   */
  cardPaymentFor?: unknown;
  /**
   * On a pocket-money account (Account.pocketMoney): a child's own spending
   * out of their allowance. Kept on the row, so a payment stays what it was
   * if the account stops being pocket money later.
   */
  isPocketMoney?: boolean | null;
  isSettlement?: boolean | null;
  excludeFromTotals?: boolean | null;
  /**
   * "PARENT" on the purchase that was converted to an EMI, "INSTALMENT" on
   * each monthly payment. The distinction is the whole point: zeroing both
   * would lose the spending entirely, and counting both would book it twice.
   */
  emiRole?: string | null;
  split?: { myShareMinor?: number | null } | null;
  /**
   * On a credit: how much of it gives back money from which earlier
   * purchases. One credit often settles several cancelled orders at once,
   * and it can be partly a refund and partly ordinary income.
   */
  refundOf?: { amountMinor?: number | null }[] | null;
  /** On a purchase: how much of it has since come back as refunds. */
  refundedMinor?: number | null;
  /** Money in that is set aside for a purchase still to come. */
  isEarmarked?: boolean | null;
  /**
   * A group payment somebody else made ("Rahul paid 2,000 for dinner").
   * None of it left the user's accounts, but their share of it is still
   * what they spent - it is owed to Rahul, and paying him back later is a
   * settlement, which counts as nothing. See resolveCountedAmount.
   */
  offLedger?: boolean | null;
}

export interface CountedAmount {
  countedAmountMinor: number;
  countedReason: CountedReason;
}

/**
 * How much of this transaction counts as money the user actually spent or
 * received.
 *
 * `amountMinor` is what the bank moved, which is not always what was spent:
 * a split bill moved the whole table's money, an EMI purchase moves once
 * but is paid over a year, and settling up with a friend moves money that
 * was never income. Totals sum this instead, so the distinction lives in
 * one place rather than as a filter repeated across every aggregation.
 *
 * Order matters. A transfer that is also split is still a transfer.
 */
export function resolveCountedAmount(transaction: CountedInput): CountedAmount {
  // Paid by somebody else: only the user's own share is theirs, and it is
  // spending however else the row is marked - it cannot be a transfer, a
  // card bill or a settlement, since none of it touched an account. The
  // share is the split the group wrote; with none, the whole thing was the
  // user's ("just mine"). A refund comes off that share, as anywhere else.
  // Counted here, the user's share; paying the payer back is a settlement
  // and counts nothing, so the money is never counted twice.
  if (transaction.offLedger) {
    const raw = transaction.split?.myShareMinor;
    const share = typeof raw === "number" ? Math.max(0, Math.min(raw, transaction.amountMinor)) : null;
    const base = share ?? transaction.amountMinor;
    const refunded = transaction.refundedMinor ?? 0;
    if (refunded > 0) return { countedAmountMinor: Math.max(0, base - refunded), countedReason: "REFUNDED" };
    return share === null
      ? { countedAmountMinor: base, countedReason: "FULL" }
      : { countedAmountMinor: share, countedReason: "SPLIT" };
  }

  if (transaction.isTransfer) {
    return { countedAmountMinor: 0, countedReason: "TRANSFER" };
  }

  // Above everything else for the same reason a transfer is: the money was
  // already counted, on the card, on the day each purchase happened.
  if (transaction.cardPaymentFor) {
    return { countedAmountMinor: 0, countedReason: "CARD_BILL" };
  }

  // Whoever holds the pocket money spent it, not the user: it is in none of
  // the user's totals, and nothing of theirs waits for it to be named.
  if (transaction.isPocketMoney) {
    return { countedAmountMinor: 0, countedReason: "POCKET_MONEY" };
  }

  // The instalments count as they are paid, so counting the purchase too
  // would book the whole amount twice.
  if (transaction.emiRole === "PARENT") {
    return { countedAmountMinor: 0, countedReason: "EMI_PARENT" };
  }

  // Repaying or being repaid moves money that was already accounted for
  // when the original split was recorded.
  if (transaction.isSettlement) {
    return { countedAmountMinor: 0, countedReason: "SETTLEMENT" };
  }

  // Money sent for something still to be bought is not income, however
  // much of it has been spent so far - the purchases it covers are linked
  // to it the way a refund is, and cost nothing of the user's own.
  if (transaction.isEarmarked) {
    return { countedAmountMinor: 0, countedReason: "EARMARKED" };
  }

  // Money given back is not income. It reduces what the purchase cost,
  // which is handled on that purchase rather than by inventing earnings
  // here — see refundedMinor on the ones it points at.
  //
  // Only the allocated part, though: a credit can be ₹1,000 of which ₹800
  // settles two cancelled orders, and the remaining ₹200 really is income.
  const allocated = (transaction.refundOf ?? []).reduce(
    (sum, entry) => sum + (entry.amountMinor ?? 0),
    0
  );
  if (allocated > 0) {
    return {
      countedAmountMinor: Math.max(0, transaction.amountMinor - allocated),
      countedReason: "REFUND",
    };
  }

  const rawShare = transaction.split?.myShareMinor;
  // Clamped because a share larger than the bill would otherwise inflate
  // the total beyond what actually left the account.
  const share =
    typeof rawShare === "number" ? Math.max(0, Math.min(rawShare, transaction.amountMinor)) : null;

  // What a purchase really cost is what was paid less what came back. A
  // refund is rarely the whole amount — taxes and fees usually stay gone —
  // and the remainder is the true cost, not the sticker price.
  const refunded = transaction.refundedMinor ?? 0;
  if (refunded > 0) {
    const base = share ?? transaction.amountMinor;
    return { countedAmountMinor: Math.max(0, base - refunded), countedReason: "REFUNDED" };
  }

  if (share !== null) {
    return { countedAmountMinor: share, countedReason: "SPLIT" };
  }

  if (transaction.excludeFromTotals) {
    return { countedAmountMinor: 0, countedReason: "EXCLUDED" };
  }

  return { countedAmountMinor: transaction.amountMinor, countedReason: "FULL" };
}
