/**
 * The games that ask for amounts rather than tiles, as arithmetic: no
 * database, no clock. Like savingsGames.rules.ts, every function takes
 * "today" as a YYYY-MM-DD string (an IST day) so the tests can stand on any
 * day.
 *
 * WHAT COUNTS AS SPENDING. The games never keep a second idea of spending:
 * they start from the one the whole app uses - a payment out (DEBIT) whose
 * countedAmountMinor is above zero (models/counted.ts). That already leaves
 * out transfers between the user's own accounts (savings included), card
 * bill payments, an EMI's parent purchase, settling up, earmarked money,
 * and the part of a split that was not the user's own; a refund is already
 * netted off the purchase it gave back.
 *
 * From that, the fixed costs are taken out, the same way the monthly
 * budget's spendingIn tells fixed from day-to-day (budget.monthly.ts):
 * - a payment towards a fixed commitment (rent, a SIP, school fees...)
 *   (commitmentId);
 * - a subscription's renewal (subscriptionId);
 * - a card EMI's instalment (emiRole INSTALMENT);
 * - a loan repayment, for the part put down to its loans (loanSplits, or
 *   loanId in full on a row from before loanSplits);
 * and, on top of what the budget calls fixed, because these are money put
 * away rather than spent:
 * - a payment into an RD or FD (depositParts), in full;
 * - money into an investment SpendLog keeps no holding for - an IPO, PPF,
 *   stocks (investmentTags), in full.
 * What is left is "discretionary": what a no-spend day must not have, what
 * the round-up jar rounds, and what the no-spend move suggestion averages.
 * Gold and silver bought (metalBuys) stays discretionary: jewellery is
 * shopping as often as it is saving.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

function dayNumber(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

function dayKey(dayNum: number): string {
  return new Date(dayNum * DAY_MS).toISOString().slice(0, 10);
}

export const addDays = (day: string, days: number) => dayKey(dayNumber(day) + days);
export const daysBetween = (from: string, to: string) => dayNumber(to) - dayNumber(from);

/** Whole rupees, rounded down: what a transfer can sensibly be asked for. */
export const wholeRupees = (minor: number) => Math.max(0, Math.floor(minor / 100) * 100);

// ---------------------------------------------------------------------------
// Spending, fixed and discretionary
// ---------------------------------------------------------------------------

/** The fields of a payment the classification reads. */
export interface PaymentRow {
  amountMinor: number;
  countedAmountMinor: number;
  offLedger?: boolean | null;
  commitmentId?: unknown;
  subscriptionId?: unknown;
  emiRole?: string | null;
  loanId?: unknown;
  loanSplits?: { amountMinor: number }[] | null;
  depositParts?: unknown[] | null;
  investmentTags?: unknown[] | null;
}

const has = (parts: unknown[] | null | undefined) => Array.isArray(parts) && parts.length > 0;

/** The part of a payment that is a fixed cost (see the top of this file). */
export function fixedPartOf(row: PaymentRow): number {
  const counted = Math.max(0, row.countedAmountMinor);
  if (row.commitmentId || row.subscriptionId || row.emiRole === "INSTALMENT") return counted;
  if (has(row.depositParts) || has(row.investmentTags)) return counted;
  if (has(row.loanSplits)) return Math.min(counted, row.loanSplits!.reduce((sum, split) => sum + (split.amountMinor ?? 0), 0));
  if (row.loanId) return counted;
  return 0;
}

/** What of a payment counts as discretionary spending: what counts, less any fixed part. */
export function discretionaryPartOf(row: PaymentRow): number {
  return Math.max(0, Math.max(0, row.countedAmountMinor) - fixedPartOf(row));
}

// ---------------------------------------------------------------------------
// No-spend days
// ---------------------------------------------------------------------------

export const NO_SPEND_DEFAULT_TARGET = 8;
/// From this hour (IST) a day with no spending so far is offered its move.
export const NO_SPEND_EVENING_HOUR = 20;

export type NoSpendDayState = "NO_SPEND" | "SPENT" | "TODAY_CLEAR" | "TODAY_SPENT";

export interface NoSpendDay {
  day: string;
  state: NoSpendDayState;
  /// Discretionary spending that day.
  spentMinor: number;
}

