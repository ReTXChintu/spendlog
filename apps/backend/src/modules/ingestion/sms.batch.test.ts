import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

process.env.DATABASE_URL ??= "mongodb://127.0.0.1:27017/spendlog_unused";
process.env.JWT_SECRET ??= "sms-batch-secret";

let mongod: MongoMemoryServer;
let server: http.Server;
let baseUrl: string;
let signToken: (user: { id: string; email: string }) => string;
let models: typeof import("../../models");
let time: typeof import("../../time");

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri("spendlog_sms_batch_test"));
  const [{ app }, auth, loaded, loadedTime] = await Promise.all([
    import("../../app"),
    import("../../middleware/auth"),
    import("../../models"),
    import("../../time"),
  ]);
  signToken = auth.signSessionToken;
  models = loaded;
  time = loadedTime;
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await mongoose.disconnect();
  await mongod.stop();
});

/**
 * A phone's first scan on an account made today: its bank alerts are from
 * before the month the account's ledger starts, and the app has to be told
 * that - not just "nothing found" - or a working scan looks broken.
 */
describe("POST /ingestion/sms/batch", () => {
  it("counts the alerts from before the ledger starts, apart from what isn't a transaction", async () => {
    const user = await models.User.create({ email: "first-scan@example.com" });
    const token = signToken({ id: user._id.toString(), email: user.email });
    const now = new Date();
    const lastMonth = new Date(now.getTime() - 40 * 24 * 60 * 60 * 1000);
    // SBI writes the day as 18Nov26, and the server goes by it.
    const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const day = (at: Date) => {
      const [year, month, date] = time.istDayKey(at).split("-");
      return `${date}${MONTHS[Number(month) - 1]}${year.slice(2)}`;
    };
    const alert = (amount: string, payee: string, at: Date) => ({
      rawText: `Dear UPI user A/C X4716 debited by ${amount} on date ${day(at)} trf to ${payee} Refno 612345678931 If not u? call-1800111109 -SBI`,
      sender: "JD-SBIUPI-S",
      messageId: `JD-SBIUPI-S-${at.getTime()}`,
      receivedAt: at.toISOString(),
    });

    const response = await fetch(`${baseUrl}/ingestion/sms/batch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify([
        alert("95.00", "JAGANNATH HOTEL", now),
        alert("120.00", "AMIT PALLAURI", lastMonth),
        { rawText: "Your parcel is out for delivery.", sender: "JD-INPOST-S", messageId: "p1", receivedAt: now.toISOString() },
      ]),
    });
    assert.equal(response.status, 200);
    const body = (await response.json()) as Record<string, unknown>;
    assert.equal(body.created, 1);
    assert.equal(body.ignored, 2);
    assert.equal(body.beforeLedger, 1);
    assert.equal(body.ledgerFrom, time.istMonthKey(user.createdAt));
  });
});
