import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose, { Types } from "mongoose";
import { Account, Category, Transaction, User } from "../models";
import { ingestRawMessage } from "./ingest";
import { splitMergedPayments } from "../modules/transactions/transactions.referenceSplit";
import { mergeReportedTwice, redateFromMessages } from "../modules/transactions/transactions.statedTime";

// Messages and their times as the user's phone and mailbox delivered them.
let mongod: MongoMemoryServer;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri("spendlog_references_test"));
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([Transaction.deleteMany({}), Account.deleteMany({}), Category.deleteMany({}), User.deleteMany({})]);
});

async function makeUser(): Promise<Types.ObjectId> {
  const user = await User.create({ email: `r${Date.now()}${Math.random()}@example.com`, name: "Test", ledgerFrom: "2026-01" });
  return user._id;
}

const ist = (wall: string) => new Date(`${wall}+05:30`);

const hdfcSms = (ref: string) =>
  `Credit Alert! Rs.350.00 credited to HDFC Bank A/c XX8342 on 23-10-26 from VPA *22-2@okicici (UPI ${ref}) `;
const HDFC_EMAIL =
  "Dear Customer, Greetings from HDFC Bank! We&#39;re writing to inform you that Rs.350.00 has been successfully " +
  "credited to your HDFC Bank account ending in 8342. Transaction Details: a. Date: 23-10-26 b";

type Message = { rawText: string; source: "SMS" | "EMAIL"; sourceRef: string; receivedAt: Date; detailText?: string };

async function deliver(userId: Types.ObjectId, messages: Message[]) {
  for (const message of messages) await ingestRawMessage({ userId, ...message });
}

describe("two payments alike in everything but their reference", () => {
  it("keeps two Rs 350 credits apart, each with its SMS twice and its email", async () => {
    const userId = await makeUser();
    // The real arrival order: the first email before its SMS, each SMS
    // delivered twice, the second payment's messages interleaved.
    await deliver(userId, [
      { rawText: HDFC_EMAIL, source: "EMAIL", sourceRef: "mail-1", receivedAt: ist("2026-10-23T11:12:50") },
      { rawText: hdfcSms("666285487168"), source: "SMS", sourceRef: "VM-1", receivedAt: ist("2026-10-23T11:12:52") },
      { rawText: hdfcSms("666291491063"), source: "SMS", sourceRef: "AD-1", receivedAt: ist("2026-10-23T11:25:37") },
      { rawText: hdfcSms("666285487168"), source: "SMS", sourceRef: "VM-2", receivedAt: ist("2026-10-23T11:12:53") },
      { rawText: HDFC_EMAIL, source: "EMAIL", sourceRef: "mail-2", receivedAt: ist("2026-10-23T11:25:37") },
      { rawText: hdfcSms("666291491063"), source: "SMS", sourceRef: "AD-2", receivedAt: ist("2026-10-23T11:25:41") },
    ]);

    const rows = await Transaction.find({ userId }).sort({ occurredAt: 1 });
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map((row) => row.sources.length), [3, 3]);
    assert.deepEqual(rows.map((row) => row.reference), ["666285487168", "666291491063"]);
    assert.deepEqual(rows[0].sources.map((entry) => entry.sourceRef).sort(), ["VM-1", "VM-2", "mail-1"]);
    assert.deepEqual(rows[1].sources.map((entry) => entry.sourceRef).sort(), ["AD-1", "AD-2", "mail-2"]);
  });

  it("joins an SMS and the email that quotes the same reference 40 minutes later", async () => {
    const userId = await makeUser();
    await deliver(userId, [
      { rawText: hdfcSms("666285487168"), source: "SMS", sourceRef: "sms", receivedAt: ist("2026-10-23T10:00:00") },
      {
        rawText: HDFC_EMAIL,
        source: "EMAIL",
        sourceRef: "mail",
        receivedAt: ist("2026-10-23T10:40:00"),
        detailText: `${HDFC_EMAIL}. Amount: Rs.350.00 c. UPI Reference Number: 666285487168 d. From VPA`,
      },
    ]);
    const rows = await Transaction.find({ userId });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].sources.length, 2);
  });
});

