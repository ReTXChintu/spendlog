import { daysBetween, LedgerEntry, PlanMonth, SAME_INSTALMENT_DAYS, sipMonthPlan } from "../funds/funds.math";
import { isPaused, monthOf, SipPlan, sipSlots, stepFor } from "../funds/funds.sip";

/**
 * A gold or silver holding, worked out from what the user told us: the
 * grams they held at the start, every payment that bought into it, and a
 * monthly SIP.
 *
 * The SIP is a fund SIP in every way that matters (funds.sip.ts: steps,
 * skipped months, pauses), read with the same rules that keep money from
 * being counted twice (funds.math.ts buildLedger). The one difference is
 * what an instalment buys: grams, at that day's IBJA rate with 3% GST -
 * the last rate kept on or before its day, since IBJA publishes none on a
 * Sunday - where a fund's buys units at the next NAV.
 *
 * - The grams held at the start cover everything up to their day, when
 *   there were any. Scheduled instalments start after it; a debit through
 *   a connected commitment on or before it is shown but not counted.
 *   Held nothing at the start, and every instalment since the SIP began is
 *   what built the holding, so all of them count.
 * - A payment marked as a purchase (by hand, or by its payee) is the real
 *   thing, at the grams worked out for it then, and replaces the scheduled
 *   instalment nearest to it within SAME_INSTALMENT_DAYS. Such payments
 *   always count, before the start or not, as they always have.
 * - A debit through a connected SIP commitment is the same, its grams
 *   worked out here at its day's rate.
 * - An instalment on a day older than any rate kept has nothing to be
 *   worked out from. It is shown, waiting, and counts for nothing.
 *
 * Pure: no database, no clock. Money in paise, grams to four places.
 */

export interface MetalPurchaseInput {
  transactionId: string;
  on: string;
  /// This holding's part of the payment.
  amountMinor: number;
  /// Grams already worked out for a payment marked as a purchase. Null for
  /// a debit through a commitment, worked out here.
  grams: number | null;
  rateMinor: number | null;
  gramsTyped: boolean;
  via: "link" | "commitment";
  merchant: string | null;
}

export interface MetalLedgerInput {
  sip?: SipPlan | null;
  openingGrams: number;
  openingInvestedMinor: number | null;
  /// The day the opening grams are as of.
  openingOn: string;
  purchases: MetalPurchaseInput[];
  /// What a gram cost on `day`, with GST, in paise: that day's rate or the
  /// last one before it. Null when none is kept that far back.
  rateOn: (day: string) => number | null;
  today: string;
}

export type MetalEntryKind = "OPENING" | "PURCHASE" | "SIP_SCHEDULED";

export interface MetalEntry {
  kind: MetalEntryKind;
  /// The day it happened - for a scheduled instalment, the day it was due.
  on: string;
  amountMinor: number;
  grams: number;
  /// Per gram with GST, in paise. Null for the opening, or typed grams.
  rateMinor: number | null;
  gramsTyped: boolean;
  /// Whether it is in the totals.
  counted: boolean;
  /// No rate to work it out from.
  pending: boolean;
  note: string | null;
  transactionId: string | null;
  via: "link" | "commitment" | null;
  merchant: string | null;
  /// The SIP month this stands for, or null for anything extra.
  month: string | null;
  /// What the SIP said that month's instalment would be.
  plannedMinor: number | null;
  /// A payment in a month marked skipped or paused. It still counts.
  inSkippedMonth: boolean;
}

const fourPlaces = (value: number) => Math.round(value * 10_000) / 10_000;
const rupees = (minor: number) => `₹${Math.round(minor / 100).toLocaleString("en-IN")}`;

/** The day the opening grams cover up to, or null when there were none to cover anything. */
export function cutoffOf(input: Pick<MetalLedgerInput, "openingGrams" | "openingOn">): string | null {
  return input.openingGrams > 0 ? input.openingOn : null;
}

