import assert from "node:assert/strict";
import http from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose, { Types } from "mongoose";

process.env.DATABASE_URL ??= "mongodb://127.0.0.1:27017/spendlog_unused";
process.env.JWT_SECRET ??= "games-amount-test-secret";

/**
 * The games that ask for amounts, the 52-week ladder, and what every game
 * shares (enrolment, leaving, the one claims collection), against a real
 * ledger: through the API where "today" can be the real day, and through
 * withGame with a fixed "now" where the day matters (a sweep day).
 */

let mongod: MongoMemoryServer;
let server: http.Server;
let baseUrl: string;
let signToken: (user: { id: string; email: string }) => string;
let models: typeof import("../../models");
let service: typeof import("./savingsGames.service");
let amount: typeof import("./savingsGames.amount");
let istToday: () => string;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri("spendlog_games_amount_test"));
  const [{ app }, auth, loaded, time, svc, amt] = await Promise.all([
    import("../../app"),
    import("../../middleware/auth"),
    import("../../models"),
    import("../../time"),
    import("./savingsGames.service"),
    import("./savingsGames.amount"),
  ]);
  signToken = auth.signSessionToken;
  models = loaded;
  service = svc;
  amount = amt;
  istToday = time.istToday;
  await models.SavingsGameClaim.init();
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
    models.SavingsGame.deleteMany({}),
    models.SavingsGameClaim.deleteMany({}),
    models.Transaction.deleteMany({}),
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

/** A user (calendar months unless a salary day is given) with a savings account and an everyday one. */
async function setUp(fields: Record<string, unknown> = {}) {
  const email = `amount${(userCount += 1)}@example.com`;
  const user = await models.User.create({ email, salaryDay: null, ...fields });
  const token = signToken({ id: user._id.toString(), email });
  const current = await models.Account.create({ userId: user._id, bankName: "HDFC", last4: "1111", accountType: "BANK" });
  const vault = await models.Account.create({ userId: user._id, bankName: "SBI", last4: "2222", accountType: "BANK", isSavings: true });
  return { user, userId: user._id as Types.ObjectId, token, current: current._id as Types.ObjectId, savings: vault._id as Types.ObjectId };
}

/** An IST day at an hour, as an instant. */
const at = (day: string, hour = 12) => new Date(`${day}T${String(hour).padStart(2, "0")}:00:00+05:30`);
const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
/** The YYYY-MM `back` calendar months before the one `day` is in. */
const monthBack = (day: string, back: number) => {
  const [y, m] = day.split("-").map(Number);
  const index = y * 12 + (m - 1) - back;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
};

async function spend(userId: Types.ObjectId, accountId: Types.ObjectId, when: Date, rupees: number, extra: Record<string, unknown> = {}) {
  return models.Transaction.create({ userId, accountId, type: "DEBIT", amountMinor: Math.round(rupees * 100), occurredAt: when, source: "MANUAL", ...extra });
}

/** Money into savings from the user's own account. */
async function transferIn(userId: Types.ObjectId, savings: Types.ObjectId, when: Date, rupees: number) {
  const row = await models.Transaction.create({
    userId,
    accountId: savings,
    type: "CREDIT",
    isTransfer: true,
    amountMinor: Math.round(rupees * 100),
    occurredAt: when,
    source: "MANUAL",
  });
  return row._id.toString();
}

async function salary(userId: Types.ObjectId, accountId: Types.ObjectId, day: string, rupees: number) {
  return models.Transaction.create({ userId, accountId, type: "CREDIT", isSalary: true, amountMinor: rupees * 100, occurredAt: at(day), source: "MANUAL", merchant: "ACME PAYROLL" });
}

const read = async (token: string, id: string) => (await call(`/savings-games/${id}`, token)).body;
const start = (token: string, body: Json) => call("/savings-games", token, { body });

/** An amount game made directly, started on a chosen day. */
async function makeGame(userId: Types.ObjectId, accountId: Types.ObjectId, kind: string, startedOn: string, extra: Json = {}) {
  return models.SavingsGame.create({ userId, kind, year: Number(startedOn.slice(0, 4)), multiplier: 1, accountId, startedOn, ...extra });
}

