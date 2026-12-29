import { Types } from "mongoose";
import { RewardEvent, RewardEventKind, SavingsGame, SavingsGameClaim, Transaction, User } from "../../models";
import { istDayEnd, istDayStart, istToday } from "../../time";
import { gamesOf } from "../games/savingsGames.service";
import {
  COINS,
  FREEZE_COST,
  MAX_FREEZES,
  badgesFor,
  labelFor,
  levelFor,
  questsFor,
  shiftDay,
  streakOn,
  weekStart,
  weekStrip,
} from "./rewards.rules";

/** A refusal with the words to show for it. */
export class RewardError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
  }
}

/**
 * Pays for a job once. Returns whether these coins are new: reporting the
 * same job again (the same day, the same payment) changes nothing.
 */
export async function award(
  userId: Types.ObjectId,
  kind: RewardEventKind,
  ref: string,
  coins: number,
  day: string = istToday(),
  now = new Date()
): Promise<boolean> {
  const result = await RewardEvent.updateOne(
    { userId, kind, ref },
    { $setOnInsert: { userId, kind, ref, coins, day, at: now } },
    { upsert: true }
  );
  return result.upsertedCount > 0;
}

/**
 * A payment that had no category has been given one. Never throws: the
 * coins are a thank-you, and must not be the reason an edit fails.
 */
export async function noteNamed(userId: Types.ObjectId, transactionId: Types.ObjectId): Promise<void> {
  try {
    await award(userId, "NAMED", transactionId.toString(), COINS.NAMED);
  } catch {
    // Nothing to do: the edit itself went through.
  }
}

/** A kid wrote down something they spent. Never throws, for the same reason. */
export async function noteLogged(kidId: Types.ObjectId, transactionId: Types.ObjectId): Promise<void> {
  try {
    await award(kidId, "LOGGED", transactionId.toString(), COINS.LOGGED);
  } catch {
    // Nothing to do.
  }
}

/** How much of a day still needs a category, and how much there was. */
async function dayToSort(userId: Types.ObjectId, day: string) {
  const window = { $gte: istDayStart(day), $lte: istDayEnd(day) };
  const [payments, unnamed] = await Promise.all([
    Transaction.countDocuments({ userId, occurredAt: window, isTransfer: false, countedAmountMinor: { $gt: 0 } }),
    Transaction.countDocuments({
      userId,
      occurredAt: window,
      categoryId: null,
      isTransfer: false,
      countedAmountMinor: { $gt: 0 },
    }),
  ]);
  return { payments, unnamed };
}

/**
 * Pays for what can only be seen by looking: a day left with nothing to
 * name, and days a transfer counted in a savings game. Run before every
 * read, so the coins are there by the time anyone looks.
 */
async function settle(userId: Types.ObjectId, today: string, now: Date) {
  const yesterday = shiftDay(today, -1);
  const hasGame = (await SavingsGame.countDocuments({ userId, leftAt: null })) > 0;
  // A game counts its transfers when it is read, so read them first.
  if (hasGame) await gamesOf(userId, now).catch(() => undefined);

  const [sort, savedDays] = await Promise.all([
    dayToSort(userId, yesterday),
    SavingsGameClaim.distinct("on", { userId, on: { $gte: shiftDay(today, -35), $lte: today } }) as Promise<string[]>,
  ]);

  if (sort.payments > 0 && sort.unnamed === 0) await award(userId, "SORTED", yesterday, COINS.SORTED, today, now);
  for (const day of savedDays) await award(userId, "SAVED", day, COINS.SAVED, day, now);

  return { sort, hasGame };
}

/** Coins earned (never spent) in the week `today` is in, for one person. */
async function earnedThisWeek(userId: Types.ObjectId, today: string): Promise<number> {
  const rows = await RewardEvent.aggregate<{ total: number }>([
    { $match: { userId, day: { $gte: weekStart(today), $lte: today }, coins: { $gt: 0 } } },
    { $group: { _id: null, total: { $sum: "$coins" } } },
  ]);
  return rows[0]?.total ?? 0;
}

/**
 * The family league: the owner and each of their kids' logins, by coins
 * earned this week. One person is not a league, so it is empty then.
 */
async function leagueFor(userId: Types.ObjectId, today: string) {
  const kids = await User.find({ parentId: userId, role: "KID" }).select("name email").lean();
  if (kids.length === 0) return [];
  const rows = await Promise.all([
    earnedThisWeek(userId, today).then((coins) => ({ name: "You", coins, me: true })),
    ...kids.map((kid) =>
      earnedThisWeek(kid._id, today).then((coins) => ({ name: kid.name ?? kid.email ?? "Kid", coins, me: false }))
    ),
  ]);
  return rows.sort((a, b) => b.coins - a.coins);
}

