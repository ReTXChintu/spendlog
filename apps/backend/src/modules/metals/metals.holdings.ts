import { HydratedDocument, Types } from "mongoose";
import {
  FixedCommitment,
  FundHolding,
  MetalBuy,
  MetalHolding,
  MetalHoldingDoc,
  MetalPurity,
  MetalRate,
  MetalRateDoc,
  Transaction,
  TransactionDoc,
} from "../../models";
import { istDayKey } from "../../time";
import { runOncePerUser } from "../../backfill";
import { PLAN_AHEAD_MONTHS, PLAN_PAST_MONTHS, sipJson } from "../funds/funds.portfolio";
import { addMonths, isPaused, monthOf, stepFor } from "../funds/funds.sip";
import { GST_PERCENT } from "./metals.service";
import {
  buildMetalLedger,
  MetalEntry,
  MetalLedgerInput,
  metalMonthPlan,
  MetalPurchaseInput,
  monthlySipMinor,
  sipRunning,
  summariseMetal,
} from "./metals.sip";

/**
 * Gold and silver the user owns, in grams.
 *
 * They say once what they hold; after that each purchase adds grams worked
 * out from that day's IBJA rate with GST - ₹500 of digital gold on a day
 * 24K is ₹14,089 a gram comes to 500 / (14,089 × 1.03) = 0.0345 g. A
 * jeweller's making charges mean fewer grams than that for the money, so
 * the grams can be typed instead. Everything is valued at today's rate for
 * its purity, before GST - roughly what it would sell for.
 */

/// IBJA's fineness for each purity, for a day only its 24K is known for.
const FINENESS: Record<Exclude<MetalPurity, "SILVER">, number> = { "24K": 1, "22K": 0.916, "18K": 0.75 };

/** A day's rate per gram for a purity, in paise, before GST. */
export function perGramFor(rate: Pick<MetalRateDoc, "gold999" | "gold916" | "gold750" | "silver999"> | null, purity: MetalPurity): number | null {
  if (!rate) return null;
  if (purity === "SILVER") return rate.silver999 === null ? null : Math.round(rate.silver999 / 10);
  const per10g = purity === "22K" ? rate.gold916 : purity === "18K" ? rate.gold750 : rate.gold999;
  if (per10g !== null) return per10g * 10;
  return rate.gold999 === null ? null : Math.round(rate.gold999 * 10 * FINENESS[purity]);
}

/** The rate a purchase on this day was made at: that day's, else the last one before it. */
export async function rateOn(day: string) {
  return MetalRate.findOne({ day: { $lte: day } }).sort({ day: -1 }).lean();
}

const fourPlaces = (value: number) => Math.round(value * 10_000) / 10_000;

export class MetalBuyError extends Error {}

/**
 * A payment, or part of one, as a purchase for a holding: the grams typed,
 * or worked out from the day's rate with GST. Refused for a holding that is
 * not the user's, or a day with no rate to work from and no grams given.
 *
 * `asked.amountMinor` is the part that went into this holding; without
 * one it is all of `paymentMinor`, and is stored as null so that it keeps
 * meaning all of it when the payment's amount is corrected.
 */
export async function metalBuyFor(
  userId: Types.ObjectId,
  paymentMinor: number,
  occurredAt: Date,
  asked: { holdingId: string; grams?: number | null; amountMinor?: number | null }
): Promise<MetalBuy> {
  const holding = await MetalHolding.findOne({ _id: asked.holdingId, userId }).lean();
  if (!holding) throw new MetalBuyError("Unknown gold or silver holding");
  const part = asked.amountMinor ?? null;
  if (asked.grams !== undefined && asked.grams !== null) {
    if (!(asked.grams > 0)) throw new MetalBuyError("Grams bought have to be more than nothing.");
    return { holdingId: holding._id, grams: fourPlaces(asked.grams), rateMinor: null, gramsTyped: true, amountMinor: part };
  }
  const perGram = perGramFor(await rateOn(istDayKey(occurredAt)), holding.purity);
  if (!perGram) throw new MetalBuyError("There's no rate for that day yet - type the grams instead.");
  const withGst = Math.round(perGram * (1 + GST_PERCENT / 100));
  return {
    holdingId: holding._id,
    grams: fourPlaces((part ?? paymentMinor) / withGst),
    rateMinor: withGst,
    gramsTyped: false,
    amountMinor: part,
  };
}

