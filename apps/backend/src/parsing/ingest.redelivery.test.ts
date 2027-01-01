import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose, { Types } from "mongoose";
import { Account, Category, Transaction, User } from "../models";
import { alertSentence } from "./emailAlert";
import { ingestRawMessage } from "./ingest";
import { parseTransactionText } from "./parser";

let mongod: MongoMemoryServer;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri("spendlog_redelivery_test"));
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([Transaction.deleteMany({}), Account.deleteMany({}), Category.deleteMany({}), User.deleteMany({})]);
});

async function makeUser(): Promise<Types.ObjectId> {
  const user = await User.create({ email: `d${Date.now()}${Math.random()}@example.com`, name: "Test", ledgerFrom: "2026-01" });
  return user._id;
}

const ist = (wall: string) => new Date(`${wall}+05:30`);
const sms = (userId: Types.ObjectId, rawText: string, at: string) =>
  ingestRawMessage({ userId, rawText, source: "SMS", sourceRef: `S-${ist(at).getTime()}`, receivedAt: ist(at) });

const ICICI =
  "INR 450.00 spent using ICICI Bank Card XX2009 on 19-Dec-26 on RAZ*CRUNCHYROLL. Avl Limit: INR 70,890.68. If not you, call 1800 2662/SMS BLOCK 2009 to 9215676766.";
const HDFC =
  "Amount Spent: Rs.450 with HDFC Bank Credit Card 9249 at RAZ*CRUNCHYROLL INDIA on 2026-12-19:22:52:16 This transaction was completed without any additional authentication factor mandated by RBI.";
const REFUND =
  "RAZ*CRUNCHYROLL INDIA PRI refund of Rs 1.00 credited to ICICI Bank Credit Card XX2009 on 19-DEC-26. Revised total due Rs 0, minimum due Rs .00";

describe("an SMS delivered a second time", () => {
  it("stays one payment, 25 minutes on", async () => {
    const userId = await makeUser();
    await sms(userId, ICICI, "2026-12-19T22:50:53");
    await sms(userId, HDFC, "2026-12-19T22:52:21");
    assert.equal((await sms(userId, HDFC, "2026-12-19T23:15:59")).status, "duplicate");
    assert.equal((await sms(userId, ICICI, "2026-12-19T23:15:58")).status, "duplicate");
    assert.equal(await Transaction.countDocuments({ userId }), 2);
  });

  it("is still two payments when the words could be about either", async () => {
    const userId = await makeUser();
    const metro = "Rs 20.00 spent on your HDFC Bank Card 1377 at METRO";
    await sms(userId, metro, "2026-12-19T09:00:00");
    await sms(userId, metro, "2026-12-19T18:00:00");
    assert.equal(await Transaction.countDocuments({ userId }), 2);
  });

  it("is a new payment when the limit left has moved", async () => {
    const userId = await makeUser();
    await sms(userId, ICICI, "2026-12-19T22:50:53");
    await sms(userId, ICICI.replace("70,890.68", "70,440.68"), "2026-12-19T23:15:58");
    assert.equal(await Transaction.countDocuments({ userId }), 2);
  });
});

describe("a refund that also says what the card's bill comes to now", () => {
  it("is money in on the card, from the shop", async () => {
    const userId = await makeUser();
    const { status, transaction } = await sms(userId, REFUND, "2026-12-20T08:30:00");
    assert.equal(status, "created");
    assert.equal(transaction?.type, "CREDIT");
    assert.equal(transaction?.amountMinor, 100);
    assert.equal(transaction?.merchant, "CRUNCHYROLL INDIA PRI");
    // Not a bill payment, which would take it out of every total.
    assert.equal(transaction?.isTransfer, false);
    assert.equal(transaction?.cardPaymentFor, null);
    const account = await Account.findById(transaction?.accountId);
    assert.deepEqual([account?.last4, account?.accountType], ["2009", "CARD"]);
  });

  it("does not open the door to bill reminders or promised refunds", () => {
    for (const text of [
      "Total due Rs 5,000.00, minimum due Rs 250.00 on ICICI Bank Credit Card XX2009. Payment credited to card will reflect soon",
      "Your refund of Rs 1.00 will be processed to ICICI Bank Credit Card XX2009",
      "Pay Total Amount Due of INR 26,612.49 on ICICI Bank Credit Card XX2009. Ignore if paid",
    ]) {
      assert.equal(parseTransactionText(text), null, text);
    }
  });
});

describe("Federal Bank's email, hours after the payment", () => {
  const FEDERAL_SMS =
    "Rs 360.00 debited from your A/c X5130 via UPI on 01-01-2027 15:22:00 to VPA me@okbank. Ref No 636727404391. -Federal Bank";
  const HDFC_SMS = "Credit Alert! Rs.360.00 credited to HDFC Bank A/c XX8342 on 01-01-27 from VPA me@okbank (UPI 636727404391)";
  const EMAIL = `Transaction Amount INR 360 Date & Time 01-01-2027 15:22:00 IST Transaction Type Debit Account Number 1234xxxxxx5130
Cheque Details --> Transaction ID S12345678 Effective Available Balance INR 1167.31
Transaction Particulars UPIOUT/636727404391/me@okbank/Paid /0000 If this transaction has not been done by you, call. Federal Bank`;
  const email = (userId: Types.ObjectId) => {
    const receivedAt = ist("2027-01-01T21:20:20");
    return ingestRawMessage({ userId, rawText: alertSentence(EMAIL, receivedAt)!, source: "EMAIL", sourceRef: "M1", receivedAt, detailText: EMAIL });
  };

  it("joins the payment its SMS already reported, and brings the balance", async () => {
    const userId = await makeUser();
    await sms(userId, FEDERAL_SMS, "2027-01-01T15:22:05");
    await sms(userId, HDFC_SMS, "2027-01-01T15:22:01");
    assert.equal((await email(userId)).status, "duplicate");
    const rows = await Transaction.find({ userId });
    assert.equal(rows.length, 2);
    const debit = rows.find((row) => row.type === "DEBIT")!;
    assert.deepEqual(debit.sources.map((entry) => entry.source), ["SMS", "EMAIL"]);
    assert.equal(debit.statedBalanceMinor, 116731);
    assert.ok(debit.isTransfer);
  });

  it("is the payment when no SMS came, and still pairs with the other account", async () => {
    const userId = await makeUser();
    await sms(userId, HDFC_SMS, "2027-01-01T15:22:01");
    await email(userId);
    const rows = await Transaction.find({ userId });
    assert.equal(rows.length, 2);
    assert.ok(rows.every((row) => row.isTransfer));
    assert.equal(rows.find((row) => row.type === "DEBIT")!.occurredAt.toISOString(), ist("2027-01-01T15:22:00").toISOString());
  });
});
