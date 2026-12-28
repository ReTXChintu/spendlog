import assert from "node:assert/strict";
import http from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import {
  GAME_KINDS,
  cycleOn,
  dayKey,
  dayNumber,
  daysInYear,
  openTiles,
  paceOn,
  shareBy,
  splitInto,
  stepTile,
  suggestFor,
  totalMinor,
} from "./savingsGames.rules";

process.env.DATABASE_URL ??= "mongodb://127.0.0.1:27017/spendlog_unused";
process.env.JWT_SECRET ??= "games-test-secret";

const board = (year: number, multiplier = 1) => GAME_KINDS.DAY_365.board(year, multiplier);

// ---------------------------------------------------------------------------
// The arithmetic: no database, a fixed "today".
// ---------------------------------------------------------------------------

describe("365 Challenge: the board", () => {
  it("has a tile a day, one more in a leap year, and scales with the multiplier", () => {
    assert.equal(daysInYear(2026), 365);
    assert.equal(daysInYear(2028), 366);
    assert.equal(daysInYear(2100), 365);
    assert.equal(daysInYear(2000), 366);
    assert.deepEqual(board(2027, 5), { tiles: 365, unitMinor: 500, start: "2027-01-01", end: "2027-12-31" });
    assert.equal(totalMinor(board(2026)), 66_795_00);
    assert.equal(totalMinor(board(2028)), 67_161_00);
    assert.equal(totalMinor(board(2026, 5)), 66_795_00 * 5);
    // Any board: 52 tiles at ₹100 is ₹1,37,800.
    assert.equal(totalMinor({ tiles: 52, unitMinor: 100_00, start: "2027-01-01", end: "2027-12-31" }), 1_37_800_00);
    assert.equal(openTiles(366, [366, 1], [2]).length, 363);
    assert.equal(openTiles(366, [366])[0], 365);
  });
});

describe("365 Challenge: salary cycles", () => {
  it("runs from pay day to the day before the next, and counts the cycles left", () => {
    assert.deepEqual(
      { ...cycleOn("2027-01-01", 1, "2027-12-31") },
      { basis: "SALARY", salaryDay: 1, start: "2027-01-01", end: "2027-01-31", dayIndex: 0, daysLeft: 31, cyclesLeft: 12, phase: "BIG" }
    );
    assert.equal(cycleOn("2027-01-04", 1, "2027-12-31").phase, "BIG");
    assert.equal(cycleOn("2027-01-05", 1, "2027-12-31").phase, "MIDDLE");
    assert.equal(cycleOn("2027-01-26", 1, "2027-12-31").phase, "MIDDLE");
    assert.equal(cycleOn("2027-01-27", 1, "2027-12-31").phase, "SMALL");
    assert.equal(cycleOn("2027-12-05", 1, "2027-12-31").cyclesLeft, 1);
  });

  it("starts a cycle on the last pay day before today, even in last year, and ends it with the game", () => {
    const january = cycleOn("2027-01-10", 25, "2027-12-31");
    assert.equal(january.start, "2026-12-25");
    assert.equal(january.end, "2027-01-24");
    assert.equal(january.dayIndex, 16);
    // 25 Jan to 25 Dec are still to come.
    assert.equal(january.cyclesLeft, 13);

    const december = cycleOn("2027-12-28", 25, "2027-12-31");
    assert.equal(december.start, "2027-12-25");
    assert.equal(december.end, "2027-12-31");
    assert.equal(december.daysLeft, 4);
    assert.equal(december.cyclesLeft, 1);
  });

  it("pays on the last day of a short month", () => {
    const feb = cycleOn("2027-02-28", 31, "2027-12-31");
    assert.equal(feb.start, "2027-02-28");
    assert.equal(feb.end, "2027-03-30");
    assert.equal(cycleOn("2028-02-29", 30, "2028-12-31").start, "2028-02-29");
  });

  it("uses the calendar month when no salary day is known, and says so", () => {
    const cycle = cycleOn("2027-03-17", null, "2027-12-31");
    assert.equal(cycle.basis, "MONTH");
    assert.equal(cycle.start, "2027-03-01");
    assert.equal(cycle.end, "2027-03-31");
    assert.equal(cycle.cyclesLeft, 10);
  });
});