/** Takes one of an amount game's offers as a plan, at `now`. */
function takeOffer(key: string) {
  return async (state: any, _transfers: unknown, context: any) => {
    const offer = await amount.offerFor(state, context, key);
    assert.ok(offer, `no offer ${key}`);
    service.addAmountPlan(state.game, { key: offer.key, label: offer.label, totalMinor: offer.amountMinor }, context.now);
  };
}

// ---------------------------------------------------------------------------

describe("Savings games: sign-in", () => {
  it("every new route needs a sign-in", async () => {
    const id = "0123456789abcdef01234567";
    assert.equal((await call("/savings-games/raise-check", null)).status, 401);
    assert.equal((await call("/savings-games/detox-baseline?merchant=Swiggy", null)).status, 401);
    assert.equal((await call("/savings-games", null, { body: { kind: "NO_SPEND" } })).status, 401);
    assert.equal((await call(`/savings-games/${id}/detoxes`, null, { body: { target: "MERCHANT", merchant: "x" } })).status, 401);
    assert.equal((await call(`/savings-games/${id}/detoxes/${id}`, null, { method: "DELETE" })).status, 401);
    assert.equal((await call(`/savings-games/${id}/plans`, null, { body: { key: "roundup:x:0" } })).status, 401);
    assert.equal((await call(`/savings-games/${id}/claims`, null, { body: { transactionId: id } })).status, 401);
  });
});

describe("Savings games: enrolment", () => {
  it("lists every game, runs only the ones started, one of each amount game", async () => {
    const { token } = await setUp();
    const list = (await call("/savings-games", token)).body;
    assert.equal(list.kinds.length, 7);
    assert.deepEqual(list.games, []);

    const game = await start(token, { kind: "NO_SPEND", monthlyTarget: 10 });
    assert.equal(game.status, 201, JSON.stringify(game.body));
    assert.equal(game.body.status, "RUNNING");
    assert.equal(game.body.isTile, false);
    assert.equal(game.body.details.target, 10);
    assert.equal(game.body.startedOn, istToday());
    assert.match(game.body.summary, /of 10 no-spend days/);
    // Once, whatever the year.
    assert.equal((await start(token, { kind: "NO_SPEND" })).status, 409);
    const games = (await call("/savings-games", token)).body.games;
    assert.deepEqual(games.map((g: Json) => g.kind), ["NO_SPEND"]);
    // A user's game is theirs alone.
    const other = await setUp();
    assert.equal((await call(`/savings-games/${game.body.id}`, other.token)).status, 404);
  });

  it("leaving stops an amount game and keeps its history; rejoining picks it up", async () => {
    const { userId, token, savings } = await setUp();
    const game = (await start(token, { kind: "ROUND_UP", roundToMinor: 50_00 })).body;
    assert.equal(game.details.stepMinor, 50_00);
    await spend(userId, (await models.Account.findOne({ bankName: "HDFC" }))!._id, new Date(), 123);
    const jar = await read(token, game.id);
    assert.equal(jar.details.inJarMinor, 27_00);
    const planned = await call(`/savings-games/${game.id}/plans`, token, { body: { key: jar.offers[0].key } });
    assert.equal(planned.status, 201, JSON.stringify(planned.body));
    const accepted = await transferIn(userId, savings, new Date(), 27);
    assert.equal((await read(token, game.id)).savedMinor, 27_00);

    const left = await call(`/savings-games/${game.id}/leave`, token, { body: {} });
    assert.equal(left.status, 200);
    assert.equal(left.body.status, "LEFT");
    assert.equal(left.body.details, null);
    assert.deepEqual(left.body.offers, []);
    assert.equal(left.body.savedMinor, 27_00);
    assert.deepEqual(left.body.claims.map((c: Json) => c.transactionId), [accepted]);
    // Nothing changes while it is left.
    assert.equal((await call(`/savings-games/${game.id}/plans`, token, { body: { key: "roundup:x:0" } })).status, 409);
    assert.equal((await call(`/savings-games/${game.id}`, token, { method: "PATCH", body: { roundToMinor: 10_00 } })).status, 409);

    const back = await call(`/savings-games/${game.id}/rejoin`, token, { body: {} });
    assert.equal(back.body.status, "RUNNING");
    assert.equal(back.body.details.movedMinor, 27_00);
    // Leaving with release frees the transfer.
    const released = await call(`/savings-games/${game.id}/leave`, token, { body: { release: true } });
    assert.equal(released.body.savedMinor, 0);
    assert.equal(await models.SavingsGameClaim.countDocuments({}), 0);
  });
});

