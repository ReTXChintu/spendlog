import { Types } from "mongoose";
import { GameDetox, GamePlan, RoundUpStep, SavingsGameKind, User } from "../../models";
import { IST_OFFSET_MS } from "../../time";
import { UserMonth, monthLabel, userMonths } from "../budget/budget.months";
import { monthlyBudgetFor, spentInMonth } from "../budget/budget.monthly";
import type { Claim, GameRow, GameState } from "./savingsGames.service";
import { detoxSpend, discretionaryByDay, paymentsBetween, salaryCredits } from "./savingsGames.ledger";
import {
  DETOX_DAYS,
  MAX_RUNNING_DETOXES,
  NO_SPEND_DEFAULT_TARGET,
  RAISE_DEFAULT_SHARE,
  addDays,
  averageDailySpend,
  detectRaise,
  detoxProgress,
  jarOf,
  nextRoundUpDay,
  noSpendMonths,
  noSpendMoveDays,
  noSpendSummary,
  raiseShare,
  roundUpOf,
  roundUpTotal,
  roundsUp,
  stepOn,
  sweepAmount,
  sweepWindow,
  wholeRupees,
} from "./savingsGames.spend.rules";

/**
 * The games that ask for amounts: what each shows, what it is asking the
 * user to transfer right now (its offers), the plans it makes by itself,
 * and when its reminder goes. The rules are in savingsGames.spend.rules.ts;
 * the ledger reads in savingsGames.ledger.ts; the matching of transfers to
 * the plans made from these offers is savingsGames.service.ts, the same as
 * for the tile games.
 *
 * An offer is never a plan until the user takes it ("Move ₹420"): the
 * route that takes it works the offer out again here, so an amount is
 * never taken from the app. The one exception is the raise share, which
 * the user asked for once, at the start, for every month: its plans are
 * made here as each month begins (ensureAutoPlans).
 */

export interface GameContext {
  userId: Types.ObjectId;
  now: Date;
  /// The IST day `now` falls on.
  today: string;
}

/** Something the game asks the user to transfer now; taking it makes a plan. */
export interface Offer {
  key: string;
  label: string;
  amountMinor: number;
}

/** When the game's reminder goes (9 am IST that day), and what it says. */
export interface Prompt {
  on: string;
  title: string;
  body: string;
}

export interface AmountView {
  details: Record<string, unknown> | null;
  offers: Offer[];
  prompt: Prompt | null;
  /// One line for the games list.
  summary: string;
}

const rupees = (minor: number) => `₹${(minor / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const istHour = (now: Date) => new Date(now.getTime() + IST_OFFSET_MS).getUTCHours();
const sum = (values: number[]) => values.reduce((total, n) => total + n, 0);

/** The plans whose key starts with `prefix`, any status. */
const plansFor = (game: Pick<GameRow, "plans">, prefix: string) => game.plans.filter((plan) => plan.key?.startsWith(prefix));
/** A plan that still stands: open, or paid. */
const stands = (plan: GamePlan) => plan.status !== "CANCELLED";

/** What the claims paying these plans brought in. */
function claimedFor(claims: Claim[], plans: GamePlan[]): number {
  const ids = new Set(plans.map((plan) => plan._id.toString()));
  return sum(claims.filter((claim) => claim.planId && ids.has(claim.planId.toString())).map((claim) => claim.amountMinor));
}

/** A key that has not been used yet: `${base}:0`, `${base}:1`... */
function freshKey(game: Pick<GameRow, "plans">, base: string): string {
  return `${base}:${plansFor(game, `${base}:`).length}`;
}

/** A day as the app's short dates read: "3 May". */
function shortDay(day: string): string {
  return new Date(`${day}T12:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
}

// ---------------------------------------------------------------------------
// No-spend days
// ---------------------------------------------------------------------------

/// How far back the calendar (and the streaks) reach.
const NO_SPEND_CALENDAR_DAYS = 400;
/// How much of it the app is sent.
const NO_SPEND_DAYS_SHOWN = 186;

