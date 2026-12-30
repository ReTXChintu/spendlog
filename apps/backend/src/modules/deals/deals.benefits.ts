import { Types } from "mongoose";
import { Account, CardBenefit, CardBenefitDoc, Transaction, User } from "../../models";
import { BENEFIT_PERIODS, BenefitKind, BenefitPeriod } from "../../types";
import { istDayKey, istDayStart } from "../../time";
import { askForJson, withModel } from "../ai/ai.gemini";
import { decryptPassword } from "../statements/statements.crypto";
import { benefitStanding, daysLeftInPeriod, looksLikeFuel, periodStartDay } from "./deals.rules";

/**
 * What each credit card gives that is counted - lounge visits, a fuel
 * surcharge waiver - and how much of it is left this period.
 *
 * A model can suggest a card's benefits from its name. Those are a guess
 * about a product with many variants, so each arrives marked for review
 * and stays marked until the user confirms or corrects it.
 */

export const NO_KEY = "Add a Gemini API key in Settings to have a card's benefits filled in.";

/** One benefit as the model wrote it. */
export interface RawBenefit {
  title?: unknown;
  kind?: unknown;
  period?: unknown;
  count?: unknown;
  percent?: unknown;
  capRupees?: unknown;
  minTxnRupees?: unknown;
  maxTxnRupees?: unknown;
  notes?: unknown;
}

export interface CleanBenefit {
  kind: BenefitKind;
  title: string;
  period: BenefitPeriod;
  allowance: number | null;
  percent: number | null;
  capMinor: number | null;
  minTxnMinor: number | null;
  maxTxnMinor: number | null;
  notes: string | null;
}

const nullable = (type: string) => ({ type, nullable: true });

const BENEFITS_SCHEMA = {
  type: "OBJECT",
  properties: {
    benefits: {
      type: "ARRAY",
      maxItems: 8,
      items: {
        type: "OBJECT",
        properties: {
          title: { type: "STRING", maxLength: 80 },
          kind: { type: "STRING", enum: ["COUNT", "FUEL"] },
          period: { type: "STRING", enum: ["MONTH", "QUARTER", "YEAR"] },
          count: nullable("INTEGER"),
          percent: nullable("NUMBER"),
          capRupees: nullable("NUMBER"),
          minTxnRupees: nullable("NUMBER"),
          maxTxnRupees: nullable("NUMBER"),
          notes: { type: "STRING", nullable: true, maxLength: 200 },
        },
        required: ["title", "kind", "period"],
      },
    },
  },
  required: ["benefits"],
};

const INSTRUCTION = [
  "You know the credit cards sold in India. For the card named, list the benefits its holder gets a fixed amount of.",
  "kind COUNT: something given a fixed number of times a month, a quarter or a year - domestic airport lounge visits, international lounge visits, railway lounge visits, free movie tickets, golf rounds. count is how many a period.",
  "kind FUEL: the fuel surcharge waiver. percent is the surcharge waived (usually 1), capRupees the most waived a period, minTxnRupees and maxTxnRupees the size a fuel payment must be.",
  "List only what you are confident this exact card gives today. Different variants of a card differ; when unsure, leave it out.",
  "Leave out reward points, cashback rates, welcome gifts, vouchers earned by spending, and insurance.",
  "If you do not recognise the card, return an empty list. notes may hold one short condition, such as a spend needed to unlock it.",
].join(" ");

const text = (value: unknown, max: number): string => (typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "");

const positive = (value: unknown): number | null => {
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(number) && number > 0 ? number : null;
};

const toMinor = (value: unknown): number | null => {
  const amount = positive(value);
  return amount === null ? null : Math.round(amount * 100);
};

const fold = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** What is worth keeping of the model's list. */
export function cleanBenefits(raw: readonly RawBenefit[]): CleanBenefit[] {
  const kept = new Map<string, CleanBenefit>();

  for (const item of raw) {
    const title = text(item.title, 80);
    if (title.length < 3) continue;
    const kind: BenefitKind = item.kind === "FUEL" ? "FUEL" : "COUNT";
    const stated = BENEFIT_PERIODS.find((period) => period === item.period);
    const period: BenefitPeriod = stated ?? (kind === "FUEL" ? "MONTH" : "QUARTER");
    const notes = text(item.notes, 200) || null;

    if (kind === "FUEL") {
      const percent = positive(item.percent);
      kept.set("fuel", {
        kind,
        title,
        period,
        allowance: null,
        // A surcharge is a percent or two; anything bigger was misread.
        percent: percent !== null && percent <= 5 ? percent : 1,
        capMinor: toMinor(item.capRupees),
        minTxnMinor: toMinor(item.minTxnRupees),
        maxTxnMinor: toMinor(item.maxTxnRupees),
        notes,
      });
      continue;
    }

    const count = positive(item.count);
    if (count === null || count > 999) continue;
    const key = fold(title);
    if (!kept.has(key)) {
      kept.set(key, { kind, title, period, allowance: Math.round(count), percent: null, capMinor: null, minTxnMinor: null, maxTxnMinor: null, notes });
    }
    if (kept.size >= 8) break;
  }

  return [...kept.values()];
}

export type Suggester = (product: string) => Promise<{ benefits?: RawBenefit[] }>;