describe("the time a message says the money moved", () => {
  const jupiter = (when: string, ref: string) =>
    `Rs.172.00 debited to your Edge CSB Bank RuPay Credit Card ending 6623 on 10/23/26, ${when} - (UPI Ref no.${ref}).`;

  it("stores the stated time, not the late arrival", async () => {
    const userId = await makeUser();
    const result = await ingestRawMessage({
      userId,
      rawText: jupiter("1:39 AM", "629632671192"),
      source: "SMS",
      sourceRef: null,
      receivedAt: ist("2026-10-23T05:15:00"),
    });
    assert.deepEqual(result.transaction?.occurredAt, ist("2026-10-23T01:39:00"));
    assert.deepEqual(result.transaction?.sources[0].receivedAt, ist("2026-10-23T05:15:00"));
  });

  it("keeps two payments apart when their texts state different times, however close they arrived", async () => {
    const userId = await makeUser();
    const text = (when: string) => `Rs 20.00 debited from A/c XX5130 on 23-10-26 ${when} via UPI to SHOP`;
    await deliver(userId, [
      { rawText: text("01:39"), source: "SMS", sourceRef: "a", receivedAt: ist("2026-10-23T05:15:00") },
      { rawText: text("03:10"), source: "SMS", sourceRef: "b", receivedAt: ist("2026-10-23T05:15:02") },
    ]);
    assert.equal(await Transaction.countDocuments({ userId }), 2);
  });

  it("pairs a late SMS stating its time with an email that states none, by when they arrived", async () => {
    const userId = await makeUser();
    await deliver(userId, [
      { rawText: "Rs 20.00 debited from A/c XX5130 on 23-10-26 01:39 via UPI to SHOP", source: "SMS", sourceRef: "s", receivedAt: ist("2026-10-23T05:15:00") },
      { rawText: "Dear Customer, Rs.20.00 has been debited from account XX5130 to SHOP", source: "EMAIL", sourceRef: "e", receivedAt: ist("2026-10-23T05:16:00") },
    ]);
    const rows = await Transaction.find({ userId });
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0].occurredAt, ist("2026-10-23T01:39:00"));
  });
});

