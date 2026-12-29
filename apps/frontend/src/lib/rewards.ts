import { useSyncExternalStore } from "react";
import { api, ApiError, getToken } from "./api";

/**
 * Rewards: coins, the daily streak, levels, quests and badges, as
 * GET /rewards sends them (apps/backend/src/modules/rewards).
 *
 * Coins are a thank-you for the small jobs that keep the ledger honest:
 * opening the app, naming a payment, clearing yesterday, putting money
 * into savings. They buy streak freezes and nothing else. They are points,
 * never money, and are never shown with a rupee sign.
 *
 * One copy is kept here for the whole app - the pill in the shell, Home,
 * Play, the Rewards page and the sorter all read it - and it is re-read
 * after anything that can earn or spend coins.
 */

export type DayState = "done" | "frozen" | "missed" | "today" | "ahead";

export interface RewardLevel {
  number: number;
  name: string;
  floor: number;
  /** Lifetime coins at which the next level starts; null at the top. */
  next: number | null;
  toNext: number;
  /** How far through this level, 0 to 1. */
  progress: number;
}

export interface RewardStreak {
  days: number;
  best: number;
  checkedInToday: boolean;
  /** Freezes in hand. */
  freezes: number;
  /** A streak is running and today has not been checked in yet. */
  atRisk: boolean;
  frozen: string[];
  /** Monday to Sunday of this week. */
  week: { day: string; label: string; state: DayState }[];
}

export interface RewardQuest {
  id: "checkin" | "sort" | "save";
  title: string;
  note: string;
  coins: number;
  done: boolean;
}

export interface Rewards {
  coins: number;
  lifetime: number;
  level: RewardLevel;
  streak: RewardStreak;
  quests: RewardQuest[];
  today: { day: string; earned: number };
  week: { from: string; earned: number };
  /** Everyone with a login, by coins earned this week. Empty with no kid logins. */
  league: { name: string; coins: number; me: boolean }[];
  badges: { id: string; name: string; how: string; earned: boolean }[];
  freezeCost: number;
  maxFreezes: number;
  recent: { kind: string; label: string; coins: number; day: string }[];
}

interface State {
  /** Null until the server has answered once. */
  value: Rewards | null;
  /** The last read failed, and there is nothing older to show. */
  failed: boolean;
  /** A check-in or a purchase is on its way. */
  busy: boolean;
}

let state: State = { value: null, failed: false, busy: false };
const listeners = new Set<() => void>();

function set(next: Partial<State>) {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** An older server, or a slip in one field, must not take a screen down. */
function tidy(raw: Rewards): Rewards {
  return {
    ...raw,
    coins: raw.coins ?? 0,
    lifetime: raw.lifetime ?? 0,
    level: raw.level ?? { number: 1, name: "Starter", floor: 0, next: null, toNext: 0, progress: 0 },
    streak: {
      days: raw.streak?.days ?? 0,
      best: raw.streak?.best ?? 0,
      checkedInToday: raw.streak?.checkedInToday ?? false,
      freezes: raw.streak?.freezes ?? 0,
      atRisk: raw.streak?.atRisk ?? false,
      frozen: raw.streak?.frozen ?? [],
      week: raw.streak?.week ?? [],
    },
    quests: raw.quests ?? [],
    today: raw.today ?? { day: "", earned: 0 },
    week: raw.week ?? { from: "", earned: 0 },
    league: raw.league ?? [],
    badges: raw.badges ?? [],
    freezeCost: raw.freezeCost || 200,
    maxFreezes: raw.maxFreezes || 2,
    recent: raw.recent ?? [],
  };
}

let reading: Promise<void> | null = null;

/** Reads the rewards again. Calls that overlap share one request. */
export function loadRewards(): Promise<void> {
  if (!getToken()) return Promise.resolve();
  reading ??= api
    .get<Rewards>("/rewards")
    .then((value) => set({ value: tidy(value), failed: false }))
    // What is already on screen stays; only a first read can fail visibly.
    .catch(() => set({ failed: state.value === null }))
    .finally(() => {
      reading = null;
    });
  return reading;
}

/**
 * Checks in for today. Safe to repeat: it earns once a day. Answers with
 * the coins earned (0 when today was already checked in), or null when
 * the server could not be reached.
 */
export async function checkIn(): Promise<number | null> {
  set({ busy: true });
  try {
    const result = await api.post<{ earned: number; rewards: Rewards }>("/rewards/check-in");
    set({ value: tidy(result.rewards), failed: false });
    return result.earned ?? 0;
  } catch {
    return null;
  } finally {
    set({ busy: false });
  }
}

/** Buys a streak freeze. Answers with what went wrong, in words, or null when it was bought. */
export async function buyFreeze(): Promise<string | null> {
  set({ busy: true });
  try {
    set({ value: tidy(await api.post<Rewards>("/rewards/freeze")), failed: false });
    return null;
  } catch (error) {
    return error instanceof ApiError && error.message ? error.message : "Couldn't reach the server. Try again.";
  } finally {
    set({ busy: false });
  }
}

/** The rewards as they stand, re-rendering whoever reads them when they change. */
export function useRewards() {
  const snapshot = useSyncExternalStore(subscribe, () => state);
  return { rewards: snapshot.value, failed: snapshot.failed, busy: snapshot.busy };
}

/** The streak's length right now, for code that is not rendering. */
export function currentStreak(): number {
  return state.value?.streak.days ?? 0;
}

/** The balance right now, for code that is not rendering. */
export function currentCoins(): number | null {
  return state.value?.coins ?? null;
}

/** "1,240", grouped in thousands, with a true minus. Coins are points: no currency sign, ever. */
export function coinsText(coins: number): string {
  return `${coins < 0 ? "−" : ""}${Math.abs(coins).toLocaleString("en-US")}`;
}

/** "5 coins", "1 coin". */
export function coinsWord(coins: number): string {
  return `${coinsText(coins)} ${Math.abs(coins) === 1 ? "coin" : "coins"}`;
}