export interface NoSpendSummary {
  /// Every day from the start to today, oldest first. Today is judged only
  /// "so far" (TODAY_CLEAR / TODAY_SPENT) until it is over.
  days: NoSpendDay[];
  /// No-spend days in a row up to yesterday. Today joins it once it is over.
  currentStreak: number;
  bestStreak: number;
  /// Finished no-spend days in today's calendar month.
  monthCount: number;
  /// Finished no-spend days since the start.
  totalCount: number;
}

/**
 * The calendar from `startedOn` to `today`: a finished day with no
 * discretionary spending is a no-spend day. `spentByDay` holds each day's
 * discretionary spending (days not in it spent nothing).
 */
export function noSpendSummary(startedOn: string, today: string, spentByDay: Map<string, number>): NoSpendSummary {
  const days: NoSpendDay[] = [];
  let run = 0;
  let best = 0;
  let monthCount = 0;
  let totalCount = 0;
  const month = today.slice(0, 7);
  for (let d = dayNumber(startedOn); d <= dayNumber(today); d += 1) {
    const day = dayKey(d);
    const spentMinor = spentByDay.get(day) ?? 0;
    const clear = spentMinor <= 0;
    if (day === today) {
      days.push({ day, state: clear ? "TODAY_CLEAR" : "TODAY_SPENT", spentMinor });
      continue;
    }
    days.push({ day, state: clear ? "NO_SPEND" : "SPENT", spentMinor });
    if (clear) {
      run += 1;
      totalCount += 1;
      if (day.slice(0, 7) === month) monthCount += 1;
    } else {
      run = 0;
    }
    best = Math.max(best, run);
  }
  return { days, currentStreak: run, bestStreak: best, monthCount, totalCount };
}

/**
 * What an ordinary day costs: discretionary spending over the `window`
 * finished days before today, days with none included, rounded to ₹10.
 */
export function averageDailySpend(spentByDay: Map<string, number>, today: string, window = 30): number {
  let total = 0;
  for (let i = 1; i <= window; i += 1) total += spentByDay.get(addDays(today, -i)) ?? 0;
  return Math.round(total / window / 10_00) * 10_00;
}

/**
 * The days a "move what a day costs" is offered for: yesterday when it was
 * a no-spend day, and today itself once it is evening with nothing spent
 * yet. Never a day before the game started.
 */
export function noSpendMoveDays(summary: NoSpendSummary, startedOn: string, today: string, hourNow: number): string[] {
  const byDay = new Map(summary.days.map((day) => [day.day, day.state]));
  const yesterday = addDays(today, -1);
  const out: string[] = [];
  if (yesterday >= startedOn && byDay.get(yesterday) === "NO_SPEND") out.push(yesterday);
  if (hourNow >= NO_SPEND_EVENING_HOUR && byDay.get(today) === "TODAY_CLEAR") out.push(today);
  return out;
}

/** No-spend days in each calendar month of the summary, newest first. */
export function noSpendMonths(summary: NoSpendSummary, target: number) {
  const months = new Map<string, { count: number; days: number }>();
  for (const day of summary.days) {
    const key = day.day.slice(0, 7);
    const entry = months.get(key) ?? { count: 0, days: 0 };
    if (day.state === "NO_SPEND") entry.count += 1;
    if (day.state === "NO_SPEND" || day.state === "SPENT") entry.days += 1;
    months.set(key, entry);
  }
  return [...months.entries()]
    .map(([month, entry]) => ({ month, count: entry.count, finishedDays: entry.days, target, reached: entry.count >= target }))
    .sort((a, b) => (a.month < b.month ? 1 : -1));
}

// ---------------------------------------------------------------------------
// Round-up jar
// ---------------------------------------------------------------------------

/// The steps a payment can round up to: ₹10, ₹50, ₹100.
export const ROUND_UP_STEPS = [10_00, 50_00, 100_00] as const;
/// How often the jar asks to be moved, from the day the game started.
export const ROUND_UP_EVERY_DAYS = 7;

/**
 * What rounding `amountMinor` up to the next multiple of `stepMinor` adds.
 * An amount already on a step adds nothing (₹250 at ₹50 stays ₹250);
 * paise round up with the rest (₹99.50 at ₹10 adds ₹0.50).
 */
