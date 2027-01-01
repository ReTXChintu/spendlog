import assert from "node:assert/strict";
import http from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import {
  FIND_LIMIT,
  benefitStanding,
  cleanFinds,
  daysLeftInPeriod,
  dealKey,
  endsWords,
  fuelWaiverMinor,
  looksLikeFuel,
  periodEndDay,
  periodStartDay,
  siteName,
  stripFor,
} from "./deals.rules";
import { cleanBenefits } from "./deals.benefits";
import { cardLabel, problemFor, questionFor } from "./deals.finder";
import type { Finder } from "./deals.finder";
import { AiError } from "../ai/ai.gemini";

process.env.DATABASE_URL ??= "mongodb://127.0.0.1:27017/spendlog_unused";
process.env.JWT_SECRET ??= "deals-test-secret";

// ---------------------------------------------------------------------------
// The rules: no database.
// ---------------------------------------------------------------------------

describe("deals: periods", () => {
  it("runs a month, a quarter and a year by the calendar", () => {
    assert.equal(periodStartDay("MONTH", "2026-12-30"), "2026-12-01");
    assert.equal(periodEndDay("MONTH", "2026-12-30"), "2026-12-31");
    assert.equal(periodStartDay("QUARTER", "2026-12-30"), "2026-10-01");
    assert.equal(periodEndDay("QUARTER", "2026-12-30"), "2026-12-31");
    assert.equal(periodStartDay("QUARTER", "2027-02-14"), "2027-01-01");
    assert.equal(periodEndDay("QUARTER", "2027-02-14"), "2027-03-31");
    assert.equal(periodEndDay("MONTH", "2028-02-10"), "2028-02-29");
    assert.equal(periodStartDay("YEAR", "2026-06-15"), "2026-01-01");
    assert.equal(periodEndDay("YEAR", "2026-06-15"), "2026-12-31");
  });

  it("counts the days left to the end of the period", () => {
    assert.equal(daysLeftInPeriod("MONTH", "2026-12-30"), 1);
    assert.equal(daysLeftInPeriod("MONTH", "2026-12-31"), 0);
    assert.equal(daysLeftInPeriod("QUARTER", "2027-01-01"), 89);
  });
});

describe("deals: fuel", () => {
  it("tells a fuel payment by who was paid", () => {
    for (const name of ["HPCL Sri Sai Fuels", "Indian Oil", "BPCL", "Shell Koramangala", "Jio-BP", "Sai Service Station", "HP PAY"]) {
      assert.equal(looksLikeFuel(name), true, name);
    }
    for (const name of ["Swiggy", "Shelly's Bakery", "Refuelled Cafe", "", null]) {
      assert.equal(looksLikeFuel(name), false, String(name));
    }
  });

  it("waives a share of each payment of the right size, up to the cap", () => {
    const rule = { percent: 1, capMinor: 10_000, minTxnMinor: 40_000, maxTxnMinor: 500_000 };
    // 300 is too small and 6,000 too large; 1,000 and 2,500 count.
    assert.equal(fuelWaiverMinor([30_000, 100_000, 250_000, 600_000], rule), 3_500);
    assert.equal(fuelWaiverMinor([500_000, 500_000, 500_000], rule), 10_000);
    assert.equal(fuelWaiverMinor([100_000], {}), 1_000);
  });
});

describe("deals: how a benefit stands", () => {
  it("counts down visits and never goes below none left", () => {
    const lounge = { kind: "COUNT" as const, period: "QUARTER" as const, allowance: 3 };
    assert.deepEqual(
      { ...benefitStanding(lounge, 1, []) },
      { used: 1, left: 2, usedMinor: null, leftMinor: null, value: "2 left", detail: "1 of 3 used this quarter" }
    );
    assert.equal(benefitStanding(lounge, 5, []).left, 0);
  });

  it("says what a fuel waiver has come to against its cap", () => {
    const fuel = { kind: "FUEL" as const, period: "MONTH" as const, percent: 1, capMinor: 10_000 };
    const standing = benefitStanding(fuel, 0, [620_000]);
    assert.equal(standing.usedMinor, 6_200);
    assert.equal(standing.leftMinor, 3_800);
    assert.equal(standing.value, "₹62 used");
    assert.equal(standing.detail, "Up to ₹100 a month");
  });
});

