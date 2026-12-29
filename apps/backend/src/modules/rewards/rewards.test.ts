import assert from "node:assert/strict";
import http from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { COINS, FREEZE_COST, badgesFor, levelFor, questsFor, shiftDay, streakOn, weekStart, weekStrip } from "./rewards.rules";

process.env.DATABASE_URL ??= "mongodb://127.0.0.1:27017/spendlog_unused";
process.env.JWT_SECRET ??= "rewards-test-secret";

// ---------------------------------------------------------------------------
// The arithmetic: no database, a fixed "today".
// ---------------------------------------------------------------------------

const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => shiftDay(from, i));

describe("rewards: the calendar", () => {
  it("steps days across months and years, and finds the Monday of a week", () => {
    assert.equal(shiftDay("2026-12-31", 1), "2027-01-01");
    assert.equal(shiftDay("2027-03-01", -1), "2027-02-28");
    assert.equal(weekStart("2026-12-29"), "2026-12-28"); // a Tuesday
    assert.equal(weekStart("2026-12-28"), "2026-12-28"); // a Monday
    assert.equal(weekStart("2027-01-03"), "2026-12-28"); // a Sunday
  });
});

describe("rewards: the streak", () => {
  it("counts days in a row, and today only once it is checked in", () => {
    assert.deepEqual(streakOn([], [], "2026-12-29"), { days: 0, best: 0, checkedInToday: false, freezes: 0, atRisk: false, frozen: [] });
    const twelve = days("2026-12-17", 12); // 17th to 28th
    const waiting = streakOn(twelve, [], "2026-12-29");
    assert.equal(waiting.days, 12);
    assert.equal(waiting.checkedInToday, false);
    assert.equal(waiting.atRisk, true);
    const done = streakOn([...twelve, "2026-12-29"], [], "2026-12-29");
    assert.equal(done.days, 13);
    assert.equal(done.atRisk, false);
  });

  it("ends on a missed day, keeps the best, and starts again from one", () => {
    const streak = streakOn([...days("2026-12-01", 9), "2026-12-12", "2026-12-13"], [], "2026-12-13");
    assert.equal(streak.days, 2);
    assert.equal(streak.best, 9);
  });

  it("a freeze in hand covers one missed day and is spent doing it", () => {
    const checkIns = [...days("2026-12-01", 5), ...days("2026-12-07", 3)]; // the 6th is missed
    const held = streakOn(checkIns, ["2026-12-03"], "2026-12-09");
    assert.equal(held.days, 8);
    assert.deepEqual(held.frozen, ["2026-12-06"]);
    assert.equal(held.freezes, 0);
    // Bought after the gap, it cannot reach back: the streak had already ended.
    const late = streakOn(checkIns, ["2026-12-08"], "2026-12-09");
    assert.equal(late.days, 3);
    assert.equal(late.freezes, 1);
    // Two missed days need two freezes.
    const two = streakOn([...days("2026-12-01", 3), "2026-12-06"], ["2026-12-02", "2026-12-02"], "2026-12-06");
    assert.equal(two.days, 4);
    assert.deepEqual(two.frozen, ["2026-12-04", "2026-12-05"]);
  });

  it("draws the week Monday to Sunday", () => {
    const strip = weekStrip(["2026-12-28", "2026-12-30"], ["2026-12-29"], "2026-12-31");
    assert.deepEqual(
      strip.map((d) => d.state),
      ["done", "frozen", "done", "today", "ahead", "ahead", "ahead"]
    );
    assert.equal(strip[0].day, "2026-12-28");
    assert.equal(weekStrip([], [], "2026-12-30")[0].state, "missed");
  });
});