export function roundUpOf(amountMinor: number, stepMinor: number): number {
  if (amountMinor <= 0 || stepMinor <= 0) return 0;
  return (stepMinor - (amountMinor % stepMinor)) % stepMinor;
}

/** The step in force on `day`: the last change on or before it. */
export function stepOn(steps: { from: string; stepMinor: number }[], day: string): number {
  let step = steps[0]?.stepMinor ?? ROUND_UP_STEPS[0];
  for (const change of steps) if (change.from <= day) step = change.stepMinor;
  return step;
}

export interface RoundUpPayment {
  day: string;
  amountMinor: number;
}

/**
 * Which payments the jar rounds: discretionary spending (see the top of
 * the file) that left one of the user's accounts - not a fixed cost, not a
 * transfer, and not a payment someone else made for the user (offLedger),
 * which moved none of their money. The whole amount that left the account
 * is rounded, not the user's share of a split.
 */
export function roundsUp(row: PaymentRow): boolean {
  return !row.offLedger && row.amountMinor > 0 && discretionaryPartOf(row) > 0;
}

/** Every round-up since the start, added up. */
export function roundUpTotal(payments: RoundUpPayment[], steps: { from: string; stepMinor: number }[]) {
  let totalMinor = 0;
  let count = 0;
  for (const payment of payments) {
    const add = roundUpOf(payment.amountMinor, stepOn(steps, payment.day));
    totalMinor += add;
    if (add > 0) count += 1;
  }
  return { totalMinor, count, payments: payments.length };
}

/**
 * The jar: what the round-ups came to, less what has been moved and what
 * a plan is already asking for. What can be asked for now is that, in
 * whole rupees (the paise wait for the next time).
 */
export function jarOf(totalMinor: number, movedMinor: number, plannedMinor: number) {
  const inJarMinor = Math.max(0, totalMinor - movedMinor - plannedMinor);
  return { inJarMinor, askMinor: wholeRupees(inJarMinor) };
}

/** The next weekly "move your round-ups" day on or after today: every 7 days from the start. */
export function nextRoundUpDay(startedOn: string, today: string): string {
  const gone = Math.max(0, daysBetween(startedOn, today));
  const rest = gone % ROUND_UP_EVERY_DAYS;
  return addDays(today, rest === 0 && gone > 0 ? 0 : ROUND_UP_EVERY_DAYS - rest);
}

// ---------------------------------------------------------------------------
// Leftover sweep
// ---------------------------------------------------------------------------

/// Days after a month ends that its leftover can still be swept.
export const SWEEP_GRACE_DAYS = 5;

export type SweepWindow = "BEFORE" | "DUE" | "LATE" | "MISSED";

/**
 * Where today is against a month's sweep day - its last day, the day before
 * the next salary (or the calendar month's last day when no salary day is
 * set): before it, on it, within SWEEP_GRACE_DAYS after it, or past that.
 */
export function sweepWindow(monthTo: string, today: string): SweepWindow {
  if (today < monthTo) return "BEFORE";
  if (today === monthTo) return "DUE";
  return daysBetween(monthTo, today) <= SWEEP_GRACE_DAYS ? "LATE" : "MISSED";
}

/**
 * What a month leaves to sweep: its budget less what it spent (the monthly
 * budget's own figures), in whole rupees, never below zero. Null when the
 * month had no budget.
 */
export function sweepAmount(budgetMinor: number | null | undefined, spentMinor: number): number | null {
  if (budgetMinor === null || budgetMinor === undefined) return null;
  return wholeRupees(budgetMinor - spentMinor);
}

// ---------------------------------------------------------------------------
// Merchant detox
// ---------------------------------------------------------------------------

export const DETOX_DAYS = 30;
/// Full months the baseline averages.
export const DETOX_BASELINE_MONTHS = 3;
/// Detoxes running at once, one per merchant or category.
export const MAX_RUNNING_DETOXES = 5;

/** Average a month over the full months given; a month with nothing in it counts as zero. */
export function detoxBaseline(monthTotals: number[]): number {
  if (monthTotals.length === 0) return 0;
  return Math.round(monthTotals.reduce((sum, n) => sum + n, 0) / DETOX_BASELINE_MONTHS);
}

