import { BenefitKind, BenefitPeriod, PerkKind } from "../../types";

/**
 * The deals feed's arithmetic and wording, with no database in it: how a
 * benefit's period runs, what a fuel waiver has come to, which finds from
 * a search are worth keeping, and what goes on the strip at the top of
 * Home. Kept apart so each rule can be read and tested on its own.
 */

/** The most finds kept for one person. More is a list nobody reads. */
export const FIND_LIMIT = 12;
/** How many of the shops paid most are searched for and offered as places. */
export const TOP_SHOPS = 6;
export const TOP_SHOPS_DAYS = 60;
/** A shop paid once is not a habit. */
export const TOP_SHOPS_FROM = 2;
export const EXPIRING_DAYS = 7;
export const STRIP_LIMIT = 8;

const DAY_MS = 24 * 60 * 60 * 1000;

export const rupees = (minor: number) => `₹${Math.round(minor / 100).toLocaleString("en-IN")}`;

// ---------------------------------------------------------------------------
// Periods. Banks count these by the calendar: a month, a quarter from
// January, a year from January.
// ---------------------------------------------------------------------------

/** The first day of the period `today` (YYYY-MM-DD) falls in. */
export function periodStartDay(period: BenefitPeriod, today: string): string {
  const year = today.slice(0, 4);
  const month = Number(today.slice(5, 7));
  if (period === "YEAR") return `${year}-01-01`;
  if (period === "MONTH") return `${today.slice(0, 7)}-01`;
  const first = month - ((month - 1) % 3);
  return `${year}-${String(first).padStart(2, "0")}-01`;
}

/** The last day of that period. */
export function periodEndDay(period: BenefitPeriod, today: string): string {
  const start = periodStartDay(period, today);
  const year = Number(start.slice(0, 4));
  const month = Number(start.slice(5, 7));
  const months = period === "YEAR" ? 12 : period === "QUARTER" ? 3 : 1;
  // Day 0 of the month after the period is the period's last day.
  const end = new Date(Date.UTC(year, month - 1 + months, 0));
  return end.toISOString().slice(0, 10);
}

export function periodWords(period: BenefitPeriod): string {
  return period === "YEAR" ? "this year" : period === "QUARTER" ? "this quarter" : "this month";
}

export function perPeriodWords(period: BenefitPeriod): string {
  return period === "YEAR" ? "a year" : period === "QUARTER" ? "a quarter" : "a month";
}