describe("Savings games: matching amounts through the shared claims", () => {
  it("a plan anywhere beats an exact tile, and a transfer counts for one game only", async () => {
    const { userId, token, savings, current } = await setUp();
    const year = Number(istToday().slice(0, 4));
    const tiles = (await start(token, { kind: "DAY_365", year, multiplier: 1 })).body;
    const jarGame = (await start(token, { kind: "ROUND_UP", roundToMinor: 10_00 })).body;
    // ₹123 and ₹1,234 round up by ₹7 and ₹6; rent, a subscription and a payment someone else made do not.
    await spend(userId, current, new Date(), 123);
    await spend(userId, current, new Date(), 1_234);
    await spend(userId, current, new Date(), 15_005, { commitmentId: new Types.ObjectId() });
    await spend(userId, current, new Date(), 99, { offLedger: true });
    const jar = await read(token, jarGame.id);
    assert.equal(jar.details.totalMinor, 13_00);
    assert.equal(jar.details.roundedCount, 2);
    assert.deepEqual(jar.offers.map((o: Json) => o.amountMinor), [13_00]);
    const planned = await call(`/savings-games/${jarGame.id}/plans`, token, { body: { key: jar.offers[0].key } });
    assert.equal(planned.status, 201);
    assert.deepEqual(planned.body.plans.map((p: Json) => [p.totalMinor, p.key, p.tiles]), [[13_00, jar.offers[0].key, []]]);
    assert.deepEqual(planned.body.offers, []);
    // The amount is the server's: an offer that isn't there is refused.
    assert.equal((await call(`/savings-games/${jarGame.id}/plans`, token, { body: { key: "roundup:1999-01-01:0" } })).status, 409);

    const thirteen = await transferIn(userId, savings, new Date(), 13);
    // The 365 Challenge is read first: ₹13 is tile 13, but the jar's plan holds it.
    const first = await read(token, tiles.id);
    assert.deepEqual(first.paid, []);
    assert.deepEqual(first.unmatched.map((u: Json) => u.transactionId), [thirteen]);
    const paidJar = await read(token, jarGame.id);
    assert.deepEqual(paidJar.claims.map((c: Json) => [c.transactionId, c.how, c.planKey]), [[thirteen, "PLAN", jar.offers[0].key]]);
    assert.equal(paidJar.details.movedMinor, 13_00);
    assert.equal(paidJar.details.inJarMinor, 0);
    // Gone from the other game, which cannot count it either.
    assert.deepEqual((await read(token, tiles.id)).unmatched, []);
    const stolen = await call(`/savings-games/${tiles.id}/claims`, token, { body: { transactionId: thirteen, tiles: [13] } });
    assert.equal(stolen.status, 400);
    assert.equal(await models.SavingsGameClaim.countDocuments({ transactionId: thirteen }), 1);

    // With no plan holding it, an exact tile is the tile game's as before.
    const forty = await transferIn(userId, savings, new Date(), 40);
    assert.deepEqual((await read(token, tiles.id)).paid, [40]);
    assert.ok(!(await read(token, jarGame.id)).unmatched.some((u: Json) => u.transactionId === forty));
  });

  it("a transfer of another amount waits under not counted yet: choose the plan, accept it, or ignore it", async () => {
    const { userId, token, savings, current } = await setUp();
    const game = (await start(token, { kind: "ROUND_UP", roundToMinor: 100_00 })).body;
    await spend(userId, current, new Date(), 1_234);
    const jar = await read(token, game.id);
    assert.equal(jar.offers[0].amountMinor, 66_00);
    // Nothing has been asked for yet: a transfer is not offered to the game.
    const early = await transferIn(userId, savings, new Date(), 500);
    assert.deepEqual((await read(token, game.id)).unmatched, []);
    const planned = (await call(`/savings-games/${game.id}/plans`, token, { body: { key: jar.offers[0].key } })).body;
    const plan = planned.plans[0];

    const seventy = await transferIn(userId, savings, new Date(), 70);
    const view = await read(token, game.id);
    assert.deepEqual(view.unmatched.map((u: Json) => u.transactionId).sort(), [early, seventy].sort());
    const chosen = await call(`/savings-games/${game.id}/claims`, token, { body: { transactionId: seventy, planId: plan.id } });
    assert.equal(chosen.status, 201, JSON.stringify(chosen.body));
    assert.deepEqual(chosen.body.claims.map((c: Json) => [c.how, c.amountMinor, c.planLabel]), [["CHOSEN", 70_00, plan.label]]);
    assert.deepEqual(chosen.body.plans, []);
    // Claimed once.
    assert.equal((await call(`/savings-games/${game.id}/claims`, token, { body: { transactionId: seventy } })).status, 409);
    // A plan that isn't waiting can't be chosen.
    const odd = await transferIn(userId, savings, new Date(), 33);
    assert.equal((await call(`/savings-games/${game.id}/claims`, token, { body: { transactionId: odd, planId: plan.id } })).status, 404);
    // Accepted as it is: counts for the game, for no plan.
    const accepted = await call(`/savings-games/${game.id}/claims`, token, { body: { transactionId: odd } });
    assert.equal(accepted.status, 201);
    assert.equal(accepted.body.savedMinor, 103_00);
    assert.ok(accepted.body.claims.some((c: Json) => c.how === "ACCEPTED" && c.transactionId === odd));
    // Ignored, and counted again.
    const ignored = await call(`/savings-games/${game.id}/ignored`, token, { body: { transactionId: early } });
    assert.equal(ignored.status, 200);
    assert.deepEqual(ignored.body.ignored.map((i: Json) => i.transactionId), [early]);
    // Taken off the game: the plan it paid waits again.
    const off = await call(`/savings-games/${game.id}/claims/${seventy}`, token, { method: "DELETE" });
    assert.equal(off.status, 200);
    assert.deepEqual(off.body.plans.map((p: Json) => p.id), [plan.id]);
    // A tile game's claim needs tiles; an amount game's never takes them.
    assert.equal((await call(`/savings-games/${game.id}/plans`, token, { body: { tiles: [1] } })).status, 400);
  });

  it("a deleted transfer gives its plan back", async () => {
    const { userId, token, savings, current } = await setUp();
    const game = (await start(token, { kind: "ROUND_UP" })).body;
    await spend(userId, current, new Date(), 123);
    const jar = await read(token, game.id);
    await call(`/savings-games/${game.id}/plans`, token, { body: { key: jar.offers[0].key } });
    const seven = await transferIn(userId, savings, new Date(), 7);
    assert.deepEqual((await read(token, game.id)).plans, []);
    await models.Transaction.deleteOne({ _id: seven });
    const back = await read(token, game.id);
    assert.equal(back.plans.length, 1);
    assert.equal(back.savedMinor, 0);
  });
});