describe("365 Challenge: today's suggestion", () => {
  const base = { board: board(2027), salaryDay: 1, paid: [] };
  const share = Math.ceil(66_795_00 / 12);

  it("front-loads a cycle's share: most of it in the days after salary", () => {
    assert.equal(shareBy(0, 31), 0.175);
    assert.equal(shareBy(3, 31), 0.7);
    // 26 Jan is the last middle day of a 31-day cycle.
    assert.equal(Math.round(shareBy(25, 31) * 100), 95);
    assert.equal(shareBy(30, 31), 1);
    // Too short for every phase (a December cut at the year's end).
    assert.equal(shareBy(3, 4), 1);
    assert.equal(shareBy(6, 7), 1);
  });

  it("aims each cycle at an even share of what is left, and pays the big tiles first", () => {
    const day1 = suggestFor({ ...base, today: "2027-01-01" });
    assert.equal(day1.cycle.targetMinor, share);
    assert.equal(day1.cycle.dueMinor, Math.round(share * 0.175));
    assert.deepEqual(day1.suggestion!.tiles, [365, 364, 363]);
    assert.equal(day1.suggestion!.amountMinor, 1_092_00);
    assert.equal(day1.suggestion!.optional, false);

    // Day two, having paid day one's: the next largest.
    const day2 = suggestFor({ ...base, today: "2027-01-02", paid: [{ tiles: [365, 364, 363], on: "2027-01-01" }] });
    assert.deepEqual(day2.suggestion!.tiles, [362, 361, 360]);
    assert.equal(day2.cycle.paidMinor, 1_092_00);
    // What was paid this cycle still counts towards its share.
    assert.equal(day2.cycle.targetMinor, share);

    // A cycle that fell short leaves the rest to the cycles after it.
    const february = suggestFor({ ...base, today: "2027-02-01", paid: [{ tiles: [365], on: "2027-01-01" }] });
    assert.equal(february.cycle.targetMinor, Math.ceil((66_795_00 - 365_00) / 11));
  });

  it("caps a day at a few tiles however far behind", () => {
    const late = suggestFor({ ...base, today: "2027-12-01" });
    assert.equal(late.cycle.cyclesLeft, 1);
    assert.equal(late.suggestion!.tiles.length, 5);
  });

  it("steps down after the big days, goes small before the next salary, and says when a tile is only an extra", () => {
    // Follow the suggestions up to the 11th.
    const paid: { tiles: number[]; on: string }[] = [];
    let bigTile = 0;
    for (let day = 1; day <= 11; day += 1) {
      const today = `2027-01-${String(day).padStart(2, "0")}`;
      const s = suggestFor({ ...base, today, paid });
      assert.equal(s.cycle.phase, day <= 4 ? "BIG" : "MIDDLE");
      if (day <= 4) bigTile = Math.min(...s.suggestion!.tiles);
      if (!s.suggestion!.optional) paid.push({ tiles: s.suggestion!.tiles, on: today });
    }
    const middle = suggestFor({ ...base, today: "2027-01-12", paid });
    assert.equal(middle.cycle.phase, "MIDDLE");
    assert.ok(middle.cycle.dueMinor > 0);
    assert.equal(middle.suggestion!.tiles.length, 1);
    const tile = middle.suggestion!.tiles[0];
    // The smallest tile that covers what is due, far smaller than the big days'.
    const due = Math.ceil(middle.cycle.dueMinor / 100);
    const open = openTiles(365, paid.flatMap((p) => p.tiles));
    assert.equal(tile, Math.min(...open.filter((n) => n >= due)));
    assert.ok(tile < bigTile / 3);

    // The month's share already in: only an extra, and the smallest there is.
    const january = { tiles: openTiles(365, []).slice(0, 16), on: "2027-01-02" };
    assert.ok(january.tiles.reduce((a, b) => a + b, 0) * 100 >= share);
    const ahead = suggestFor({ ...base, today: "2027-01-29", paid: [january, { tiles: [1, 2], on: "2027-01-10" }], reserved: [3] });
    assert.equal(ahead.cycle.phase, "SMALL");
    assert.equal(ahead.cycle.leftMinor, 0);
    assert.deepEqual(ahead.suggestion!.tiles, [4]);
    assert.equal(ahead.suggestion!.optional, true);
  });

  it("followed every day, smooths the year to about the same each month and pays every tile", () => {
    const paid: { tiles: number[]; on: string }[] = [];
    const months = new Map<string, number>();
    for (let d = dayNumber("2027-01-01"); d <= dayNumber("2027-12-31"); d += 1) {
      const today = dayKey(d);
      const s = suggestFor({ ...base, today, paid }).suggestion;
      if (!s || s.optional) continue;
      paid.push({ tiles: s.tiles, on: today });
      months.set(today.slice(0, 7), (months.get(today.slice(0, 7)) ?? 0) + s.amountMinor);
    }
    assert.equal(paid.flatMap((p) => p.tiles).length, 365);
    assert.equal(months.size, 12);
    for (const [month, minor] of months) {
      assert.ok(Math.abs(minor - share) < share * 0.1, `${month}: ${minor / 100}`);
    }
  });

  it("behind after the big days: one tile that covers the gap, else a few big ones", () => {
    const share9of30 = shareBy(9, 30);
    const fiftyLeft = { tiles: openTiles(365, []).filter((n) => n > 50), on: "2027-10-01" };
    const behind = suggestFor({ ...base, salaryDay: null, today: "2027-11-10", paid: [fiftyLeft] });
    assert.equal(behind.cycle.basis, "MONTH");
    // 1..50 are left (₹1,275) over two months: more due than any one tile.
    assert.equal(behind.cycle.dueMinor, Math.round(Math.ceil(1_275_00 / 2) * share9of30));
    assert.deepEqual(behind.suggestion!.tiles, [50, 49, 48, 47, 46]);

    const nearlyDone = { tiles: openTiles(365, []).filter((n) => n !== 40 && n !== 10), on: "2027-10-01" };
    const one = suggestFor({ ...base, salaryDay: null, today: "2027-11-10", paid: [nearlyDone] });
    // ₹50 left over two months: about ₹19 due; 40 is the smallest open tile that covers it.
    assert.equal(one.cycle.dueMinor, Math.round(25_00 * share9of30));
    assert.deepEqual(one.suggestion!.tiles, [40]);
  });

  it("works on a leap year's extra tile", () => {
    const leap = suggestFor({ board: board(2028, 2), salaryDay: 1, paid: [], today: "2028-01-01" });
    assert.equal(leap.suggestion!.tiles[0], 366);
    assert.equal(leap.cycle.targetMinor, Math.ceil((67_161_00 * 2) / 12));
    assert.equal(leap.suggestion!.amountMinor, leap.suggestion!.tiles.reduce((a, b) => a + b, 0) * 200);
  });

  it("smaller and bigger step to the next open tile", () => {
    const open = openTiles(365, [299, 301, 300]);
    assert.equal(stepTile(open, 300, "down"), 298);
    assert.equal(stepTile(open, 300, "up"), 302);
    assert.equal(stepTile(open, 1, "down"), null);
    assert.equal(stepTile(open, 365, "up"), null);
  });

  it("has nothing to suggest once every tile is paid or planned", () => {
    const all = openTiles(365, []);
    assert.equal(suggestFor({ ...base, today: "2027-06-01", paid: [{ tiles: all.slice(0, -1), on: "2027-05-01" }], reserved: [1] }).suggestion, null);
  });
});

