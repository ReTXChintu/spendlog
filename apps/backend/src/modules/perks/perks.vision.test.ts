import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose, { Types } from "mongoose";

process.env.DATABASE_URL ??= "mongodb://127.0.0.1:27017/spendlog_unused";
process.env.JWT_SECRET ??= "perk-vision-secret";
process.env.STATEMENT_ENCRYPTION_KEY ??= "perk-vision-encryption-key";

let mongod: MongoMemoryServer;
let models: typeof import("../../models");
let vision: typeof import("./perks.vision");
let extractPerk: typeof import("./perks.extract").extractPerk;
let AiError: typeof import("../ai/ai.gemini").AiError;
let encryptPassword: typeof import("../statements/statements.crypto").encryptPassword;
const realFetch = globalThis.fetch;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri("spendlog_perk_vision_test"));
  models = await import("../../models");
  vision = await import("./perks.vision");
  ({ extractPerk } = await import("./perks.extract"));
  ({ AiError } = await import("../ai/ai.gemini"));
  ({ encryptPassword } = await import("../statements/statements.crypto"));
});

after(async () => {
  globalThis.fetch = realFetch;
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  globalThis.fetch = realFetch;
  await models.User.deleteMany({});
});

const request = { image: Buffer.from("x"), mimeType: "image/png", instruction: "rules", schema: {} };

describe("reading a coupon with the user's own Gemini key", () => {
  it("is off without a key", async () => {
    const user = await models.User.create({ email: "none@example.com" });
    assert.equal(await vision.visionProviderFor(user._id), null);
    assert.equal(await vision.visionProviderFor(new Types.ObjectId()), null);
  });

  it("sends the picture and the rules apart, and reads the answer into a draft", async () => {
    const user = await models.User.create({
      email: "key@example.com",
      geminiApiKeyEnc: encryptPassword("the-key"),
      geminiModel: "gemini-2.5-flash",
    });
    let url = "";
    let headers: Record<string, string> = {};
    let body: any = null;
    const answer = {
      kind: "COUPON", title: "20% off at Zomato", merchants: ["Zomato"], percent: "20%", flatAmount: "", maxDiscount: "₹1,500.00",
      minSpend: "Rs. 499", startsOn: null, expiresOn: null, expiresInDays: 7, code: "YUM20", card: null, notes: null,
      source: "Google Pay", terms: null, text: "20% off",
    };
    globalThis.fetch = (async (input: string, init: RequestInit) => {
      url = String(input);
      headers = init.headers as Record<string, string>;
      body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }), { status: 200 });
    }) as typeof fetch;

    const provider = await vision.visionProviderFor(user._id);
    const draft = await extractPerk({
      userId: user._id, image: Buffer.from("picture"), mimeType: "image/png", provider: provider!, now: new Date("2026-12-20T06:00:00Z"),
    });

    assert.match(url, /models\/gemini-2\.5-flash:generateContent$/);
    assert.equal(headers["x-goog-api-key"], "the-key");
    assert.deepEqual(body.contents[0].parts[0], { inlineData: { mimeType: "image/png", data: Buffer.from("picture").toString("base64") } });
    assert.match(body.systemInstruction.parts[0].text, /Today is 2026-12-20/);
    assert.deepEqual(body.generationConfig.responseSchema.required, Object.keys(body.generationConfig.responseSchema.properties));
    assert.deepEqual(
      [draft.percent, draft.flatMinor, draft.maxDiscountMinor, draft.minSpendMinor, draft.expiresOn, draft.code],
      [20, null, 150000, 49900, "2026-12-27", "YUM20"]
    );
  });

  it("does not read an empty amount as zero rupees off", async () => {
    const provider = { name: "test", describe: async () => JSON.stringify({ title: "Offer", percent: "", flatAmount: "", minSpend: "none" }) };
    const draft = await extractPerk({ userId: new Types.ObjectId(), image: Buffer.from("x"), mimeType: "image/png", provider });
    assert.deepEqual([draft.percent, draft.flatMinor, draft.minSpendMinor], [null, null, null]);
    assert.ok(draft.missing.includes("discount"));
  });

  it("waits out a full minute's quota, and stops waiting once the day's is gone", async () => {
    let calls = 0;
    const full = () => new AiError("Your Gemini quota is used up for now. Try again later.", 429);
    const recovers = new vision.GeminiVision("m", async () => {
      calls += 1;
      if (calls < 3) throw full();
      return { ok: true };
    }, [1, 1]);
    assert.equal(await recovers.describe(request), '{"ok":true}');

    calls = 0;
    const gone = new vision.GeminiVision("m", async () => {
      calls += 1;
      throw full();
    }, [1, 1]);
    await assert.rejects(gone.describe(request), /quota/);
    assert.equal(calls, 3);
    await assert.rejects(gone.describe(request), /quota/);
    assert.equal(calls, 4);
  });

  it("does not wait on a key Gemini refuses", async () => {
    let calls = 0;
    const refused = new vision.GeminiVision("m", async () => {
      calls += 1;
      throw new AiError("Gemini rejected the API key. Check it in Settings.", 400);
    }, [1, 1]);
    await assert.rejects(refused.describe(request), /rejected/);
    assert.equal(calls, 1);
  });
});
