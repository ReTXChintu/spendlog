import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose, { Types } from "mongoose";

process.env.DATABASE_URL ??= "mongodb://127.0.0.1:27017/spendlog_unused";
process.env.JWT_SECRET ??= "blocklist-secret";

// Statements are read off their stored file in these tests, so the store
// needs a key and somewhere to put them.
let store: string;
const previousDir = process.env.STATEMENT_FILE_DIR;
const previousKey = process.env.STATEMENT_ENCRYPTION_KEY;

let mongod: MongoMemoryServer;
let server: http.Server;
let baseUrl: string;
let signToken: (user: { id: string; email: string }) => string;
let models: typeof import("../../models");
let ingest: typeof import("../../parsing/ingest").ingestRawMessage;
let reread: typeof import("../statements/statements.service").rereadStatement;
let saveFile: typeof import("../statements/statements.files").saveStatementFile;
let BlockedItem: typeof import("./blocklist.model").BlockedItem;
let match: typeof import("./blocklist.match");

before(async () => {
  store = await fs.mkdtemp(path.join(os.tmpdir(), "spendlog-blocklist-"));
  process.env.STATEMENT_FILE_DIR = store;
  process.env.STATEMENT_ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");

  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri("spendlog_blocklist_test"));

  const [{ app }, auth, loaded, ingestion, service, files, model, matching] = await Promise.all([
    import("../../app"),
    import("../../middleware/auth"),
    import("../../models"),
    import("../../parsing/ingest"),
    import("../statements/statements.service"),
    import("../statements/statements.files"),
    import("./blocklist.model"),
    import("./blocklist.match"),
  ]);
  signToken = auth.signSessionToken;
  models = loaded;
  ingest = ingestion.ingestRawMessage;
  reread = service.rereadStatement;
  saveFile = files.saveStatementFile;
  BlockedItem = model.BlockedItem;
  match = matching;

  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await mongoose.disconnect();
  await mongod.stop();
  await fs.rm(store, { recursive: true, force: true });
  if (previousDir === undefined) delete process.env.STATEMENT_FILE_DIR;
  else process.env.STATEMENT_FILE_DIR = previousDir;
  if (previousKey === undefined) delete process.env.STATEMENT_ENCRYPTION_KEY;
  else process.env.STATEMENT_ENCRYPTION_KEY = previousKey;
});

let token: string;
let userId: Types.ObjectId;
let userCount = 0;

beforeEach(async () => {
  await Promise.all([
    models.Account.deleteMany({}),
    models.Transaction.deleteMany({}),
    models.CardStatement.deleteMany({}),
    models.BalanceAlert.deleteMany({}),
    models.MissingCredit.deleteMany({}),
    models.User.deleteMany({}),
    BlockedItem.deleteMany({}),
  ]);

  const email = `b${(userCount += 1)}@example.com`;
  // The messages below are from 2026; the ledger has to reach back to them.
  const user = await models.User.create({ email, name: "Test", ledgerFrom: "2026-01" });
  userId = user._id;
  token = signToken({ id: user._id.toString(), email });
});