/** What part of a payment a purchase is: its own amount, or all of it. */
export const buyMinor = (buy: Pick<MetalBuy, "amountMinor">, paymentMinor: number) => buy.amountMinor ?? paymentMinor;

/**
 * A payment split across holdings, each part checked: the user's own,
 * each holding once, and together no more than the payment. A single
 * part that is the whole payment is stored as all of it.
 */
export async function metalBuysFor(
  userId: Types.ObjectId,
  paymentMinor: number,
  occurredAt: Date,
  parts: { holdingId: string; amountMinor: number; grams?: number | null }[]
): Promise<MetalBuy[]> {
  if (parts.length === 0) return [];
  const ids = parts.map((part) => part.holdingId);
  if (new Set(ids).size !== ids.length) throw new MetalBuyError("The same holding is on it twice.");
  const total = parts.reduce((sum, part) => sum + part.amountMinor, 0);
  if (total > paymentMinor) {
    throw new MetalBuyError(
      `That's ₹${(total / 100).toFixed(2)} into gold and silver, but the payment is ₹${(paymentMinor / 100).toFixed(2)}.`
    );
  }
  const whole = parts.length === 1 && parts[0].amountMinor === paymentMinor;
  return Promise.all(
    parts.map((part) =>
      metalBuyFor(userId, paymentMinor, occurredAt, {
        holdingId: part.holdingId,
        grams: part.grams,
        amountMinor: whole ? null : part.amountMinor,
      })
    )
  );
}

/**
 * Purchases on a payment whose amount or day changed: grams worked out
 * again for each that was not typed, at the day it will have. Refused when
 * the parts given add up to more than the new amount.
 */
export async function metalBuysAgain(
  userId: Types.ObjectId,
  buys: MetalBuy[],
  paymentMinor: number,
  occurredAt: Date
): Promise<MetalBuy[]> {
  const given = buys.reduce((sum, buy) => sum + (buy.amountMinor ?? 0), 0);
  if (given > paymentMinor) {
    throw new MetalBuyError(
      `₹${(given / 100).toFixed(2)} of it went into gold and silver, more than the ₹${(paymentMinor / 100).toFixed(2)} it now comes to.`
    );
  }
  return Promise.all(
    buys.map((buy) =>
      buy.gramsTyped
        ? buy
        : metalBuyFor(userId, paymentMinor, occurredAt, { holdingId: buy.holdingId.toString(), amountMinor: buy.amountMinor ?? null })
    )
  );
}

/**
 * The single purchase every payment carried before one could be split,
 * moved into the list. Before the server takes requests - holdings are
 * worked out from the list alone - and safe to run twice: a row already
 * moved has no single purchase left.
 */
export async function runMetalBuysMigration(): Promise<void> {
  await runOncePerUser("metalBuys", 1, async (userId) => {
    const rows = Transaction.collection.find({ userId, metalBuy: { $type: "object" } }, { projection: { metalBuy: 1, metalBuys: 1 } });
    let changed = 0;
    for await (const row of rows) {
      const already = Array.isArray(row.metalBuys) && row.metalBuys.length > 0;
      await Transaction.collection.updateOne(
        { _id: row._id },
        already
          ? { $unset: { metalBuy: "" } }
          : { $set: { metalBuys: [{ ...row.metalBuy, amountMinor: null }] }, $unset: { metalBuy: "" } }
      );
      changed += 1;
    }
    return changed;
  });
}

/** Words without case, spacing or punctuation, for matching a payee. */
const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "");

/**
 * A payment that just arrived, put down as a purchase for the holding
 * whose payee it names. Only a plain payment, and only a holding with a
 * payee saved.
 */
export async function linkMetalPurchase(row: HydratedDocument<TransactionDoc>): Promise<boolean> {
  if (row.type !== "DEBIT" || row.metalBuys.length > 0 || row.isTransfer || row.cardPaymentFor || row.offLedger) return false;
  const holdings = await MetalHolding.find({ userId: row.userId, isActive: true, payee: { $nin: [null, ""] } }).lean();
  if (holdings.length === 0) return false;
  const words = squash([row.merchant, row.rawText, ...row.sources.map((source) => source.rawText)].filter(Boolean).join(" "));
  const holding = holdings.find((h) => {
    const payee = squash(h.payee ?? "");
    return payee.length >= 3 && words.includes(payee);
  });
  if (!holding) return false;
  try {
    row.metalBuys = [await metalBuyFor(row.userId, row.amountMinor, row.occurredAt, { holdingId: holding._id.toString() })];
  } catch {
    return false;
  }
  await row.save();
  return true;
}