describe("No-spend days: against the ledger", () => {
  it("builds the calendar from discretionary spending, and moves a day's average when asked", async () => {
    const { userId, savings, current } = await setUp();
    const game = await makeGame(userId, savings, "NO_SPEND", "2026-05-01", { settings: { monthlyTarget: 8, suggestMove: true } });
    // Before the game: what an ordinary day costs (₹12,000 + ₹250 + ₹80 over 30 days = ₹411 → ₹410).
    await spend(userId, current, at("2026-04-15"), 12_000);
    await spend(userId, current, at("2026-05-03"), 250, { merchant: "Cafe" });
    // Rent, a subscription and an RD don't break a no-spend day.
    await spend(userId, current, at("2026-05-05"), 15_000, { commitmentId: new Types.ObjectId() });
    await spend(userId, current, at("2026-05-05"), 649, { subscriptionId: new Types.ObjectId() });
    await spend(userId, current, at("2026-05-05"), 2_000, { depositParts: [{ depositId: new Types.ObjectId(), amountMinor: 2_000_00 }] });
    // Nor does moving money to savings.
    await models.Transaction.create({ userId, accountId: current, type: "DEBIT", isTransfer: true, transferAccountId: savings, amountMinor: 1_000_00, occurredAt: at("2026-05-06"), source: "MANUAL" });
    await spend(userId, current, at("2026-05-07"), 80);

    const now = at("2026-05-10", 10);
    const view = await service.withGame(userId, game._id.toString(), undefined, now);
    const details = view.details as Json;
    assert.deepEqual(
      details.days.map((d: Json) => d.state),
      ["NO_SPEND", "NO_SPEND", "SPENT", "NO_SPEND", "NO_SPEND", "NO_SPEND", "SPENT", "NO_SPEND", "NO_SPEND", "TODAY_CLEAR"]
    );
    assert.equal(details.currentStreak, 2);
    assert.equal(details.bestStreak, 3);
    assert.equal(details.monthCount, 7);
    assert.equal(details.averageDailyMinor, 410_00);
    // 10 am: yesterday's move is offered, today's not yet.
    assert.deepEqual(view.offers.map((o) => [o.key, o.amountMinor]), [["nospend:2026-05-09", 410_00]]);
    // The ₹1,000 moved to savings on the 6th was before anything was asked: not offered.
    assert.deepEqual(view.unmatched, []);

    const planned = await service.withGame(userId, game._id.toString(), takeOffer("nospend:2026-05-09"), now);
    assert.equal(planned.plans.length, 1);
    assert.deepEqual(planned.offers, []);
    await transferIn(userId, savings, at("2026-05-10", 11), 410);
    const paid = await service.withGame(userId, game._id.toString(), undefined, at("2026-05-10", 21));
    assert.deepEqual(paid.claims.map((c) => [c.how, c.amountMinor]), [["PLAN", 410_00]]);
    assert.equal((paid.details as Json).movedMinor, 410_00);
    // 9 pm with nothing spent today: today's move is offered too.
    assert.deepEqual(paid.offers.map((o) => o.key), ["nospend:2026-05-10"]);

    // Switched off, nothing is offered.
    await models.SavingsGame.updateOne({ _id: game._id }, { $set: { "settings.suggestMove": false } });
    assert.deepEqual((await service.withGame(userId, game._id.toString(), undefined, at("2026-05-10", 21))).offers, []);
  });

  it("changes the monthly target", async () => {
    const { token } = await setUp();
    const game = (await start(token, { kind: "NO_SPEND" })).body;
    assert.equal(game.details.target, 8);
    const changed = await call(`/savings-games/${game.id}`, token, { method: "PATCH", body: { monthlyTarget: 12, suggestMove: false } });
    assert.equal(changed.status, 200);
    assert.equal(changed.body.details.target, 12);
    assert.equal(changed.body.details.suggestMove, false);
    assert.equal((await call(`/savings-games/${game.id}`, token, { method: "PATCH", body: { multiplier: 2 } })).status, 400);
  });
});

