/**
 * The tile games (the 365 Challenge, the 52-week ladder), as arithmetic:
 * no database, no clock. Everything here
 * takes "today" as a YYYY-MM-DD string (an IST day, as everywhere else in
 * SpendLog), so the tests can stand on any day of any year.
 *
 * The game: one tile for each day of a calendar year, 1 to 365 (366 in a
 * leap year). Tile n is worth n rupees times the multiplier chosen at the
 * start. Any open tile can be paid on any day, as many a day as wanted;
 * all of them by 31 December is the whole ₹66,795 (at x1, in 2026).
 *
 * Paying tile n on day n makes January about ₹500 and December about
 * ₹10,850. The suggestions here make every month about the same instead
 * (₹5,500 or so): each salary cycle gets its days' share of what is left,
 * starting with a big tile on pay day and stepping down to a small one
 * the day before the next.
 */

/** How many days the year has. */
export function daysInYear(year: number): number {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 366 : 365;
}

/** 1 + 2 + ... + n. */
export function sumTo(n: number): number {
  return (n * (n + 1)) / 2;
}

// ---------------------------------------------------------------------------
// Boards
// ---------------------------------------------------------------------------

/**
 * A tile game's board: tiles 1..tiles, tile n worth n x unitMinor, to be
 * paid between start and end (YYYY-MM-DD, both included). Everything below
 * works on a board, not on the 365 Challenge as such, so a board of 52
 * tiles at ₹100 (a 52-week ladder) uses the same suggestions, pace and
 * splits.
 */
export interface Board {
  tiles: number;
  /// What tile 1 is worth, in paise, the multiplier included.
  unitMinor: number;
  start: string;
  end: string;
}

/// How often a tile game suggests: every day (365), or once a week (52).
export type Rhythm = "DAILY" | "WEEKLY";

/** A kind of tile game: its name, its board for a year and multiplier, and its rhythm. */
export interface TileGameKind {
  tile: true;
  name: string;
  blurb: string;
  rhythm: Rhythm;
  board: (year: number, multiplier: number) => Board;
}

/** A game that asks for amounts rather than tiles. */
export interface AmountGameKind {
  tile: false;
  name: string;
  blurb: string;
}

/**
 * Every savings game there is, in the order the games list shows them.
 * The one place a new kind is added (with SAVINGS_GAME_KINDS in models).
 */
export const GAME_KINDS = {
  DAY_365: {
    tile: true,
    name: "365 Challenge",
    blurb: "A tile for each day of the year, ₹1 to ₹365. Pay any tile, any day, into savings — all of them is ₹66,795 by 31 December.",
    rhythm: "DAILY",
    board: (year: number, multiplier: number): Board => ({
      tiles: daysInYear(year),
      unitMinor: multiplier * 100,
      start: `${year}-01-01`,
      end: `${year}-12-31`,
    }),
  },
  WEEK_52: {
    tile: true,
    name: "52-week ladder",
    blurb: "A tile for each week, ₹100 to ₹5,200. Pay any tile, any week, into savings — all 52 is ₹1,37,800 by 31 December.",
    rhythm: "WEEKLY",
    // 52 tiles whatever the year: a leap year's extra day changes nothing.
    board: (year: number, multiplier: number): Board => ({
      tiles: 52,
      unitMinor: multiplier * 100_00,
      start: `${year}-01-01`,
      end: `${year}-12-31`,
    }),
  },
  NO_SPEND: {
    tile: false,
    name: "No-spend days",
    blurb: "Days you spend nothing beyond fixed costs, on a calendar with streaks and a monthly target. Move what a day usually costs into savings.",
  },
  ROUND_UP: {
    tile: false,
    name: "Round-up jar",
    blurb: "Every payment rounded up to the next ₹10, ₹50 or ₹100. Once a week, move what the jar holds into savings.",
  },
  LEFTOVER_SWEEP: {
    tile: false,
    name: "Leftover sweep",
    blurb: "The day before salary, whatever is left of the month's budget goes into savings in one transfer.",
  },
  MERCHANT_DETOX: {
    tile: false,
    name: "Merchant detox",
    blurb: "30 days with a cap on one shop or category. What you don't spend against your usual is yours to move into savings.",
  },
  RAISE_MATCH: {
    tile: false,
    name: "Raise matching",
    blurb: "Got a raise? Save a share of it every month, before it turns into spending.",
  },
} satisfies Record<string, TileGameKind | AmountGameKind>;