export interface HoldingView {
  id: string;
  name: string;
  purity: MetalPurity;
  kind: MetalHoldingDoc["kind"];
  payee: string | null;
  isActive: boolean;
  grams: number;
  openingGrams: number;
  /// The day the opening grams are as of, YYYY-MM-DD.
  openingOn: string;
  openingInvestedMinor: number | null;
  /// What it all cost: the opening figure (when given) and every purchase.
  investedMinor: number | null;
  /// At today's rate for its purity, before GST.
  valueMinor: number | null;
  gainMinor: number | null;
  /// Purchases and SIP instalments counted.
  purchases: number;
  boughtThisMonthGrams: number;
  sip: ReturnType<typeof sipJson> | null;
  commitmentId: string | null;
  /// What goes in each month now: the SIP step in force, nothing while paused.
  monthlySipMinor: number;
  sipRunning: boolean;
  sipPaused: boolean;
}

interface LoadedHolding {
  holding: MetalHoldingDoc;
  input: MetalLedgerInput;
  entries: MetalEntry[];
  view: HoldingView;
}

/** The rates kept from `since`, oldest first, read as "what a gram cost that day, with GST". */
async function rateBook(since: string | null) {
  const rows = await MetalRate.find(since ? { day: { $gte: since } } : {})
    .sort({ day: 1 })
    .select("day gold999 gold916 gold750 silver999")
    .lean();
  // One day before `since` too, for an instalment on a day with no rate of its own.
  const before = since ? await MetalRate.findOne({ day: { $lt: since } }).sort({ day: -1 }).lean() : null;
  const all = before ? [before, ...rows] : rows;
  const days = all.map((row) => row.day);
  return (purity: MetalPurity) => (day: string) => {
    // The last kept on or before the day, stepping back past a day that
    // had no quote for this purity.
    let low = 0;
    let high = days.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (days[mid] <= day) low = mid + 1;
      else high = mid;
    }
    for (let index = low - 1; index >= 0 && index >= low - 10; index -= 1) {
      const perGram = perGramFor(all[index], purity);
      if (perGram) return Math.round(perGram * (1 + GST_PERCENT / 100));
    }
    return null;
  };
}

