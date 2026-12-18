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
process.env.JWT_SECRET ??= "receipts-test-secret";
process.env.STATEMENT_ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");

let mongod: MongoMemoryServer;
let server: http.Server;
let baseUrl: string;
let store: string;
let models: typeof import("../../models");
let cryptoModule: typeof import("../statements/statements.crypto");
let signToken: (user: { id: string; email: string }) => string;

const realFetch = globalThis.fetch;
let geminiRequests: any[] = [];
let geminiReplies: ((body: any) => unknown)[] = [];

/** Gemini, stubbed: whatever the next reply says, as its JSON answer. */
async function fakeFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input instanceof Request ? input.url : input));
  if (url.hostname === "generativelanguage.googleapis.com") {
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    geminiRequests.push({ url: url.pathname, body });
    const reply = geminiReplies.shift();
    assert.ok(reply, "unexpected Gemini call");
    const answer = reply(body) as any;
    // { ranOn: "<text>" } stands for an answer stopped at its length limit.
    const candidate = answer?.ranOn
      ? { content: { role: "model", parts: [{ text: answer.ranOn }] }, finishReason: "MAX_TOKENS" }
      : { content: { role: "model", parts: [{ text: JSON.stringify(answer) }] }, finishReason: "STOP" };
    return new Response(
      JSON.stringify({ candidates: [candidate] }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }
  return realFetch(input, init);
}

before(async () => {
  store = await fs.mkdtemp(path.join(os.tmpdir(), "spendlog-receipts-"));
  process.env.RECEIPT_FILE_DIR = store;

  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri("spendlog_receipts_test"));
  const [{ app }, auth, loaded, loadedCrypto] = await Promise.all([
    import("../../app"),
    import("../../middleware/auth"),
    import("../../models"),
    import("../statements/statements.crypto"),
  ]);
  models = loaded;
  cryptoModule = loadedCrypto;
  signToken = auth.signSessionToken;
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  globalThis.fetch = fakeFetch as typeof fetch;
});

after(async () => {
  globalThis.fetch = realFetch;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await mongoose.disconnect();
  await mongod.stop();
  await fs.rm(store, { recursive: true, force: true });
  delete process.env.RECEIPT_FILE_DIR;
});

let token: string;
let userId: Types.ObjectId;
let count = 0;

beforeEach(async () => {
  geminiRequests = [];
  geminiReplies = [];
  await Promise.all([models.User.deleteMany({}), models.Transaction.deleteMany({})]);
  const email = `r${(count += 1)}@example.com`;
  const user = await models.User.create({ email, ledgerFrom: "2026-01" });
  userId = user._id;
  token = signToken({ id: userId.toString(), email });
});