export type GameKind = keyof typeof GAME_KINDS;
export type TileKind = { [K in GameKind]: (typeof GAME_KINDS)[K] extends { tile: true } ? K : never }[GameKind];

export function isTileKind(kind: GameKind): kind is TileKind {
  return GAME_KINDS[kind].tile;
}

/** A tile game's kind: its board and rhythm. */
export const tileKind = (kind: TileKind): TileGameKind => GAME_KINDS[kind];

/** The whole board's saving, in paise. */
export function totalMinor(board: Board): number {
  return sumTo(board.tiles) * board.unitMinor;
}

// ---------------------------------------------------------------------------
// Days
// ---------------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;

/** Days since 1970-01-01 for a YYYY-MM-DD. Plain calendar arithmetic, no zone. */
export function dayNumber(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

export function dayKey(dayNum: number): string {
  return new Date(dayNum * DAY_MS).toISOString().slice(0, 10);
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}


// ---------------------------------------------------------------------------
// Salary cycles
// ---------------------------------------------------------------------------

/// The first days of a cycle, right after salary: the bigger tiles.
export const BIG_DAYS = 4;
/// The last days before the next salary: the small ones.
export const SMALL_DAYS = 5;
/// At most this many tiles in one day's suggestion.
export const MAX_SUGGESTED_TILES = 5;
export type CyclePhase = "BIG" | "MIDDLE" | "SMALL";

export interface Cycle {
  /// SALARY when the user's pay day is known; MONTH when it is not, and the
  /// calendar month stands in for it (the app says so).
  basis: "SALARY" | "MONTH";
  /// The pay day used: the user's, or the 1st.
  salaryDay: number;
  /// The cycle running today: the last pay day on or before today, to the
  /// day before the next. `end` is cut at the game's end (31 December),
  /// and in a CycleView `start` at the day the user started.
  start: string;
  end: string;
  /// Today's place in it: 0 on pay day.
  dayIndex: number;
  /// Days left in it, today included: 1 on its last day.
  daysLeft: number;
  /// Cycles left before the game ends, the one running today included.
  cyclesLeft: number;
  phase: CyclePhase;
}

/** The pay day in a month: the salary day, or the month's last day when it has fewer. */
function payDayIn(year: number, month: number, salaryDay: number): string {
  const day = Math.min(salaryDay, daysInMonth(year, month));
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** The month after (year, month), and the one before. */
const nextMonth = (year: number, month: number) => (month === 12 ? [year + 1, 1] : [year, month + 1]);
const prevMonth = (year: number, month: number) => (month === 1 ? [year - 1, 12] : [year, month - 1]);

/**
 * The salary cycle `today` falls in, for a game ending on `end`. Without a
 * salary day the calendar month is the cycle.
 */
export function cycleOn(today: string, salaryDay: number | null | undefined, end: string): Cycle {
  const basis = salaryDay ? "SALARY" : "MONTH";
  const pay = salaryDay ?? 1;
  let [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  let start = payDayIn(y, m, pay);
  if (start > today) {
    [y, m] = prevMonth(y, m);
    start = payDayIn(y, m, pay);
  }
  const [ny, nm] = nextMonth(y, m);
  const realEnd = dayKey(dayNumber(payDayIn(ny, nm, pay)) - 1);
  const cycleEnd = realEnd < end ? realEnd : end;

  // The pay days still to come before the game ends, each the start of a cycle.
  let cyclesLeft = 1;
  for (let [py, pm] = [ny, nm]; payDayIn(py, pm, pay) <= end; [py, pm] = nextMonth(py, pm)) cyclesLeft += 1;

  const dayIndex = dayNumber(today) - dayNumber(start);
  const daysLeft = dayNumber(cycleEnd) - dayNumber(today) + 1;
  // Big first: a cycle cut short by the year's end still opens with pay.
  const phase: CyclePhase = dayIndex < BIG_DAYS ? "BIG" : daysLeft <= SMALL_DAYS ? "SMALL" : "MIDDLE";
  return { basis, salaryDay: pay, start, end: cycleEnd, dayIndex, daysLeft, cyclesLeft, phase };
}

/** A week of a salary cycle, for a game with a weekly rhythm. */
export interface CycleWeek {
  /// 0 for the week that starts on pay day.
  index: number;
  /// How many weeks the cycle has: whole weeks from pay day, the last one
  /// taking the odd days (a 31-day cycle is three weeks of 7 and one of 10).
  weeks: number;
  start: string;
  end: string;
  /// Today is the week's first day: when a weekly reminder goes.
  startsToday: boolean;
}

/**
 * The weekly variant of cycleOn: the salary cycle today falls in, cut into
 * weeks counted from pay day. A cycle of under a week (one cut short by the
 * year's end) is one week.
 */
export function cycleWeekOn(cycle: Pick<Cycle, "start" | "end" | "dayIndex" | "daysLeft">): CycleWeek {
  const length = cycle.dayIndex + cycle.daysLeft;
  const weeks = Math.max(1, Math.floor(length / 7));
  const index = Math.min(weeks - 1, Math.floor(cycle.dayIndex / 7));
  const startNum = dayNumber(cycle.start) + index * 7;
  const end = index === weeks - 1 ? cycle.end : dayKey(startNum + 6);
  return { index, weeks, start: dayKey(startNum), end, startsToday: cycle.dayIndex === index * 7 };
}

// ---------------------------------------------------------------------------
// Today's suggestion
// ---------------------------------------------------------------------------

/** Tiles paid, and the day the money for them came in. */
export interface PaidTiles {
  tiles: number[];
  /// YYYY-MM-DD, IST.
  on: string;
}

export interface SuggestInput {
  board: Board;
  today: string;
  salaryDay?: number | null;
  paid: PaidTiles[];
  /// Tiles in an open plan: spoken for, so not suggested again.
  reserved?: number[];
  /// DAILY (the default) or WEEKLY.
  rhythm?: Rhythm;
  /// The day the user started: the year is shared out from here. The
  /// board's first day when left out.
  startedOn?: string;
}

export interface CycleView extends Cycle {
  /// On a weekly game, the week of the cycle today is in.
  week: CycleWeek | null;
  /// This cycle's even share, by its days: see suggestFor.
  targetMinor: number;
  /// Paid by transfers that came in during this cycle.
  paidMinor: number;
  /// What of the share is still to go.
  leftMinor: number;
  /// What today (this week, on a weekly game) still asks for.
  dueMinor: number;
}

export interface Suggestion {
  /// Largest first.
  tiles: number[];
  amountMinor: number;
  /// Nothing more is due today: this is an extra for a day with money to
  /// spare, not part of the plan.
  optional: boolean;
}

/** One month of the game, pay day to pay day, and what it asks for. */
export interface PayMonth {
  start: string;
  end: string;
  state: "PAST" | "NOW" | "NEXT";
  /// What it is meant to come to. Null once it is over: paidMinor says.
  targetMinor: number | null;
  paidMinor: number;
}

export interface SuggestResult {
  cycle: CycleView;
  suggestion: Suggestion | null;
  months: PayMonth[];
}

/** The tiles of a board of `tiles` not paid and not planned, largest first. */
export function openTiles(tiles: number, paid: Iterable<number>, reserved: Iterable<number> = []): number[] {
  const taken = new Set<number>([...paid, ...reserved]);
  const open: number[] = [];
  for (let n = tiles; n >= 1; n -= 1) if (!taken.has(n)) open.push(n);
  return open;
}

const daysBetween = (start: string, end: string) => dayNumber(end) - dayNumber(start) + 1;
const weeksIn = (days: number) => Math.max(1, Math.floor(days / 7));
const later = (a: string, b: string) => (a > b ? a : b);

/** The pay cycles from `from` to the game's end, the first and last cut to fit. */
export function cyclesBetween(from: string, end: string, salaryDay?: number | null): { start: string; end: string }[] {
  const cycles: { start: string; end: string }[] = [];
  for (let start = from; start <= end; ) {
    const cycle = cycleOn(start, salaryDay, end);
    cycles.push({ start, end: cycle.end });
    start = dayKey(dayNumber(cycle.end) + 1);
  }
  return cycles;
}

/**
 * What one day asks for when `left` is to be paid over `periods` days, each
 * a little less than the one before and the last close to nothing: twice
 * the average on the first day.
 */
export function stepDown(left: number, periods: number): number {
  return periods <= 1 ? left : (2 * left) / (periods + 1);
}

/** `count` open tiles that together come as close to `amount` tiles' worth as they can. */
export function tilesNear(open: number[], amount: number, count: number): number[] {
  const picked: number[] = [];
  let rest = amount;
  for (let left = Math.min(count, open.length); left > 0; left -= 1) {
    let best = -1;
    for (const n of open) {
      if (picked.includes(n)) continue;
      const gap = Math.abs(n - rest / left);
      // As close either way: the smaller one.
      if (best < 0 || gap < Math.abs(best - rest / left) || (gap === Math.abs(best - rest / left) && n < best)) best = n;
    }
    picked.push(best);
    rest -= best;
  }
  return picked.sort((a, b) => b - a);
}

/**
 * What to pay today, and where the salary cycle stands.
 *
 * - Every month asks for about the same. What is left of the board (plus
 *   what this cycle has already paid) is shared over the days left, and a
 *   cycle's share is its days' worth: ₹5,500 or so for a full one of the
 *   365 Challenge, half of that for half of one. A cycle that falls short
 *   leaves the rest to all the cycles after it, each a little bigger.
 * - Within a cycle the amounts step down evenly (stepDown): the biggest on
 *   pay day, next to nothing the day before the next. That takes one tile
 *   from every part of the board each month, so the big ones are not gone
 *   by March, with a hundred small ones left for December.
 * - Today is asked for the open tile closest to its amount: one tile, or
 *   more only when there are more open tiles than days left, or no single
 *   tile is big enough (up to MAX_SUGGESTED_TILES).
 * - Skip a day, or pay less or more, and the days after it make up for it
 *   by themselves: everything is worked out again from what is paid.
 * - With today's in, or planned: tomorrow's, as an optional extra.
 *
 * On a weekly game (the 52-week ladder) the same, a week at a time, so a
 * week's suggestion stays the same all week until it is paid.
 */
export function suggestFor(input: SuggestInput): SuggestResult {
  const { board, today } = input;
  const unit = board.unitMinor;
  const real = cycleOn(today, input.salaryDay, board.end);
  const week = input.rhythm === "WEEKLY" ? cycleWeekOn(real) : null;
  // The year is shared out from the day the user started.
  const from = later(board.start, input.startedOn ?? board.start);
  const start = from > today ? today : later(real.start, from);
  const cycle: Cycle = {
    ...real,
    start,
    phase: week ? (week.index === 0 ? "BIG" : week.index === week.weeks - 1 ? "SMALL" : "MIDDLE") : real.phase,
  };

  const worth = (entries: PaidTiles[]) => entries.reduce((sum, entry) => sum + entry.tiles.reduce((s, n) => s + n, 0), 0) * unit;
  const paidTiles = input.paid.flatMap((entry) => entry.tiles);
  const remainingMinor = Math.max(0, totalMinor(board) - worth(input.paid));
  const thisCycle = input.paid.filter((entry) => entry.on >= real.start && entry.on <= today);
  const paidThisCycle = worth(thisCycle);

  const targetMinor = Math.ceil(((remainingMinor + paidThisCycle) * daysBetween(start, cycle.end)) / daysBetween(start, board.end));
  const leftMinor = Math.max(0, targetMinor - paidThisCycle);

  // Today, or this week: what it asked for when it began, less what it has paid.
  const periodStart = week ? week.start : today;
  const periodsLeft = week ? week.weeks - week.index : cycle.daysLeft;
  const paidNow = worth(thisCycle.filter((entry) => entry.on >= periodStart));
  const asked = stepDown(Math.max(0, targetMinor - (paidThisCycle - paidNow)), periodsLeft);
  // Tiles in an open plan are on their way.
  const plannedMinor = (input.reserved ?? []).reduce((sum, n) => sum + n, 0) * unit;
  let dueMinor = Math.max(0, Math.round(asked - paidNow - plannedMinor));
  // Close enough: a few rupees short of today's is not worth another transfer.
  if (paidNow + plannedMinor > 0 && periodsLeft > 1 && dueMinor < asked / 4) dueMinor = 0;

  const cycleView: CycleView = { ...cycle, week, targetMinor, paidMinor: paidThisCycle, leftMinor, dueMinor };

  const cycles = cyclesBetween(from > today ? today : from, board.end, input.salaryDay);
  const ahead = cycles.filter((c) => c.start > cycle.end);
  const daysAhead = ahead.reduce((sum, c) => sum + daysBetween(c.start, c.end), 0);
  const leftAhead = Math.max(0, remainingMinor - leftMinor);
  const months: PayMonth[] = cycles.map((c, index) => {
    // Money from before the user started, counted since, belongs to the first one.
    const paidMinor = worth(input.paid.filter((entry) => (index === 0 || entry.on >= c.start) && entry.on <= c.end));
    if (c.end < today) return { ...c, state: "PAST", targetMinor: null, paidMinor };
    if (c.start <= cycle.end) return { ...c, state: "NOW", targetMinor, paidMinor };
    return { ...c, state: "NEXT", targetMinor: Math.round((leftAhead * daysBetween(c.start, c.end)) / daysAhead), paidMinor };
  });

  const open = openTiles(board.tiles, paidTiles, input.reserved ?? []);
  if (open.length === 0) return { cycle: cycleView, suggestion: null, months };

  const periodsToEnd = periodsLeft + ahead.reduce((sum, c) => sum + (week ? weeksIn(daysBetween(c.start, c.end)) : daysBetween(c.start, c.end)), 0);
  // In the last weeks a day without a tile can leave one open for good.
  const lastCall = ahead.length <= 1 && paidNow + plannedMinor === 0 && open.length >= periodsToEnd;
  const optional = dueMinor <= 0 && !lastCall;

  let tiles: number[];
  if (!optional) {
    const due = dueMinor / unit;
    // More tiles than days left: two or more at a time until there aren't.
    // A few days missed early in the year can wait (one in twelve of what is left).
    const toFill = Math.ceil((open.length - Math.floor(periodsToEnd / 12)) / periodsToEnd);
    // No single tile is near big enough: a few.
    const toReach = Math.ceil(due / open[0] - 0.25);
    const count = Math.min(Math.max(1, toFill, toReach), MAX_SUGGESTED_TILES);
    tiles = tilesNear(open, due, count);
    // The very biggest tiles are above what any pay day asks for. Once there
    // are as many of them as pay days left, each of those opens with one.
    const opening = periodStart <= cycle.start && paidNow === 0;
    if (opening && open.indexOf(tiles[0]) > ahead.length) tiles = count === 1 ? [open[0]] : [open[0], ...tilesNear(open.slice(1), due - open[0], count - 1)];
  } else {
    // Tomorrow's (next week's): the next one of this cycle, or the first of the one after.
    const next = months.find((m) => m.state === "NEXT");
    const nextMinor =
      periodsLeft > 1 || !next
        ? stepDown(Math.max(0, leftMinor - plannedMinor), periodsLeft - 1)
        : stepDown(next.targetMinor!, week ? weeksIn(daysBetween(next.start, next.end)) : daysBetween(next.start, next.end));
    tiles = tilesNear(open, nextMinor / unit, 1);
  }
  return { cycle: cycleView, suggestion: { tiles, amountMinor: tiles.reduce((s, n) => s + n, 0) * unit, optional }, months };
}

// ---------------------------------------------------------------------------
// Pace
// ---------------------------------------------------------------------------

export interface Pace {
  /// Days of the game gone, today included: 0 before it starts, all of
  /// them (365 or 366) after it ends.
  daysGone: number;
  days: number;
  /// An even pace: the same share of the total each day, so by today
  /// total x daysGone / days, to the rupee. Not tile n on day n, which
  /// would call anyone ahead in January who paid ₹500.
  evenMinor: number;
  /// Saved minus the even pace: positive is ahead, negative behind.
  aheadMinor: number;
}

export function paceOn(board: Board, savedMinor: number, today: string): Pace {
  const days = dayNumber(board.end) - dayNumber(board.start) + 1;
  const daysGone = Math.max(0, Math.min(days, dayNumber(today) - dayNumber(board.start) + 1));
  const evenMinor = Math.round((totalMinor(board) * daysGone) / days / 100) * 100;
  return { daysGone, days, evenMinor, aheadMinor: savedMinor - evenMinor };
}

// ---------------------------------------------------------------------------
// Splitting a transfer into tiles
// ---------------------------------------------------------------------------

export type SplitProblem = "NOT_MULTIPLE" | "NO_SPLIT";

export interface Split {
  tiles: number[] | null;
  problem: SplitProblem | null;
}

/// Work allowed for one search, so an awkward amount cannot stall a read.
const SEARCH_STEPS = 200_000;

class SearchBudget {
  steps = 0;
}

/**
 * Exactly `count` of `desc` (distinct, largest first) adding up to
 * `target`, or null. A depth-first search that only ever tries a tile when
 * the rest could still add up: the largest and smallest sums of the tiles
 * still allowed bound it, which is what keeps it close to linear on a
 * board that is mostly still open.
 */
function exactly(desc: number[], count: number, target: number, budget: SearchBudget): number[] | null {
  const n = desc.length;
  const prefix = [0];
  for (const value of desc) prefix.push(prefix[prefix.length - 1] + value);
  const picked: number[] = [];

  const search = (start: number, left: number, rest: number): boolean => {
    if (left === 0) return rest === 0;
    for (let i = start; i <= n - left; i += 1) {
      if ((budget.steps += 1) > SEARCH_STEPS) return false;
      const tile = desc[i];
      if (tile > rest) continue;
      // The most this tile and the next largest could make: past here every
      // tile is smaller, so nothing further along can reach it either.
      if (tile + prefix[i + left] - prefix[i + 1] < rest) return false;
      // The least: this tile and the smallest at the far end.
      if (tile + prefix[n] - prefix[n - (left - 1)] > rest) continue;
      picked.push(tile);
      if (search(i + 1, left - 1, rest - tile)) return true;
      picked.pop();
    }
    return false;
  };

  return search(0, count, target) ? [...picked] : null;
}

/**
 * The fewest open tiles that add up to `amountMinor` exactly, tile n being
 * worth n x `unit`, preferring a split that includes one of `prefer`
 * (today's suggestion) among those of that size. A problem instead when
 * the amount is not a whole number of units, or no set of open tiles makes
 * it.
 */
export function splitInto(amountMinor: number, unit: number, open: number[], prefer: number[] = []): Split {
  if (amountMinor <= 0 || amountMinor % unit !== 0) return { tiles: null, problem: "NOT_MULTIPLE" };
  const target = amountMinor / unit;
  const desc = [...new Set(open)].sort((a, b) => b - a);
  const total = desc.reduce((sum, n) => sum + n, 0);
  if (target > total) return { tiles: null, problem: "NO_SPLIT" };

  const budget = new SearchBudget();
  let largest = 0;
  let smallest = 0;
  for (let count = 1; count <= desc.length; count += 1) {
    largest += desc[count - 1];
    smallest += desc[desc.length - count];
    if (largest < target) continue;
    // More tiles only ever make the smallest possible sum bigger.
    if (smallest > target) break;
    for (const tile of prefer) {
      if (!desc.includes(tile) || tile > target) continue;
      const rest = count === 1 ? (tile === target ? [] : null) : exactly(desc.filter((n) => n !== tile), count - 1, target - tile, budget);
      if (rest) return { tiles: [tile, ...rest].sort((a, b) => b - a), problem: null };
    }
    const found = exactly(desc, count, target, budget);
    if (found) return { tiles: found, problem: null };
    if (budget.steps > SEARCH_STEPS) break;
  }
  return { tiles: null, problem: "NO_SPLIT" };
}