async function noSpendView(state: GameState, context: GameContext): Promise<AmountView> {
  const { game, claims } = state;
  const { today, now } = context;
  const settings = game.settings ?? {};
  const target = settings.monthlyTarget ?? NO_SPEND_DEFAULT_TARGET;
  const suggestMove = settings.suggestMove ?? true;

  const calendarFrom = game.startedOn > addDays(today, -NO_SPEND_CALENDAR_DAYS) ? game.startedOn : addDays(today, -NO_SPEND_CALENDAR_DAYS);
  // The average looks at the 30 days before today, enrolled or not.
  const readFrom = calendarFrom < addDays(today, -30) ? calendarFrom : addDays(today, -30);
  const spentByDay = discretionaryByDay(await paymentsBetween(context.userId, readFrom, today));
  const summary = noSpendSummary(calendarFrom, today, spentByDay);
  const averageDailyMinor = averageDailySpend(spentByDay, today);
  const todayEntry = summary.days[summary.days.length - 1];

  const offers: Offer[] =
    suggestMove && averageDailyMinor >= 100
      ? noSpendMoveDays(summary, game.startedOn, today, istHour(now))
          .filter((day) => !game.plans.some((plan) => plan.key === `nospend:${day}`))
          .map((day) => ({
            key: `nospend:${day}`,
            label: day === today ? "No spending today so far" : `No spending yesterday, ${shortDay(day)}`,
            amountMinor: averageDailyMinor,
          }))
      : [];

  return {
    details: {
      target,
      suggestMove,
      currentStreak: summary.currentStreak,
      bestStreak: summary.bestStreak,
      monthCount: summary.monthCount,
      totalCount: summary.totalCount,
      today: { state: todayEntry?.state ?? "TODAY_CLEAR", spentMinor: todayEntry?.spentMinor ?? 0 },
      averageDailyMinor,
      movedMinor: sum(claims.map((claim) => claim.amountMinor)),
      days: summary.days.slice(-NO_SPEND_DAYS_SHOWN),
      months: noSpendMonths(summary, target).slice(0, 12),
    },
    offers,
    prompt: null,
    summary: `${summary.monthCount} of ${target} no-spend days this month · streak ${summary.currentStreak}`,
  };
}

// ---------------------------------------------------------------------------
// Round-up jar
// ---------------------------------------------------------------------------

/// Round-ups the screen lists, newest first.
const ROUND_UP_RECENT = 10;

async function roundUpView(state: GameState, context: GameContext): Promise<AmountView> {
  const { game, claims } = state;
  const { today } = context;
  const steps: RoundUpStep[] = game.settings?.roundSteps ?? [];
  const payments = (await paymentsBetween(context.userId, game.startedOn, today)).filter(roundsUp);
  const jar = roundUpTotal(payments.map((payment) => ({ day: payment.day, amountMinor: payment.amountMinor })), steps);
  // Everything this game has counted is round-ups moved, whatever plan.
  const movedMinor = sum(claims.map((claim) => claim.amountMinor));
  const plannedMinor = sum(game.plans.filter((plan) => plan.status === "OPEN").map((plan) => plan.totalMinor));
  const { inJarMinor, askMinor } = jarOf(jar.totalMinor, movedMinor, plannedMinor);
  const nextPromptOn = nextRoundUpDay(game.startedOn, today);

  const recent = payments
    .map((payment) => ({
      day: payment.day,
      label: payment.merchant || "Payment",
      amountMinor: payment.amountMinor,
      roundUpMinor: roundUpOf(payment.amountMinor, stepOn(steps, payment.day)),
    }))
    .filter((row) => row.roundUpMinor > 0)
    .slice(-ROUND_UP_RECENT)
    .reverse();

  return {
    details: {
      stepMinor: stepOn(steps, today),
      totalMinor: jar.totalMinor,
      roundedCount: jar.count,
      paymentCount: jar.payments,
      movedMinor,
      plannedMinor,
      inJarMinor,
      nextPromptOn,
      recent,
    },
    offers: askMinor >= 100 ? [{ key: freshKey(game, `roundup:${today}`), label: "Round-ups in the jar", amountMinor: askMinor }] : [],
    prompt: {
      on: nextPromptOn,
      title: "Round-up jar",
      body:
        askMinor >= 100
          ? `Your round-ups come to ${rupees(askMinor)} so far: transfer them to savings.`
          : "Time to move this week's round-ups into savings.",
    },
    summary: `${rupees(inJarMinor)} in the jar · ${rupees(movedMinor)} moved`,
  };
}