describe("rewards: levels, badges and quests", () => {
  it("levels come from coins ever earned", () => {
    assert.deepEqual(levelFor(0), { number: 1, name: "Starter", floor: 0, next: 50, toNext: 50, progress: 0 });
    assert.equal(levelFor(1240).number, 7);
    assert.equal(levelFor(1240).name, "Saver");
    assert.equal(levelFor(1240).toNext, 260);
    assert.equal(levelFor(1500).name, "Pro");
    const top = levelFor(99999);
    assert.equal(top.next, null);
    assert.equal(top.progress, 1);
  });

  it("badges are earned by streaks and by jobs done", () => {
    const none = badgesFor({ best: 6, named: 24, savedDays: 9, sortedDays: 6 });
    assert.equal(none.filter((b) => b.earned).length, 0);
    const some = badgesFor({ best: 14, named: 25, savedDays: 10, sortedDays: 7 });
    assert.deepEqual(
      some.filter((b) => b.earned).map((b) => b.id),
      ["week", "fortnight", "sorter", "tidy", "saver"]
    );
  });

  it("the three quests say what is left", () => {
    const quests = questsFor({ checkedInToday: false, unnamedYesterday: 4, paymentsYesterday: 6, sortedYesterday: false, savedToday: false, hasGame: false });
    assert.deepEqual(quests.map((q) => [q.id, q.coins, q.done]), [["checkin", 10, false], ["sort", 30, false], ["save", 20, false]]);
    assert.equal(quests[1].note, "4 to go");
    assert.equal(quests[2].note, "Join a savings game first");
    const quiet = questsFor({ checkedInToday: true, unnamedYesterday: 0, paymentsYesterday: 0, sortedYesterday: false, savedToday: true, hasGame: true });
    assert.equal(quiet[1].note, "Nothing was spent yesterday");
    assert.equal(quiet[1].done, false);
    assert.equal(quiet[2].done, true);
  });
});

// ---------------------------------------------------------------------------
// Against the ledger, through the API.
// ---------------------------------------------------------------------------

let mongod: MongoMemoryServer;
let server: http.Server;
let baseUrl: string;
let signToken: (user: { id: string; email: string }) => string;
let models: typeof import("../../models");
let service: typeof import("./rewards.service");
let istToday: () => string;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri("spendlog_rewards_test"));
  const [{ app }, auth, loaded, time, rewards] = await Promise.all([
    import("../../app"),
    import("../../middleware/auth"),
    import("../../models"),
    import("../../time"),
    import("./rewards.service"),
  ]);
  signToken = auth.signSessionToken;
  models = loaded;
  service = rewards;
  istToday = time.istToday;
  await Promise.all([models.RewardEvent.init(), models.SavingsGameClaim.init()]);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([
    models.RewardEvent.deleteMany({}),
    models.SavingsGame.deleteMany({}),
    models.SavingsGameClaim.deleteMany({}),
    models.Transaction.deleteMany({}),
    models.Category.deleteMany({}),
    models.Account.deleteMany({}),
    models.User.deleteMany({}),
  ]);
});

let userCount = 0;
type Json = Record<string, any>;

async function call(path: string, token: string | null, init: { method?: string; body?: unknown } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : null) as Json };
}

async function setUp() {
  const email = `reward${(userCount += 1)}@example.com`;
  const user = await models.User.create({ email, salaryDay: 1 });
  const token = signToken({ id: user._id.toString(), email });
  const current = await models.Account.create({ userId: user._id, bankName: "HDFC", last4: "1111", accountType: "BANK" });
  const vault = await models.Account.create({ userId: user._id, bankName: "SBI", last4: "2222", accountType: "BANK", isSavings: true });
  const food = await models.Category.create({ userId: user._id, name: "Food", kind: "EXPENSE" });
  return { user, token, current: current.id as string, savings: vault.id as string, food: food.id as string };
}

/** A payment at noon IST on a day, with no category unless one is given. */
async function spend(userId: unknown, accountId: string, day: string, rupees: number, categoryId: string | null = null) {
  return models.Transaction.create({
    userId,
    accountId,
    type: "DEBIT",
    amountMinor: rupees * 100,
    countedAmountMinor: rupees * 100,
    merchant: "Shop",
    categoryId,
    occurredAt: new Date(`${day}T12:00:00.000+05:30`),
    source: "MANUAL",
  });
}

