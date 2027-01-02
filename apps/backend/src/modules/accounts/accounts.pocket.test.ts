import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose, { Types } from "mongoose";

/* Pocket money is the holder's spending, never the user's own, and nothing of the user's waits for it. */

process.env.DATABASE_URL ??= "mongodb://127.0.0.1:27017/spendlog_unused";
process.env.JWT_SECRET ??= "pocket-test-secret";

let mongod: MongoMemoryServer;
let models: typeof import("../../models");
let pocket: typeof import("./accounts.pocket");
let notes: typeof import("../family/family.pocketNotes");
let rewards: typeof import("../rewards/rewards.service");
let ledger: typeof import("../games/savingsGames.ledger");

const at = (day: string, hour = 12) => new Date(`${day}T${String(hour).padStart(2, "0")}:00:00+05:30`);

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri("spendlog_pocket_test"));
  models = await import("../../models");
  pocket = await import("./accounts.pocket");
  notes = await import("../family/family.pocketNotes");
  rewards = await import("../rewards/rewards.service");
  ledger = await import("../games/savingsGames.ledger");
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  await Promise.all([models.Transaction, models.Account, models.User, models.RewardEvent].map((m) => (m as typeof models.User).deleteMany({})));
});

async function setUp() {
  const user = await models.User.create({ email: `${new Types.ObjectId()}@example.com`, salaryDay: 15 });
  const mine = await models.Account.create({ userId: user._id, bankName: "Jupiter", last4: "5130", accountType: "BANK" });
  const kids = await models.Account.create({ userId: user._id, bankName: "Federal", last4: "3295", accountType: "BANK", pocketMoney: { holder: "Puku", limitMinor: 1_500_00, renewDay: 5 } });
  const pay = (accountId: Types.ObjectId, rupees: number, when: Date, extra = {}) =>
    models.Transaction.create({ userId: user._id, accountId, type: "DEBIT", amountMinor: rupees * 100, occurredAt: when, source: "SMS", merchant: "Shop", ...extra });
  return { user, mine, kids, pay };
}

describe("pocket money", () => {
  it("counts as none of the user's spending, however it is written or moved", async () => {
    const { mine, kids, pay } = await setUp();
    const row = await pay(kids._id, 40, at("2027-01-01"));
    assert.deepEqual([row.isPocketMoney, row.countedAmountMinor, row.countedReason], [true, 0, "POCKET_MONEY"]);
    const own = await pay(mine._id, 70, at("2027-01-01"));
    assert.deepEqual([own.isPocketMoney, own.countedAmountMinor], [false, 70_00]);
    // Moved by an edit, both ways.
    const moved = await models.Transaction.findOneAndUpdate({ _id: own._id }, { $set: { accountId: kids._id } }, { new: true });
    assert.deepEqual([moved!.isPocketMoney, moved!.countedAmountMinor], [true, 0]);
    const back = await models.Transaction.findOneAndUpdate({ _id: own._id }, { $set: { accountId: mine._id } }, { new: true });
    assert.deepEqual([back!.isPocketMoney, back!.countedAmountMinor], [false, 70_00]);
    // Naming it changes nothing about whose it is; stopping the allowance keeps what was spent on it.
    await models.Account.updateOne({ _id: kids._id }, { $set: { pocketMoney: null } });
    const named = await models.Transaction.findOneAndUpdate({ _id: row._id }, { $set: { note: "Chips" } }, { new: true });
    assert.equal(named!.countedAmountMinor, 0);
    assert.equal((await pay(kids._id, 40, at("2027-01-02"))).countedAmountMinor, 40_00);
  });

  it("marks what was already there, from when the allowance began", async () => {
    const { user, mine, pay } = await setUp();
    await pay(mine._id, 500, at("2026-11-20"));
    await pay(mine._id, 30, at("2027-01-06"));
    const kept = pocket.pocketToKeep({ holder: "Puku", limitMinor: 1, renewDay: 5 }, null, at("2027-01-10"));
    assert.equal(kept.since!.toISOString(), at("2027-01-05", 0).toISOString());
    assert.equal(pocket.pocketToKeep({ holder: "P", limitMinor: 2, renewDay: 9 }, kept, at("2027-06-10")).since, kept.since);
    await models.Account.updateOne({ _id: mine._id }, { $set: { pocketMoney: kept } });
    assert.equal(await pocket.markPocketMoney(user._id), 1);
    assert.equal(await pocket.markPocketMoney(user._id), 0);
    const rows = await models.Transaction.find({ userId: user._id }).sort({ occurredAt: 1 }).lean();
    assert.deepEqual(rows.map((r) => r.countedAmountMinor), [500_00, 0]);
  });

  it("ten of them leave the day a no-spend day, and the user's points do not wait for them", async () => {
    const { user, mine, kids, pay } = await setUp();
    for (let i = 0; i < 10; i += 1) await pay(kids._id, 20, at("2027-01-01", 9 + i));
    assert.equal((await ledger.paymentsBetween(user._id, "2027-01-01", "2027-01-01")).length, 0);

    const category = await models.Category.create({ userId: user._id, name: "Food", direction: "OUT" });
    await pay(mine._id, 90, at("2027-01-02"), { categoryId: category._id });
    await pay(kids._id, 20, at("2027-01-02"));
    await rewards.rewardsFor(user._id, at("2027-01-03"), "2027-01-03");
    assert.equal(await models.RewardEvent.countDocuments({ userId: user._id, kind: "SORTED", ref: "2027-01-02" }), 1);
  });

  it("reminds the kid from 10 pm and tells the parent from 10 am, never at another hour", async () => {
    await models.JobRun.deleteMany({});
    const ran = async () => (await models.JobRun.find({ ranAt: { $ne: null } }).sort({ key: 1 }).lean()).map((job) => job.key);
    await notes.runPocketNotes(at("2027-01-02", 9));
    assert.deepEqual(await ran(), []);
    await notes.runPocketNotes(at("2027-01-02", 15));
    assert.deepEqual(await ran(), ["pocketUnnamedNotes"]);
    await notes.runPocketNotes(at("2027-01-02", 22));
    assert.deepEqual(await ran(), ["kidNameReminders", "pocketUnnamedNotes"]);
  });

  it("is the kid's to name: counted for them, and told apart from the parent's", async () => {
    const { user, kids, pay } = await setUp();
    await pay(kids._id, 20, at("2027-01-01"));
    await pay(kids._id, 20, at("2026-11-01"));
    await pay(kids._id, 500, at("2027-01-01"), { type: "CREDIT" });
    assert.equal(await models.Transaction.countDocuments(notes.unnamedFilter(user._id, [kids._id], at("2027-01-02"))), 1);
    assert.equal(notes.kidNote(1).title, "1 payment to name");
    assert.equal(notes.parentNote("Puku", 3, "coach").title, "Puku: 3 payments not named yet");
    // No phone signed in and no Firebase here: nothing sent, nothing thrown.
    assert.equal(await notes.remindKids(at("2027-01-02")), 0);
    assert.equal(await notes.tellParents(at("2027-01-02")), 0);
  });
});