function call(route: string, init?: RequestInit) {
  return fetch(`${baseUrl}${route}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
}

const post = (route: string, value: unknown) => call(route, { method: "POST", body: JSON.stringify(value) });

const HDFC_CARD_SMS =
  "Txn Rs.105.00\nOn HDFC Bank Card 1377\nAt paytmqr6g6fjc@ptys \nby UPI 661266604357\nOn 03-09\nNot You?\nCall 18002586161/SMS BLOCK CC 1377 to 7308080808";
const SWIGGY_SMS = "Rs 349 debited from A/c XX9876 on 15-08-26 to VPA swiggy@icici Ref 4433221100 -Axis Bank";

function sms(rawText: string, at = "2026-09-03T10:00:00Z") {
  return ingest({ userId, rawText, source: "SMS", sourceRef: null, receivedAt: new Date(at) });
}

describe("blocking an account against incoming messages", () => {
  it("drops a blocked account's SMS, never makes the account again, and keeps it again once unblocked", async () => {
    const blocked = await post("/blocked", { kind: "ACCOUNT", bankName: "HDFC", last4: "1377" });
    assert.equal(blocked.status, 201);
    const { item } = (await blocked.json()) as { item: { id: string; label: string } };
    assert.match(item.label, /1377/);

    const dropped = await sms(HDFC_CARD_SMS);
    assert.equal(dropped.status, "ignored");
    assert.equal(dropped.reason, "blocked");
    assert.equal(await models.Transaction.countDocuments({ userId }), 0);
    assert.equal(await models.Account.countDocuments({ userId, last4: "1377" }), 0);

    // Another account's message is untouched.
    assert.equal((await sms(SWIGGY_SMS, "2026-08-15T10:00:00Z")).status, "created");

    const listed = (await (await call("/blocked")).json()) as { id: string }[];
    assert.deepEqual(listed.map((entry) => entry.id), [item.id]);

    assert.equal((await call(`/blocked/${item.id}`, { method: "DELETE" })).status, 204);
    assert.equal((await sms(HDFC_CARD_SMS)).status, "created");
    assert.equal(await models.Account.countDocuments({ userId, last4: "1377" }), 1);
  });

  it("drops messages containing blocked words, and takes away the ones already in", async () => {
    const circle = (ref: string) =>
      `Rs 20.00 debited from A/c XX3295 on 17-09-26 to VPA shop@okaxis by 7929 via UPI Circle Ref ${ref} -Federal Bank`;
    assert.equal((await sms(circle("611111111111"), "2026-09-17T10:00:00Z")).status, "created");
    assert.equal((await sms(SWIGGY_SMS, "2026-08-15T10:00:00Z")).status, "created");

    const preview = (await (await post("/blocked/preview", { kind: "TEXT", text: "via  upi circle" })).json()) as {
      transactions: { count: number; totalMinor: number };
    };
    assert.equal(preview.transactions.count, 1);
    assert.equal(preview.transactions.totalMinor, 2000);

    assert.equal((await post("/blocked", { kind: "TEXT", text: "via UPI Circle" })).status, 201);
    assert.equal(await models.Transaction.countDocuments({ userId }), 1);

    const next = await sms(circle("622222222222"), "2026-09-18T10:00:00Z");
    assert.equal(next.reason, "blocked");
    assert.equal(await models.Transaction.countDocuments({ userId }), 1);
  });

  it("refuses a phrase short enough to match everything", async () => {
    const response = await post("/blocked/preview", { kind: "TEXT", text: "UPI" });
    assert.equal(response.status, 400);
  });
});

describe("blocking an account that already has transactions", () => {
  it("shows what would go, then removes exactly that and nothing else", async () => {
    const federal = await models.Account.create({ userId, bankName: "Federal Bank", last4: "3295", accountType: "BANK" });
    const hdfc = await models.Account.create({ userId, bankName: "HDFC Bank", last4: "4821", accountType: "BANK" });
    const row = (accountId: Types.ObjectId, amountMinor: number, type: "DEBIT" | "CREDIT", day: string, extra = {}) =>
      models.Transaction.create({ userId, accountId, amountMinor, type, source: "SMS", occurredAt: new Date(`${day}T06:00:00Z`), ...extra });

    // The user's own account: a purchase, part refunded from the blocked one.
    const purchase = await row(hdfc._id, 200000, "DEBIT", "2026-10-05", { refundedMinor: 50000 });
    const kept = await row(hdfc._id, 12000, "DEBIT", "2026-11-01");

    await row(federal._id, 100000, "DEBIT", "2026-10-03");
    await row(federal._id, 34000, "DEBIT", "2026-12-15");
    await row(federal._id, 50000, "CREDIT", "2026-11-10", {
      refundOf: [{ transactionId: purchase._id, amountMinor: 50000 }],
    });

    // A statement on the blocked account, and the row it added.
    const statement = await models.CardStatement.create({
      userId,
      accountId: federal._id,
      sourceRef: "msg-f#att",
      mailKey: "msg-f#statement.pdf",
      status: "PARSED",
      kind: "BANK",
      reconciledAt: new Date(),
      lines: [],
    });
    const added = await row(federal._id, 25000, "DEBIT", "2026-11-20", { source: "STATEMENT", statementId: statement._id });
    statement.lines.push({
      date: added.occurredAt,
      description: "ATM",
      amountMinor: 25000,
      type: "DEBIT",
      kind: "SPEND",
      resolution: "ADDED",
      transactionId: added._id,
    } as never);
    await statement.save();

    await models.BalanceAlert.create({
      userId,
      accountId: federal._id,
      driftMinor: 100,
      statedMinor: 1000,
      expectedMinor: 900,
      statedAt: new Date("2026-12-01"),
    });
    await models.MissingCredit.create({
      userId,
      accountId: federal._id,
      amountMinor: 100,
      after: new Date("2026-11-01"),
      before: new Date("2026-11-02"),
      key: "k",
    });

    const previewResponse = await post("/blocked/preview", { kind: "ACCOUNT", accountId: federal._id.toString() });
    assert.equal(previewResponse.status, 200);
    const preview = (await previewResponse.json()) as {
      accounts: { id: string }[];
      transactions: { count: number; totalMinor: number; debitMinor: number; creditMinor: number; from: string; to: string };
      statements: number;
    };
    assert.equal(preview.transactions.count, 4);
    assert.equal(preview.transactions.debitMinor, 159000);
    assert.equal(preview.transactions.creditMinor, 50000);
    assert.equal(preview.transactions.totalMinor, 209000);
    assert.equal(preview.transactions.from.slice(0, 10), "2026-10-03");
    assert.equal(preview.transactions.to.slice(0, 10), "2026-12-15");
    assert.equal(preview.statements, 1);
    assert.deepEqual(preview.accounts.map((account) => account.id), [federal._id.toString()]);

    // A preview changes nothing.
    assert.equal(await models.Transaction.countDocuments({ userId }), 6);
    assert.equal(await BlockedItem.countDocuments({ userId }), 0);

    const confirmed = await post("/blocked", { kind: "ACCOUNT", accountId: federal._id.toString() });
    assert.equal(confirmed.status, 201);
    const { removed } = (await confirmed.json()) as { removed: { transactions: number; statements: number; accounts: number } };
    assert.deepEqual(removed, { transactions: 4, statements: 1, accounts: 1 });

    const left = await models.Transaction.find({ userId }).sort({ occurredAt: 1 });
    assert.deepEqual(
      left.map((transaction) => transaction._id.toString()),
      [purchase._id.toString(), kept._id.toString()]
    );
    // The refund that went no longer counts against the purchase.
    assert.equal(left[0].refundedMinor, 0);

    assert.equal(await models.Account.exists({ _id: federal._id }), null);
    assert.ok(await models.Account.exists({ _id: hdfc._id }));
    assert.equal(await models.CardStatement.countDocuments({ userId }), 0);
    assert.equal(await models.BalanceAlert.countDocuments({ userId }), 0);
    assert.equal(await models.MissingCredit.countDocuments({ userId }), 0);

    // And it stays gone: its next SMS is dropped, its account not remade.
    const next = await sms("Rs 500 debited from A/c XX3295 on 16-12-26 to VPA shop@okaxis Ref 633333333333 -Federal Bank", "2026-12-16T10:00:00Z");
    assert.equal(next.reason, "blocked");
    assert.equal(await models.Account.countDocuments({ userId, last4: "3295" }), 0);

    // Blocking it twice is refused rather than listed twice.
    assert.equal((await post("/blocked", { kind: "ACCOUNT", bankName: "Federal Bank", last4: "3295" })).status, 409);
  });

  it("will not block Cash", async () => {
    const cash = await models.Account.create({ userId, bankName: "Cash", last4: null, accountType: "CASH" });
    const response = await post("/blocked/preview", { kind: "ACCOUNT", accountId: cash._id.toString() });
    assert.equal(response.status, 400);
  });
});

describe("blocking statements", () => {
  const FILE = Buffer.concat([Buffer.from("not really a pdf "), crypto.randomBytes(64)]);
  const hash = (file: Buffer) => crypto.createHash("sha256").update(file).digest("hex");

  it("removes one statement with what it added, and never reads that file again", async () => {
    const hdfc = await models.Account.create({ userId, bankName: "HDFC Bank", last4: "4821", accountType: "BANK" });
    const sms = await models.Transaction.create({
      userId,
      accountId: hdfc._id,
      amountMinor: 1000,
      type: "DEBIT",
      source: "SMS",
      occurredAt: new Date("2026-11-02T06:00:00Z"),
    });
    const statement = await models.CardStatement.create({
      userId,
      accountId: hdfc._id,
      sourceRef: "msg-2#att-2",
      mailKey: "msg-2#statement.pdf",
      fileHash: hash(FILE),
      status: "PARSED",
      kind: "BANK",
      reconciledAt: new Date(),
      statementDate: new Date("2026-11-30T00:00:00Z"),
    });
    const added = await models.Transaction.create({
      userId,
      accountId: hdfc._id,
      amountMinor: 7000,
      type: "DEBIT",
      source: "STATEMENT",
      statementId: statement._id,
      occurredAt: new Date("2026-11-03T06:00:00Z"),
    });
    statement.lines.push({
      date: added.occurredAt,
      description: "FEE",
      amountMinor: 7000,
      type: "DEBIT",
      kind: "FEE",
      resolution: "ADDED",
      transactionId: added._id,
    } as never);
    await statement.save();

    const preview = (await (await post("/blocked/preview", { kind: "STATEMENT", statementId: statement._id.toString() })).json()) as {
      label: string;
      transactions: { count: number; totalMinor: number };
      statements: number;
    };
    assert.equal(preview.transactions.count, 1);
    assert.equal(preview.transactions.totalMinor, 7000);
    assert.equal(preview.statements, 1);
    assert.match(preview.label, /HDFC Bank ••4821 statement, Nov 2026/);

    const response = await post("/blocked", { kind: "STATEMENT", statementId: statement._id.toString() });
    assert.equal(response.status, 201);
    assert.equal(await models.CardStatement.exists({ _id: statement._id }), null);
    assert.deepEqual(
      (await models.Transaction.find({ userId })).map((row) => row._id.toString()),
      [sms._id.toString()]
    );
    // The account and its SMS payments are not what was blocked.
    assert.ok(await models.Account.exists({ _id: hdfc._id }));

    // The same file arriving in another mail is not read: left exactly as
    // it was, where an unreadable file would otherwise be marked so.
    const again = await models.CardStatement.create({
      userId,
      sourceRef: "msg-3#att-3",
      mailKey: "msg-3#statement.pdf",
      fileName: "statement.pdf",
      status: "LOCKED",
      problem: "as it was",
    });
    await saveFile(again._id, FILE);
    const result = await reread(userId, again._id);
    assert.ok(result && typeof result === "object");
    assert.equal(result.read, 0);
    const after = await models.CardStatement.findById(again._id).orFail();
    assert.equal(after.status, "LOCKED");
    assert.equal(after.problem, "as it was");
  });

  it("skips every statement for an account whose statements are blocked, by the number inside", async () => {
    const card = await models.Account.create({ userId, bankName: "HDFC Bank", last4: "1377", accountType: "CARD" });
    const pdf = await fs.readFile(path.join(__dirname, "..", "statements", "fixtures", "statement.pdf"));

    const blocked = await post("/blocked", { kind: "ACCOUNT_STATEMENTS", accountId: card._id.toString() });
    assert.equal(blocked.status, 201);
    const { item } = (await blocked.json()) as { item: { id: string } };

    // One that arrived before it could be opened: once it opens and turns
    // out to be the blocked card's, it goes.
    const locked = await models.CardStatement.create({
      userId,
      sourceRef: "msg-4#att-4",
      mailKey: "msg-4#statement.pdf",
      fileName: "statement.pdf",
      status: "LOCKED",
    });
    await saveFile(locked._id, pdf);
    await reread(userId, locked._id);
    assert.equal(await models.CardStatement.exists({ _id: locked._id }), null);
    // The card itself stays: only its statements were blocked.
    assert.ok(await models.Account.exists({ _id: card._id }));

    // Unblocked, the same statement is read as usual.
    assert.equal((await call(`/blocked/${item.id}`, { method: "DELETE" })).status, 204);
    const later = await models.CardStatement.create({
      userId,
      sourceRef: "msg-5#att-5",
      mailKey: "msg-5#statement.pdf",
      fileName: "statement.pdf",
      status: "LOCKED",
    });
    await saveFile(later._id, pdf);
    await reread(userId, later._id);
    const read = await models.CardStatement.findById(later._id).orFail();
    assert.equal(read.status, "PARSED");
    assert.equal(read.accountId?.toString(), card._id.toString());
  });
});

describe("matching rules", () => {
  it("knows one bank by its several names, and needs the number to agree", () => {
    const rule = { bankName: "HDFC Bank", last4: "1377", accountType: "CARD" as const, aliases: [] };
    assert.equal(match.ruleCoversAccount(rule, { bankName: "HDFC", last4: "1377", accountType: "BANK" }), true);
    assert.equal(match.ruleCoversAccount(rule, { bankName: "hdfc bank ltd", last4: "1377", accountType: "CARD" }), true);
    assert.equal(match.ruleCoversAccount(rule, { bankName: "HDFC Bank", last4: "1378", accountType: "CARD" }), false);
    assert.equal(match.ruleCoversAccount(rule, { bankName: "ICICI Bank", last4: "1377", accountType: "CARD" }), false);
    // Any bank, when the rule names none.
    assert.equal(
      match.ruleCoversAccount({ bankName: null, last4: "1205", aliases: [] }, { bankName: "Unknown Bank", last4: "1205", accountType: "BANK" }),
      true
    );
  });
});
