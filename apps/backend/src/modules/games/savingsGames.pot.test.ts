import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose, { Types } from "mongoose";

/* Money the savings games put away: protected, and asked for when it is taken out. */

process.env.DATABASE_URL ??= "mongodb://127.0.0.1:27017/spendlog_unused";
process.env.JWT_SECRET ??= "pot-test-secret";

let mongod: MongoMemoryServer;
let models: typeof import("../../models");
let pot: typeof import("./savingsGames.pot");
let service: typeof import("./savingsGames.service");

const at = (day: string, hour = 12) => new Date(`${day}T${String(hour).padStart(2, "0")}:00:00+05:30`);

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri("spendlog_pot_test"));
  models = await import("../../models");
  pot = await import("./savingsGames.pot");
  service = await import("./savingsGames.service");
  await models.SavingsGameClaim.init();
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  await Promise.all([models.SavingsGame, models.SavingsGameClaim, models.Transaction, models.Account, models.User].map((m) => (m as typeof models.User).deleteMany({})));
});

async function setUp(opening = 1_000) {
  const user = await models.User.create({ email: `${new Types.ObjectId()}@example.com`, salaryDay: 15 });
  const savings = await models.Account.create({
    userId: user._id, bankName: "HDFC", last4: "8342", accountType: "BANK", isSavings: true,
    openingBalanceMinor: opening * 100, openingBalanceAt: at("2026-12-20"),
  });
  const current = await models.Account.create({ userId: user._id, bankName: "Jupiter", last4: "5130", accountType: "BANK" });
  const game = await models.SavingsGame.create({ userId: user._id, kind: "DAY_365", year: 2027, multiplier: 1, accountId: savings._id, startedOn: "2027-01-01" });
  const into = (rupees: number, when: Date) =>
    models.Transaction.create({ userId: user._id, accountId: savings._id, transferAccountId: current._id, type: "CREDIT", isTransfer: true, amountMinor: rupees * 100, occurredAt: when, source: "SMS", merchant: "inform you that Rs" });
  const out = (rupees: number, when: Date) =>
    models.Transaction.create({ userId: user._id, accountId: savings._id, type: "DEBIT", amountMinor: rupees * 100, occurredAt: when, source: "SMS", merchant: "Shop" });
  const read = (when: Date) => service.withGame(user._id, game._id.toString(), undefined, when);
  const the = async (when: Date) => (await pot.potsOf(user._id, when))[0];
  return { user, savings, game, into, out, read, the };
}

