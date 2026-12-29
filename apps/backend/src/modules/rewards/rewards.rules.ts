/**
 * Rewards: coins, the daily streak, levels and badges. The arithmetic
 * only - no database, and "today" is always handed in, so every rule here
 * can be tested with a fixed calendar.
 *
 * Coins are a thank-you for the small jobs that keep the ledger honest:
 * opening the app, naming a payment, clearing yesterday, putting money
 * into savings. They buy streak freezes and nothing else; they are never
 * money and are never shown as money.
 */

export const REWARD_KINDS = ["CHECKIN", "NAMED", "SORTED", "SAVED", "LOGGED", "FREEZE", "PING"] as const;
export type RewardKind = (typeof REWARD_KINDS)[number];

/** What each job earns. A freeze is bought, so it is not in here. */
export const COINS: Record<Exclude<RewardKind, "FREEZE" | "PING">, number> = {
  /** Opening the app and saying so, once a day. */
  CHECKIN: 10,
  /** Giving a payment that had no category its first one. */
  NAMED: 5,
  /** A day with payments on it and none of them left without a category. */
  SORTED: 30,
  /** A day on which a transfer into savings counted towards a savings game. */
  SAVED: 20,
  /** A kid writing down something they spent. */
  LOGGED: 5,
};

export const FREEZE_COST = 200;
/** Freezes are a cushion, not a way to stop playing: two at most. */
export const MAX_FREEZES = 2;

/** Lifetime coins at which each level starts, and what it is called. */
export const LEVELS: readonly { floor: number; name: string }[] = [
  { floor: 0, name: "Starter" },
  { floor: 50, name: "Counter" },
  { floor: 150, name: "Tracker" },
  { floor: 300, name: "Planner" },
  { floor: 500, name: "Budgeter" },
  { floor: 750, name: "Stasher" },
  { floor: 1000, name: "Saver" },
  { floor: 1500, name: "Pro" },
  { floor: 2500, name: "Expert" },
  { floor: 4000, name: "Master" },
  { floor: 6000, name: "Legend" },
];

export interface Level {
  number: number;
  name: string;
  floor: number;
  /** Lifetime coins at which the next level starts; null at the top. */
  next: number | null;
  toNext: number;
  /** How far through this level, 0 to 1. */
  progress: number;
}