describe("rewards: reading and checking in", () => {
  it("needs a sign-in", async () => {
    assert.equal((await call("/rewards", null)).status, 401);
    assert.equal((await call("/rewards/check-in", null, { method: "POST" })).status, 401);
    assert.equal((await call("/rewards/freeze", null, { method: "POST" })).status, 401);
  });

  it("starts at nothing, with three quests and no league for one person", async () => {
    const { token } = await setUp();
    const { status, body } = await call("/rewards", token);
    assert.equal(status, 200);
    assert.equal(body.coins, 0);
    assert.equal(body.level.number, 1);
    assert.equal(body.streak.days, 0);
    assert.equal(body.streak.week.length, 7);
    assert.deepEqual(body.quests.map((q: Json) => q.id), ["checkin", "sort", "save"]);
    assert.deepEqual(body.league, []);
    assert.equal(body.freezeCost, FREEZE_COST);
    assert.equal(body.badges.filter((b: Json) => b.earned).length, 0);
  });

  it("a check-in earns once a day and starts the streak", async () => {
    const { token } = await setUp();
    const first = await call("/rewards/check-in", token, { method: "POST" });
    assert.equal(first.status, 200);
    assert.equal(first.body.earned, COINS.CHECKIN);
    assert.equal(first.body.rewards.coins, 10);
    assert.equal(first.body.rewards.streak.days, 1);
    assert.equal(first.body.rewards.streak.checkedInToday, true);
    assert.equal(first.body.rewards.quests[0].done, true);
    const again = await call("/rewards/check-in", token, { method: "POST" });
    assert.equal(again.body.earned, 0);
    assert.equal(again.body.rewards.coins, 10);
    assert.equal(again.body.rewards.today.earned, 10);
  });

  it("carries a streak built on earlier days", async () => {
    const { user, token } = await setUp();
    const today = istToday();
    for (const day of days(shiftDay(today, -4), 4)) await service.award(user._id, "CHECKIN", day, 10, day);
    const before = (await call("/rewards", token)).body;
    assert.equal(before.streak.days, 4);
    assert.equal(before.streak.atRisk, true);
    const after = (await call("/rewards/check-in", token, { method: "POST" })).body.rewards;
    assert.equal(after.streak.days, 5);
    assert.equal(after.coins, 50);
  });
});