describe("Leftover sweep: against the budget", () => {
  it("needs a monthly budget to start", async () => {
    const { token } = await setUp();
    const refused = await start(token, { kind: "LEFTOVER_SWEEP" });
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /monthly budget/);
  });

  it("starts with a budget and says calendar months stand in without a salary day", async () => {
    const { token } = await setUp({ monthlyBudgetHistory: [{ fromMonthKey: istToday().slice(0, 7), amountMinor: 30_000_00, categoryLimits: [] }] });
    const game = await start(token, { kind: "LEFTOVER_SWEEP" });
    assert.equal(game.status, 201, JSON.stringify(game.body));
    assert.equal(game.body.details.bySalary, false);
    assert.equal(game.body.details.budgetSet, true);
    assert.equal(game.body.details.current.sweepOn, game.body.details.current.to);
    assert.equal(game.body.prompt.on, game.body.details.current.to);
  });

  it("offers what is left on the day before salary, and a few days late, and keeps each month's sweep", async () => {
    const { userId, savings, current } = await setUp({
      salaryDay: 15,
      monthlyBudgetHistory: [{ fromMonthKey: "2026-02", amountMinor: 40_000_00, categoryLimits: [] }],
    });
    const game = await makeGame(userId, savings, "LEFTOVER_SWEEP", "2026-02-20");
    // February's month runs 15 Feb to 14 March.
    await spend(userId, current, at("2026-02-20"), 31_250.5);
    await spend(userId, current, at("2026-03-01"), 15_000, { commitmentId: new Types.ObjectId() });

    const before = await service.withGame(userId, game._id.toString(), undefined, at("2026-03-13"));
    assert.deepEqual(before.offers, []);
    assert.equal((before.details as Json).current.status, "RUNNING");
    assert.equal((before.details as Json).bySalary, true);
    assert.equal((before.details as Json).current.sweepOn, "2026-03-14");

    // Sweep day: the budget less everything the month spent, fixed costs too (the budget's own figure).
    const day = await service.withGame(userId, game._id.toString(), undefined, at("2026-03-14"));
    assert.equal((day.details as Json).current.spentMinor, 46_250_50);
    assert.equal((day.details as Json).current.leftMinor, 0);
    assert.equal((day.details as Json).current.status, "NOTHING_LEFT");
    assert.deepEqual(day.offers, []);

    // Next month spends less: ₹40,000 - ₹31,250.50 leaves ₹8,749.
    await spend(userId, current, at("2026-03-20"), 31_250.5);
    const due = await service.withGame(userId, game._id.toString(), undefined, at("2026-04-14"));
    assert.deepEqual(due.offers.map((o) => [o.key, o.amountMinor]), [["sweep:2026-03", 8_749_00]]);
    const planned = await service.withGame(userId, game._id.toString(), takeOffer("sweep:2026-03"), at("2026-04-14"));
    assert.equal(planned.plans[0].label, due.offers[0].label);
    await transferIn(userId, savings, at("2026-04-14", 18), 8_749);
    const swept = await service.withGame(userId, game._id.toString(), undefined, at("2026-04-16"));
    const months = (swept.details as Json).months;
    assert.deepEqual(months.map((m: Json) => [m.key, m.status, m.sweptMinor]), [
      ["2026-04", "RUNNING", 0],
      ["2026-03", "SWEPT", 8_749_00],
      ["2026-02", "NOTHING_LEFT", 0],
    ]);

    // A month not swept on the day can still be, five days late; then it is missed.
    await spend(userId, current, at("2026-04-20"), 39_000);
    const late = await service.withGame(userId, game._id.toString(), undefined, at("2026-05-19"));
    assert.deepEqual(late.offers.map((o) => [o.key, o.amountMinor]), [["sweep:2026-04", 1_000_00]]);
    assert.match(late.offers[0].label, /What was left/);
    const missed = await service.withGame(userId, game._id.toString(), undefined, at("2026-05-20"));
    assert.deepEqual(missed.offers, []);
    assert.equal((missed.details as Json).months[1].status, "MISSED");
  });

  it("says when the budget is gone", async () => {
    const { userId, savings } = await setUp();
    const game = await makeGame(userId, savings, "LEFTOVER_SWEEP", "2026-02-01");
    const view = await service.withGame(userId, game._id.toString(), undefined, at("2026-02-28"));
    assert.equal((view.details as Json).budgetSet, false);
    assert.equal((view.details as Json).current.status, "NO_BUDGET");
    assert.equal(view.summary, "Needs a monthly budget");
    assert.equal(view.prompt, null);
  });
});

