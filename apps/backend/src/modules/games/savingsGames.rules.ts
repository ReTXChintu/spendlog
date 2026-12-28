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
 * ₹10,850. The suggestions here smooth that out around pay day instead:
 * each salary cycle aims at an even share of what is left, the big tiles
 * go in the first days after salary, and the small ones in the last days
 * before the next.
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

/// The first days of a cycle, right after salary: the big tiles go here.
export const BIG_DAYS = 4;
/// The last days before the next salary: the small ones.
export const SMALL_DAYS = 5;
/// At most this many tiles in one day's suggestion.
export const MAX_SUGGESTED_TILES = 5;
/// How much of a cycle's share is meant to be in by the end of its big
/// days, and by the start of its small ones. The rest trickles in.
export const BIG_SHARE = 0.7;
export const MIDDLE_SHARE = 0.95;

export type CyclePhase = "BIG" | "MIDDLE" | "SMALL";

export interface Cycle {
  /// SALARY when the user's pay day is known; MONTH when it is not, and the
  /// calendar month stands in for it (the app says so).
  basis: "SALARY" | "MONTH";
  /// The pay day used: the user's, or the 1st.
  salaryDay: number;
  /// The cycle running today: the last pay day on or before today, to the
  /// day before the next. `end` is cut at the game's end (31 December).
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

/**
 * How much of a cycle's share should be in by the end of week `index` of
 * `weeks`: BIG_SHARE in the week after salary, the rest spread evenly over
 * the weeks after it. The weekly counterpart of shareBy.
 */
export function weekShareBy(index: number, weeks: number): number {
  if (weeks <= 1) return 1;
  return Math.min(1, BIG_SHARE + ((1 - BIG_SHARE) * index) / (weeks - 1));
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
}

export interface CycleView extends Cycle {
  /// On a weekly game, the week of the cycle today is in.
  week: CycleWeek | null;
  /// This cycle's even share: what was left when it began over the cycles
  /// left then (this one included).
  targetMinor: number;
  /// Paid by transfers that came in during this cycle.
  paidMinor: number;
  /// What of the share is still to go.
  leftMinor: number;
  /// What the cycle still needs today to keep to its curve (shareBy).
  dueMinor: number;
}

export interface Suggestion {
  /// Largest first.
  tiles: number[];
  amountMinor: number;
  /// Nothing is due today (the cycle is ahead of its curve): this is an
  /// extra for a day with money to spare, not part of the plan.
  optional: boolean;
}

export interface SuggestResult {
  cycle: CycleView;
  suggestion: Suggestion | null;
}

/** The tiles of a board of `tiles` not paid and not planned, largest first. */
export function openTiles(tiles: number, paid: Iterable<number>, reserved: Iterable<number> = []): number[] {
  const taken = new Set<number>([...paid, ...reserved]);
  const open: number[] = [];
  for (let n = tiles; n >= 1; n -= 1) if (!taken.has(n)) open.push(n);
  return open;
}

/**
 * How much of a cycle's share should be in by the end of day `dayIndex`
 * (0 on pay day) of a cycle `length` days long: BIG_SHARE across the big
 * days, up to MIDDLE_SHARE across the middle, and the last of it across
 * the small days. A cycle cut too short for all three keeps the order.
 */
export function shareBy(dayIndex: number, length: number): number {
  const big = Math.min(BIG_DAYS, length);
  if (length <= BIG_DAYS) return Math.min(1, (dayIndex + 1) / length);
  if (dayIndex < big) return (BIG_SHARE * (dayIndex + 1)) / big;
  const smallStart = Math.max(big, length - SMALL_DAYS);
  if (dayIndex < smallStart) return BIG_SHARE + ((MIDDLE_SHARE - BIG_SHARE) * (dayIndex - big + 1)) / (smallStart - big);
  const from = smallStart > big ? MIDDLE_SHARE : BIG_SHARE;
  return Math.min(1, from + ((1 - from) * (dayIndex - smallStart + 1)) / (length - smallStart));
}

/**
 * What to pay today, and where the salary cycle stands.
 *
 * - The cycle's share: what is left of the board (plus what this cycle has
 *   already paid) over the cycles left in the game, this one included. A
 *   cycle that falls short leaves the rest to the cycles after it, each a
 *   little bigger, rather than piling it onto December.
 * - What is due today: the share times shareBy (front-loaded: 70% of it
 *   in the first BIG_DAYS days after salary, 95% by the last SMALL_DAYS),
 *   less what the cycle has paid.
 * - In the big days: the largest open tiles, enough of them to reach it
 *   (up to MAX_SUGGESTED_TILES).
 * - After them, with something due: the smallest single tile that covers
 *   it, or a few large ones when none does. Daily amounts after the big
 *   days are small, so the tiles step down on their own.
 * - With nothing due (ahead of the curve): the smallest open tile, as an
 *   optional extra.
 * Followed every day, a cycle pays about its share and no more.
 *
 * On a weekly game (the 52-week ladder) the same, a week at a time: the
 * week starting on pay day is the big one (BIG_SHARE of the cycle's share
 * by its end), the last week of the cycle the small one, and what is due
 * is weekShareBy rather than shareBy - so a week's suggestion stays the
 * same all week until it is paid.
 */
export function suggestFor(input: SuggestInput): SuggestResult {
  const { board, today } = input;
  const unit = board.unitMinor;
  const daily = cycleOn(today, input.salaryDay, board.end);
  const week = input.rhythm === "WEEKLY" ? cycleWeekOn(daily) : null;
  const cycle: Cycle = week
    ? { ...daily, phase: week.index === 0 ? "BIG" : week.index === week.weeks - 1 ? "SMALL" : "MIDDLE" }
    : daily;

  const paidTiles = input.paid.flatMap((entry) => entry.tiles);
  const paidMinor = paidTiles.reduce((sum, n) => sum + n, 0) * unit;
  const remainingMinor = Math.max(0, totalMinor(board) - paidMinor);
  const paidThisCycle =
    input.paid
      .filter((entry) => entry.on >= cycle.start && entry.on <= today)
      .reduce((sum, entry) => sum + entry.tiles.reduce((s, n) => s + n, 0), 0) * unit;

  const targetMinor = Math.ceil((remainingMinor + paidThisCycle) / cycle.cyclesLeft);
  const share = week ? weekShareBy(week.index, week.weeks) : shareBy(cycle.dayIndex, cycle.dayIndex + cycle.daysLeft);
  const dueMinor = Math.max(0, Math.round(targetMinor * share) - paidThisCycle);
  const cycleView: CycleView = {
    ...cycle,
    week,
    targetMinor,
    paidMinor: paidThisCycle,
    leftMinor: Math.max(0, targetMinor - paidThisCycle),
    dueMinor,
  };

  const open = openTiles(board.tiles, paidTiles, input.reserved ?? []);
  if (open.length === 0) return { cycle: cycleView, suggestion: null };

  const due = Math.ceil(dueMinor / unit);
  const largestUpTo = (amount: number) => {
    const tiles: number[] = [];
    let sum = 0;
    for (const n of open) {
      if (tiles.length > 0 && (sum >= amount || tiles.length >= MAX_SUGGESTED_TILES)) break;
      tiles.push(n);
      sum += n;
    }
    return tiles;
  };

  let tiles: number[];
  if (cycle.phase === "BIG" && due > 0) {
    tiles = largestUpTo(due);
  } else if (due > 0) {
    // One tile that covers it, the smallest such, else a few big ones.
    const covering = [...open].reverse().find((n) => n >= due);
    tiles = covering !== undefined ? [covering] : largestUpTo(due);
  } else {
    tiles = [open[open.length - 1]];
  }
  tiles.sort((a, b) => b - a);
  return { cycle: cycleView, suggestion: { tiles, amountMinor: tiles.reduce((s, n) => s + n, 0) * unit, optional: due <= 0 } };
}

/**
 * "Smaller" and "Bigger": the next open tile below (or above) `from`, or
 * null when there is none. `open` is any order.
 */
export function stepTile(open: number[], from: number, direction: "down" | "up"): number | null {
  let best: number | null = null;
  for (const n of open) {
    if (direction === "down" ? n < from && (best === null || n > best) : n > from && (best === null || n < best)) best = n;
  }
  return best;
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