describe("repairs for rows stored before", () => {
  it("splits a row two payments were merged into, keeping what the user gave it", async () => {
    const userId = await makeUser();
    const category = await Category.create({ userId, name: "Friends", type: "INCOME", color: "#000", icon: "people" });
    const entry = (rawText: string, source: "SMS" | "EMAIL", sourceRef: string, wall: string) => ({
      rawText,
      source,
      sourceRef,
      receivedAt: ist(wall),
    });
    const merged = await Transaction.create({
      userId,
      amountMinor: 35000,
      type: "CREDIT",
      source: "SMS",
      rawText: hdfcSms("666285487168"),
      occurredAt: ist("2026-10-23T11:12:52"),
      categoryId: category._id,
      note: "Rent share",
      editedAt: ist("2026-10-24T22:43:04"),
      sources: [
        entry(hdfcSms("666285487168"), "SMS", "VM-1", "2026-10-23T11:12:52"),
        entry(HDFC_EMAIL, "EMAIL", "mail-1", "2026-10-23T11:12:50"),
        entry(hdfcSms("666291491063"), "SMS", "AD-1", "2026-10-23T11:25:37"),
        entry(HDFC_EMAIL, "EMAIL", "mail-2", "2026-10-23T11:25:37"),
        entry(hdfcSms("666291491063"), "SMS", "AD-2", "2026-10-23T11:25:41"),
        entry(hdfcSms("666285487168"), "SMS", "VM-2", "2026-10-23T11:12:53"),
      ],
    });

    assert.equal(await splitMergedPayments(userId), 1);
    const rows = await Transaction.find({ userId }).sort({ occurredAt: 1 });
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map((row) => row.sources.length), [3, 3]);
    assert.equal(rows[0].id, merged.id);
    assert.deepEqual(rows[0].occurredAt, ist("2026-10-23T11:12:52"), "a time set by hand stays");
    assert.deepEqual(rows[1].occurredAt, ist("2026-10-23T11:25:37"));
    assert.deepEqual(rows.map((row) => row.reference), ["666285487168", "666291491063"]);
    for (const row of rows) {
      assert.equal(String(row.categoryId), String(category._id));
      assert.equal(row.note, "Rent share");
      assert.equal(row.countedAmountMinor, 35000);
    }
    // Run twice, nothing more happens.
    assert.equal(await splitMergedPayments(userId), 0);
    assert.equal(await Transaction.countDocuments({ userId }), 2);
  });

  it("splits a row marked as a contact paying back, leaving its refund allocation on the original", async () => {
    const userId = await makeUser();
    const contactId = new Types.ObjectId();
    const refunded = new Types.ObjectId();
    const entry = (ref: string, sourceRef: string, wall: string) => ({
      rawText: hdfcSms(ref),
      source: "SMS" as const,
      sourceRef,
      receivedAt: ist(wall),
    });
    const merged = await Transaction.create({
      userId,
      amountMinor: 35000,
      type: "CREDIT",
      source: "SMS",
      occurredAt: ist("2026-10-23T11:12:52"),
      isSettlement: true,
      people: [{ contactId, amountMinor: 35000 }],
      refundOf: [{ transactionId: refunded, amountMinor: 33097 }],
      editedAt: ist("2026-10-24T22:43:04"),
      kindEditedAt: ist("2026-10-24T22:43:04"),
      sources: [entry("666285487168", "VM-1", "2026-10-23T11:12:52"), entry("666291491063", "AD-1", "2026-10-23T11:25:37")],
    });

    assert.equal(await splitMergedPayments(userId), 1);
    const twin = await Transaction.findOne({ userId, _id: { $ne: merged._id } }).orFail();
    const original = await Transaction.findById(merged._id).orFail();
    assert.equal(twin.isSettlement, true);
    assert.deepEqual(twin.people.map((p) => [String(p.contactId), p.amountMinor]), [[String(contactId), 35000]]);
    assert.equal(twin.refundOf.length, 0);
    assert.equal(original.refundOf.length, 1);
    assert.equal(twin.reference, "666291491063");
  });

  it("writes references onto rows that never had them", async () => {
    const userId = await makeUser();
    const row = await Transaction.create({
      userId,
      amountMinor: 35000,
      type: "CREDIT",
      source: "SMS",
      occurredAt: ist("2026-10-23T11:12:52"),
      sources: [{ source: "SMS", rawText: hdfcSms("666285487168"), receivedAt: ist("2026-10-23T11:12:52") }],
    });
    await splitMergedPayments(userId);
    const after = await Transaction.findById(row._id).orFail();
    assert.equal(after.reference, "666285487168");
    assert.equal(after.referenceKind, "RRN");
    assert.equal(after.sources[0].reference, "666285487168");
  });

  it("moves rows to the time their message states, leaving edited ones alone", async () => {
    const userId = await makeUser();
    const text = "Rs.172.00 debited to your Edge CSB Bank RuPay Credit Card ending 6623 on 10/23/26, 1:39 AM - (UPI Ref no.629632671192).";
    const arrived = ist("2026-10-23T05:15:00");
    const base = { userId, amountMinor: 17200, type: "DEBIT" as const, source: "SMS" as const, rawText: text, occurredAt: arrived };
    const plain = await Transaction.create({ ...base, sources: [{ source: "SMS", rawText: text, receivedAt: arrived }] });
    const edited = await Transaction.create({
      ...base,
      editedAt: new Date(),
      sources: [{ source: "SMS", rawText: text, receivedAt: arrived }],
    });

    assert.equal(await redateFromMessages(userId), 1);
    assert.deepEqual((await Transaction.findById(plain._id).orFail()).occurredAt, ist("2026-10-23T01:39:00"));
    assert.deepEqual((await Transaction.findById(edited._id).orFail()).occurredAt, arrived);
    assert.equal(await redateFromMessages(userId), 0, "a second pass changes nothing");
  });

  it("merges a payment kept twice because its email's time was cut short, keeping the category given", async () => {
    const userId = await makeUser();
    const card = new Types.ObjectId();
    const category = new Types.ObjectId();
    const sms = await Transaction.create({
      userId, accountId: card, amountMinor: 14600, type: "DEBIT", source: "SMS", merchant: "SWIGGY",
      occurredAt: ist("2026-10-17T21:37:08"),
      sources: [{ source: "SMS", rawText: "Spent Rs.146 On HDFC Bank Card 1377 At SWIGGY PVT LTD FOOD1 On 2026-10-17:21:37:04.", receivedAt: ist("2026-10-17T21:37:08") }],
    });
    // The email, at its arrival: Gmail's preview stops at "21:37:".
    const email = await Transaction.create({
      userId, accountId: card, amountMinor: 14600, type: "DEBIT", source: "EMAIL", merchant: "SWIGGY",
      categoryId: category, editedAt: new Date(),
      occurredAt: ist("2026-10-18T01:46:38"),
      sources: [{
        source: "EMAIL",
        rawText: "Rs. 146.00 has been debited from your HDFC Bank Credit Card ending 1377 towards SWIGGY PVT LTD FOOD1 on 17 Oct, 2026 at 21:37:",
        receivedAt: ist("2026-10-18T01:46:38"),
      }],
    });
    // Same amount the next morning: another payment, left alone.
    const other = await Transaction.create({
      userId, accountId: card, amountMinor: 14600, type: "DEBIT", source: "SMS",
      occurredAt: ist("2026-10-18T09:00:00"),
      sources: [{ source: "SMS", rawText: "Spent Rs.146 On HDFC Bank Card 1377 At SWIGGY On 2026-10-18:09:00:00.", receivedAt: ist("2026-10-18T09:00:00") }],
    });

    assert.equal(await mergeReportedTwice(userId), 1);
    assert.equal(await Transaction.exists({ _id: email._id }), null);
    const kept = await Transaction.findById(sms._id).orFail();
    assert.equal(kept.sources.length, 2);
    assert.equal(kept.categoryId?.toString(), category.toString());
    assert.equal(kept.mergedFrom.length, 1, "kept verbatim, so it can be split back out");
    assert.ok(await Transaction.exists({ _id: other._id }));
    assert.equal(await mergeReportedTwice(userId), 0, "a second pass changes nothing");
  });
});