describe("deals: what is kept of a search", () => {
  const context = {
    cards: new Map([["C1", "card-one"]]),
    sources: [
      { title: "swiggy.com", uri: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc" },
      { title: "", uri: "https://www.hdfcbank.com/offers" },
    ],
    today: "2026-12-30",
  };

  it("keeps an offer that names a page and a worth", () => {
    const [find] = cleanFinds(
      [{ title: "60% off up to ₹120", merchant: "Swiggy", kind: "COUPON", percent: 60, flatRupees: 120, code: " sl60 ", expiresOn: "2027-01-02", source: 1 }],
      context
    );
    assert.equal(find.kind, "COUPON");
    assert.equal(find.percent, 60);
    // A rupee figure beside a percentage is its cap.
    assert.equal(find.flatMinor, null);
    assert.equal(find.maxDiscountMinor, 12_000);
    assert.equal(find.code, "SL60");
    assert.equal(find.expiresOn, "2027-01-02");
    assert.equal(find.sourceName, "swiggy.com");
  });

  it("drops what cannot be checked or used", () => {
    const kept = cleanFinds(
      [
        { title: "No page behind it", merchant: "Swiggy", kind: "COUPON", percent: 10, source: 0 },
        { title: "A page that was never read", merchant: "Swiggy", kind: "COUPON", percent: 10, source: 9 },
        { title: "Already over", merchant: "Swiggy", kind: "COUPON", percent: 10, expiresOn: "2026-12-01", source: 1 },
        { title: "Somebody else's card", merchant: "Amazon", card: "C7", kind: "CARD_OFFER", percent: 5, source: 2 },
        { title: "A coupon for nowhere", kind: "COUPON", percent: 5, source: 1 },
        { title: "Worth nothing stated", merchant: "Uber", kind: "COUPON", source: 1 },
        { title: "More than everything off", merchant: "Uber", kind: "COUPON", percent: 140, source: 1 },
      ],
      context
    );
    assert.deepEqual(kept, []);
  });

  it("ties a card offer to the card it was asked about, and keeps a code only if it looks like one", () => {
    const [offer] = cleanFinds(
      [{ title: "5% back on Amazon", merchant: "Amazon", card: "c1", kind: "CARD_OFFER", percent: 5, code: "no code needed", source: 2 }],
      context
    );
    assert.equal(offer.accountId, "card-one");
    assert.equal(offer.code, null);
    assert.equal(offer.sourceName, "hdfcbank.com");
  });

  it("keeps one of each offer and no more than the limit", () => {
    const same = { title: "25% off rides", merchant: "Uber", kind: "COUPON", percent: 25, code: "RIDE25", source: 1 };
    assert.equal(cleanFinds([same, { ...same, title: "25% off three rides" }], context).length, 1);
    const many = Array.from({ length: 30 }, (_, i) => ({ ...same, code: `RIDE${i + 10}` }));
    assert.equal(cleanFinds(many, context).length, FIND_LIMIT);
  });

  it("names a site from its title, or from a link that is not Gemini's own", () => {
    assert.equal(siteName("www.swiggy.com", "https://x"), "swiggy.com");
    assert.equal(siteName("", "https://www.hdfcbank.com/offers"), "hdfcbank.com");
    assert.equal(siteName("", "https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc"), null);
    assert.equal(
      dealKey({ merchant: "Swiggy ", accountId: null, code: "sl-60", percent: 60, flatMinor: null }),
      dealKey({ merchant: "SWIGGY", accountId: null, code: "SL60", percent: 60, flatMinor: null })
    );
  });
});

describe("deals: what a model says a card gives", () => {
  it("keeps counted benefits and one fuel waiver, and drops what has no count", () => {
    const kept = cleanBenefits([
      { title: "Domestic lounge visits", kind: "COUNT", period: "QUARTER", count: 3 },
      { title: "domestic lounge visits", kind: "COUNT", period: "QUARTER", count: 2 },
      { title: "Golf rounds", kind: "COUNT", period: "MONTH" },
      { title: "Fuel surcharge waiver", kind: "FUEL", period: "MONTH", percent: 1, capRupees: 100, minTxnRupees: 400, maxTxnRupees: 5000 },
      { title: "Reward points", kind: "POINTS", period: "FOREVER", count: 4 },
    ]);
    assert.equal(kept.length, 3);
    assert.deepEqual(kept[0], {
      kind: "COUNT", title: "Domestic lounge visits", period: "QUARTER", allowance: 3,
      percent: null, capMinor: null, minTxnMinor: null, maxTxnMinor: null, notes: null,
    });
    const fuel = kept.find((benefit) => benefit.kind === "FUEL")!;
    assert.deepEqual([fuel.percent, fuel.capMinor, fuel.minTxnMinor, fuel.maxTxnMinor], [1, 10_000, 40_000, 500_000]);
    // An unknown kind with a count is taken as counted, on a quarter.
    assert.equal(kept[2].period, "QUARTER");
  });
});

describe("deals: the strip on Home", () => {
  it("leads with what ends soonest and never shows one perk twice", () => {
    const strip = stripFor({
      expiring: [{ id: "p1", title: "60% off at Swiggy", code: "SL60", merchant: "swiggy", daysLeft: 2 }],
      forYou: [
        { id: "p1", title: "60% off at Swiggy", code: "SL60", merchant: "Swiggy" },
        { id: "p2", title: "5% back on Amazon", cardName: "Amazon Pay ICICI", merchant: "Amazon" },
      ],
      found: [{ id: "f1", title: "₹300 off on ₹1,499", sourceName: "myntra.com" }],
      benefits: [
        { id: "b1", title: "Lounge visits", cardName: "HDFC Regalia", kind: "COUNT", left: 2, period: "QUARTER", daysLeft: 1 },
        { id: "b2", title: "Movie tickets", cardName: "HDFC Regalia", kind: "COUNT", left: 1, period: "YEAR", daysLeft: 200 },
      ],
      cardToday: { name: "HDFC Regalia", floatDays: 47 },
    });
    assert.deepEqual(
      strip.map((card) => [card.kind, card.tag, card.title]),
      [
        ["EXPIRING", "Ends in 2 days", "60% off at Swiggy"],
        ["FOR_YOU", "You pay Amazon often", "5% back on Amazon"],
        ["BENEFIT", "Card perk", "2 left: Lounge visits"],
        ["FOUND", "Found online", "₹300 off on ₹1,499"],
        ["CARD", "Which card today", "HDFC Regalia"],
      ]
    );
    assert.equal(strip[0].detail, "Code SL60 at swiggy");
    assert.equal(strip[1].detail, "With your Amazon Pay ICICI");
    assert.equal(strip[3].detail, "On myntra.com. Check before you use it.");
    assert.equal(endsWords(0), "Ends today");
    assert.equal(endsWords(1), "Ends tomorrow");
  });
});

describe("deals: what is asked", () => {
  it("names a card by its product, or by bank and nickname", () => {
    assert.equal(cardLabel({ bankName: "HDFC", nickname: "Regalia", cardProduct: null, cardNetwork: "VISA" }), "HDFC Regalia credit card (VISA)");
    assert.equal(cardLabel({ bankName: "HDFC", nickname: "HDFC Regalia", cardProduct: null, cardNetwork: null }), "HDFC Regalia credit card");
    assert.equal(cardLabel({ bankName: "HDFC", nickname: "Travel", cardProduct: "HDFC Regalia Gold", cardNetwork: "VISA" }), "HDFC Regalia Gold");
  });

  it("asks about the cards and the shops, and nothing else", () => {
    const question = questionFor([{ label: "C1", name: "HDFC Regalia Gold" }], ["Swiggy", "Amazon"], "2026-12-30");
    assert.match(question, /Today is 2026-12-30/);
    assert.match(question, /C1: HDFC Regalia Gold/);
    assert.match(question, /- Swiggy\n- Amazon/);
    assert.doesNotMatch(questionFor([], ["Swiggy"], "2026-12-30"), /Credit cards/);
  });

  it("says why a look failed without blaming the wrong thing", () => {
    assert.match(problemFor(new Error("boom")), /could not search the web with your key\./);
    assert.match(problemFor(new AiError("Your Gemini quota is used up for now. Try again later.", 429)), /no Google Search allowance.*Turn on billing/);
    assert.equal(problemFor(new AiError("Gemini rejected the API key. Check it in Settings.", 400)), "Gemini rejected the API key. Check it in Settings.");
  });
});

// ---------------------------------------------------------------------------
// Against the database, through the API.
// ---------------------------------------------------------------------------

let mongod: MongoMemoryServer;
let server: http.Server;
let baseUrl: string;
let signToken: (user: { id: string; email: string }) => string;
let models: typeof import("../../models");
let finder: typeof import("./deals.finder");
let benefits: typeof import("./deals.benefits");

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri("spendlog_deals_test"));
  const [{ app }, auth, loaded, find, benefit] = await Promise.all([
    import("../../app"),
    import("../../middleware/auth"),
    import("../../models"),
    import("./deals.finder"),
    import("./deals.benefits"),
  ]);
  signToken = auth.signSessionToken;
  models = loaded;
  finder = find;
  benefits = benefit;
  await models.DealFind.init();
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
    models.DealFind.deleteMany({}),
    models.CardBenefit.deleteMany({}),
    models.Perk.deleteMany({}),
    models.Contact.deleteMany({}),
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