async function call(pathname: string, init: { method?: string; body?: unknown; as?: string } = {}) {
  const response = await realFetch(`${baseUrl}${pathname}`, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${init.as ?? token}` },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : null) as any };
}

async function upload(transactionId: string, bytes: Buffer, name = "bill.jpg", type = "image/jpeg", as = token) {
  const response = await realFetch(`${baseUrl}/transactions/${transactionId}/receipts?name=${encodeURIComponent(name)}`, {
    method: "POST",
    headers: { "Content-Type": type, Authorization: `Bearer ${as}` },
    body: bytes,
  });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : null) as any };
}

const pay = (body: Record<string, unknown> = {}) =>
  call("/transactions", {
    body: { type: "DEBIT", amountMinor: 1000_00, merchant: "Reliance Smart", occurredAt: new Date().toISOString(), ...body },
  });

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(2048)]);
const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n"), crypto.randomBytes(1024)]);

describe("what a payment was for", () => {
  it("keeps the things bought, with or without a quantity and a price", async () => {
    const made = await pay({
      items: [
        { name: " Basmati Rice ", quantity: "5 kg", amountMinor: 450_00 },
        { name: "Oil", quantity: "", amountMinor: null },
        { name: "Soap" },
      ],
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.deepEqual(made.body.items, [
      { name: "Basmati Rice", quantity: "5 kg", amountMinor: 450_00 },
      { name: "Oil", quantity: null, amountMinor: null },
      { name: "Soap", quantity: null, amountMinor: null },
    ]);
    assert.deepEqual(made.body.receipts, []);
  });

  it("won't list more than was paid", async () => {
    const tooMuch = await pay({ items: [{ name: "TV", amountMinor: 600_00 }, { name: "Stand", amountMinor: 400_01 }] });
    assert.equal(tooMuch.status, 400);
    assert.match(tooMuch.body.error, /come to ₹1000\.01, but the payment is ₹1000\.00/);

    assert.equal((await pay({ items: [{ name: "", amountMinor: 1 }] })).status, 400, "a name is needed");
    assert.equal((await pay({ items: [{ name: "x".repeat(121) }] })).status, 400, "and not a long one");
  });

  it("keeps them through an edit that leaves them out, and checks them against a new amount", async () => {
    const row = (await pay({ items: [{ name: "Rice", amountMinor: 800_00 }] })).body;

    await call(`/transactions/${row.id}`, { method: "PATCH", body: { note: "Monthly" } });
    assert.equal((await models.Transaction.findById(row.id).lean())!.items.length, 1);

    const smaller = await call(`/transactions/${row.id}`, { method: "PATCH", body: { amountMinor: 500_00 } });
    assert.equal(smaller.status, 400);

    const replaced = await call(`/transactions/${row.id}`, {
      method: "PATCH",
      body: { amountMinor: 500_00, items: [{ name: "Rice", quantity: "2 kg", amountMinor: 200_00 }] },
    });
    assert.equal(replaced.status, 200, JSON.stringify(replaced.body));
    assert.deepEqual(replaced.body.items, [{ name: "Rice", quantity: "2 kg", amountMinor: 200_00 }]);

    await call(`/transactions/${row.id}`, { method: "PATCH", body: { items: [] } });
    assert.equal((await models.Transaction.findById(row.id).lean())!.items.length, 0);
  });

  it("keeps a bill's own prices, with its discount and charges, as long as they come to what was paid", async () => {
    // Amazon: ₹1,005 of things, a ₹5 marketplace fee, a ₹500 voucher - ₹510 paid.
    const things = [
      { name: "Harpic", quantity: "1", amountMinor: 423_00 },
      { name: "Lux Body Wash", quantity: "1", amountMinor: 163_00 },
      { name: "Vim Dishwash Liquid", quantity: "1", amountMinor: 419_00 },
    ];
    const made = await pay({ amountMinor: 510_00, items: things, itemsDiscountMinor: 500_00, itemsChargesMinor: 5_00 });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.deepEqual([made.body.itemsDiscountMinor, made.body.itemsChargesMinor], [500_00, 5_00]);

    const noVoucher = await pay({ amountMinor: 510_00, items: things, itemsChargesMinor: 5_00 });
    assert.equal(noVoucher.status, 400);
    assert.match(noVoucher.body.error, /come to ₹1010\.00 after the discount and charges, but the payment is ₹510\.00/);
    const silly = await pay({ amountMinor: 510_00, items: [{ name: "Soap", amountMinor: 50_00 }], itemsDiscountMinor: 60_00 });
    assert.match(silly.body.error, /discount of ₹60\.00 is more than the things listed/);

    // Kept through an edit that leaves them out; gone with the items.
    const row = made.body;
    assert.equal((await call(`/transactions/${row.id}`, { method: "PATCH", body: { note: "Monthly" } })).status, 200);
    const kept = (await models.Transaction.findById(row.id).lean())!;
    assert.deepEqual([kept.itemsDiscountMinor, kept.itemsChargesMinor], [500_00, 5_00]);
    await call(`/transactions/${row.id}`, { method: "PATCH", body: { items: [] } });
    const cleared = (await models.Transaction.findById(row.id).lean())!;
    assert.deepEqual([cleared.itemsDiscountMinor, cleared.itemsChargesMinor], [0, 0]);
  });

  it("is a payment's only: money in buys nothing", async () => {
    const credit = await pay({ type: "CREDIT", items: [{ name: "Rice" }] });
    assert.deepEqual(credit.body.items, []);

    const row = (await pay({ items: [{ name: "Rice" }] })).body;
    await call(`/transactions/${row.id}`, { method: "PATCH", body: { type: "CREDIT" } });
    assert.equal((await models.Transaction.findById(row.id).lean())!.items.length, 0);
  });
});

describe("bills kept against a payment", () => {
  it("takes a photo, gives it back as it was, encrypted on disk, and forgets it", async () => {
    const row = (await pay()).body;
    const added = await upload(row.id, JPEG, "Big Bazaar bill.jpg", "application/octet-stream");
    assert.equal(added.status, 201, JSON.stringify(added.body));
    assert.equal(added.body.fileName, "Big Bazaar bill.jpg");
    assert.equal(added.body.mimeType, "image/jpeg", "from the bytes, not the header");
    assert.equal(added.body.size, JPEG.length);

    const listed = (await call(`/transactions/${row.id}`)).body;
    assert.deepEqual(listed.receipts.map((r: any) => r.id), [added.body.id]);
    assert.equal(listed.receipts[0]._id, undefined);

    const onDisk = await fs.readFile(path.join(store, `${added.body.id}.enc`));
    assert.ok(!onDisk.includes(JPEG.subarray(0, 64)), "encrypted at rest");

    const file = await realFetch(`${baseUrl}/transactions/${row.id}/receipts/${added.body.id}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(file.status, 200);
    assert.equal(file.headers.get("content-type"), "image/jpeg");
    assert.match(file.headers.get("cache-control") ?? "", /no-store/);
    assert.match(file.headers.get("content-disposition") ?? "", /^inline;/);
    assert.ok(Buffer.from(await file.arrayBuffer()).equals(JPEG));

    const removed = await call(`/transactions/${row.id}/receipts/${added.body.id}`, { method: "DELETE" });
    assert.equal(removed.status, 204);
    assert.equal((await models.Transaction.findById(row.id).lean())!.receipts.length, 0);
    await assert.rejects(fs.access(path.join(store, `${added.body.id}.enc`)));
  });

  it("refuses what isn't a photo or a PDF, and more than ten", async () => {
    const row = (await pay()).body;
    const text = await upload(row.id, Buffer.from("just some text"), "notes.txt", "text/plain");
    assert.equal(text.status, 415);

    const pdf = await upload(row.id, PDF, "invoice.pdf", "application/pdf");
    assert.equal(pdf.body.mimeType, "application/pdf");
    for (let n = 1; n < 10; n += 1) assert.equal((await upload(row.id, JPEG)).status, 201);
    const eleventh = await upload(row.id, JPEG);
    assert.equal(eleventh.status, 400);
    assert.match(eleventh.body.error, /up to 10 bills/);
  });

  it("refuses a file over 10 MB with a reason", async () => {
    const row = (await pay()).body;
    const big = Buffer.concat([JPEG, Buffer.alloc(10 * 1024 * 1024)]);
    const tooBig = await upload(row.id, big);
    assert.equal(tooBig.status, 413);
    assert.match(tooBig.body.error, /over 10 MB/);
  });

  it("is nobody else's to see, add to or take away", async () => {
    const row = (await pay()).body;
    const added = (await upload(row.id, JPEG)).body;
    const stranger = await models.User.create({ email: "stranger@example.com", ledgerFrom: "2026-01" });
    const theirs = signToken({ id: stranger._id.toString(), email: stranger.email });

    assert.equal((await call(`/transactions/${row.id}/receipts/${added.id}`, { as: theirs })).status, 404);
    assert.equal((await call(`/transactions/${row.id}/receipts/${added.id}`, { method: "DELETE", as: theirs })).status, 404);
    assert.equal((await upload(row.id, JPEG, "x.jpg", "image/jpeg", theirs)).status, 404);
    assert.equal((await call(`/transactions/${row.id}/receipts/${added.id}`, { as: "nope" })).status, 401);
  });

  it("go with the payment when it is deleted", async () => {
    const row = (await pay()).body;
    const added = (await upload(row.id, JPEG)).body;
    assert.equal((await call(`/transactions/${row.id}`, { method: "DELETE" })).status, 204);
    await assert.rejects(fs.access(path.join(store, `${added.id}.enc`)));
  });
});

