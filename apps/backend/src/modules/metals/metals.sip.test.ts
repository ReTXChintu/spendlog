import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildMetalLedger, MetalLedgerInput, metalMonthPlan, MetalPurchaseInput, monthlySipMinor, summariseMetal } from "./metals.sip";

/**
 * A gram at ₹10,000 with GST from March 2026 (none kept before it), then
 * ₹12,500 from July: a ₹1,000 instalment buys 0.1 g, then 0.08 g.
 */
const rateOn = (day: string) => (day < "2026-03-01" ? null : day < "2026-07-01" ? 10_000_00 : 12_500_00);

const sip = { amountMinor: 1000_00, dayOfMonth: 5, startOn: "2026-03-05" };

function input(overrides: Partial<MetalLedgerInput> = {}): MetalLedgerInput {
  return {
    sip,
    openingGrams: 0,
    openingInvestedMinor: null,
    openingOn: "2026-02-01",
    purchases: [],
    rateOn,
    today: "2026-08-20",
    ...overrides,
  };
}

const payment = (on: string, amountMinor: number, extra: Partial<MetalPurchaseInput> = {}): MetalPurchaseInput => ({
  transactionId: `t-${on}`,
  on,
  amountMinor,
  grams: null,
  rateMinor: null,
  gramsTyped: false,
  via: "commitment",
  merchant: "SafeGold",
  ...extra,
});

describe("a gold SIP", () => {
  it("buys grams each month at that day's rate with GST", () => {
    const entries = buildMetalLedger(input());
    // March to August, the 5th of each.
    assert.deepEqual(
      entries.map((e) => [e.kind, e.on, e.grams]),
      [
        ["SIP_SCHEDULED", "2026-03-05", 0.1],
        ["SIP_SCHEDULED", "2026-04-05", 0.1],
        ["SIP_SCHEDULED", "2026-05-05", 0.1],
        ["SIP_SCHEDULED", "2026-06-05", 0.1],
        ["SIP_SCHEDULED", "2026-07-05", 0.08],
        ["SIP_SCHEDULED", "2026-08-05", 0.08],
      ]
    );
    const summary = summariseMetal(entries, input());
    assert.equal(summary.grams, 0.56);
    assert.equal(summary.investedMinor, 6000_00, "nothing held before, so the cost is all known");
    assert.equal(summary.purchases, 6);
    assert.equal(summary.boughtThisMonthGrams, 0.08);
  });

  it("lets a real payment stand for the month's instalment, at what was really paid", () => {
    const entries = buildMetalLedger(
      input({
        purchases: [
          // Debited a day late, and ₹1,200: the June instalment.
          payment("2026-06-06", 1200_00),
          // Marked by hand with its own grams: July's instalment, then a
          // second buy that cycle, which is an extra.
          payment("2026-07-05", 1000_00, { via: "link", grams: 0.08, rateMinor: 12_500_00 }),
          payment("2026-07-08", 500_00, { via: "link", grams: 0.04, rateMinor: 12_500_00 }),
        ],
      })
    );
    const june = entries.filter((e) => e.on.startsWith("2026-06"));
    assert.deepEqual(june.map((e) => [e.kind, e.amountMinor, e.grams, e.month]), [["PURCHASE", 1200_00, 0.12, "2026-06"]]);
    assert.equal(june[0].note, "₹1,200 paid vs ₹1,000 planned");
    const july = entries.filter((e) => e.on.startsWith("2026-07"));
    assert.deepEqual(july.map((e) => [e.kind, e.grams, e.month]), [
      ["PURCHASE", 0.08, "2026-07"],
      ["PURCHASE", 0.04, null],
    ]);
    assert.equal(summariseMetal(entries, input()).grams, 0.62);
  });

  it("skips and pauses as a fund SIP does, and a payment in a skipped month still counts", () => {
    const withGaps = { ...sip, skips: ["2026-04"], pauses: [{ fromOn: "2026-06-01", toOn: "2026-07-31" }] };
    const entries = buildMetalLedger(input({ sip: withGaps, purchases: [payment("2026-04-05", 1000_00)] }));
    assert.deepEqual(
      entries.map((e) => [e.kind, e.on]),
      [
        ["SIP_SCHEDULED", "2026-03-05"],
        ["PURCHASE", "2026-04-05"],
        ["SIP_SCHEDULED", "2026-05-05"],
        ["SIP_SCHEDULED", "2026-08-05"],
      ]
    );
    assert.equal(entries[1].inSkippedMonth, true);
    assert.equal(monthlySipMinor(withGaps, "2026-07-10"), 0, "paused");
    assert.equal(monthlySipMinor(withGaps, "2026-08-10"), 1000_00);
  });

  it("leaves what the grams held at the start already cover", () => {
    // 2 g held on 15 May: the March to May instalments are inside them.
    const held = input({
      openingGrams: 2,
      openingInvestedMinor: 20_000_00,
      openingOn: "2026-05-15",
      purchases: [payment("2026-05-05", 1000_00)],
    });
    const entries = buildMetalLedger(held);
    assert.deepEqual(
      entries.map((e) => [e.kind, e.on, e.counted]),
      [
        ["PURCHASE", "2026-05-05", false],
        ["OPENING", "2026-05-15", true],
        ["SIP_SCHEDULED", "2026-06-05", true],
        ["SIP_SCHEDULED", "2026-07-05", true],
        ["SIP_SCHEDULED", "2026-08-05", true],
      ]
    );
    assert.equal(entries[0].note, "Inside the grams held at the start");
    const summary = summariseMetal(entries, held);
    assert.equal(summary.grams, 2.26);
    assert.equal(summary.investedMinor, 23_000_00);

    const plan = metalMonthPlan(held, entries, "2026-03", "2026-09");
    assert.deepEqual(
      plan.map((m) => [m.month, m.status, m.covered]),
      [
        ["2026-03", "invested", true],
        ["2026-04", "invested", true],
        ["2026-05", "invested", true],
        ["2026-06", "invested", false],
        ["2026-07", "invested", false],
        ["2026-08", "invested", false],
        ["2026-09", "upcoming", false],
      ]
    );
  });

  it("counts nothing for an instalment older than any rate kept, and says so", () => {
    const early = input({ sip: { ...sip, startOn: "2026-01-05" } });
    const entries = buildMetalLedger(early);
    assert.deepEqual(entries.slice(0, 3).map((e) => [e.on, e.counted, e.pending]), [
      ["2026-01-05", false, true],
      ["2026-02-05", false, true],
      ["2026-03-05", true, false],
    ]);
    assert.equal(entries[0].note, "No rate kept for that day");
    assert.equal(summariseMetal(entries, early).investedMinor, 6000_00, "only what bought grams");
    const plan = metalMonthPlan(early, entries, "2026-01", "2026-03");
    assert.deepEqual(plan.map((m) => m.status), ["pending_nav", "pending_nav", "invested"]);
  });

  it("gives the month plan grams and the rate per gram in rupees", () => {
    const entries = buildMetalLedger(input());
    const [march] = metalMonthPlan(input(), entries, "2026-03", "2026-03");
    assert.equal(march.units, 0.1);
    assert.equal(march.nav, 10_000);
    assert.equal(march.actualMinor, 1000_00);
  });
});
