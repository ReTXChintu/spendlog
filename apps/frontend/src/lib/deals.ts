import { useSyncExternalStore } from "react";
import { api, ApiError, getToken } from "./api";
import type { Perk } from "../types";

/**
 * The Deals feed, as GET /deals sends it (apps/backend/src/modules/deals):
 * the strip of cards across the top of Home and Deals, the offers found
 * online, and what each credit card gives that is counted.
 *
 * One copy is kept here for the whole app, as rewards are (lib/rewards.ts):
 * the strip on Home and the Deals page show the same cards, and both change
 * together when a find is saved or a lounge visit is ticked off.
 *
 * The words on the strip and on each benefit are the server's, so the phone
 * and the web say the same thing about the same coupon.
 */

export type StripKind = "EXPIRING" | "FOR_YOU" | "FOUND" | "BENEFIT" | "CARD";

/** One card on the "Deals for you" strip. */
export interface DealStripCard {
  kind: StripKind;
  tag: string;
  title: string;
  detail: string;
  /** The perk, find or benefit it is about; null for "Which card today". */
  ref: string | null;
}

/**
 * An offer found online. Nobody has checked it: it is shown apart, with
 * where it was read, until it is saved or dismissed.
 */
export interface DealFind {
  id: string;
  kind: "COUPON" | "CARD_OFFER";
  title: string;
  merchant: string | null;
  cardName: string | null;
  percent: number | null;
  flatMinor: number | null;
  maxDiscountMinor: number | null;
  minSpendMinor: number | null;
  code: string | null;
  expiresOn: string | null;
  daysLeft: number | null;
  sourceName: string | null;
  sourceUrl: string | null;
}

export type BenefitKind = "COUNT" | "FUEL";
export type BenefitPeriod = "MONTH" | "QUARTER" | "YEAR";

/**
 * Something a card gives that is counted: lounge visits ticked off by hand
 * (COUNT), or a fuel surcharge waiver worked out from fuel payments (FUEL).
 */
export interface CardBenefit {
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
  /** True for one a model suggested that nobody has confirmed. */
  needsReview: boolean;
  notes: string | null;
  used: number | null;
  left: number | null;
  usedMinor: number | null;
  leftMinor: number | null;
  /** The figure on the right of the row ("2 left", "₹62 used"). */
  value: string;
  /** The line under the title ("1 of 3 used this quarter"). */
  detail: string;
  /** Days until the period ends and the count starts again. */
  daysLeft: number;
}

/** Whether offers are looked for online, and how the last look went. */
export interface DealFinder {
  /** There is a Gemini key to look with. */
  available: boolean;
  enabled: boolean;
  lookedAt: string | null;
  problem: string | null;
}

export interface DealsFeed {
  strip: DealStripCard[];
  /** The card with the longest to pay today. */
  cardToday: { accountId: string; name: string; last4: string | null; floatDays: number | null; dueOn: string | null } | null;
  /** The shops paid most, offered as one-tap answers to "Where are you paying?" */
  places: string[];
  expiring: Perk[];
  forYou: { merchant: string; count: number; perk: Perk }[];
  found: DealFind[];
  benefits: CardBenefit[];
  toReview: number;
  benefitsToReview: number;
  saved: number;
  finder: DealFinder;
}

/** What the benefit form sends. Money is in paise. */
export interface BenefitFields {
  accountId?: string;
  kind: BenefitKind;
  title: string;
  period: BenefitPeriod;
  allowance: number | null;
  percent: number | null;
  capMinor: number | null;
  minTxnMinor: number | null;
  maxTxnMinor: number | null;
  notes?: string | null;
}

interface State {
  /** Null until the server has answered once. */
  value: DealsFeed | null;
  /** A look online is under way. */
  looking: boolean;
}

let state: State = { value: null, looking: false };
const listeners = new Set<() => void>();

