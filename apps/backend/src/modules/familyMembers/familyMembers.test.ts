import assert from "node:assert/strict";
import http from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose, { Types } from "mongoose";

process.env.DATABASE_URL ??= "mongodb://127.0.0.1:27017/spendlog_unused";
process.env.JWT_SECRET ??= "family-members-secret";

let mongod: MongoMemoryServer;
let server: http.Server;
let baseUrl: string;
let models: typeof import("../../models");
let signToken: (user: { id: string; email: string }) => string;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri("spendlog_family_members_test"));
  const [{ app }, auth, loaded] = await Promise.all([import("../../app"), import("../../middleware/auth"), import("../../models")]);
  models = loaded;
  signToken = auth.signSessionToken;
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await mongoose.disconnect();
  await mongod.stop();
});

let token: string;
let userId: Types.ObjectId;
let bankId: Types.ObjectId;
let count = 0;

beforeEach(async () => {
  await Promise.all([models.User.deleteMany({}), models.Transaction.deleteMany({}), models.FamilyMember.deleteMany({}), models.Contact.deleteMany({}), models.Account.deleteMany({})]);
  const email = `f${(count += 1)}@example.com`;
  const user = await models.User.create({ email, ledgerFrom: "2026-01" });
  userId = user._id;
  token = signToken({ id: userId.toString(), email });
  bankId = (await models.Account.create({ userId, bankName: "Federal Bank", last4: "5130", accountType: "BANK" }))._id;
});

async function call(path: string, init: { method?: string; body?: unknown } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : null) as any };
}

const pay = (body: Record<string, unknown>) =>
  call("/transactions", { body: { type: "DEBIT", amountMinor: 900_00, merchant: "Big Bazaar", occurredAt: new Date().toISOString(), ...body } });

describe("family members", () => {
  it("can be anyone, or a contact whose name and number they take", async () => {
    const mother = await call("/family-members", { body: { name: "Rashmita", relation: "Mother" } });
    assert.equal(mother.status, 201);
    assert.equal(mother.body.phone, null);

    const contact = await models.Contact.create({ userId, name: "Puku", phone: "9876543210" });
    const brother = await call("/family-members", { body: { relation: "Brother", contactId: contact._id.toString() } });
    assert.deepEqual([brother.body.name, brother.body.phone, brother.body.contactId], ["Puku", "9876543210", contact._id.toString()]);

    assert.equal((await call("/family-members", { body: { relation: "Sister" } })).status, 400, "no name and no contact");
  });

  it("splits a payment between them, owing nothing, and adds up what went on each", async () => {
    const mother = (await call("/family-members", { body: { name: "Rashmita", relation: "Mother" } })).body;
    const brother = (await call("/family-members", { body: { name: "Puku", relation: "Brother" } })).body;

    const groceries = await pay({ forFamily: [{ memberId: mother.id, amountMinor: 600_00 }, { memberId: brother.id, amountMinor: 300_00 }] });
    assert.equal(groceries.status, 201, JSON.stringify(groceries.body));
    assert.equal(groceries.body.countedAmountMinor, 900_00, "still the user's spending");
    await pay({ amountMinor: 200_00, merchant: "Chemist", forFamily: [{ memberId: mother.id, amountMinor: 200_00 }] });

    const spend = (await call("/family-members")).body;
    assert.deepEqual(spend.members.map((m: any) => [m.name, m.amountMinor, m.count]), [["Rashmita", 800_00, 2], ["Puku", 300_00, 1]]);
    assert.equal(spend.totalMinor, 1100_00);

    const forMother = (await call(`/transactions?familyMemberId=${mother.id}`)).body;
    assert.equal(forMother.items.length, 2);
    assert.equal((await call("/dashboard")).body.family.totalMinor, 1100_00);

    assert.equal((await pay({ forFamily: [{ memberId: mother.id, amountMinor: 901_00 }] })).status, 400, "more than the payment");
    await call(`/family-members/${brother.id}`, { method: "DELETE" });
    assert.deepEqual((await models.Transaction.findById(groceries.body.id).lean())!.forFamily.map((p) => p.amountMinor), [600_00]);
  });

  it("is kept through an edit that leaves it alone, and goes when it stops being a payment", async () => {
    const mother = (await call("/family-members", { body: { name: "Rashmita", relation: "Mother" } })).body;
    const row = (await pay({ forFamily: [{ memberId: mother.id, amountMinor: 900_00 }] })).body;
    await call(`/transactions/${row.id}`, { method: "PATCH", body: { note: "Diwali" } });
    assert.equal((await models.Transaction.findById(row.id).lean())!.forFamily.length, 1);
    assert.equal((await call(`/transactions/${row.id}`, { method: "PATCH", body: { amountMinor: 500_00 } })).status, 400);
    await call(`/transactions/${row.id}`, { method: "PATCH", body: { type: "CREDIT" } });
    assert.equal((await models.Transaction.findById(row.id).lean())!.forFamily.length, 0);
  });
});