/** Every holding read: its ledger, and what it comes to. */
async function loadHoldings(userId: Types.ObjectId, now: Date, only?: Types.ObjectId): Promise<LoadedHolding[]> {
  const holdings = await MetalHolding.find(only ? { userId, _id: only } : { userId })
    .sort({ isActive: -1, createdAt: 1 })
    .lean<MetalHoldingDoc[]>();
  if (holdings.length === 0) return [];
  const today = istDayKey(now);
  const commitmentIds = holdings.map((h) => h.commitmentId).filter((id): id is Types.ObjectId => !!id);

  const [buys, viaCommitment, latest] = await Promise.all([
    Transaction.find({ userId, type: "DEBIT", "metalBuys.holdingId": { $in: holdings.map((h) => h._id) } })
      .select("amountMinor occurredAt merchant metalBuys")
      .lean(),
    commitmentIds.length
      ? Transaction.find({ userId, type: "DEBIT", commitmentId: { $in: commitmentIds } })
          .select("amountMinor occurredAt merchant commitmentId metalBuys")
          .lean()
      : Promise.resolve([]),
    MetalRate.findOne({}).sort({ day: -1 }).lean(),
  ]);

  // Rates back to the oldest day anything needs one for.
  const needed = [
    ...holdings.flatMap((h) => (h.sip ? [h.sip.startOn] : [])),
    ...viaCommitment.map((row) => istDayKey(row.occurredAt)),
  ].sort()[0];
  const book = needed ? await rateBook(needed) : null;

  return holdings.map((holding) => {
    const purchases: MetalPurchaseInput[] = [];
    // Each payment's part for this holding: one payment can buy into several.
    for (const row of buys) {
      for (const buy of row.metalBuys ?? []) {
        if (!buy.holdingId.equals(holding._id)) continue;
        purchases.push({
          transactionId: row._id.toString(),
          on: istDayKey(row.occurredAt),
          amountMinor: buyMinor(buy, row.amountMinor),
          grams: buy.grams,
          rateMinor: buy.rateMinor,
          gramsTyped: buy.gramsTyped,
          via: "link",
          merchant: row.merchant ?? null,
        });
      }
    }
    if (holding.commitmentId) {
      for (const row of viaCommitment) {
        // One already marked as a purchase - here or for another holding - is that.
        if (!row.commitmentId?.equals(holding.commitmentId) || (row.metalBuys ?? []).length > 0) continue;
        purchases.push({
          transactionId: row._id.toString(),
          on: istDayKey(row.occurredAt),
          amountMinor: row.amountMinor,
          grams: null,
          rateMinor: null,
          gramsTyped: false,
          via: "commitment",
          merchant: row.merchant ?? null,
        });
      }
    }

    const input: MetalLedgerInput = {
      sip: holding.sip ?? null,
      openingGrams: holding.openingGrams,
      openingInvestedMinor: holding.openingInvestedMinor,
      openingOn: istDayKey(holding.openingAt),
      purchases,
      rateOn: book ? book(holding.purity) : () => null,
      today,
    };
    const entries = buildMetalLedger(input);
    const summary = summariseMetal(entries, input);
    const perGram = perGramFor(latest, holding.purity);
    const valueMinor = perGram === null ? null : Math.round(summary.grams * perGram);
    const running = sipRunning(holding.sip, today);
    const view: HoldingView = {
      id: holding._id.toString(),
      name: holding.name,
      purity: holding.purity,
      kind: holding.kind,
      payee: holding.payee,
      isActive: holding.isActive,
      grams: summary.grams,
      openingGrams: holding.openingGrams,
      openingOn: input.openingOn,
      openingInvestedMinor: holding.openingInvestedMinor,
      investedMinor: summary.investedMinor,
      valueMinor,
      gainMinor: valueMinor !== null && summary.investedMinor !== null ? valueMinor - summary.investedMinor : null,
      purchases: summary.purchases,
      boughtThisMonthGrams: summary.boughtThisMonthGrams,
      sip: holding.sip ? sipJson(holding.sip, today) : null,
      commitmentId: holding.commitmentId?.toString() ?? null,
      monthlySipMinor: monthlySipMinor(holding.sip, today),
      sipRunning: running,
      sipPaused: running && isPaused(holding.sip!, monthOf(today)),
    };
    return { holding, input, entries, view };
  });
}

/** Every holding with its grams, cost and today's value. */
export async function holdingsOf(userId: Types.ObjectId, now = new Date()): Promise<HoldingView[]> {
  return (await loadHoldings(userId, now)).map((loaded) => loaded.view);
}

/**
 * SIP commitments that could be connected to gold or silver: every one not
 * already connected to a fund, or to another holding. Each says which
 * holding it most likely is - the same amount, gold or silver or the
 * seller in its name, the same day - in the shape a fund's come in.
 */