describe("Merchant detox: against the ledger", () => {
  it("measures a baseline, tracks the 30 days, offers what is saved, and runs several at once", async () => {
    const { userId, token, savings, current } = await setUp();
    const today = istToday();
    // Three full months of ₹3,000 at Swiggy (and Instamart, which is another merchant).
    for (const back of [1, 2, 3]) {
      await spend(userId, current, at(`${monthBack(today, back)}-10`), 3_000, { merchant: back === 2 ? "SWIGGY" : "Swiggy" });
      await spend(userId, current, at(`${monthBack(today, back)}-11`), 999, { merchant: "Swiggy Instamart" });
    }
    const baseline = await call("/savings-games/detox-baseline?merchant=swiggy", token);
    assert.equal(baseline.status, 200, JSON.stringify(baseline.body));
    assert.equal(baseline.body.baselineMinor, 3_000_00);
    assert.equal(baseline.body.months.length, 3);

    const started = await start(token, { kind: "MERCHANT_DETOX", detox: { target: "MERCHANT", merchant: "Swiggy", capMinor: 0 } });
    assert.equal(started.status, 201, JSON.stringify(started.body));
    const [detox] = started.body.details.detoxes;
    assert.deepEqual(
      [detox.label, detox.baselineMinor, detox.startOn, detox.endOn, detox.daysGone, detox.status],
      ["Swiggy", 3_000_00, today, addDays(today, 29), 1, "RUNNING"]
    );
    // Day one: ₹3,000 / 30 is ₹100 saved so far against usual.
    assert.equal(detox.savedMinor, 100_00);
    assert.deepEqual(started.body.offers.map((o: Json) => o.amountMinor), [100_00]);

    // ₹40 at Swiggy today: ₹60 saved, and the cap of ₹0 broken.
    await spend(userId, current, new Date(), 40, { merchant: "swiggy" });
    let view = await read(token, started.body.id);
    assert.equal(view.details.detoxes[0].spentMinor, 40_00);
    assert.equal(view.details.detoxes[0].overCap, true);
    assert.deepEqual(view.offers.map((o: Json) => o.amountMinor), [60_00]);
    const planned = await call(`/savings-games/${view.id}/plans`, token, { body: { key: view.offers[0].key } });
    assert.equal(planned.status, 201);
    await transferIn(userId, savings, new Date(), 60);
    view = await read(token, view.id);
    assert.equal(view.details.detoxes[0].movedMinor, 60_00);
    assert.equal(view.details.detoxes[0].toMoveMinor, 0);
    assert.deepEqual(view.offers, []);

    // One per merchant at a time, without case; a category alongside.
    assert.equal((await call(`/savings-games/${view.id}/detoxes`, token, { body: { target: "MERCHANT", merchant: "SWIGGY" } })).status, 409);
    const food = await models.Category.create({ userId, name: "Eating out", isSystem: false });
    const both = await call(`/savings-games/${view.id}/detoxes`, token, { body: { target: "CATEGORY", categoryId: food.id, capMinor: 500_00 } });
    assert.equal(both.status, 201, JSON.stringify(both.body));
    assert.equal(both.body.details.running, 2);
    assert.deepEqual(both.body.details.detoxes.map((d: Json) => d.label).sort(), ["Eating out", "Swiggy"]);
    // Up to five at once.
    for (const merchant of ["Zomato", "Blinkit", "Uber"]) {
      assert.equal((await call(`/savings-games/${view.id}/detoxes`, token, { body: { target: "MERCHANT", merchant } })).status, 201);
    }
    assert.equal((await call(`/savings-games/${view.id}/detoxes`, token, { body: { target: "MERCHANT", merchant: "Myntra" } })).status, 409);
    // A category for money coming in is refused.
    const pay = await models.Category.create({ userId, name: "Salary", direction: "IN", isSystem: false });
    assert.equal((await call(`/savings-games/${view.id}/detoxes`, token, { body: { target: "CATEGORY", categoryId: pay.id } })).status, 400);

    // Stopped early: stays in the list, offers nothing.
    const stopped = await call(`/savings-games/${view.id}/detoxes/${detox.id}`, token, { method: "DELETE" });
    assert.equal(stopped.status, 200);
    const row = stopped.body.details.detoxes.find((d: Json) => d.id === detox.id);
    assert.equal(row.status, "STOPPED");
    assert.equal(row.movedMinor, 60_00);
    assert.equal((await call(`/savings-games/${view.id}/detoxes/${detox.id}`, token, { method: "DELETE" })).status, 409);
    // Room for another now.
    assert.equal((await call(`/savings-games/${view.id}/detoxes`, token, { body: { target: "MERCHANT", merchant: "Myntra" } })).status, 201);
  });
});