describe("savings pot", () => {
  it("says what the games saved, apart from the other money in the account", async () => {
    const { into, read, the } = await setUp();
    await into(360, at("2027-01-01"));
    await into(350, at("2027-01-02"));
    const view = await read(at("2027-01-02", 20));
    assert.deepEqual(view.paid, [360, 350]);
    // Named by where it came from, not the bank's wording.
    assert.equal(view.claims[0].label, "From Jupiter ••5130");
    const p = await the(at("2027-01-02", 20));
    assert.deepEqual([p.gamesMinor, p.balanceMinor, p.otherMinor, p.putBackMinor], [710_00, 1_710_00, 1_000_00, 0]);
    assert.deepEqual(p.games.map((g) => [g.name, g.savedMinor]), [["365 Challenge", 710_00]]);
  });

  it("asks for nothing while the other money covers it, then for exactly the gap", async () => {
    const { into, out, read, the } = await setUp();
    await into(360, at("2027-01-01"));
    await into(350, at("2027-01-02"));
    await out(1_000, at("2027-01-03"));
    await read(at("2027-01-03", 20));
    assert.equal((await the(at("2027-01-03", 20))).putBackMinor, 0);
    await out(300, at("2027-01-04"));
    const short = await the(at("2027-01-04", 20));
    assert.deepEqual([short.balanceMinor, short.putBackMinor, short.since, short.worstMinor], [410_00, 300_00, "2027-01-04", 300_00]);
  });

  it("money put back closes the gap and pays no tile, until it is closed", async () => {
    const { into, out, read, the } = await setUp(0);
    await into(360, at("2027-01-01"));
    await into(350, at("2027-01-02"));
    await read(at("2027-01-02", 20));
    await out(300, at("2027-01-04"));
    await into(100, at("2027-01-05"));
    let view = await read(at("2027-01-05", 20));
    assert.deepEqual(view.paid, [360, 350]);
    assert.deepEqual(view.putBack.map((t) => t.amountMinor), [100_00]);
    assert.equal(view.unmatched.length, 0);
    let p = await the(at("2027-01-05", 20));
    assert.deepEqual([p.putBackMinor, p.worstMinor, p.gamesMinor], [200_00, 300_00, 710_00]);
    await into(200, at("2027-01-06"));
    await into(250, at("2027-01-07"));
    view = await read(at("2027-01-07", 20));
    // Whole again after the 200, so the 250 saves more.
    assert.deepEqual(view.paid, [360, 350, 250]);
    assert.deepEqual(view.putBack.map((t) => t.amountMinor), [200_00, 100_00]);
    p = await the(at("2027-01-07", 20));
    assert.deepEqual([p.putBackMinor, p.since, p.gamesMinor, p.balanceMinor], [0, null, 960_00, 960_00]);
    // The same answer however often it is read.
    assert.deepEqual((await read(at("2027-01-08"))).paid, [360, 350, 250]);
  });

  it("a planned transfer pays its tiles even while short, and a put-back can be counted by hand", async () => {
    const { user, game, into, out, read, the } = await setUp(0);
    await into(360, at("2027-01-01"));
    await read(at("2027-01-01", 20));
    await out(360, at("2027-01-03"));
    await service.withGame(user._id, game._id.toString(), (state) => service.addPlan(state, [200], at("2027-01-04")), at("2027-01-04"));
    await into(200, at("2027-01-04", 15));
    assert.deepEqual((await read(at("2027-01-04", 20))).paid, [360, 200]);
    assert.equal((await the(at("2027-01-04", 20))).putBackMinor, 360_00);
    const back = await into(50, at("2027-01-05"));
    assert.equal((await read(at("2027-01-05", 20))).putBack.length, 1);
    const counted = await service.withGame(user._id, game._id.toString(), (state, transfers) => service.claimTiles(state, transfers.find((t) => t.id === back.id), [50], "CHOSEN", at("2027-01-05", 21)), at("2027-01-05", 21));
    assert.deepEqual(counted.paid, [360, 200, 50]);
    assert.equal(counted.putBack.length, 0);
  });

  it("protects only running games, and says nothing without a balance to go by", async () => {
    const { user, savings, game, into, out, read } = await setUp(0);
    await into(360, at("2027-01-01"));
    await read(at("2027-01-01", 20));
    await out(360, at("2027-01-03"));
    assert.equal((await pot.potsOf(user._id, at("2027-01-03", 20)))[0].putBackMinor, 360_00);
    assert.deepEqual(await pot.potsOf(user._id, at("2028-01-01")), []);
    await models.Account.updateOne({ _id: savings._id }, { $set: { openingBalanceMinor: null, openingBalanceAt: null } });
    const blind = (await pot.potsOf(user._id, at("2027-01-03", 20)))[0];
    assert.deepEqual([blind.balanceMinor, blind.putBackMinor, blind.gamesMinor], [null, 0, 360_00]);
    await models.SavingsGame.updateOne({ _id: game._id }, { $set: { leftAt: at("2027-01-04") } });
    assert.deepEqual(await pot.potsOf(user._id, at("2027-01-04", 20)), []);
  });

  it("is said once a day, again when it grows, and never at night", async () => {
    const { user, into, out, read } = await setUp(0);
    await into(360, at("2027-01-01"));
    await read(at("2027-01-01", 20));
    await out(100, at("2027-01-03"));
    const said = async () => (await models.User.findById(user._id).lean())!.putBackSaid;
    await pot.runPutBackNotices(at("2027-01-03", 23));
    assert.equal(await said(), null);
    await pot.runPutBackNotices(at("2027-01-03", 13));
    assert.deepEqual(await said(), { day: "2027-01-03", minor: 100_00 });
    await out(50, at("2027-01-03", 14));
    await pot.runPutBackNotices(at("2027-01-03", 15));
    assert.deepEqual(await said(), { day: "2027-01-03", minor: 150_00 });
    await into(150, at("2027-01-04"));
    await pot.runPutBackNotices(at("2027-01-04", 13));
    assert.equal(await said(), null);
    assert.match(pot.putBackNotice({ accountLabel: "HDFC ••8342", putBackMinor: 1_200_00, gamesMinor: 5_000_00 }, "coach").title, /Put ₹1,200 back/);
  });
});