export async function sipCommitments(userId: Types.ObjectId, now = new Date()) {
  const today = istDayKey(now);
  const [commitments, funds, holdings] = await Promise.all([
    FixedCommitment.find({ userId, kind: "SIP" }).lean(),
    FundHolding.find({ userId, commitmentId: { $ne: null } }).select("commitmentId").lean(),
    MetalHolding.find({ userId }).lean<MetalHoldingDoc[]>(),
  ]);
  const toFunds = new Set(funds.map((fund) => fund.commitmentId!.toString()));
  const toMetal = new Map(holdings.filter((h) => h.commitmentId).map((h) => [h.commitmentId!.toString(), h._id.toString()]));
  const open = commitments.filter((commitment) => !toFunds.has(commitment._id.toString()));

  const counts = await Transaction.aggregate<{ _id: Types.ObjectId; count: number }>([
    { $match: { userId, type: "DEBIT", commitmentId: { $in: open.map((commitment) => commitment._id) } } },
    { $group: { _id: "$commitmentId", count: { $sum: 1 } } },
  ]);
  const debitCount = new Map(counts.map((row) => [row._id.toString(), row.count]));

  return open.map((commitment) => {
    const text = `${commitment.name} ${commitment.merchant ?? ""}`.toLowerCase();
    let suggested: { id: string; score: number } | null = null;
    for (const holding of holdings) {
      if (holding.commitmentId && !holding.commitmentId.equals(commitment._id)) continue;
      let score = 0;
      const step = holding.sip ? stepFor(holding.sip, monthOf(today)) : null;
      if (step && Math.abs(step.amountMinor - commitment.amountMinor) <= step.amountMinor * 0.01) score += 3;
      const words = [holding.purity === "SILVER" ? "silver" : "gold", holding.payee?.toLowerCase()].filter(Boolean) as string[];
      if (words.some((word) => word.length >= 3 && text.includes(word))) score += 2;
      if (step && Math.abs(step.dayOfMonth - commitment.dayOfMonth) <= 3) score += 1;
      if (score >= 2 && (!suggested || score > suggested.score)) suggested = { id: holding._id.toString(), score };
    }
    return {
      commitmentId: commitment._id.toString(),
      name: commitment.name,
      amountMinor: commitment.amountMinor,
      dayOfMonth: commitment.dayOfMonth,
      isActive: commitment.isActive,
      matchedDebits: debitCount.get(commitment._id.toString()) ?? 0,
      suggestedHoldingId: toMetal.get(commitment._id.toString()) ?? suggested?.id ?? null,
      connectedHoldingId: toMetal.get(commitment._id.toString()) ?? null,
    };
  });
}

/** One ledger line as the app gets it. */
function entryJson(entry: MetalEntry) {
  return {
    kind: entry.kind,
    on: entry.on,
    amountMinor: entry.amountMinor,
    grams: entry.grams,
    rateMinor: entry.rateMinor,
    gramsTyped: entry.gramsTyped,
    counted: entry.counted,
    pending: entry.pending,
    note: entry.note,
    transactionId: entry.transactionId,
    via: entry.via,
    merchant: entry.merchant,
    month: entry.month,
    plannedMinor: entry.plannedMinor,
    inSkippedMonth: entry.inSkippedMonth,
  };
}

/**
 * One holding with every line of its history (newest first) and its SIP
 * month by month (the last 24 months and the next 3, oldest first), in
 * the shape a fund's comes in: grams for units, the rate per gram in
 * rupees for the NAV.
 */
export async function holdingDetail(userId: Types.ObjectId, holdingId: Types.ObjectId, now = new Date()) {
  const [loaded] = await loadHoldings(userId, now, holdingId);
  if (!loaded) return null;
  const thisMonth = monthOf(loaded.input.today);
  const plan = metalMonthPlan(
    loaded.input,
    loaded.entries,
    addMonths(thisMonth, -(PLAN_PAST_MONTHS - 1)),
    addMonths(thisMonth, PLAN_AHEAD_MONTHS)
  );
  return {
    ...loaded.view,
    entries: loaded.entries.map(entryJson).reverse(),
    sipPlan: plan.map((month) => ({
      month: month.month,
      due: month.due,
      plannedMinor: month.plannedMinor,
      status: month.status,
      linkedTransactionId: month.linkedTransactionId,
      actualMinor: month.actualMinor,
      units: month.units === null ? null : fourPlaces(month.units),
      nav: month.nav,
      navDay: month.navDay,
      covered: month.covered,
      markedSkipped: month.markedSkipped,
    })),
  };
}

/** One holding's purchases, newest first. */
export async function holdingPurchases(userId: Types.ObjectId, holdingId: Types.ObjectId) {
  const rows = await Transaction.find({ userId, type: "DEBIT", "metalBuys.holdingId": holdingId })
    .sort({ occurredAt: -1 })
    .limit(200)
    .select("merchant occurredAt amountMinor metalBuys")
    .lean();
  return rows.map((row) => {
    const buy = row.metalBuys.find((entry) => entry.holdingId.equals(holdingId))!;
    return {
      transactionId: row._id.toString(),
      merchant: row.merchant ?? null,
      occurredAt: row.occurredAt.toISOString(),
      // This holding's part of the payment, not the whole of it.
      amountMinor: buyMinor(buy, row.amountMinor),
      grams: buy.grams,
      rateMinor: buy.rateMinor,
      gramsTyped: buy.gramsTyped,
    };
  });
}