describe("what a repeat payment most likely is", () => {
  const sms = (amount: string, to: string) => `Debited Rs ${amount} from a/c X5130 via UPI to ${to}. Ref 600000000001 -Federal Bank`;
  const row = (fields: Record<string, unknown>) =>
    models.Transaction.create({ userId, accountId: bankId, type: "DEBIT", amountMinor: 50_00, source: "SMS", occurredAt: new Date("2026-12-10T09:00:00+05:30"), ...fields });

  it("is the last one to the same UPI handle or QR, as it was named and filed, for the same family", async () => {
    const food = await models.Category.create({ userId, name: "Food & Dining" });
    const mother = await models.FamilyMember.create({ userId, name: "Rashmita", relation: "Mother" });
    await row({
      merchant: "Morning tea", categoryId: food._id, editedAt: new Date(),
      rawText: sms("40.00", "paytmqr6g6fjc@ptys"), amountMinor: 40_00, forFamily: [{ memberId: mother._id, amountMinor: 40_00 }],
    });
    const next = await row({ merchant: "paytmqr6g6fjc@ptys", rawText: sms("60.00", "paytmqr6g6fjc@ptys"), amountMinor: 60_00, occurredAt: new Date("2026-12-11T09:00:00+05:30") });

    const { body } = await call(`/transactions/${next._id}/suggest`);
    assert.equal(body.because, "upi");
    assert.equal(body.merchant, "Morning tea");
    assert.equal(body.categoryId, food._id.toString());
    assert.deepEqual(body.forFamily, [{ memberId: mother._id.toString(), amountMinor: 60_00 }]);
  });

  it("falls back to the same store, then the same amount from the same account", async () => {
    const groceries = await models.Category.create({ userId, name: "Groceries" });
    const health = await models.Category.create({ userId, name: "Health" });
    await row({ merchant: "MAA TARINI VARIETY", categoryId: groceries._id });
    await row({ merchant: "Somebody", amountMinor: 1234_00, categoryId: health._id });

    const store = await row({ merchant: "Maa Tarini Variety", occurredAt: new Date("2026-12-12T09:00:00+05:30") });
    assert.deepEqual([(await call(`/transactions/${store._id}/suggest`)).body.because, (await call(`/transactions/${store._id}/suggest`)).body.categoryId], ["payee", groceries._id.toString()]);

    const same = await row({ merchant: "UPIOUT/123", amountMinor: 1234_00, occurredAt: new Date("2026-12-12T09:00:00+05:30") });
    assert.equal((await call(`/transactions/${same._id}/suggest`)).body.because, "amount");

    const nothing = await row({ merchant: "Never seen", amountMinor: 7_00, occurredAt: new Date("2026-12-12T09:00:00+05:30") });
    assert.equal((await call(`/transactions/${nothing._id}/suggest`)).body.because, null);
  });

  it("offers the categories a merchant like the one being typed was filed under", async () => {
    const food = await models.Category.create({ userId, name: "Food & Dining" });
    const fun = await models.Category.create({ userId, name: "Entertainment" });
    await row({ merchant: "Swiggy", categoryId: food._id });
    await row({ merchant: "Swiggy Instamart", categoryId: food._id });
    await row({ merchant: "Swiggy Dineout", categoryId: fun._id });
    const { body } = await call("/transactions/categories-for?q=swig");
    assert.deepEqual(body.categories.map((c: any) => [c.categoryId, c.count]), [[food._id.toString(), 2], [fun._id.toString(), 1]]);
  });

  it("is a gold SIP's instalment when it is that month's amount near its day, whichever card paid and however the bank named the shop", async () => {
    await models.MetalHolding.deleteMany({});
    const investments = await models.Category.create({ userId, name: "Investments" });
    const card = (await models.Account.create({ userId, bankName: "BOBCARD", last4: "5380", accountType: "CARD" }))._id;
    const plan = await models.MetalHolding.create({
      userId, name: "Tanishq Gold EMI", purity: "22K", openingGrams: 2.4, openingAt: new Date("2026-11-01T00:00:00+05:30"),
      sip: { amountMinor: 8_000_00, dayOfMonth: 2, startOn: "2026-07-02", endOn: "2027-04-30", steps: [{ fromOn: "2026-07-02", amountMinor: 8_000_00, dayOfMonth: 2 }] },
    });

    // The first, before anything was marked: the plan alone says what it is.
    const first = await row({ merchant: "TITANINDUSTRIESLIM", amountMinor: 8_000_00, occurredAt: new Date("2026-11-02T14:08:00+05:30") });
    const offered = (await call(`/transactions/${first._id}/suggest`)).body;
    assert.equal(offered.because, "metal_sip");
    assert.deepEqual(offered.metalBuys, [{ holdingId: plan._id.toString(), amountMinor: 8_000_00 }]);
    assert.equal(offered.merchant, null);

    // Marked, named and filed; the next month's, from another card, is offered all of that.
    await models.Transaction.updateOne(
      { _id: first._id },
      { merchant: "Tanishq Gold Emi", categoryId: investments._id, editedAt: new Date(), metalBuys: [{ holdingId: plan._id, grams: 0.6165, rateMinor: 12_976_97, amountMinor: 8_000_00 }] }
    );
    const next = await row({ accountId: card, merchant: "titancompany", amountMinor: 8_000_00, occurredAt: new Date("2026-12-04T17:57:00+05:30") });
    const body = (await call(`/transactions/${next._id}/suggest`)).body;
    assert.deepEqual(
      [body.because, body.merchant, body.categoryId, body.metalBuys],
      ["metal_sip", "Tanishq Gold Emi", investments._id.toString(), [{ holdingId: plan._id.toString(), amountMinor: 8_000_00 }]]
    );

    // Not a month already paid, nor far from the plan's day.
    const again = await row({ accountId: card, merchant: "Someone", amountMinor: 8_000_00, occurredAt: new Date("2026-11-04T10:00:00+05:30") });
    assert.notEqual((await call(`/transactions/${again._id}/suggest`)).body.because, "metal_sip");
    const midMonth = await row({ accountId: card, merchant: "Someone", amountMinor: 8_000_00, occurredAt: new Date("2026-12-18T10:00:00+05:30") });
    assert.notEqual((await call(`/transactions/${midMonth._id}/suggest`)).body.because, "metal_sip");
  });
});