/** The suggester for this user, or null when they have given no Gemini key. */
export async function suggesterFor(userId: Types.ObjectId): Promise<Suggester | null> {
  const user = await User.findById(userId).select("geminiApiKeyEnc geminiModel");
  const key = decryptPassword(user?.geminiApiKeyEnc);
  if (!user || !key) return null;

  return async (product) => {
    const { result } = await withModel(user.geminiModel ?? null, (model) =>
      askForJson<{ benefits?: RawBenefit[] }>(key, model, INSTRUCTION, `The card: ${product}`, BENEFITS_SCHEMA, undefined, {
        temperature: 0,
        maxOutputTokens: 2048,
      })
    );
    return result;
  };
}

/**
 * Asks for a card's benefits and keeps them for review. Earlier guesses
 * for the card that nobody confirmed are replaced; confirmed benefits are
 * left alone, and a guess that repeats one is dropped.
 */
export async function suggestBenefits(
  userId: Types.ObjectId,
  accountId: Types.ObjectId,
  product: string,
  suggest: Suggester
): Promise<number> {
  const answer = await suggest(product);
  const clean = cleanBenefits(Array.isArray(answer.benefits) ? answer.benefits : []);

  const confirmed = await CardBenefit.find({ userId, accountId, needsReview: false }).select("kind title");
  const held = new Set(confirmed.map((benefit) => (benefit.kind === "FUEL" ? "fuel" : fold(benefit.title))));
  const fresh = clean.filter((benefit) => !held.has(benefit.kind === "FUEL" ? "fuel" : fold(benefit.title)));

  await CardBenefit.deleteMany({ userId, accountId, needsReview: true });
  if (fresh.length > 0) {
    await CardBenefit.insertMany(fresh.map((benefit) => ({ ...benefit, userId, accountId, uses: [], needsReview: true })));
  }
  return fresh.length;
}

export interface BenefitView {
  id: string;
  accountId: string;
  cardName: string;
  kind: BenefitKind;
  title: string;
  period: BenefitPeriod;
  allowance: number | null;
  percent: number | null;
  capMinor: number | null;
  minTxnMinor: number | null;
  maxTxnMinor: number | null;
  needsReview: boolean;
  notes: string | null;
  used: number | null;
  left: number | null;
  usedMinor: number | null;
  leftMinor: number | null;
  value: string;
  detail: string;
  /// Days until the period ends and the count starts again.
  daysLeft: number;
}

/** Every benefit on the user's cards, as it stands today. One card's when `accountId` is given. */
export async function benefitsFor(userId: Types.ObjectId, now = new Date(), accountId?: string): Promise<BenefitView[]> {
  const benefits = await CardBenefit.find({ userId, ...(accountId ? { accountId } : {}) }).sort({ createdAt: 1 });
  if (benefits.length === 0) return [];

  const today = istDayKey(now);
  const cardIds = [...new Set(benefits.map((benefit) => benefit.accountId.toString()))];
  const cards = await Account.find({ userId, _id: { $in: cardIds } }).select("bankName nickname isActive");
  const names = new Map(cards.filter((card) => card.isActive !== false).map((card) => [card.id as string, card.nickname?.trim() || card.bankName]));

  // Fuel paid on each card since the start of the year, read once and cut
  // down to each benefit's own period below.
  const fuel = new Map<string, { at: Date; amountMinor: number }[]>();
  const fuelCards = [...new Set(benefits.filter((benefit) => benefit.kind === "FUEL").map((benefit) => benefit.accountId))];
  if (fuelCards.length > 0) {
    const rows = await Transaction.find({
      userId,
      accountId: { $in: fuelCards },
      type: "DEBIT",
      isTransfer: false,
      merchant: { $nin: [null, ""] },
      occurredAt: { $gte: istDayStart(periodStartDay("YEAR", today)), $lte: now },
    })
      .select("accountId amountMinor merchant occurredAt")
      .lean();
    for (const row of rows) {
      if (!row.accountId || !looksLikeFuel(row.merchant)) continue;
      const id = row.accountId.toString();
      fuel.set(id, [...(fuel.get(id) ?? []), { at: row.occurredAt, amountMinor: row.amountMinor }]);
    }
  }

  return benefits
    .filter((benefit) => names.has(benefit.accountId.toString()))
    .map((benefit) => viewOf(benefit, names.get(benefit.accountId.toString())!, fuel.get(benefit.accountId.toString()) ?? [], today));
}

function viewOf(benefit: CardBenefitDoc, cardName: string, fuel: readonly { at: Date; amountMinor: number }[], today: string): BenefitView {
  const from = istDayStart(periodStartDay(benefit.period, today));
  const standing = benefitStanding(
    benefit,
    benefit.uses.filter((use) => use >= from).length,
    fuel.filter((row) => row.at >= from).map((row) => row.amountMinor)
  );

  return {
    id: benefit._id.toString(),
    accountId: benefit.accountId.toString(),
    cardName,
    kind: benefit.kind,
    title: benefit.title,
    period: benefit.period,
    allowance: benefit.allowance ?? null,
    percent: benefit.percent ?? null,
    capMinor: benefit.capMinor ?? null,
    minTxnMinor: benefit.minTxnMinor ?? null,
    maxTxnMinor: benefit.maxTxnMinor ?? null,
    needsReview: benefit.needsReview,
    notes: benefit.notes ?? null,
    ...standing,
    daysLeft: daysLeftInPeriod(benefit.period, today),
  };
}