function set(next: Partial<State>) {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const UNREACHABLE = "Couldn't reach the server. Try again.";

/** What went wrong, in words. */
function wordsOf(error: unknown): string {
  return error instanceof ApiError && error.message ? error.message : UNREACHABLE;
}

/** An older server, or a slip in one field, must not take a screen down. */
function tidy(raw: DealsFeed): DealsFeed {
  return {
    ...raw,
    strip: raw.strip ?? [],
    cardToday: raw.cardToday ?? null,
    places: raw.places ?? [],
    expiring: raw.expiring ?? [],
    forYou: raw.forYou ?? [],
    found: raw.found ?? [],
    benefits: raw.benefits ?? [],
    toReview: raw.toReview ?? 0,
    benefitsToReview: raw.benefitsToReview ?? 0,
    saved: raw.saved ?? 0,
    finder: {
      available: raw.finder?.available ?? false,
      enabled: raw.finder?.enabled ?? true,
      lookedAt: raw.finder?.lookedAt ?? null,
      problem: raw.finder?.problem ?? null,
    },
  };
}

let reading: Promise<void> | null = null;
/** Counts sign-outs, so an answer that arrives after one is not kept. */
let session = 0;

/**
 * Reads the feed again. Calls that overlap share one request. Quiet on
 * failure: the strip is an extra, and the screens it sits on work without it.
 */
export function loadDeals(): Promise<void> {
  if (!getToken()) return Promise.resolve();
  const asked = session;
  reading ??= api
    .get<DealsFeed>("/deals")
    .then((value) => {
      if (asked === session) set({ value: tidy(value) });
    })
    .catch(() => undefined)
    .finally(() => {
      reading = null;
    });
  return reading;
}

/** Runs the work and reads the feed again. Null when it worked, else what to say. */
async function then(work: () => Promise<unknown>): Promise<string | null> {
  try {
    await work();
  } catch (error) {
    return wordsOf(error);
  }
  await loadDeals();
  return null;
}

/** Looks for offers online now. Answers with what to say afterwards. */
export async function lookNow(): Promise<string> {
  if (state.looking) return "Still looking.";
  const asked = session;
  set({ looking: true });
  try {
    const result = await api.post<{ found?: number; problem?: string | null; feed?: DealsFeed }>("/deals/find");
    if (asked === session && result.feed) set({ value: tidy(result.feed) });
    if (result.problem) return result.problem;
    const found = result.found ?? 0;
    if (found === 0) return "Nothing new found online.";
    return found === 1 ? "Found 1 offer online." : `Found ${found} offers online.`;
  } catch (error) {
    return wordsOf(error);
  } finally {
    set({ looking: false });
  }
}

/** Turns the morning look online on or off. */
export function setFinder(enabled: boolean): Promise<string | null> {
  return then(() => api.post("/deals/finder", { enabled }));
}

/** A find becomes one of the user's perks, still marked as unchecked. */
export function saveFind(find: Pick<DealFind, "id">): Promise<string | null> {
  return then(() => api.post(`/deals/found/${find.id}/save`));
}

/** Not interested: it will not be offered again. */
export function dismissFind(find: Pick<DealFind, "id">): Promise<string | null> {
  return then(() => api.post(`/deals/found/${find.id}/dismiss`));
}

/**
 * Ticks a counted benefit off, or with `undo` takes the last tick back.
 * (Not named useBenefit: that would read as a React hook.)
 */
export function tickBenefit(benefit: Pick<CardBenefit, "id">, undo = false): Promise<string | null> {
  return then(() => api.post(`/deals/benefits/${benefit.id}/use`, { undo }));
}

export function removeBenefit(benefit: Pick<CardBenefit, "id">): Promise<string | null> {
  return then(() => api.delete(`/deals/benefits/${benefit.id}`));
}

/** Adds a benefit, or corrects one, which also confirms a suggestion. */
export function saveBenefit(fields: BenefitFields, id?: string): Promise<string | null> {
  return then(() => (id ? api.patch(`/deals/benefits/${id}`, fields) : api.post("/deals/benefits", fields)));
}

/**
 * Asks Gemini what a card gives. The answers arrive marked for review.
 * Answers with how many were suggested, or what went wrong.
 */
export async function suggestBenefits(
  accountId: string,
  product: string
): Promise<{ suggested: number | null; problem: string | null }> {
  let suggested: number | null = null;
  const name = product.trim();
  const problem = await then(async () => {
    const result = await api.post<{ suggested?: number }>("/deals/benefits/suggest", {
      accountId,
      ...(name.length >= 2 ? { product: name.slice(0, 80) } : {}),
    });
    suggested = result.suggested ?? 0;
  });
  return { suggested, problem };
}

/** Forgets the feed: on sign-out, so the next person never sees this one's. */
export function clearDeals(): void {
  session += 1;
  reading = null;
  set({ value: null, looking: false });
}

/** The feed as it stands, re-rendering whoever reads it when it changes. */
export function useDeals() {
  const snapshot = useSyncExternalStore(subscribe, () => state);
  return { deals: snapshot.value, looking: snapshot.looking };
}

/**
 * Whether an unchecked perk was saved from "Found online" and not read off
 * a picture. Both carry needsReview; a saved find also carries foundOnline.
 */
export function savedFromFind(perk: Pick<Perk, "notes" | "extractedText" | "foundOnline">): boolean {
  // The server says so; the note is only for perks saved before it did.
  return perk.foundOnline === true || (!perk.extractedText?.trim() && (perk.notes ?? "").startsWith("Found online"));
}

/** "Ends today", "Ends tomorrow", "Ends in 3 days": the words the strip uses. */
export function endsWords(daysLeft: number): string {
  if (daysLeft <= 0) return "Ends today";
  return daysLeft === 1 ? "Ends tomorrow" : `Ends in ${daysLeft} days`;
}

/** "a month", "a quarter", "a year". */
export function perPeriod(period: BenefitPeriod): string {
  return period === "MONTH" ? "a month" : period === "YEAR" ? "a year" : "a quarter";
}