// ---------------------------------------------------------------------------
// Leftover sweep
// ---------------------------------------------------------------------------

/// Months of sweeps the history shows.
const SWEEP_HISTORY = 6;

async function sweepView(state: GameState, context: GameContext): Promise<AmountView> {
  const { game, claims } = state;
  const { userId, today, now } = context;
  const [user, months] = await Promise.all([
    User.findById(userId).select("salaryDay monthlyBudgetHistory").lean(),
    userMonths(userId, now, SWEEP_HISTORY + 1),
  ]);
  const bySalary = months.bySalary;
  // Only months the game was running in: from the one it started in.
  const enrolled = months.recent.filter((month) => month.to >= game.startedOn).slice(0, SWEEP_HISTORY);

  const rows = await Promise.all(
    enrolled.map(async (month: UserMonth) => {
      const budgetMinor = user ? (monthlyBudgetFor(user, month.key)?.amountMinor ?? null) : null;
      const spentMinor = await spentInMonth(userId, month);
      const leftMinor = sweepAmount(budgetMinor, spentMinor);
      const window = sweepWindow(month.to, today);
      const plans = plansFor(game, `sweep:${month.key}`).filter(stands);
      const plan = plans[plans.length - 1] ?? null;
      const sweptMinor = claimedFor(claims, plans);
      const status =
        sweptMinor > 0
          ? "SWEPT"
          : plan
            ? "PLANNED"
            : budgetMinor === null
              ? "NO_BUDGET"
              : window === "BEFORE"
                ? "RUNNING"
                : leftMinor === 0
                  ? "NOTHING_LEFT"
                  : window === "MISSED"
                    ? "MISSED"
                    : "DUE";
      return {
        key: month.key,
        label: monthLabel(month, bySalary),
        from: month.from,
        to: month.to,
        sweepOn: month.to,
        window,
        budgetMinor,
        spentMinor,
        /// What is left to sweep: the budget less spent, in whole rupees.
        leftMinor,
        plannedMinor: plan?.status === "OPEN" ? plan.totalMinor : 0,
        sweptMinor,
        status,
      };
    })
  );

  const offers: Offer[] = rows
    .filter((row) => row.status === "DUE" && (row.window === "DUE" || row.window === "LATE") && (row.leftMinor ?? 0) >= 100)
    .map((row) => ({
      key: `sweep:${row.key}`,
      label: row.window === "DUE" ? `What's left of ${row.label}` : `What was left of ${row.label}`,
      amountMinor: row.leftMinor ?? 0,
    }));

  const current = rows[0] ?? null;
  const budgetSet = current?.budgetMinor !== null && current?.budgetMinor !== undefined;
  return {
    details: {
      bySalary,
      salaryDay: user?.salaryDay ?? null,
      budgetSet,
      current,
      months: rows,
      sweptMinor: sum(claims.map((claim) => claim.amountMinor)),
    },
    offers,
    prompt:
      current && budgetSet && current.status !== "SWEPT" && current.status !== "PLANNED"
        ? {
            on: current.sweepOn,
            title: "Sweep day",
            body: `${current.label} has ${rupees(current.leftMinor ?? 0)} of its budget left so far. Sweep what's left into savings today.`,
          }
        : null,
    summary: budgetSet && current ? `Sweep day ${shortDay(current.sweepOn)} · ${rupees(current.leftMinor ?? 0)} left so far` : "Needs a monthly budget",
  };
}