/** Everything the rewards screens show, for one person, as of now. */
export async function rewardsFor(userId: Types.ObjectId, now = new Date(), today: string = istToday()) {
  const { sort, hasGame } = await settle(userId, today, now);
  // Pings are markers, not rewards: they never show among the coins.
  const events = await RewardEvent.find({ userId, kind: { $ne: "PING" } }).sort({ at: -1 }).lean();
  const settings = await User.findById(userId).select("spendPings noteVoice").lean();

  const coins = events.reduce((sum, e) => sum + e.coins, 0);
  const lifetime = events.reduce((sum, e) => sum + Math.max(0, e.coins), 0);
  const of = (kind: RewardEventKind) => events.filter((e) => e.kind === kind);
  const checkIns = of("CHECKIN").map((e) => e.day);
  const streak = streakOn(
    checkIns,
    of("FREEZE").map((e) => e.day),
    today
  );
  const yesterday = shiftDay(today, -1);
  const sortedYesterday = of("SORTED").some((e) => e.ref === yesterday);
  const savedToday = of("SAVED").some((e) => e.ref === today);

  return {
    coins,
    lifetime,
    level: levelFor(lifetime),
    streak: { ...streak, week: weekStrip(checkIns, streak.frozen, today) },
    quests: questsFor({
      checkedInToday: streak.checkedInToday,
      unnamedYesterday: sort.unnamed,
      paymentsYesterday: sort.payments,
      sortedYesterday,
      savedToday,
      hasGame,
    }),
    today: { day: today, earned: events.filter((e) => e.day === today && e.coins > 0).reduce((s, e) => s + e.coins, 0) },
    week: {
      from: weekStart(today),
      earned: events.filter((e) => e.day >= weekStart(today) && e.coins > 0).reduce((s, e) => s + e.coins, 0),
    },
    league: await leagueFor(userId, today),
    badges: badgesFor({
      best: streak.best,
      named: of("NAMED").length,
      savedDays: of("SAVED").length,
      sortedDays: of("SORTED").length,
    }),
    freezeCost: FREEZE_COST,
    maxFreezes: MAX_FREEZES,
    spendPings: settings?.spendPings !== false,
    voice: settings?.noteVoice ?? null,
    recent: events.slice(0, 12).map((e) => ({ kind: e.kind, label: labelFor(e.kind), coins: e.coins, day: e.day })),
  };
}

/** Today's check-in. Asking twice in a day is fine and earns once. */
export async function checkIn(userId: Types.ObjectId, now = new Date(), today: string = istToday()) {
  const fresh = await award(userId, "CHECKIN", today, COINS.CHECKIN, today, now);
  return { earned: fresh ? COINS.CHECKIN : 0, rewards: await rewardsFor(userId, now, today) };
}

/** Buys one streak freeze with coins. */
export async function buyFreeze(userId: Types.ObjectId, now = new Date(), today: string = istToday()) {
  const before = await rewardsFor(userId, now, today);
  if (before.streak.freezes >= MAX_FREEZES) {
    throw new RewardError(400, `You already hold ${MAX_FREEZES} freezes, which is the most there can be.`);
  }
  if (before.coins < FREEZE_COST) {
    throw new RewardError(400, `A freeze costs ${FREEZE_COST} coins. You have ${before.coins}.`);
  }
  await award(userId, "FREEZE", `${today}#${now.getTime()}`, -FREEZE_COST, today, now);
  return rewardsFor(userId, now, today);
}

/**
 * The little a kid's screen shows: their coins, their streak, their level.
 * Opening the app is their check-in, so there is no button to forget.
 */
export async function kidRewards(kidId: Types.ObjectId, now = new Date(), today: string = istToday()) {
  await award(kidId, "CHECKIN", today, COINS.CHECKIN, today, now);
  const events = await RewardEvent.find({ userId: kidId }).lean();
  const lifetime = events.reduce((sum, e) => sum + Math.max(0, e.coins), 0);
  const streak = streakOn(
    events.filter((e) => e.kind === "CHECKIN").map((e) => e.day),
    [],
    today
  );
  return {
    coins: events.reduce((sum, e) => sum + e.coins, 0),
    level: levelFor(lifetime),
    streak: { days: streak.days, best: streak.best },
    week: { earned: events.filter((e) => e.day >= weekStart(today) && e.coins > 0).reduce((s, e) => s + e.coins, 0) },
  };
}