describe("Raise matching: against the salary credits", () => {
  it("finds a raise, asks for the month's share, and matches the transfer", async () => {
    const { userId, token, savings, current } = await setUp();
    const today = istToday();
    await salary(userId, current, addDays(today, -95), 50_000);
    await salary(userId, current, addDays(today, -65), 50_000);
    await salary(userId, current, addDays(today, -35), 50_000);
    await salary(userId, current, addDays(today, -5), 60_000);
    const check = await call("/savings-games/raise-check", token);
    assert.equal(check.status, 200);
    assert.deepEqual([check.body.detected, check.body.oldMinor, check.body.newMinor, check.body.shareMinor], [true, 50_000_00, 60_000_00, 5_000_00]);

    const game = await start(token, { kind: "RAISE_MATCH" });
    assert.equal(game.status, 201, JSON.stringify(game.body));
    assert.equal(game.body.details.source, "DETECTED");
    assert.equal(game.body.details.shareMinor, 5_000_00);
    assert.equal(game.body.details.fromMonth, today.slice(0, 7));
    // This month's share is asked for by itself.
    assert.deepEqual(game.body.plans.map((p: Json) => [p.key, p.totalMinor]), [[`raise:${today.slice(0, 7)}`, 5_000_00]]);
    assert.ok(game.body.prompt.on > today);

    await transferIn(userId, savings, new Date(), 5_000);
    const paid = await read(token, game.body.id);
    assert.deepEqual(paid.claims.map((c: Json) => c.how), ["PLAN"]);
    assert.equal(paid.details.months[0].status, "SAVED");
    assert.deepEqual(paid.plans, []);
    // Reading again makes no second plan for the month.
    assert.equal((await models.SavingsGame.findById(game.body.id))!.plans.length, 1);

    // A smaller share from now on.
    const changed = await call(`/savings-games/${game.body.id}`, token, { method: "PATCH", body: { sharePercent: 20 } });
    assert.equal(changed.status, 200);
    assert.equal(changed.body.details.shareMinor, 2_000_00);
    assert.equal(changed.body.details.months[0].paidMinor, 5_000_00);
  });

  it("can be started by hand when no raise shows, and checks the figures", async () => {
    const { token } = await setUp();
    const refused = await start(token, { kind: "RAISE_MATCH" });
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /old and new/);
    assert.equal((await start(token, { kind: "RAISE_MATCH", oldSalaryMinor: 50_000_00, newSalaryMinor: 50_000_00 })).status, 400);
    const game = await start(token, { kind: "RAISE_MATCH", oldSalaryMinor: 40_000_00, newSalaryMinor: 50_000_00, sharePercent: 30 });
    assert.equal(game.status, 201, JSON.stringify(game.body));
    assert.equal(game.body.details.source, "MANUAL");
    assert.equal(game.body.details.shareMinor, 3_000_00);
    assert.equal(game.body.plans[0].totalMinor, 3_000_00);
    // A waiting month asks for the new share once it changes.
    const changed = await call(`/savings-games/${game.body.id}`, token, { method: "PATCH", body: { sharePercent: 50 } });
    assert.equal(changed.body.plans[0].totalMinor, 5_000_00);
    // Skipping a month: it is not asked for again.
    const skipped = await call(`/savings-games/${game.body.id}/plans/${changed.body.plans[0].id}`, token, { method: "DELETE" });
    assert.deepEqual(skipped.body.plans, []);
    assert.equal(skipped.body.details.months[0].status, "SKIPPED");
  });
});