export function buildMetalLedger(input: MetalLedgerInput): MetalEntry[] {
  const { today } = input;
  const cutoff = cutoffOf(input);
  const entries: MetalEntry[] = [];
  const base = {
    gramsTyped: false,
    pending: false,
    note: null,
    transactionId: null,
    via: null,
    merchant: null,
    month: null,
    plannedMinor: null,
    inSkippedMonth: false,
  } as const;

  if (input.openingGrams > 0 || input.openingInvestedMinor) {
    entries.push({
      ...base,
      kind: "OPENING",
      on: input.openingOn,
      amountMinor: input.openingInvestedMinor ?? 0,
      grams: input.openingGrams,
      rateMinor: null,
      counted: true,
    });
  }

  // Each transaction once, oldest first; one marked as a purchase wins
  // over the same debit through the commitment.
  const seen = new Set<string>();
  const purchases = [...input.purchases]
    .sort((a, b) => (a.on === b.on ? (a.via === "link" ? -1 : 1) : a.on < b.on ? -1 : 1))
    .filter((purchase) => !seen.has(purchase.transactionId) && seen.add(purchase.transactionId));

  const slots = input.sip
    ? sipSlots(input.sip, today)
        .filter((slot) => cutoff === null || slot.due > cutoff)
        .map((slot) => ({ ...slot, replaced: false }))
    : [];

  for (const purchase of purchases) {
    const covered = purchase.via === "commitment" && cutoff !== null && purchase.on <= cutoff;
    let nearest: (typeof slots)[number] | null = null;
    if (!covered) {
      for (const slot of slots) {
        if (slot.replaced) continue;
        const distance = Math.abs(daysBetween(slot.due, purchase.on));
        if (distance > SAME_INSTALMENT_DAYS) continue;
        if (!nearest || distance < Math.abs(daysBetween(nearest.due, purchase.on))) nearest = slot;
      }
      if (nearest) nearest.replaced = true;
    }

    let grams = purchase.grams;
    let rateMinor = purchase.rateMinor;
    if (grams === null) {
      rateMinor = input.rateOn(purchase.on);
      grams = rateMinor ? fourPlaces(purchase.amountMinor / rateMinor) : 0;
    }
    const pending = !covered && !(grams > 0);
    const inSkippedMonth = !!nearest && nearest.state !== "due";
    const differs = !!nearest && Math.abs(purchase.amountMinor - nearest.amountMinor) >= 100;
    entries.push({
      ...base,
      kind: "PURCHASE",
      on: purchase.on,
      amountMinor: purchase.amountMinor,
      grams: covered ? 0 : grams,
      rateMinor,
      gramsTyped: purchase.gramsTyped,
      counted: !covered && !pending,
      pending,
      note: covered
        ? "Inside the grams held at the start"
        : pending
          ? "No rate kept for that day"
          : inSkippedMonth
            ? `Paid in a month marked ${nearest!.state}, so it counts as that month's instalment`
            : differs
              ? `${rupees(purchase.amountMinor)} paid vs ${rupees(nearest!.amountMinor)} planned`
              : null,
      transactionId: purchase.transactionId,
      via: purchase.via,
      merchant: purchase.merchant,
      month: nearest?.month ?? null,
      plannedMinor: nearest?.amountMinor ?? null,
      inSkippedMonth,
    });
  }

  for (const slot of slots) {
    if (slot.replaced || slot.state !== "due" || slot.due > today) continue;
    const rateMinor = input.rateOn(slot.due);
    const grams = rateMinor ? fourPlaces(slot.amountMinor / rateMinor) : 0;
    entries.push({
      ...base,
      kind: "SIP_SCHEDULED",
      on: slot.due,
      amountMinor: slot.amountMinor,
      grams,
      rateMinor,
      counted: grams > 0,
      pending: !(grams > 0),
      note: grams > 0 ? null : "No rate kept for that day",
      month: slot.month,
      plannedMinor: slot.amountMinor,
    });
  }

  const order: Record<MetalEntryKind, number> = { OPENING: 0, SIP_SCHEDULED: 1, PURCHASE: 1 };
  return entries.sort((a, b) => (a.on === b.on ? order[a.kind] - order[b.kind] : a.on < b.on ? -1 : 1));
}

export interface MetalSummary {
  grams: number;
  /// What it all cost; null when the opening grams' cost isn't known.
  investedMinor: number | null;
  /// Purchases and instalments counted, the opening not among them.
  purchases: number;
  boughtThisMonthGrams: number;
}

export function summariseMetal(
  entries: MetalEntry[],
  input: Pick<MetalLedgerInput, "openingGrams" | "openingInvestedMinor" | "today">
): MetalSummary {
  const bought = entries.filter((entry) => entry.kind !== "OPENING" && entry.counted && !entry.pending);
  const spent = bought.reduce((sum, entry) => sum + entry.amountMinor, 0);
  const thisMonth = monthOf(input.today);
  return {
    grams: fourPlaces(input.openingGrams + bought.reduce((sum, entry) => sum + entry.grams, 0)),
    // The opening grams' cost unknown, the cost is only known when there were none.
    investedMinor:
      input.openingInvestedMinor !== null ? input.openingInvestedMinor + spent : input.openingGrams === 0 ? spent : null,
    purchases: bought.length,
    boughtThisMonthGrams: fourPlaces(
      bought.filter((entry) => monthOf(entry.on) === thisMonth).reduce((sum, entry) => sum + entry.grams, 0)
    ),
  };
}

/** A SIP that hasn't been stopped or ended - paused or not. */
export function sipRunning(sip: SipPlan | null | undefined, today: string): boolean {
  return !!sip && (sip.active ?? true) && (!sip.endOn || sip.endOn >= today);
}

/** What goes in each month now: the step in force, nothing while paused or stopped. */
export function monthlySipMinor(sip: SipPlan | null | undefined, today: string): number {
  if (!sip || !sipRunning(sip, today) || isPaused(sip, monthOf(today))) return 0;
  return stepFor(sip, monthOf(today)).amountMinor;
}

/**
 * The SIP month by month, from `fromMonth` to `toMonth`: read off the
 * ledger with the funds' own planner, grams standing in for units and the
 * rate per gram in rupees for the NAV.
 */
export function metalMonthPlan(
  input: Pick<MetalLedgerInput, "sip" | "openingGrams" | "openingOn" | "today">,
  entries: MetalEntry[],
  fromMonth: string,
  toMonth: string
): PlanMonth[] {
  if (!input.sip) return [];
  const cutoff = cutoffOf(input);
  const asLedger: LedgerEntry[] = entries
    .filter((entry) => entry.kind !== "OPENING")
    .map((entry) => ({
      kind: entry.kind === "PURCHASE" ? "LINKED" : "SIP_SCHEDULED",
      on: entry.on,
      navDay: entry.rateMinor === null ? null : entry.on,
      nav: entry.rateMinor === null ? null : entry.rateMinor / 100,
      amountMinor: entry.amountMinor,
      chargeMinor: 0,
      units: entry.grams,
      counted: entry.counted,
      pending: entry.pending,
      note: entry.note,
      transactionId: entry.transactionId,
      txnId: null,
      via: entry.via,
      month: entry.month,
      plannedMinor: entry.plannedMinor,
      inSkippedMonth: entry.inSkippedMonth,
    }));
  return sipMonthPlan(
    { sip: input.sip, opening: cutoff ? { units: input.openingGrams, investedMinor: 0, asOf: cutoff } : null, today: input.today },
    asLedger,
    fromMonth,
    toMonth
  );
}