/** Whole days from `today` to the period's last day; 0 on that day. */
export function daysLeftInPeriod(period: BenefitPeriod, today: string): number {
  const end = Date.parse(`${periodEndDay(period, today)}T00:00:00Z`);
  return Math.round((end - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);
}

// ---------------------------------------------------------------------------
// Fuel. There is no fuel category - it sits under Transport with cabs and
// trains - so a fuel payment is told by who was paid.
// ---------------------------------------------------------------------------

const FUEL =
  /\b(petrol|petroleum|fuel|fuels|diesel|filling|hpcl|bpcl|iocl|ioc|indian ?oil|indianoil|bharat petro\w*|hindustan petro\w*|hp ?pay|nayara|jio-?bp|shell|essar|service station|fuel station|gas station)\b/i;

export function looksLikeFuel(merchant: string | null | undefined): boolean {
  return Boolean(merchant && FUEL.test(merchant));
}

export interface FuelRule {
  percent?: number | null;
  capMinor?: number | null;
  minTxnMinor?: number | null;
  maxTxnMinor?: number | null;
}

/**
 * What a fuel surcharge waiver has come to over these payments: the share
 * of each payment inside the size the card asks for, up to the cap.
 */
export function fuelWaiverMinor(amountsMinor: readonly number[], rule: FuelRule): number {
  const percent = rule.percent ?? 1;
  const total = amountsMinor
    .filter((amount) => (!rule.minTxnMinor || amount >= rule.minTxnMinor) && (!rule.maxTxnMinor || amount <= rule.maxTxnMinor))
    .reduce((sum, amount) => sum + Math.round((amount * percent) / 100), 0);
  return rule.capMinor ? Math.min(total, rule.capMinor) : total;
}

// ---------------------------------------------------------------------------
// A benefit, as it stands today.
// ---------------------------------------------------------------------------

export interface BenefitFacts extends FuelRule {
  kind: BenefitKind;
  period: BenefitPeriod;
  allowance?: number | null;
}

export interface BenefitStanding {
  /// COUNT: used and left this period. Null for FUEL.
  used: number | null;
  left: number | null;
  /// FUEL: waived so far and what is left of the cap. Null for COUNT, and
  /// leftMinor is null without a cap.
  usedMinor: number | null;
  leftMinor: number | null;
  /// The figure on the right of the row, and the line under the title.
  value: string;
  detail: string;
}

/**
 * `usesInPeriod` is how many times a COUNT benefit was ticked off this
 * period; `fuelAmountsMinor` is the card's fuel payments this period.
 */
export function benefitStanding(
  benefit: BenefitFacts,
  usesInPeriod: number,
  fuelAmountsMinor: readonly number[]
): BenefitStanding {
  if (benefit.kind === "FUEL") {
    const usedMinor = fuelWaiverMinor(fuelAmountsMinor, benefit);
    const cap = benefit.capMinor ?? null;
    return {
      used: null,
      left: null,
      usedMinor,
      leftMinor: cap === null ? null : Math.max(0, cap - usedMinor),
      value: `${rupees(usedMinor)} used`,
      detail: cap === null ? `Worked out from fuel paid ${periodWords(benefit.period)}` : `Up to ${rupees(cap)} ${perPeriodWords(benefit.period)}`,
    };
  }

  const allowance = benefit.allowance ?? 0;
  const left = Math.max(0, allowance - usesInPeriod);
  return {
    used: usesInPeriod,
    left,
    usedMinor: null,
    leftMinor: null,
    value: `${left} left`,
    detail: `${usesInPeriod} of ${allowance} used ${periodWords(benefit.period)}`,
  };
}

// ---------------------------------------------------------------------------
// Finds. What a model wrote down after searching is a claim, not a fact:
// each one is kept only if it names a page it was read on, says what it is
// worth, belongs to a card the user holds when it is a card offer, and has
// not already run out.
// ---------------------------------------------------------------------------

/** One offer as the model wrote it. Everything is optional, and may be wrong. */
export interface RawFind {
  title?: unknown;
  merchant?: unknown;
  /// The label the card was given in the question ("C1"), or empty.
  card?: unknown;
  kind?: unknown;
  percent?: unknown;
  flatRupees?: unknown;
  maxDiscountRupees?: unknown;
  minSpendRupees?: unknown;
  code?: unknown;
  /// YYYY-MM-DD, or empty.
  expiresOn?: unknown;
  /// 1-based, into the pages the search read. 0 for none.
  source?: unknown;
}

export interface CleanFind {
  key: string;
  kind: PerkKind;
  title: string;
  merchant: string | null;
  accountId: string | null;
  percent: number | null;
  flatMinor: number | null;
  maxDiscountMinor: number | null;
  minSpendMinor: number | null;
  code: string | null;
  expiresOn: string | null;
  sourceName: string | null;
  sourceUrl: string;
}

const text = (value: unknown, max: number): string => (typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "");

const positive = (value: unknown): number | null => {
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(number) && number > 0 ? number : null;
};

const fold = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** What makes two finds the same offer. */
export function dealKey(find: { merchant: string | null; accountId: string | null; code: string | null; percent: number | null; flatMinor: number | null }): string {
  return [fold(find.merchant ?? ""), find.accountId ?? "", fold(find.code ?? ""), find.percent ?? "", find.flatMinor ?? ""].join("|");
}

/** The site's name off a link or a title: "www.hdfcbank.com/offers" becomes "hdfcbank.com". */
export function siteName(title: string, uri: string): string | null {
  const fromTitle = title.trim();
  if (fromTitle) return fromTitle.replace(/^www\./i, "").slice(0, 60);
  const host = /^https:\/\/([^/]+)/i.exec(uri)?.[1] ?? "";
  // The links Gemini hands back go through its own redirect; its host is
  // not the site that was read.
  return host && !/vertexaisearch|google/i.test(host) ? host.replace(/^www\./i, "") : null;
}

export function cleanFinds(
  raw: readonly RawFind[],
  context: {
    /// The label each card was given in the question, to its account id.
    cards: ReadonlyMap<string, string>;
    sources: readonly { title: string; uri: string }[];
    today: string;
  }
): CleanFind[] {
  const kept = new Map<string, CleanFind>();

  for (const item of raw) {
    const title = text(item.title, 120);
    if (title.length < 4) continue;

    const index = typeof item.source === "number" ? Math.trunc(item.source) : Number(item.source);
    const source = Number.isInteger(index) && index >= 1 ? context.sources[index - 1] : undefined;
    if (!source) continue;

    const accountId = context.cards.get(text(item.card, 12).toUpperCase()) ?? null;
    const kind: PerkKind = item.kind === "CARD_OFFER" ? "CARD_OFFER" : "COUPON";
    if (kind === "CARD_OFFER" && !accountId) continue;

    const merchant = text(item.merchant, 80) || null;
    if (kind === "COUPON" && !merchant) continue;

    const percentRaw = positive(item.percent);
    const percent = percentRaw !== null && percentRaw <= 100 ? Math.round(percentRaw * 100) / 100 : null;
    const flat = positive(item.flatRupees);
    // A percentage is how these are advertised; a flat figure beside one is
    // nearly always its cap, and is kept as that.
    const flatMinor = percent === null && flat !== null ? Math.round(flat * 100) : null;
    if (percent === null && flatMinor === null) continue;

    const cap = positive(item.maxDiscountRupees) ?? (percent !== null ? flat : null);
    const minSpend = positive(item.minSpendRupees);

    const expires = text(item.expiresOn, 10);
    const expiresOn = /^\d{4}-\d{2}-\d{2}$/.test(expires) && !Number.isNaN(Date.parse(`${expires}T00:00:00Z`)) ? expires : null;
    if (expiresOn && expiresOn < context.today) continue;

    const codeText = text(item.code, 30).toUpperCase();
    const code = /^[A-Z0-9][A-Z0-9_-]{2,29}$/.test(codeText) ? codeText : null;

    const find: Omit<CleanFind, "key"> = {
      kind,
      title,
      merchant,
      accountId,
      percent,
      flatMinor,
      maxDiscountMinor: percent !== null && cap !== null ? Math.round(cap * 100) : null,
      minSpendMinor: minSpend !== null ? Math.round(minSpend * 100) : null,
      code,
      expiresOn,
      sourceName: siteName(source.title, source.uri),
      sourceUrl: source.uri,
    };
    const key = dealKey(find);
    if (!kept.has(key)) kept.set(key, { key, ...find });
    if (kept.size >= FIND_LIMIT) break;
  }

  return [...kept.values()];
}

// ---------------------------------------------------------------------------
// The strip: the few cards across the top of Home, soonest to matter first.
// ---------------------------------------------------------------------------

export type StripKind = "EXPIRING" | "FOR_YOU" | "FOUND" | "BENEFIT" | "CARD";

export interface StripCard {
  kind: StripKind;
  tag: string;
  title: string;
  detail: string;
  /// The perk, the find or the benefit it is about, when there is one.
  ref: string | null;
}

export function endsWords(daysLeft: number): string {
  if (daysLeft <= 0) return "Ends today";
  return daysLeft === 1 ? "Ends tomorrow" : `Ends in ${daysLeft} days`;
}

interface StripPerk {
  id: string;
  title: string;
  code?: string | null;
  cardName?: string | null;
  merchant?: string | null;
}

/** The line under a perk's title: the code if it has one, else the card. */
export function perkDetail(perk: StripPerk): string {
  if (perk.code) return perk.merchant ? `Code ${perk.code} at ${perk.merchant}` : `Code ${perk.code}`;
  if (perk.cardName) return `With your ${perk.cardName}`;
  return perk.merchant ? `At ${perk.merchant}` : "Saved in your perks";
}

export function stripFor(feed: {
  expiring: readonly (StripPerk & { daysLeft: number })[];
  forYou: readonly (StripPerk & { merchant: string })[];
  found: readonly { id: string; title: string; sourceName?: string | null }[];
  benefits: readonly { id: string; title: string; cardName: string; kind: BenefitKind; left: number | null; period: BenefitPeriod; daysLeft: number }[];
  cardToday: { name: string; floatDays: number | null } | null;
}): StripCard[] {
  const cards: StripCard[] = [];
  const seen = new Set<string>();
  const add = (card: StripCard) => {
    const key = card.ref ?? `${card.kind}:${card.title}`;
    if (seen.has(key)) return;
    seen.add(key);
    cards.push(card);
  };

  for (const perk of feed.expiring.slice(0, 3)) {
    add({ kind: "EXPIRING", tag: endsWords(perk.daysLeft), title: perk.title, detail: perkDetail(perk), ref: perk.id });
  }
  for (const perk of feed.forYou.slice(0, 3)) {
    add({ kind: "FOR_YOU", tag: `You pay ${perk.merchant} often`, title: perk.title, detail: perkDetail(perk), ref: perk.id });
  }
  // A visit that will be lost is worth a card only near the period's end.
  for (const benefit of feed.benefits) {
    if (benefit.kind !== "COUNT" || !benefit.left || benefit.daysLeft > 21) continue;
    add({
      kind: "BENEFIT",
      tag: "Card perk",
      title: `${benefit.left} left: ${benefit.title}`,
      detail: `${benefit.cardName}, ${periodWords(benefit.period)}`,
      ref: benefit.id,
    });
  }
  for (const find of feed.found.slice(0, 3)) {
    add({
      kind: "FOUND",
      tag: "Found online",
      title: find.title,
      detail: find.sourceName ? `On ${find.sourceName}. Check before you use it.` : "Check before you use it.",
      ref: find.id,
    });
  }
  if (feed.cardToday && feed.cardToday.floatDays !== null) {
    add({
      kind: "CARD",
      tag: "Which card today",
      title: feed.cardToday.name,
      detail: `${feed.cardToday.floatDays} days to pay`,
      ref: null,
    });
  }

  return cards.slice(0, STRIP_LIMIT);
}