// ---------------------------------------------------------------------------
// Merchant detox
// ---------------------------------------------------------------------------

async function detoxView(state: GameState, context: GameContext): Promise<AmountView> {
  const { game, claims } = state;
  const { userId, today } = context;
  const detoxes = [...(game.detoxes ?? [])].sort((a, b) => (a.startOn < b.startOn ? 1 : -1));
  const rows = await Promise.all(
    detoxes.map(async (detox: GameDetox) => {
      const until = detox.endOn < today ? detox.endOn : today;
      const spentMinor = await detoxSpend(userId, detox, detox.startOn, until);
      const progress = detoxProgress({
        startOn: detox.startOn,
        endOn: detox.endOn,
        today,
        baselineMinor: detox.baselineMinor,
        capMinor: detox.capMinor,
        spentMinor,
        stopped: Boolean(detox.stoppedAt),
      });
      const plans = plansFor(game, `detox:${detox._id}:`);
      const movedMinor = claimedFor(claims, plans);
      const plannedMinor = sum(plans.filter((plan) => plan.status === "OPEN").map((plan) => plan.totalMinor));
      return {
        id: detox._id.toString(),
        target: detox.target,
        merchant: detox.merchant ?? null,
        categoryId: detox.categoryId?.toString() ?? null,
        label: detox.label,
        capMinor: detox.capMinor,
        startOn: detox.startOn,
        endOn: detox.endOn,
        baselineMinor: detox.baselineMinor,
        spentMinor,
        ...progress,
        movedMinor,
        plannedMinor,
        /// Saved and not yet moved or planned, in whole rupees.
        toMoveMinor: progress.status === "STOPPED" ? 0 : wholeRupees(progress.savedMinor - movedMinor - plannedMinor),
      };
    })
  );
  const offers: Offer[] = rows
    .filter((row) => row.toMoveMinor >= 100)
    .map((row) => ({ key: freshKey(game, `detox:${row.id}`), label: `Saved on ${row.label}`, amountMinor: row.toMoveMinor }));
  const running = rows.filter((row) => row.status === "RUNNING").length;
  return {
    details: { detoxes: rows, running, maxRunning: MAX_RUNNING_DETOXES, days: DETOX_DAYS, movedMinor: sum(claims.map((claim) => claim.amountMinor)) },
    offers,
    prompt: null,
    summary:
      rows.length === 0
        ? "No detox yet"
        : `${running} running · ${rupees(sum(rows.map((row) => row.savedMinor)))} saved against usual`,
  };
}

// ---------------------------------------------------------------------------
// Raise matching
// ---------------------------------------------------------------------------

/// The furthest back raise months are laid out, and plans made for.
const RAISE_MONTHS = 24;

/** The user's months from the raise's first month to now, oldest first. */
async function raiseMonths(game: GameRow, context: GameContext) {
  const from = game.settings?.raiseFromMonth;
  const { recent, bySalary } = await userMonths(context.userId, context.now, RAISE_MONTHS);
  return { months: from ? recent.filter((month) => month.key >= from).reverse() : [], bySalary, next: addDays(recent[0].to, 1) };
}

function shareOf(game: GameRow): number {
  const s = game.settings ?? {};
  if (!s.oldSalaryMinor || !s.newSalaryMinor) return 0;
  return raiseShare(s.oldSalaryMinor, s.newSalaryMinor, s.sharePercent ?? RAISE_DEFAULT_SHARE);
}