async function setUp() {
  const email = `deals${(userCount += 1)}@example.com`;
  const user = await models.User.create({ email, salaryDay: 1 });
  const token = signToken({ id: user._id.toString(), email });
  const card = await models.Account.create({
    userId: user._id, bankName: "HDFC", nickname: "Regalia", last4: "4521", accountType: "CARD", cardNetwork: "VISA",
  });
  return { user, token, card: card.id as string };
}

/** A payment a minute ago. */
async function pay(userId: unknown, accountId: string, merchant: string, rupees: number) {
  return models.Transaction.create({
    userId,
    accountId,
    type: "DEBIT",
    amountMinor: rupees * 100,
    countedAmountMinor: rupees * 100,
    merchant,
    occurredAt: new Date(Date.now() - 60_000),
    source: "MANUAL",
  });
}

const inDays = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000);

/** A finder that answers from a script instead of the web. */
function fakeFinder(offers: unknown[], sources = [{ title: "swiggy.com", uri: "https://example.com/a" }]): Finder & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    async search(_instruction, prompt) {
      asked.push(prompt);
      return { text: "notes", sources };
    },
    async shape() {
      return { offers: offers as never };
    },
  };
}

describe("deals: the feed", () => {
  it("needs a sign-in", async () => {
    assert.equal((await call("/deals", null)).status, 401);
    assert.equal((await call("/deals/find", null, { method: "POST" })).status, 401);
    assert.equal((await call("/deals/benefits", null)).status, 401);
  });

  it("is empty, and says there is no key to look with, for someone new", async () => {
    const { token } = await setUp();
    const { status, body } = await call("/deals", token);
    assert.equal(status, 200);
    assert.deepEqual([body.strip, body.expiring, body.forYou, body.found, body.benefits, body.places], [[], [], [], [], [], []]);
    assert.deepEqual(body.finder, { available: false, enabled: true, lookedAt: null, problem: null });
  });

  it("puts what ends soon and what fits the usual shops first", async () => {
    const { user, token, card } = await setUp();
    await pay(user._id, card, "Swiggy", 300);
    await pay(user._id, card, "Swiggy", 450);
    await pay(user._id, card, "Amazon", 900);
    await pay(user._id, card, "Amazon", 1200);
    await pay(user._id, card, "Corner Shop", 80);
    // Somebody the user knows is not a shop, however often they are paid.
    await models.Contact.create({ userId: user._id, name: "Ravi Kumar" });
    await pay(user._id, card, "Ravi Kumar", 500);
    await pay(user._id, card, "Ravi Kumar", 500);
    await pay(user._id, card, "Ravi Kumar", 500);

    await models.Perk.create({ userId: user._id, kind: "COUPON", title: "60% off up to ₹120", merchants: ["Swiggy"], percent: 60, code: "SL60", expiresOn: inDays(2), needsReview: true });
    await models.Perk.create({ userId: user._id, kind: "CARD_OFFER", title: "5% back on Amazon", accountId: card, merchants: ["amazon"], percent: 5 });
    await models.Perk.create({ userId: user._id, kind: "COUPON", title: "Used already", merchants: ["Swiggy"], percent: 90, usedAt: new Date() });
    await models.Perk.create({ userId: user._id, kind: "COUPON", title: "Long gone", merchants: ["Amazon"], percent: 90, expiresOn: inDays(-3) });

    const { body } = await call("/deals", token);
    assert.deepEqual(body.places.sort(), ["Amazon", "Swiggy"]);
    assert.deepEqual(body.expiring.map((perk: Json) => [perk.title, perk.daysLeft]), [["60% off up to ₹120", 2]]);
    assert.deepEqual(
      body.forYou.map((row: Json) => [row.merchant, row.count, row.perk.title]).sort(),
      [["Amazon", 2, "5% back on Amazon"], ["Swiggy", 2, "60% off up to ₹120"]]
    );
    assert.equal(body.toReview, 1);
    assert.equal(body.saved, 2);
    assert.deepEqual(
      body.strip.map((item: Json) => [item.kind, item.tag, item.title, item.detail]),
      [
        ["EXPIRING", "Ends in 2 days", "60% off up to ₹120", "Code SL60 at swiggy"],
        ["FOR_YOU", "You pay Amazon often", "5% back on Amazon", "With your Regalia"],
      ]
    );
  });
});