/** The level a lifetime total has reached. Spending coins never lowers it. */
export function levelFor(lifetime: number): Level {
  let index = 0;
  for (let i = 0; i < LEVELS.length; i++) if (lifetime >= LEVELS[i].floor) index = i;
  const { floor, name } = LEVELS[index];
  const next = index + 1 < LEVELS.length ? LEVELS[index + 1].floor : null;
  return {
    number: index + 1,
    name,
    floor,
    next,
    toNext: next === null ? 0 : next - lifetime,
    progress: next === null ? 1 : Math.min(1, Math.max(0, (lifetime - floor) / (next - floor))),
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The day `n` days after a YYYY-MM-DD day (before it, when negative). */
export function shiftDay(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** The Monday of the week a day falls in. */
export function weekStart(day: string): string {
  const weekday = new Date(`${day}T00:00:00.000Z`).getUTCDay(); // 0 Sunday
  return shiftDay(day, -((weekday + 6) % 7));
}

export type DayState = "done" | "frozen" | "missed" | "today" | "ahead";

export interface Streak {
  /** Days in a row, counting today once it is checked in. */
  days: number;
  best: number;
  checkedInToday: boolean;
  /** Freezes in hand. */
  freezes: number;
  /** A streak is running and today has not been checked in yet. */
  atRisk: boolean;
  /** The days a freeze covered. */
  frozen: string[];
}

/**
 * The streak as of `today`, from every day checked in and every day a
 * freeze was bought.
 *
 * Walked forward from the first check-in. A missed day ends the streak
 * unless a freeze is in hand, in which case the freeze is spent and the
 * streak holds (the frozen day itself does not add to it). Today is never
 * a missed day: until midnight it is still there to be checked in.
 */
export function streakOn(checkIns: readonly string[], freezeBuys: readonly string[], today: string): Streak {
  const done = new Set(checkIns.filter((day) => day <= today));
  const bought = new Map<string, number>();
  for (const day of freezeBuys) if (day <= today) bought.set(day, (bought.get(day) ?? 0) + 1);

  const starts = [...done, ...bought.keys()].sort();
  let days = 0;
  let best = 0;
  let freezes = 0;
  const frozen: string[] = [];

  if (starts.length > 0) {
    for (let day = starts[0]; day <= today; day = shiftDay(day, 1)) {
      freezes += bought.get(day) ?? 0;
      if (done.has(day)) {
        days += 1;
        best = Math.max(best, days);
      } else if (day < today && days > 0) {
        if (freezes > 0) {
          freezes -= 1;
          frozen.push(day);
        } else {
          days = 0;
        }
      }
    }
  }

  const checkedInToday = done.has(today);
  return { days, best, checkedInToday, freezes: Math.min(freezes, MAX_FREEZES), atRisk: days > 0 && !checkedInToday, frozen };
}

/** Monday to Sunday of the week `today` is in, and how each day went. */
export function weekStrip(
  checkIns: readonly string[],
  frozen: readonly string[],
  today: string
): { day: string; label: string; state: DayState }[] {
  const done = new Set(checkIns);
  const iced = new Set(frozen);
  const monday = weekStart(today);
  return ["M", "T", "W", "T", "F", "S", "S"].map((label, i) => {
    const day = shiftDay(monday, i);
    const state: DayState = done.has(day)
      ? "done"
      : iced.has(day)
        ? "frozen"
        : day === today
          ? "today"
          : day > today
            ? "ahead"
            : "missed";
    return { day, label, state };
  });
}

export interface Badge {
  id: string;
  name: string;
  how: string;
  earned: boolean;
}

/** Every badge there is, and which of them have been earned. */
export function badgesFor(have: { best: number; named: number; savedDays: number; sortedDays: number }): Badge[] {
  return [
    { id: "week", name: "First week", how: "A 7-day streak", earned: have.best >= 7 },
    { id: "fortnight", name: "Two weeks", how: "A 14-day streak", earned: have.best >= 14 },
    { id: "month", name: "One month", how: "A 30-day streak", earned: have.best >= 30 },
    { id: "sorter", name: "Sorter", how: "Named 25 payments", earned: have.named >= 25 },
    { id: "tidy", name: "Tidy week", how: "Cleared yesterday 7 times", earned: have.sortedDays >= 7 },
    { id: "saver", name: "Saver", how: "Saved on 10 days", earned: have.savedDays >= 10 },
  ];
}

export interface Quest {
  id: "checkin" | "sort" | "save";
  title: string;
  note: string;
  coins: number;
  done: boolean;
}

/** Today's three quests, in the order they are offered. */
export function questsFor(on: {
  checkedInToday: boolean;
  /** Yesterday's payments still without a category, and how many payments there were. */
  unnamedYesterday: number;
  paymentsYesterday: number;
  sortedYesterday: boolean;
  savedToday: boolean;
  hasGame: boolean;
}): Quest[] {
  const left = on.unnamedYesterday;
  return [
    {
      id: "checkin",
      title: "Check in today",
      note: on.checkedInToday ? "Done. See you tomorrow." : "Open the app once. That is it.",
      coins: COINS.CHECKIN,
      done: on.checkedInToday,
    },
    {
      id: "sort",
      title: "Name yesterday's spends",
      note: on.sortedYesterday
        ? "All sorted"
        : on.paymentsYesterday === 0
          ? "Nothing was spent yesterday"
          : `${left} to go`,
      coins: COINS.SORTED,
      done: on.sortedYesterday,
    },
    {
      id: "save",
      title: "Put something into savings",
      note: on.savedToday
        ? "Counted towards your game"
        : on.hasGame
          ? "Any transfer that counts in a savings game"
          : "Join a savings game first",
      coins: COINS.SAVED,
      done: on.savedToday,
    },
  ];
}

/** What an entry in the history is called. */
export function labelFor(kind: RewardKind): string {
  switch (kind) {
    case "CHECKIN":
      return "Checked in";
    case "NAMED":
      return "Named a payment";
    case "SORTED":
      return "Cleared a whole day";
    case "SAVED":
      return "Saved in a game";
    case "LOGGED":
      return "Wrote down a spend";
    case "FREEZE":
      return "Bought a streak freeze";
    case "PING":
      return "A spend ping";
  }
}