describe("the same amount on two cards, minutes apart", () => {
  const ICICI_SMS =
    "INR 450.00 spent using ICICI Bank Card XX2009 on 19-Dec-26 on RAZ*CRUNCHYROLL. Avl Limit: INR 70,890.68. If not you, call 1800 2662/SMS BLOCK 2009 to 9215676766.";
  const HDFC_SMS =
    "Amount Spent: Rs.450 with HDFC Bank Credit Card 9249 at RAZ*CRUNCHYROLL INDIA on 2026-12-19:22:52:16 This transaction was completed without any additional authentication factor mandated by RBI. Not You? To Block and Reissue, please call 18002586161 or SMS BLOCK CC 9249 to 7308080808";
  const HDFC_MAIL = "Thank you for using your HDFC Bank Card XX9249 for Rs. 450.0 at RAZ*CRUNCHYROLL INDIA on 19-12-2026 22:52:17";
  const ICICI_MAIL =
    "Your ICICI Bank Credit Card XX2009 has been used for a transaction of INR 450.00 on Dec 19, 2026 at 10:50:36 PM. Info: RAZ*CRUNCHYROLL INDIA PRI.";
  const icici: Message = { rawText: ICICI_SMS, source: "SMS", sourceRef: "AX-1", receivedAt: ist("2026-12-19T22:50:53") };
  const hdfc: Message = { rawText: HDFC_SMS, source: "SMS", sourceRef: "JD-1", receivedAt: ist("2026-12-19T22:52:21") };
  const iciciMail: Message = { rawText: ICICI_MAIL, source: "EMAIL", sourceRef: "m-1", receivedAt: ist("2026-12-19T22:50:50") };
  const hdfcMail: Message = { rawText: HDFC_MAIL, source: "EMAIL", sourceRef: "m-2", receivedAt: ist("2026-12-19T22:52:26") };

  for (const [name, order] of [
    ["SMS first", [icici, hdfc, iciciMail, hdfcMail]],
    ["email first", [iciciMail, hdfcMail, icici, hdfc]],
  ] as const) {
    it(`is two payments, each with its SMS and its email (${name})`, async () => {
      const userId = await makeUser();
      await deliver(userId, [...order]);

      const rows = await Transaction.find({ userId }).sort({ occurredAt: 1 }).populate<{ accountId: { last4: string } }>("accountId");
      assert.deepEqual(rows.map((row) => row.accountId.last4), ["2009", "9249"]);
      assert.deepEqual(rows[0].sources.map((entry) => entry.sourceRef).sort(), ["AX-1", "m-1"]);
      assert.deepEqual(rows[1].sources.map((entry) => entry.sourceRef).sort(), ["JD-1", "m-2"]);
    });
  }

  it("still finds a row the user moved to another account", async () => {
    const userId = await makeUser();
    await deliver(userId, [icici]);
    const other = await Account.create({ userId, bankName: "HDFC Bank", last4: "1377", accountType: "CARD" });
    await Transaction.updateOne({ userId }, { $set: { accountId: other._id, editedAt: new Date() } });
    await deliver(userId, [iciciMail]);
    assert.equal(await Transaction.countDocuments({ userId }), 1);
  });
});