async function raiseView(state: GameState, context: GameContext): Promise<AmountView> {
  const { game, claims } = state;
  const s = game.settings ?? {};
  const shareMinor = shareOf(game);
  const [{ months, bySalary, next }, credits] = await Promise.all([raiseMonths(game, context), salaryCredits(context.userId)]);
  const rows = months
    .map((month) => {
      const plans = plansFor(game, `raise:${month.key}`);
      const plan = plans[plans.length - 1] ?? null;
      return {
        key: month.key,
        label: monthLabel(month, bySalary),
        from: month.from,
        to: month.to,
        planId: plan?._id.toString() ?? null,
        totalMinor: plan?.totalMinor ?? shareMinor,
        paidMinor: claimedFor(claims, plans),
        status: !plan ? "NONE" : plan.status === "PAID" ? "SAVED" : plan.status === "OPEN" ? "WAITING" : "SKIPPED",
      };
    })
    .reverse();
  // A newer raise than the one the game was set up with, for "update it?".
  const check = detectRaise(credits);
  const newer =
    check.detected && check.newMinor && s.newSalaryMinor && check.newMinor > s.newSalaryMinor && check.on && check.on >= game.startedOn
      ? { oldMinor: check.oldMinor, newMinor: check.newMinor, on: check.on }
      : null;
  const saved = rows.filter((row) => row.status === "SAVED").length;
  return {
    details: {
      oldSalaryMinor: s.oldSalaryMinor ?? null,
      newSalaryMinor: s.newSalaryMinor ?? null,
      raiseMinor: s.oldSalaryMinor && s.newSalaryMinor ? s.newSalaryMinor - s.oldSalaryMinor : null,
      sharePercent: s.sharePercent ?? RAISE_DEFAULT_SHARE,
      shareMinor,
      source: s.raiseSource ?? "MANUAL",
      fromMonth: s.raiseFromMonth ?? null,
      months: rows,
      newerRaise: newer,
      movedMinor: sum(claims.map((claim) => claim.amountMinor)),
    },
    offers: [],
    prompt:
      shareMinor >= 100
        ? { on: next, title: "Raise matching", body: `A new month: transfer ${rupees(shareMinor)}, your share of the raise, to savings.` }
        : null,
    summary: `${rupees(shareMinor)} a month · ${saved} of ${rows.length} ${rows.length === 1 ? "month" : "months"} saved`,
  };
}

/**
 * Makes the plans a game asks for by itself, in place: for a raise, one
 * plan of the month's share for each of the user's months from the first
 * one on, made as the month begins. A month that already had one - paid,
 * waiting, or skipped by the user - is left as it is. Returns whether
 * anything was added.
 */
export async function ensureAutoPlans(state: GameState, context: GameContext): Promise<boolean> {
  const { game } = state;
  if (game.kind !== "RAISE_MATCH" || game.leftAt) return false;
  const shareMinor = shareOf(game);
  if (shareMinor < 100) return false;
  const { months, bySalary } = await raiseMonths(game, context);
  let added = false;
  for (const month of months) {
    if (game.plans.some((plan) => plan.key === `raise:${month.key}`)) continue;
    game.plans.push({
      _id: new Types.ObjectId(),
      tiles: [],
      totalMinor: shareMinor,
      status: "OPEN",
      transactionId: null,
      key: `raise:${month.key}`,
      label: `Raise share, ${monthLabel(month, bySalary)}`,
      createdAt: context.now,
      closedAt: null,
    } as GamePlan);
    added = true;
  }
  return added;
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

const VIEWS: Record<Exclude<SavingsGameKind, "DAY_365" | "WEEK_52">, (state: GameState, context: GameContext) => Promise<AmountView>> = {
  NO_SPEND: noSpendView,
  ROUND_UP: roundUpView,
  LEFTOVER_SWEEP: sweepView,
  MERCHANT_DETOX: detoxView,
  RAISE_MATCH: raiseView,
};

/** An amount game's own part of its view. */
export function amountGameView(state: GameState, context: GameContext): Promise<AmountView> {
  const view = VIEWS[state.game.kind as keyof typeof VIEWS];
  return view(state, context);
}

/** One of the game's offers by key, worked out again from the ledger. */
export async function offerFor(state: GameState, context: GameContext, key: string): Promise<Offer | undefined> {
  return (await amountGameView(state, context)).offers.find((offer) => offer.key === key);
}