describe("52-week ladder: through the API", () => {
  it("starts a year of 52 weekly tiles and counts an exact tile", async () => {
    const { userId, token, savings } = await setUp({ salaryDay: 1 });
    const year = Number(istToday().slice(0, 4));
    const game = await start(token, { kind: "WEEK_52", year, multiplier: 1 });
    assert.equal(game.status, 201, JSON.stringify(game.body));
    assert.deepEqual([game.body.tiles, game.body.unitMinor, game.body.totalMinor, game.body.rhythm], [52, 100_00, 1_37_800_00, "WEEKLY"]);
    assert.ok(game.body.cycle.week);
    assert.equal(game.body.isTile, true);
    assert.equal((await start(token, { kind: "WEEK_52", year, multiplier: 1 })).status, 409);
    // A tile game still needs its year and multiplier.
    assert.equal((await start(token, { kind: "WEEK_52" })).status, 400);
    await transferIn(userId, savings, new Date(), 5_200);
    assert.deepEqual((await read(token, game.body.id)).paid, [52]);
    // ₹5,250 is no one tile: it waits, with a split into ₹100 tiles... or none.
    await transferIn(userId, savings, new Date(), 5_250);
    const view = await read(token, game.body.id);
    assert.equal(view.unmatched[0].problem, "NOT_MULTIPLE");
  });

  it("reminds once a week: tomorrow's suggestion only when tomorrow starts a week", async () => {
    const { userId, savings } = await setUp({ salaryDay: 1 });
    const game = await models.SavingsGame.create({ userId, kind: "WEEK_52", year: 2026, multiplier: 1, accountId: savings, startedOn: "2026-01-01" });
    const midWeek = await service.withGame(userId, game._id.toString(), undefined, at("2026-01-03"));
    assert.deepEqual(midWeek.suggestion?.tiles, [52, 51]);
    assert.equal(midWeek.tomorrow, null);
    const weekEnd = await service.withGame(userId, game._id.toString(), undefined, at("2026-01-07"));
    assert.ok(weekEnd.tomorrow);
    assert.equal(weekEnd.cycle?.week?.index, 0);
  });
});