describe("rewards: coins for keeping the ledger honest", () => {
  it("naming a payment that had no category earns once, however often it is renamed", async () => {
    const { user, token, current, food } = await setUp();
    const payment = await spend(user._id, current, istToday(), 250);
    const named = await call(`/transactions/${payment.id}`, token, { method: "PATCH", body: { categoryId: food } });
    assert.equal(named.status, 200, JSON.stringify(named.body));
    assert.equal((await call("/rewards", token)).body.coins, COINS.NAMED);

    await call(`/transactions/${payment.id}`, token, { method: "PATCH", body: { categoryId: null } });
    await call(`/transactions/${payment.id}`, token, { method: "PATCH", body: { categoryId: food } });
    const rewards = (await call("/rewards", token)).body;
    assert.equal(rewards.coins, COINS.NAMED);
    assert.equal(rewards.recent[0].label, "Named a payment");
  });

  it("a payment that already had a category earns nothing for a change of mind", async () => {
    const { user, token, current, food } = await setUp();
    const other = await models.Category.create({ userId: user._id, name: "Travel", kind: "EXPENSE" });
    const payment = await spend(user._id, current, istToday(), 250, food);
    await call(`/transactions/${payment.id}`, token, { method: "PATCH", body: { categoryId: other.id } });
    assert.equal((await call("/rewards", token)).body.coins, 0);
  });

  it("yesterday with nothing left to name earns the day's bonus, once", async () => {
    const { user, token, current, food } = await setUp();
    const yesterday = shiftDay(istToday(), -1);
    await spend(user._id, current, yesterday, 100, food);
    const open = await spend(user._id, current, yesterday, 200);

    const waiting = (await call("/rewards", token)).body;
    assert.equal(waiting.coins, 0);
    assert.equal(waiting.quests[1].note, "1 to go");

    await call(`/transactions/${open.id}`, token, { method: "PATCH", body: { categoryId: food } });
    const done = (await call("/rewards", token)).body;
    assert.equal(done.coins, COINS.NAMED + COINS.SORTED);
    assert.equal(done.quests[1].done, true);
    assert.equal((await call("/rewards", token)).body.coins, COINS.NAMED + COINS.SORTED);
  });

  it("a quiet yesterday earns nothing", async () => {
    const { token } = await setUp();
    const rewards = (await call("/rewards", token)).body;
    assert.equal(rewards.coins, 0);
    assert.equal(rewards.quests[1].done, false);
  });

  it("a transfer that counts in a savings game earns for that day", async () => {
    const { token, savings } = await setUp();
    const year = Number(istToday().slice(0, 4));
    const game = await call("/savings-games", token, { body: { kind: "DAY_365", year, multiplier: 1 } });
    assert.equal(game.status, 201, JSON.stringify(game.body));
    assert.equal((await call("/rewards", token)).body.quests[2].note, "Any transfer that counts in a savings game");

    const made = await call("/transactions", token, {
      body: { type: "CREDIT", amountMinor: 365_00, isTransfer: true, accountId: savings, occurredAt: new Date().toISOString() },
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const rewards = (await call("/rewards", token)).body;
    assert.equal(rewards.coins, COINS.SAVED);
    assert.equal(rewards.quests[2].done, true);
    assert.equal((await call("/rewards", token)).body.coins, COINS.SAVED);
  });
});

describe("rewards: streak freezes", () => {
  it("costs coins, is refused without them, and stops at two in hand", async () => {
    const { user, token } = await setUp();
    const poor = await call("/rewards/freeze", token, { method: "POST" });
    assert.equal(poor.status, 400);
    assert.match(poor.body.error, /costs 200 coins/);

    await service.award(user._id, "SORTED", "gift-1", 650, istToday());
    const one = await call("/rewards/freeze", token, { method: "POST" });
    assert.equal(one.status, 200, JSON.stringify(one.body));
    assert.equal(one.body.coins, 450);
    assert.equal(one.body.lifetime, 650);
    assert.equal(one.body.streak.freezes, 1);
    assert.equal(one.body.level.number, levelFor(650).number);

    const two = await call("/rewards/freeze", token, { method: "POST" });
    assert.equal(two.body.streak.freezes, 2);
    const three = await call("/rewards/freeze", token, { method: "POST" });
    assert.equal(three.status, 400);
    assert.match(three.body.error, /already hold 2/);
    assert.equal((await call("/rewards", token)).body.coins, 250);
  });
});

describe("rewards: the family league", () => {
  it("ranks the owner and their kids by coins earned this week", async () => {
    const { user, token } = await setUp();
    const kid = await models.User.create({ email: "anu@example.com", name: "Anu", role: "KID", parentId: user._id });
    const today = istToday();
    await service.award(kid._id, "LOGGED", "t1", 5, today);
    await service.award(kid._id, "LOGGED", "t2", 5, today);
    // Coins from before this week do not count towards it.
    await service.award(kid._id, "CHECKIN", "old", 10, shiftDay(weekStart(today), -1));
    await call("/rewards/check-in", token, { method: "POST" });

    const league = (await call("/rewards", token)).body.league;
    assert.deepEqual(league, [
      { name: "You", coins: 10, me: true },
      { name: "Anu", coins: 10, me: false },
    ].sort((a, b) => b.coins - a.coins));
    assert.equal(league.length, 2);
  });

  it("a kid's own view checks them in by opening the app", async () => {
    const { user } = await setUp();
    const kid = await models.User.create({ email: "anu2@example.com", name: "Anu", role: "KID", parentId: user._id });
    const first = await service.kidRewards(kid._id);
    assert.equal(first.coins, COINS.CHECKIN);
    assert.equal(first.streak.days, 1);
    const again = await service.kidRewards(kid._id);
    assert.equal(again.coins, COINS.CHECKIN);
    assert.equal(again.week.earned, COINS.CHECKIN);
  });
});

describe("rewards: the voice notifications speak in", () => {
  it("is plain until one is picked, and a mix changes by the day", async () => {
    const { spokenVoice } = await import("./voice");
    assert.equal(spokenVoice(null, "2026-12-30"), "coach");
    assert.equal(spokenVoice("hinglish", "2026-12-30"), "hinglish");
    const three = new Set(["2026-12-30", "2026-12-31", "2027-01-01"].map((day) => spokenVoice("mix", day)));
    assert.equal(three.size, 3);
    assert.equal(spokenVoice("mix", "2026-12-30"), spokenVoice("mix", "2026-12-30"));
    assert.notEqual(spokenVoice("mix", "2026-12-30", 1), spokenVoice("mix", "2026-12-30", 2));
  });

  it("is saved from the phone and refuses anything else", async () => {
    const { user, token } = await setUp();
    const { voiceFor } = await import("./voice");
    assert.equal(await voiceFor(user._id), "coach");
    const bad = await call("/rewards/voice", token, { method: "POST", body: { voice: "shouty" } });
    assert.equal(bad.status, 400);
    const saved = await call("/rewards/voice", token, { method: "POST", body: { voice: "cheeky" } });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.body, { voice: "cheeky" });
    assert.equal(await voiceFor(user._id), "cheeky");
  });

  it("changes the nudge on a card bill, never the facts", async () => {
    const { statementNotice } = await import("../statements/statements.notify");
    const statement = { status: "PARSED", kind: "CARD", totalDueMinor: 18_420_00, dueDate: new Date("2027-01-01T06:30:00Z"), fileName: null, subject: null, lines: [{ resolution: "MATCHED" }] } as any;
    const plain = statementNotice(statement, "Regalia");
    const cheeky = statementNotice(statement, "Regalia", "cheeky");
    const hinglish = statementNotice(statement, "Regalia", "hinglish");
    assert.equal(plain.title, cheeky.title);
    assert.equal(plain.title, hinglish.title);
    assert.match(plain.title, /Regalia bill: ₹18,420, due 1 Jan/);
    assert.equal(plain.body, "Statement read. 1 payment matched.");
    assert.match(cheeky.body, /^Pay it on time/);
    assert.match(hinglish.body, /^Time pe bhar do/);
    assert.match(cheeky.body, /1 payment matched\.$/);
  });
});

describe("rewards: spend pings", () => {
  it("picks the busiest shop paid today, four or more times, not yet mentioned", async () => {
    const { pingFor, pingNotice } = await import("./pings");
    const weeks = [
      { merchant: "Swiggy", count: 4, totalMinor: 1_920_00, paidToday: true },
      { merchant: "Uber", count: 6, totalMinor: 900_00, paidToday: false },
      { merchant: "Zomato", count: 3, totalMinor: 2_000_00, paidToday: true },
      { merchant: "Chai Point", count: 5, totalMinor: 300_00, paidToday: true },
    ];
    assert.equal(pingFor(weeks, new Set())?.merchant, "Chai Point");
    assert.equal(pingFor(weeks, new Set(["chai point"]))?.merchant, "Swiggy");
    assert.equal(pingFor(weeks, new Set(["chai point", "swiggy"])), null);
    assert.deepEqual(pingNotice(weeks[0], "coach"), { title: "4 payments to Swiggy this week", body: "₹1,920 so far this week." });
    assert.equal(pingNotice(weeks[0], "cheeky").title, "Swiggy, 4 times this week");
    assert.equal(pingNotice(weeks[0], "hinglish").title, "Swiggy iss hafte 4 baar");
  });

  it("marks a shop once a week, never shows among the coins, and can be switched off", async () => {
    const { user, token, current } = await setUp();
    const { pingUser } = await import("./pings");
    const today = istToday();
    for (let i = 0; i < 4; i++) await spend(user._id, current, today, 120);
    // No phone is registered in tests, so nothing is sent; the mark is still made.
    assert.equal(await pingUser(user._id), false);
    assert.equal(await models.RewardEvent.countDocuments({ userId: user._id, kind: "PING" }), 1);
    await pingUser(user._id);
    assert.equal(await models.RewardEvent.countDocuments({ userId: user._id, kind: "PING" }), 1);

    const rewards = (await call("/rewards", token)).body;
    assert.equal(rewards.coins, 0);
    assert.deepEqual(rewards.recent, []);
    assert.equal(rewards.spendPings, true);

    assert.equal((await call("/rewards/pings", token, { method: "POST", body: { enabled: "no" } })).status, 400);
    const off = await call("/rewards/pings", token, { method: "POST", body: { enabled: false } });
    assert.deepEqual(off.body, { spendPings: false });
    assert.equal((await call("/rewards", token)).body.spendPings, false);
  });
});