describe("deals: looking online", () => {
  it("asks about the cards and shops, keeps what it finds, and shows it apart", async () => {
    const { user, token, card } = await setUp();
    await pay(user._id, card, "Swiggy", 300);
    await pay(user._id, card, "Swiggy", 450);
    const fake = fakeFinder([
      { title: "60% off up to ₹120 on Swiggy", merchant: "Swiggy", kind: "COUPON", percent: 60, maxDiscountRupees: 120, code: "SL60", source: 1 },
      { title: "10% off with HDFC Regalia", merchant: "Swiggy", card: "C1", kind: "CARD_OFFER", percent: 10, source: 1 },
      { title: "Made up", merchant: "Swiggy", kind: "COUPON", percent: 99, source: 4 },
    ]);

    const result = await finder.findDeals(user._id, new Date(), fake);
    assert.deepEqual(result, { looked: true, found: 2, problem: null });
    assert.match(fake.asked[0], /C1: HDFC Regalia credit card \(VISA\)/);
    assert.match(fake.asked[0], /- Swiggy/);

    const { body } = await call("/deals", token);
    assert.equal(body.found.length, 2);
    const offer = body.found.find((find: Json) => find.kind === "CARD_OFFER");
    assert.equal(offer.cardName, "Regalia");
    assert.equal(offer.sourceName, "swiggy.com");
    // Only what a screen shows: nothing about whose it is or how it is kept.
    assert.deepEqual(
      Object.keys(offer).sort(),
      ["cardName", "code", "daysLeft", "expiresOn", "flatMinor", "id", "kind", "maxDiscountMinor", "merchant", "minSpendMinor", "percent", "sourceName", "sourceUrl", "title"]
    );
    assert.ok(body.finder.lookedAt);
    assert.equal(body.strip.at(-1).tag, "Found online");

    // The lookup offers them under the answer, without counting them in it.
    const lookup = await call("/perks/lookup?q=swiggy", token);
    assert.equal(lookup.body.found.length, 2);
    assert.equal(lookup.body.found[0].userId, undefined);
    assert.equal(lookup.body.matches.length, 0);
    assert.match(lookup.body.verdict, /^Nothing saved at swiggy/);
  });

  it("saves one as a perk to check, forgets one that is dismissed, and replaces the rest", async () => {
    const { user, token, card } = await setUp();
    await pay(user._id, card, "Uber", 200);
    await pay(user._id, card, "Uber", 250);
    const offers = [
      { title: "25% off three rides", merchant: "Uber", kind: "COUPON", percent: 25, code: "RIDE25", source: 1 },
      { title: "₹50 off a ride", merchant: "Uber", kind: "COUPON", flatRupees: 50, code: "FIFTY", source: 1 },
      { title: "15% off Uber Black", merchant: "Uber", kind: "COUPON", percent: 15, code: "BLACK15", source: 1 },
    ];
    await finder.findDeals(user._id, new Date(), fakeFinder(offers));
    const first = (await call("/deals", token)).body.found as Json[];
    const idOf = (code: string) => first.find((find) => find.code === code)!.id;

    const saved = await call(`/deals/found/${idOf("RIDE25")}/save`, token, { method: "POST" });
    assert.equal(saved.status, 201);
    const perk = await models.Perk.findById(saved.body.perkId);
    assert.equal(perk!.needsReview, true);
    assert.equal(perk!.foundOnline, true);
    assert.deepEqual(perk!.merchants, ["uber"]);
    assert.match(perk!.notes!, /Found online on swiggy\.com\. Check it before you use it\./);
    // Saving it twice makes one perk.
    assert.equal((await call(`/deals/found/${idOf("RIDE25")}/save`, token, { method: "POST" })).body.perkId, saved.body.perkId);
    assert.equal(await models.Perk.countDocuments({ userId: user._id }), 1);

    assert.equal((await call(`/deals/found/${idOf("FIFTY")}/dismiss`, token, { method: "POST" })).status, 204);

    // Next morning: the same two again, one new, and BLACK15 is gone.
    await finder.findDeals(
      user._id,
      new Date(),
      fakeFinder([offers[0], offers[1], { title: "10% off Uber Auto", merchant: "Uber", kind: "COUPON", percent: 10, code: "AUTO10", source: 1 }])
    );
    const second = (await call("/deals", token)).body.found as Json[];
    assert.deepEqual(second.map((find) => find.code), ["AUTO10"]);
    assert.equal(await models.DealFind.countDocuments({ userId: user._id }), 3);
  });

  it("shows nothing when no page was read, and keeps yesterday's finds when the search fails", async () => {
    const { user, token, card } = await setUp();
    await pay(user._id, card, "Uber", 200);
    await pay(user._id, card, "Uber", 250);
    const offer = { title: "25% off three rides", merchant: "Uber", kind: "COUPON", percent: 25, code: "RIDE25", source: 1 };

    assert.equal((await finder.findDeals(user._id, new Date(), fakeFinder([offer], []))).found, 0);
    await finder.findDeals(user._id, new Date(), fakeFinder([offer]));

    const broken: Finder = {
      search: async () => {
        throw new Error("no search for this key");
      },
      shape: async () => ({ offers: [] }),
    };
    const failed = await finder.findDeals(user._id, new Date(), broken);
    assert.equal(failed.found, 0);
    assert.match(failed.problem!, /could not search the web/);

    const { body } = await call("/deals", token);
    assert.equal(body.found.length, 1);
    assert.match(body.finder.problem, /could not search the web/);
  });

  it("does not look for someone with no cards and no usual shops, or with no key", async () => {
    const { user, token } = await setUp();
    await models.Account.deleteMany({ userId: user._id });
    const fake = fakeFinder([]);
    assert.deepEqual(await finder.findDeals(user._id, new Date(), fake), { looked: false, found: 0, problem: null });
    assert.equal(fake.asked.length, 0);
    assert.deepEqual(await finder.findDeals(user._id, new Date(), null), { looked: false, found: 0, problem: null });

    const refused = await call("/deals/find", token, { method: "POST" });
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /Gemini API key/);
  });

  it("can be switched off", async () => {
    const { user, token } = await setUp();
    assert.equal((await call("/deals/finder", token, { body: { enabled: "no" } })).status, 400);
    assert.deepEqual((await call("/deals/finder", token, { body: { enabled: false } })).body, { enabled: false });
    assert.equal((await models.User.findById(user._id))!.findDeals, false);
    assert.equal((await call("/deals", token)).body.finder.enabled, false);
  });
});