describe("365 Challenge: pace", () => {
  it("compares what is saved with an even share of the total per day", () => {
    const pace = paceOn(board(2027), 30_000_00, "2027-07-02");
    assert.equal(pace.daysGone, 183);
    assert.equal(pace.evenMinor, Math.round((66_795_00 * 183) / 365 / 100) * 100);
    assert.equal(pace.aheadMinor, 30_000_00 - pace.evenMinor);
    assert.ok(pace.aheadMinor < 0);
    assert.equal(paceOn(board(2027), 0, "2026-12-30").daysGone, 0);
    assert.equal(paceOn(board(2027), 0, "2028-01-03").evenMinor, 66_795_00);
    assert.equal(paceOn(board(2028), 0, "2028-12-31").days, 366);
  });
});

describe("365 Challenge: splitting a transfer into tiles", () => {
  const open = openTiles(365, []);

  it("uses the fewest tiles, preferring today's suggestion", () => {
    assert.deepEqual(splitInto(300_00, 100, open).tiles, [300]);
    assert.deepEqual(splitInto(729_00, 100, open).tiles, [365, 364]);
    assert.deepEqual(splitInto(600_00, 100, open, [250]).tiles, [350, 250]);
    const three = splitInto(1_000_00, 100, open).tiles!;
    assert.equal(three.length, 3);
    assert.equal(three.reduce((a, b) => a + b, 0), 1000);
  });

  it("only ever adds up exactly, over open tiles", () => {
    const some = openTiles(365, open.filter((n) => n > 10));
    assert.deepEqual(splitInto(19_00, 100, some).tiles, [10, 9]);
    assert.deepEqual(splitInto(56_00, 100, some), { tiles: null, problem: "NO_SPLIT" });
    assert.equal(splitInto(54_00, 100, some).tiles!.reduce((a, b) => a + b, 0), 54);
    assert.deepEqual(splitInto(8_00, 100, [5, 2]), { tiles: null, problem: "NO_SPLIT" });
  });

  it("says when an amount is not a whole number of tiles at the multiplier", () => {
    assert.deepEqual(splitInto(100_50, 100, open), { tiles: null, problem: "NOT_MULTIPLE" });
    assert.deepEqual(splitInto(3_00, 200, open), { tiles: null, problem: "NOT_MULTIPLE" });
    assert.deepEqual(splitInto(10_00, 200, open).tiles, [5]);
  });

  it("can take the whole board at once without stalling", () => {
    const started = Date.now();
    assert.equal(splitInto(66_795_00, 100, open).tiles!.length, 365);
    assert.equal(splitInto(66_795_00 - 1_00, 100, open).tiles!.length, 364);
    assert.ok(Date.now() - started < 2000);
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
let istToday: () => string;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri("spendlog_games_test"));
  const [{ app }, auth, loaded, time] = await Promise.all([
    import("../../app"),
    import("../../middleware/auth"),
    import("../../models"),
    import("../../time"),
  ]);
  signToken = auth.signSessionToken;
  models = loaded;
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
    models.SavingsGoal.deleteMany({}),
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

/** A user with a savings account and an everyday one. */
async function setUp({ savings = true } = {}) {
  const email = `game${(userCount += 1)}@example.com`;
  const user = await models.User.create({ email, salaryDay: 1 });
  const token = signToken({ id: user._id.toString(), email });
  const current = await models.Account.create({ userId: user._id, bankName: "HDFC", last4: "1111", accountType: "BANK" });
  const vault = await models.Account.create({ userId: user._id, bankName: "SBI", last4: "2222", accountType: "BANK", isSavings: savings });
  return { user, token, current: current.id as string, savings: vault.id as string };
}

const year = () => Number(istToday().slice(0, 4));

async function start(token: string, body: Json = {}) {
  return call("/savings-games", token, { body: { kind: "DAY_365", year: year(), multiplier: 1, ...body } });
}

/** Money into savings from the user's own account, the way its bank's message would add it. */
async function transferIn(token: string, accountId: string, rupees: number, extra: Json = {}) {
  const made = await call("/transactions", token, {
    body: { type: "CREDIT", amountMinor: Math.round(rupees * 100), isTransfer: true, accountId, occurredAt: new Date().toISOString(), ...extra },
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return made.body.id as string;
}

const read = async (token: string, id: string) => (await call(`/savings-games/${id}`, token)).body;

describe("365 Challenge: starting a game", () => {
  it("needs a sign-in", async () => {
    assert.equal((await call("/savings-games", null)).status, 401);
    assert.equal((await call("/savings-games", null, { body: { year: year(), multiplier: 1 } })).status, 401);
    assert.equal((await call("/savings-games/0123456789abcdef01234567/plans", null, { body: { tiles: [1] } })).status, 401);
  });

  it("starts one a year into the savings account, with the total at the multiplier", async () => {
    const { token, savings } = await setUp();
    const list = (await call("/savings-games", token)).body;
    assert.deepEqual(
      list.kinds.map((k: Json) => [k.kind, k.isTile]),
      [
        ["DAY_365", true],
        ["WEEK_52", true],
        ["NO_SPEND", false],
        ["ROUND_UP", false],
        ["LEFTOVER_SWEEP", false],
        ["MERCHANT_DETOX", false],
        ["RAISE_MATCH", false],
      ]
    );
    assert.equal(list.kinds[0].name, "365 Challenge");
    assert.deepEqual(list.savingsAccounts.map((a: Json) => a.id), [savings]);
    assert.deepEqual(list.years, [year(), year() + 1]);
    assert.equal(list.salaryDay, 1);

    const game = await start(token, { multiplier: 5 });
    assert.equal(game.status, 201, JSON.stringify(game.body));
    assert.equal(game.body.accountId, savings);
    assert.equal(game.body.accountLabel, "SBI ••2222");
    assert.equal(game.body.tiles, daysInYear(year()));
    assert.equal(game.body.totalMinor, totalMinor(board(year(), 5)));
    assert.equal(game.body.unitMinor, 500);
    assert.equal(game.body.status, "RUNNING");
    assert.ok(game.body.suggestion.tiles.length >= 1);

    assert.equal((await start(token)).status, 409);
    assert.equal((await start(token, { year: year() - 1 })).status, 400);
    assert.equal((await start(token, { multiplier: 101 })).status, 400);
    assert.equal((await start(token, { multiplier: 1.5 })).status, 400);
    const next = await start(token, { year: year() + 1 });
    assert.equal(next.status, 201);
    assert.equal(next.body.status, "UPCOMING");
    assert.equal(next.body.startedOn, `${year() + 1}-01-01`);
    assert.equal(next.body.suggestion, null);
    assert.equal((await call("/savings-games", token)).body.games.length, 2);
  });

  it("asks for a savings account first", async () => {
    const { token, current } = await setUp({ savings: false });
    const refused = await start(token);
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /savings/);
    assert.equal((await start(token, { accountId: current })).status, 400);
  });

  it("changes the multiplier only while nothing is paid", async () => {
    const { token, savings } = await setUp();
    const game = (await start(token, { multiplier: 2 })).body;
    await call(`/savings-games/${game.id}/plans`, token, { body: { tiles: [10] } });
    const changed = await call(`/savings-games/${game.id}`, token, { method: "PATCH", body: { multiplier: 10 } });
    assert.equal(changed.status, 200);
    assert.equal(changed.body.totalMinor, totalMinor(board(year(), 10)));
    // A plan priced at the old multiplier goes.
    assert.deepEqual(changed.body.plans, []);

    // ₹1,000 at x10 is tile 100.
    await transferIn(token, savings, 1_000);
    const paid = await read(token, game.id);
    assert.deepEqual(paid.paid, [100]);
    assert.equal(paid.savedMinor, 1_000_00);
    assert.equal((await call(`/savings-games/${game.id}`, token, { method: "PATCH", body: { multiplier: 1 } })).status, 409);
  });

  it("keeps each user's games to themselves", async () => {
    const one = await setUp();
    const two = await setUp();
    const game = (await start(one.token)).body;
    assert.equal((await call(`/savings-games/${game.id}`, two.token)).status, 404);
    assert.equal((await call(`/savings-games/${game.id}`, two.token, { method: "DELETE" })).status, 404);
    assert.equal((await call(`/savings-games/${game.id}`, one.token, { method: "DELETE" })).status, 204);
  });
});

describe("365 Challenge: matching transfers into savings", () => {
  it("a transfer of a plan's total pays exactly its tiles", async () => {
    const { token, savings } = await setUp();
    const game = (await start(token)).body;
    const planned = await call(`/savings-games/${game.id}/plans`, token, { body: { tiles: [365, 300] } });
    assert.equal(planned.status, 201, JSON.stringify(planned.body));
    assert.deepEqual(planned.body.plans.map((p: Json) => [p.tiles, p.totalMinor]), [[[365, 300], 665_00]]);
    // A tile in a plan isn't planned twice.
    assert.equal((await call(`/savings-games/${game.id}/plans`, token, { body: { tiles: [300] } })).status, 409);

    await transferIn(token, savings, 665);
    const view = await read(token, game.id);
    assert.deepEqual(view.paid, [365, 300]);
    assert.deepEqual(view.claims.map((c: Json) => c.how), ["PLAN"]);
    assert.deepEqual(view.plans, []);
    assert.deepEqual(view.unmatched, []);
  });

  it("a transfer of one open tile's value pays that tile, once, however often the game is read", async () => {
    const { token, savings } = await setUp();
    const game = (await start(token)).body;
    await transferIn(token, savings, 100);
    for (let again = 0; again < 3; again += 1) {
      const view = await read(token, game.id);
      assert.deepEqual(view.paid, [100]);
      assert.equal(view.claims.length, 1);
      assert.equal(view.claims[0].how, "EXACT");
    }
    assert.equal(await models.SavingsGameClaim.countDocuments({}), 1);
    // A second ₹100: tile 100 is taken, so it waits, with a split.
    await transferIn(token, savings, 100);
    const view = await read(token, game.id);
    assert.deepEqual(view.paid, [100]);
    assert.equal(view.unmatched.length, 1);
    assert.equal(view.unmatched[0].split.reduce((a: number, b: number) => a + b, 0), 100);
    assert.ok(!view.unmatched[0].split.includes(100));
  });

  it("anything else waits with a split to accept, choose from, or ignore", async () => {
    const { token, savings } = await setUp();
    const game = (await start(token)).body;
    const big = await transferIn(token, savings, 1_000);
    const odd = await transferIn(token, savings, 100.5);
    const view = await read(token, game.id);
    assert.deepEqual(view.paid, []);
    const waiting = new Map<string, Json>(view.unmatched.map((u: Json) => [u.transactionId, u]));
    const bigRow = waiting.get(big)!;
    assert.equal(bigRow.split.length, 3);
    assert.equal(bigRow.split.reduce((a: number, b: number) => a + b, 0), 1000);
    assert.equal(bigRow.problem, null);
    assert.deepEqual([waiting.get(odd)!.split, waiting.get(odd)!.problem], [null, "NOT_MULTIPLE"]);

    // Tiles that don't add up to the transfer are refused.
    assert.equal((await call(`/savings-games/${game.id}/claims`, token, { body: { transactionId: big, tiles: [365, 364] } })).status, 400);
    const accepted = await call(`/savings-games/${game.id}/claims`, token, { body: { transactionId: big, tiles: bigRow.split, how: "SPLIT" } });
    assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
    assert.equal(accepted.body.savedMinor, 1_000_00);
    assert.equal(accepted.body.claims[0].how, "SPLIT");
    // Claimed once.
    assert.equal((await call(`/savings-games/${game.id}/claims`, token, { body: { transactionId: big, tiles: [1000 - 365 - 364, 364, 365] } })).status, 409);

    const ignored = await call(`/savings-games/${game.id}/ignored`, token, { body: { transactionId: odd } });
    assert.equal(ignored.status, 200);
    assert.deepEqual(ignored.body.unmatched, []);
    assert.deepEqual(ignored.body.ignored.map((i: Json) => i.transactionId), [odd]);
    // Remembered across reads.
    assert.deepEqual((await read(token, game.id)).unmatched, []);
    const back = await call(`/savings-games/${game.id}/ignored/${odd}`, token, { method: "DELETE" });
    assert.equal(back.body.unmatched.length, 1);
  });

  it("never counts money for goals, other accounts, money that isn't a transfer, or another year", async () => {
    const { user, token, savings, current } = await setUp();
    const game = (await start(token)).body;
    const goal = (await call("/savings-goals", token, { body: { name: "PS5", targetMinor: 55_000_00, targetOn: `${year() + 1}-10-01` } })).body;

    await transferIn(token, savings, 50, { goalParts: [{ goalId: goal.id, amountMinor: 10_00 }] });
    await transferIn(token, current, 60);
    const plain = await call("/transactions", token, { body: { type: "CREDIT", amountMinor: 70_00, accountId: savings, occurredAt: new Date().toISOString() } });
    assert.equal(plain.status, 201);
    await models.Transaction.create({
      userId: user._id,
      type: "CREDIT",
      amountMinor: 80_00,
      isTransfer: true,
      accountId: savings,
      source: "MANUAL",
      occurredAt: new Date(`${year() - 1}-06-15T06:00:00Z`),
    });
    // Marked for a goal on the far side: its leg on savings is the same money.
    const marked = await call("/transactions", token, {
      body: {
        type: "DEBIT",
        amountMinor: 90_00,
        isTransfer: true,
        accountId: current,
        transferAccountId: savings,
        occurredAt: new Date().toISOString(),
        goalParts: [{ goalId: goal.id, amountMinor: 90_00 }],
      },
    });
    assert.equal(marked.status, 201, JSON.stringify(marked.body));

    const view = await read(token, game.id);
    assert.deepEqual(view.paid, []);
    assert.deepEqual(view.unmatched, []);
  });

  it("a transfer marked on the account the money left counts once", async () => {
    const { token, savings, current } = await setUp();
    const game = (await start(token)).body;
    const sent = await call("/transactions", token, {
      body: { type: "DEBIT", amountMinor: 123_00, isTransfer: true, accountId: current, transferAccountId: savings, occurredAt: new Date().toISOString() },
    });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const view = await read(token, game.id);
    assert.deepEqual(view.paid, [123]);
    assert.equal(view.claims.length, 1);
    assert.deepEqual(view.unmatched, []);
  });

  it("a deleted or corrected transfer puts its tiles back", async () => {
    const { token, savings } = await setUp();
    const game = (await start(token)).body;
    const first = await transferIn(token, savings, 100);
    const second = await transferIn(token, savings, 150);
    assert.deepEqual((await read(token, game.id)).paid, [150, 100]);

    assert.equal((await call(`/transactions/${first}`, token, { method: "DELETE" })).status, 204);
    const edited = await call(`/transactions/${second}`, token, { method: "PATCH", body: { amountMinor: 200_00 } });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    const view = await read(token, game.id);
    // 100 and 150 are open again; the corrected amount pays 200 instead.
    assert.deepEqual(view.paid, [200]);
    assert.equal(view.savedMinor, 200_00);

    // Moved to another account: gone from the game.
    const { current } = { current: (await models.Account.findOne({ bankName: "HDFC" }))!.id as string };
    await call(`/transactions/${second}`, token, { method: "PATCH", body: { accountId: current } });
    assert.deepEqual((await read(token, game.id)).paid, []);
    await call(`/transactions/${second}`, token, { method: "PATCH", body: { accountId: savings } });
    assert.deepEqual((await read(token, game.id)).paid, [200]);

    // Taken off the board by hand: open again, and not claimed straight back.
    const removed = await call(`/savings-games/${game.id}/claims/${second}`, token, { method: "DELETE" });
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body.paid, []);
    assert.deepEqual((await read(token, game.id)).paid, []);
    // Counted again when asked.
    assert.deepEqual((await call(`/savings-games/${game.id}/ignored/${second}`, token, { method: "DELETE" })).body.paid, [200]);
  });

  it("a plan whose tile is paid alone is dropped, and a paid plan reopens when its transfer goes", async () => {
    const { token, savings } = await setUp();
    const game = (await start(token)).body;
    await call(`/savings-games/${game.id}/plans`, token, { body: { tiles: [10, 20] } });
    await transferIn(token, savings, 20);
    let view = await read(token, game.id);
    assert.deepEqual(view.paid, [20]);
    assert.deepEqual(view.plans, []);

    await call(`/savings-games/${game.id}/plans`, token, { body: { tiles: [10, 30] } });
    const forty = await transferIn(token, savings, 40);
    view = await read(token, game.id);
    assert.deepEqual(view.paid, [30, 20, 10]);
    await call(`/transactions/${forty}`, token, { method: "DELETE" });
    view = await read(token, game.id);
    assert.deepEqual(view.paid, [20]);
    assert.deepEqual(view.plans.map((p: Json) => p.tiles), [[30, 10]]);
    // Cancelled by hand.
    const cancelled = await call(`/savings-games/${game.id}/plans/${view.plans[0].id}`, token, { method: "DELETE" });
    assert.deepEqual(cancelled.body.plans, []);
  });

  it("leaves transfers from before the game started for the user to say", async () => {
    const { token, savings } = await setUp();
    const game = (await start(token)).body;
    await models.SavingsGame.updateOne({ _id: game.id }, { $set: { startedOn: `${year() + 1}-01-01` } });
    await transferIn(token, savings, 100);
    const view = await read(token, game.id);
    assert.deepEqual(view.paid, []);
    assert.equal(view.unmatched.length, 1);
    assert.equal(view.unmatched[0].beforeStart, true);
    assert.deepEqual(view.unmatched[0].split, [100]);
  });

  it("leaving stops the game and keeps its history; rejoining picks up from the ledger", async () => {
    const { token, savings } = await setUp();
    const game = (await start(token)).body;
    await transferIn(token, savings, 100);
    await call(`/savings-games/${game.id}/plans`, token, { body: { tiles: [50] } });

    const left = await call(`/savings-games/${game.id}/leave`, token, { body: {} });
    assert.equal(left.status, 200, JSON.stringify(left.body));
    assert.equal(left.body.status, "LEFT");
    assert.ok(left.body.leftAt);
    assert.deepEqual(left.body.paid, [100]);
    assert.deepEqual(left.body.claims.map((c: Json) => [c.tiles, c.label !== null, c.on !== null]), [[[100], true, true]]);
    assert.equal(left.body.suggestion, null);
    assert.equal(left.body.tomorrow, null);
    assert.deepEqual(left.body.plans, []);

    // Nothing more is matched, listed or changed while it is left.
    await transferIn(token, savings, 200);
    await transferIn(token, savings, 1_000);
    const frozen = await read(token, game.id);
    assert.deepEqual(frozen.paid, [100]);
    assert.deepEqual(frozen.unmatched, []);
    assert.equal((await call(`/savings-games/${game.id}/plans`, token, { body: { tiles: [7] } })).status, 409);
    // The claim is kept: the transfer stays the game's.
    assert.equal(await models.SavingsGameClaim.countDocuments({ gameId: game.id }), 1);

    const back = await call(`/savings-games/${game.id}/rejoin`, token, { body: {} });
    assert.equal(back.status, 200);
    assert.equal(back.body.status, "RUNNING");
    assert.deepEqual(back.body.paid, [200, 100]);
    assert.equal(back.body.unmatched.length, 1);

    // Leaving and releasing frees its transfers.
    const released = await call(`/savings-games/${game.id}/leave`, token, { body: { release: true } });
    assert.deepEqual(released.body.paid, []);
    assert.equal(await models.SavingsGameClaim.countDocuments({ gameId: game.id }), 0);
  });

  it("a user with no game is never matched", async () => {
    const { token, savings } = await setUp();
    await transferIn(token, savings, 100);
    const list = (await call("/savings-games", token)).body;
    assert.deepEqual(list.games, []);
    assert.equal(await models.SavingsGameClaim.countDocuments({}), 0);
  });

  it("one transfer is only ever counted by one game", async () => {
    const { user, token, savings } = await setUp();
    const game = (await start(token)).body;
    const hundred = await transferIn(token, savings, 100);
    assert.deepEqual((await read(token, game.id)).paid, [100]);

    // Another game on the same account (a later kind) never sees it...
    const { transfersInto } = await import("./savingsGames.service");
    const span = [`${year()}-01-01`, `${year()}-12-31`] as const;
    const account = new mongoose.Types.ObjectId(savings);
    const mine = await transfersInto(user._id, account, ...span, new mongoose.Types.ObjectId(game.id));
    const theirs = await transfersInto(user._id, account, ...span, new mongoose.Types.ObjectId());
    assert.deepEqual(mine.map((t) => t.id), [hundred]);
    assert.deepEqual(theirs, []);
    // ...and the store refuses a second claim on it outright.
    const [claim] = await models.SavingsGameClaim.find({}).lean();
    const { _id, ...copy } = claim;
    await assert.rejects(
      models.SavingsGameClaim.create({ ...copy, gameId: new mongoose.Types.ObjectId() }),
      (error: { code?: number }) => error.code === 11000
    );
    assert.ok(_id);
  });
});