describe("reading what was bought off a bill", () => {
  async function withKey() {
    await models.User.updateOne(
      { _id: userId },
      { $set: { geminiApiKeyEnc: cryptoModule.encryptPassword("test-gemini-key"), geminiModel: "gemini-test" } }
    );
  }

  it("asks for a key first", async () => {
    const row = (await pay()).body;
    const added = (await upload(row.id, JPEG)).body;
    const read = await call(`/transactions/${row.id}/receipts/${added.id}/read`, { method: "POST" });
    assert.equal(read.status, 409);
    assert.equal(read.body.error, "Add a Gemini API key in Settings first.");
  });

  it("sends the bill to Gemini and hands back a cleaned-up list, saving nothing", async () => {
    await withKey();
    const row = (await pay()).body;
    const added = (await upload(row.id, JPEG)).body;

    geminiReplies.push(() => ({
      merchant: "  Reliance Smart  ",
      date: "2026-12-16",
      total: 998.5,
      discount: "-50.00",
      charges: "₹28.50",
      items: [
        { name: "Basmati Rice", quantity: "5 kg", price: 450 },
        { name: "Sunflower Oil", quantity: null, price: "₹1,20.50" },
        { name: "  ", price: 10 },
        { name: "Carry Bag", quantity: "1", price: 0 },
      ],
    }));

    const read = await call(`/transactions/${row.id}/receipts/${added.id}/read`, { method: "POST" });
    assert.equal(read.status, 200, JSON.stringify(read.body));
    assert.deepEqual(read.body.items, [
      { name: "Basmati Rice", quantity: "5 kg", amountMinor: 450_00 },
      { name: "Sunflower Oil", quantity: null, amountMinor: 120_50 },
      { name: "Carry Bag", quantity: "1", amountMinor: null },
    ]);
    assert.equal(read.body.totalMinor, 998_50);
    assert.equal(read.body.discountMinor, 50_00, "taken off, however it was written");
    assert.equal(read.body.chargesMinor, 28_50);
    assert.equal(read.body.merchant, "Reliance Smart");
    assert.equal(read.body.date, "2026-12-16");
    assert.equal(read.body.paymentMinor, 1000_00);
    assert.equal(read.body.model, "gemini-test");

    const [request] = geminiRequests;
    assert.match(request.url, /models\/gemini-test:generateContent$/);
    const inline = request.body.contents[0].parts[0].inlineData;
    assert.equal(inline.mimeType, "image/jpeg");
    assert.ok(Buffer.from(inline.data, "base64").equals(JPEG), "the bill itself, decrypted");
    assert.equal((await models.Transaction.findById(row.id).lean())!.items.length, 0, "nothing saved");
  });

  it("holds the model to short, complete fields, and says so quickly when it runs on anyway", async () => {
    await withKey();
    await models.User.updateOne({ _id: userId }, { $set: { geminiModel: "gemini-3.1-flash-lite" } });
    const row = (await pay()).body;
    const added = (await upload(row.id, JPEG)).body;
    geminiReplies.push(() => ({ ranOn: '{"items":[{"name":"Harpic","price":"423","quantity":"1.0000000000000000' }));

    const read = await call(`/transactions/${row.id}/receipts/${added.id}/read`, { method: "POST" });
    assert.equal(read.status, 502);
    assert.equal(read.body.error, "Gemini's answer ran on without finishing. Try again.");

    const config = geminiRequests[0].body.generationConfig;
    assert.equal(config.temperature, undefined, "Gemini 3 keeps its default; lower makes it loop");
    assert.equal(config.maxOutputTokens, 4096);
    const item = config.responseSchema.properties.items.items;
    assert.deepEqual(item.required, ["name", "price", "quantity"], "a price can't be left out");
    assert.equal(item.properties.quantity.maxLength, 20);
  });

  it("reads a PDF invoice as a PDF, and says so when nothing was found", async () => {
    await withKey();
    const row = (await pay()).body;
    const added = (await upload(row.id, PDF, "invoice.pdf", "application/pdf")).body;
    geminiReplies.push(() => ({ items: [] }));

    const read = await call(`/transactions/${row.id}/receipts/${added.id}/read`, { method: "POST" });
    assert.equal(read.status, 422);
    assert.match(read.body.error, /Add the items by hand/);
    assert.equal(geminiRequests[0].body.contents[0].parts[0].inlineData.mimeType, "application/pdf");
  });
});