export type DetoxStatus = "RUNNING" | "KEPT" | "BROKE" | "STOPPED";

export interface DetoxProgress {
  /// Days of the 30 gone, today included: 1 on the first day, 30 after the end.
  daysGone: number;
  daysLeft: number;
  /// The baseline over the days gone: baseline x daysGone / 30.
  expectedMinor: number;
  /// Expected less spent, never below zero.
  savedMinor: number;
  /// The cap less what is spent; negative once over it.
  capLeftMinor: number;
  overCap: boolean;
  /// RUNNING until the 30 days are over; then KEPT (at or under the cap)
  /// or BROKE. STOPPED when the user stopped it early.
  status: DetoxStatus;
}

export function detoxProgress(input: {
  startOn: string;
  endOn: string;
  today: string;
  baselineMinor: number;
  capMinor: number;
  spentMinor: number;
  stopped?: boolean;
}): DetoxProgress {
  const daysGone = Math.max(0, Math.min(DETOX_DAYS, daysBetween(input.startOn, input.today) + 1));
  const expectedMinor = Math.round((input.baselineMinor * daysGone) / DETOX_DAYS);
  const overCap = input.spentMinor > input.capMinor;
  const over = input.today > input.endOn;
  return {
    daysGone,
    daysLeft: DETOX_DAYS - daysGone,
    expectedMinor,
    savedMinor: Math.max(0, expectedMinor - input.spentMinor),
    capLeftMinor: input.capMinor - input.spentMinor,
    overCap,
    status: input.stopped ? "STOPPED" : !over ? "RUNNING" : overCap ? "BROKE" : "KEPT",
  };
}

// ---------------------------------------------------------------------------
// Raise matching
// ---------------------------------------------------------------------------

/// A salary credit is a raise when it beats the average of the three before
/// it by at least this share of that average...
export const RAISE_MIN_PERCENT = 5;
/// ...and by at least this much.
export const RAISE_MIN_MINOR = 1_000_00;
export const RAISE_DEFAULT_SHARE = 50;
/// Salary credits the average is taken over.
export const RAISE_LOOKBACK = 3;

export interface SalaryCredit {
  day: string;
  amountMinor: number;
}

export interface RaiseCheck {
  /// Enough salary credits to tell: the latest and three before it.
  enough: boolean;
  detected: boolean;
  /// The latest credit, and the average of the three before it.
  newMinor: number | null;
  oldMinor: number | null;
  raiseMinor: number | null;
  /// The day the latest one came in.
  on: string | null;
}

/**
 * Whether the latest salary credit is clearly a raise: at least
 * RAISE_MIN_PERCENT% and at least RAISE_MIN_MINOR more than the average of
 * the RAISE_LOOKBACK credits before it. Salary is what the user marked as
 * salary (Transaction.isSalary, never guessed), each credit on its own.
 */
export function detectRaise(credits: SalaryCredit[]): RaiseCheck {
  const sorted = [...credits].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  if (sorted.length < RAISE_LOOKBACK + 1) {
    return { enough: false, detected: false, newMinor: sorted[0]?.amountMinor ?? null, oldMinor: null, raiseMinor: null, on: sorted[0]?.day ?? null };
  }
  const [latest, ...rest] = sorted;
  const oldMinor = Math.round(rest.slice(0, RAISE_LOOKBACK).reduce((sum, c) => sum + c.amountMinor, 0) / RAISE_LOOKBACK);
  const raiseMinor = latest.amountMinor - oldMinor;
  return {
    enough: true,
    detected: isRaise(oldMinor, latest.amountMinor),
    newMinor: latest.amountMinor,
    oldMinor,
    raiseMinor,
    on: latest.day,
  };
}

/** The threshold itself, for detection and for figures typed in by hand. */
export function isRaise(oldMinor: number, newMinor: number): boolean {
  const raise = newMinor - oldMinor;
  return raise >= RAISE_MIN_MINOR && raise * 100 >= oldMinor * RAISE_MIN_PERCENT;
}

/** A month's share of the raise, in whole rupees. */
export function raiseShare(oldMinor: number, newMinor: number, percent: number): number {
  return wholeRupees(Math.round(((newMinor - oldMinor) * percent) / 100));
}