describe("deals: what a card gives", () => {
  it("counts lounge visits down as they are ticked off, and takes a tick back", async () => {
    const { token, card } = await setUp();
    const made = await call("/deals/benefits", token, {
      body: { accountId: card, kind: "COUNT", title: "Domestic lounge visits", period: "QUARTER", allowance: 3 },
    });
    assert.equal(made.status, 201);
    assert.deepEqual([made.body.cardName, made.body.value, made.body.detail], ["Regalia", "3 left", "0 of 3 used this quarter"]);

    const used = await call(`/deals/benefits/${made.body.id}/use`, token, { method: "POST" });
    assert.deepEqual([used.body.used, used.body.left], [1, 2]);
    const undone = await call(`/deals/benefits/${made.body.id}/use`, token, { body: { undo: true } });
    assert.deepEqual([undone.body.used, undone.body.left], [0, 3]);

    // A visit from an earlier quarter does not count against this one.
    await models.CardBenefit.updateOne({ _id: made.body.id }, { $set: { uses: [new Date("2020-01-05T10:00:00Z")] } });
    const { body } = await call("/deals", token);
    assert.equal(body.benefits[0].left, 3);
  });

  it("works a fuel waiver out from fuel paid on that card this month", async () => {
    const { user, token, card } = await setUp();
    const other = await models.Account.create({ userId: user._id, bankName: "SBI", last4: "0918", accountType: "CARD" });
    await pay(user._id, card, "HPCL Sai Fuels", 2500);
    await pay(user._id, card, "Indian Oil", 3700);
    await pay(user._id, card, "Swiggy", 900);
    await pay(user._id, other.id, "BPCL", 4000);

    const made = await call("/deals/benefits", token, {
      body: { accountId: card, kind: "FUEL", title: "Fuel surcharge waiver", period: "MONTH", percent: 1, capMinor: 10_000, minTxnMinor: 40_000, maxTxnMinor: 500_000 },
    });
    assert.equal(made.status, 201);
    assert.deepEqual([made.body.usedMinor, made.body.leftMinor, made.body.value], [6_200, 3_800, "₹62 used"]);
    assert.equal((await call(`/deals/benefits/${made.body.id}/use`, token, { method: "POST" })).status, 400);
  });

  it("keeps a model's suggestions for review until they are confirmed", async () => {
    const { user, token, card } = await setUp();
    const confirmed = await call("/deals/benefits", token, {
      body: { accountId: card, kind: "COUNT", title: "Domestic lounge visits", period: "QUARTER", allowance: 2 },
    });
    const suggest = async (product: string) => {
      assert.equal(product, "HDFC Regalia credit card (VISA)");
      return {
        benefits: [
          { title: "Domestic Lounge Visits", kind: "COUNT", period: "QUARTER", count: 3 },
          { title: "International lounge visits", kind: "COUNT", period: "YEAR", count: 6 },
          { title: "Fuel surcharge waiver", kind: "FUEL", period: "MONTH", capRupees: 500 },
        ],
      };
    };
    const account = await models.Account.findById(card);
    assert.equal(await benefits.suggestBenefits(user._id, account!._id, finder.cardLabel(account!), suggest), 2);
    // Asking again replaces the guesses and leaves the confirmed one alone.
    assert.equal(await benefits.suggestBenefits(user._id, account!._id, finder.cardLabel(account!), suggest), 2);

    const list = (await call(`/deals/benefits?accountId=${card}`, token)).body as Json[];
    assert.deepEqual(
      list.map((benefit) => [benefit.title, benefit.needsReview]),
      [["Domestic lounge visits", false], ["International lounge visits", true], ["Fuel surcharge waiver", true]]
    );
    assert.equal(list[0].id, confirmed.body.id);

    const feed = (await call("/deals", token)).body;
    assert.equal(feed.benefitsToReview, 2);

    // Saving one is what confirms it.
    const fixed = await call(`/deals/benefits/${list[1].id}`, token, { method: "PATCH", body: { allowance: 4 } });
    assert.deepEqual([fixed.body.allowance, fixed.body.needsReview, fixed.body.value], [4, false, "4 left"]);

    assert.equal((await call(`/deals/benefits/${list[2].id}`, token, { method: "DELETE" })).status, 204);
    assert.equal((await call("/deals", token)).body.benefitsToReview, 0);
  });

  it("refuses a benefit nobody could count, on a card that is not theirs, or without a key", async () => {
    const { token, card } = await setUp();
    const stranger = await setUp();
    const body = { accountId: stranger.card, kind: "COUNT", title: "Lounge visits", period: "QUARTER", allowance: 3 };
    assert.equal((await call("/deals/benefits", token, { body })).status, 404);
    assert.equal((await call("/deals/benefits", token, { body: { ...body, accountId: card, allowance: null } })).status, 400);

    const made = await call("/deals/benefits", stranger.token, { body });
    assert.equal((await call(`/deals/benefits/${made.body.id}`, token, { method: "PATCH", body: { allowance: 9 } })).status, 404);
    assert.equal((await call(`/deals/benefits/${made.body.id}/use`, token, { method: "POST" })).status, 404);
    assert.equal((await call(`/deals/benefits/${made.body.id}`, token, { method: "DELETE" })).status, 404);

    const noKey = await call("/deals/benefits/suggest", token, { body: { accountId: card, product: "HDFC Regalia Gold" } });
    assert.equal(noKey.status, 409);
    assert.match(noKey.body.error, /Gemini API key/);
    assert.equal((await call("/deals/benefits/suggest", token, { body: { accountId: stranger.card } })).status, 404);
  });
});
