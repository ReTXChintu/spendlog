import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GAME_KINDS, cycleOn, cycleWeekOn, dayKey, dayNumber, isTileKind, suggestFor, totalMinor, weekShareBy } from "./savingsGames.rules";
import {
  addDays,
  averageDailySpend,
  detectRaise,
  detoxBaseline,
  detoxProgress,
  discretionaryPartOf,
  fixedPartOf,
  isRaise,
  jarOf,
  nextRoundUpDay,
  noSpendMonths,
  noSpendMoveDays,
  noSpendSummary,
  raiseShare,
  roundUpOf,
  roundUpTotal,
  roundsUp,
  stepOn,
  sweepAmount,
  sweepWindow,
} from "./savingsGames.spend.rules";

/** A payment that counts in full. */
const pay = (amountMinor: number, extra: Record<string, unknown> = {}) => ({ amountMinor, countedAmountMinor: amountMinor, ...extra });

// ---------------------------------------------------------------------------
// The 52-week ladder: the tile game, a week at a time.
// ---------------------------------------------------------------------------

describe("52-week ladder: the board", () => {
  const board = (year: number, multiplier = 1) => GAME_KINDS.WEEK_52.board(year, multiplier);

  it("has 52 tiles of ₹100 x n at the multiplier, whatever the year", () => {
    assert.ok(isTileKind("WEEK_52"));
    assert.ok(!isTileKind("ROUND_UP"));
    assert.deepEqual(board(2027), { tiles: 52, unitMinor: 100_00, start: "2027-01-01", end: "2027-12-31" });
    assert.equal(totalMinor(board(2027)), 1_37_800_00);
    // A leap year changes nothing: still 52 tiles, still ₹1,37,800.
    assert.equal(board(2028).tiles, 52);
    assert.equal(totalMinor(board(2028)), 1_37_800_00);
    assert.equal(totalMinor(board(2027, 3)), 1_37_800_00 * 3);
    assert.equal(GAME_KINDS.WEEK_52.rhythm, "WEEKLY");
    assert.equal(GAME_KINDS.DAY_365.rhythm, "DAILY");
  });

  it("cuts a salary cycle into weeks from pay day, the last one taking the odd days", () => {
    const week = (today: string, salaryDay: number | null = 1) => cycleWeekOn(cycleOn(today, salaryDay, "2027-12-31"));
    assert.deepEqual(week("2027-01-01"), { index: 0, weeks: 4, start: "2027-01-01", end: "2027-01-07", startsToday: true });
    assert.deepEqual(week("2027-01-07"), { index: 0, weeks: 4, start: "2027-01-01", end: "2027-01-07", startsToday: false });
    assert.equal(week("2027-01-08").index, 1);
    assert.equal(week("2027-01-08").startsToday, true);
    assert.deepEqual(week("2027-01-29"), { index: 3, weeks: 4, start: "2027-01-22", end: "2027-01-31", startsToday: false });
    // A cycle that runs from the 25th.
    assert.deepEqual(week("2027-02-03", 25), { index: 1, weeks: 4, start: "2027-02-01", end: "2027-02-07", startsToday: false });
    // December cut short at the year's end by a pay day on the 28th: one week.
    assert.deepEqual(week("2027-12-30", 28), { index: 0, weeks: 1, start: "2027-12-28", end: "2027-12-31", startsToday: false });
  });

  it("front-loads the week after salary and spreads the rest over the cycle's other weeks", () => {
    assert.equal(weekShareBy(0, 4), 0.7);
    assert.equal(Math.round(weekShareBy(1, 4) * 100), 80);
    assert.equal(weekShareBy(3, 4), 1);
    assert.equal(weekShareBy(0, 1), 1);
  });

  it("suggests the week's tiles, the same all week until they are paid", () => {
    const board52 = board(2027);
    const share = Math.ceil(1_37_800_00 / 12);
    const monday = suggestFor({ board: board52, today: "2027-01-01", salaryDay: 1, paid: [], rhythm: "WEEKLY" });
    assert.equal(monday.cycle.targetMinor, share);
    assert.equal(monday.cycle.phase, "BIG");
    assert.equal(monday.cycle.week!.index, 0);
    assert.equal(monday.cycle.dueMinor, Math.round(share * 0.7));
    assert.deepEqual(monday.suggestion!.tiles, [52, 51]);
    assert.equal(monday.suggestion!.amountMinor, 10_300_00);
    // Later in the same week, nothing paid: the same suggestion.
    const thursday = suggestFor({ board: board52, today: "2027-01-04", salaryDay: 1, paid: [], rhythm: "WEEKLY" });
    assert.deepEqual(thursday.suggestion!.tiles, [52, 51]);
    // Paid: nothing more is due this week, so only an optional small tile.
    const paid = [{ tiles: [52, 51], on: "2027-01-01" }];
    const after = suggestFor({ board: board52, today: "2027-01-05", salaryDay: 1, paid, rhythm: "WEEKLY" });
    assert.equal(after.suggestion!.optional, true);
    assert.deepEqual(after.suggestion!.tiles, [1]);
    // The last week of the cycle is the small one.
    assert.equal(suggestFor({ board: board52, today: "2027-01-25", salaryDay: 1, paid, rhythm: "WEEKLY" }).cycle.phase, "SMALL");
    // The daily game on the same day is not affected.
    assert.equal(suggestFor({ board: GAME_KINDS.DAY_365.board(2027, 1), today: "2027-01-01", salaryDay: 1, paid: [] }).cycle.week, null);
  });

  it("followed every week, pays all 52 tiles by December, about an even share a month", () => {
    const board52 = board(2027);
    const share = Math.ceil(1_37_800_00 / 12);
    const paid: { tiles: number[]; on: string }[] = [];
    const months = new Map<string, number>();
    for (let d = dayNumber("2027-01-01"); d <= dayNumber("2027-12-31"); d += 1) {
      const today = dayKey(d);
      const s = suggestFor({ board: board52, today, salaryDay: 1, paid, rhythm: "WEEKLY" }).suggestion;
      if (!s || s.optional) continue;
      paid.push({ tiles: s.tiles, on: today });
      months.set(today.slice(0, 7), (months.get(today.slice(0, 7)) ?? 0) + s.amountMinor);
    }
    assert.equal(new Set(paid.flatMap((p) => p.tiles)).size, 52);
    assert.equal(months.size, 12);
    for (const [month, minor] of months) assert.ok(Math.abs(minor - share) < share * 0.15, `${month}: ${minor / 100}`);
    // Weekly: a handful of transfers a month, not one a day.
    assert.ok(paid.length <= 52);
  });
});

// ---------------------------------------------------------------------------
// What counts as spending
// ---------------------------------------------------------------------------

describe("Spending games: fixed costs and discretionary spending", () => {
  it("takes fixed costs, deposits and investments out, and keeps everything else", () => {
    const id = "x";
    assert.equal(discretionaryPartOf(pay(420_00)), 420_00);
    assert.equal(discretionaryPartOf(pay(15_000_00, { commitmentId: id })), 0);
    assert.equal(discretionaryPartOf(pay(649_00, { subscriptionId: id })), 0);
    assert.equal(discretionaryPartOf(pay(5_000_00, { emiRole: "INSTALMENT" })), 0);
    assert.equal(discretionaryPartOf(pay(3_000_00, { depositParts: [{}] })), 0);
    assert.equal(discretionaryPartOf(pay(10_000_00, { investmentTags: [{}] })), 0);
    assert.equal(discretionaryPartOf(pay(8_000_00, { loanId: id })), 0);
    // A repayment split to its loans for only part of it: the rest is spending.
    assert.equal(fixedPartOf(pay(10_000_00, { loanSplits: [{ amountMinor: 6_000_00 }] })), 6_000_00);
    assert.equal(discretionaryPartOf(pay(10_000_00, { loanSplits: [{ amountMinor: 6_000_00 }] })), 4_000_00);
    // Gold bought is shopping here.
    assert.equal(discretionaryPartOf(pay(20_000_00, { metalBuys: [{}] })), 20_000_00);
    // A split bill counts the user's share, as everywhere.
    assert.equal(discretionaryPartOf({ amountMinor: 1_200_00, countedAmountMinor: 400_00 }), 400_00);
  });
});

// ---------------------------------------------------------------------------
// No-spend days
// ---------------------------------------------------------------------------

describe("No-spend days: the calendar and streaks", () => {
  // 1-10 May; spending on the 3rd and the 7th; today is the 10th.
  const spent = new Map([
    ["2027-05-03", 250_00],
    ["2027-05-07", 80_00],
  ]);

  it("judges each finished day, today only so far, and counts streaks", () => {
    const summary = noSpendSummary("2027-05-01", "2027-05-10", spent);
    assert.equal(summary.days.length, 10);
    assert.deepEqual(summary.days.slice(0, 3).map((d) => d.state), ["NO_SPEND", "NO_SPEND", "SPENT"]);
    assert.equal(summary.days[2].spentMinor, 250_00);
    assert.equal(summary.days[9].state, "TODAY_CLEAR");
    // 8 and 9 May: two in a row; 4-6 May was the best, three.
    assert.equal(summary.currentStreak, 2);
    assert.equal(summary.bestStreak, 3);
    assert.equal(summary.monthCount, 7);
    assert.equal(summary.totalCount, 7);

    // Spending today does not break yesterday's streak; it shows so far.
    const today = noSpendSummary("2027-05-01", "2027-05-10", new Map([...spent, ["2027-05-10", 50_00]]));
    assert.equal(today.days[9].state, "TODAY_SPENT");
    assert.equal(today.currentStreak, 2);

    // Spending yesterday ends it.
    assert.equal(noSpendSummary("2027-05-01", "2027-05-08", spent).currentStreak, 0);
    // The first day: nothing judged yet.
    const first = noSpendSummary("2027-05-10", "2027-05-10", spent);
    assert.deepEqual([first.currentStreak, first.bestStreak, first.monthCount], [0, 0, 0]);
  });

  it("counts the calendar month for the target, and keeps months apart", () => {
    const summary = noSpendSummary("2027-04-28", "2027-05-04", new Map([["2027-04-29", 10_00]]));
    // 28, 30 April; 1-3 May (today, the 4th, not yet).
    assert.equal(summary.monthCount, 3);
    assert.equal(summary.totalCount, 5);
    const months = noSpendMonths(summary, 3);
    assert.deepEqual(months.map((m) => [m.month, m.count, m.finishedDays, m.reached]), [
      ["2027-05", 3, 3, true],
      ["2027-04", 2, 3, false],
    ]);
  });

  it("averages what an ordinary day costs over the last 30, to ₹10", () => {
    const days = new Map([
      [addDays("2027-05-31", -1), 3_000_00],
      [addDays("2027-05-31", -30), 9_655_00],
      // Today and anything older than 30 days do not count.
      ["2027-05-31", 50_000_00],
      [addDays("2027-05-31", -31), 50_000_00],
    ]);
    // ₹12,655 over 30 days is ₹421.83: ₹420.
    assert.equal(averageDailySpend(days, "2027-05-31"), 420_00);
    assert.equal(averageDailySpend(new Map(), "2027-05-31"), 0);
  });

  it("offers the move for yesterday, and for today only in the evening", () => {
    const summary = noSpendSummary("2027-05-01", "2027-05-10", spent);
    assert.deepEqual(noSpendMoveDays(summary, "2027-05-01", "2027-05-10", 9), ["2027-05-09"]);
    assert.deepEqual(noSpendMoveDays(summary, "2027-05-01", "2027-05-10", 21), ["2027-05-09", "2027-05-10"]);
    // Yesterday was before the game started.
    assert.deepEqual(noSpendMoveDays(noSpendSummary("2027-05-10", "2027-05-10", spent), "2027-05-10", "2027-05-10", 9), []);
    // Yesterday had spending.
    assert.deepEqual(noSpendMoveDays(noSpendSummary("2027-05-01", "2027-05-08", spent), "2027-05-01", "2027-05-08", 9), []);
  });
});

// ---------------------------------------------------------------------------
// Round-up jar
// ---------------------------------------------------------------------------

describe("Round-up jar: the maths", () => {
  it("rounds up to the next ₹10, ₹50 or ₹100, and leaves a round amount alone", () => {
    assert.equal(roundUpOf(123_00, 10_00), 7_00);
    assert.equal(roundUpOf(123_00, 50_00), 27_00);
    assert.equal(roundUpOf(123_00, 100_00), 77_00);
    assert.equal(roundUpOf(1_234_00, 100_00), 66_00);
    assert.equal(roundUpOf(120_00, 10_00), 0);
    assert.equal(roundUpOf(250_00, 50_00), 0);
    assert.equal(roundUpOf(99_50, 10_00), 50);
    assert.equal(roundUpOf(0, 10_00), 0);
  });

  it("uses the step in force on each payment's day", () => {
    const steps = [
      { from: "2027-05-01", stepMinor: 10_00 },
      { from: "2027-05-10", stepMinor: 100_00 },
    ];
    assert.equal(stepOn(steps, "2027-05-09"), 10_00);
    assert.equal(stepOn(steps, "2027-05-10"), 100_00);
    assert.equal(stepOn([], "2027-05-10"), 10_00);
    const jar = roundUpTotal(
      [
        { day: "2027-05-02", amountMinor: 123_00 },
        { day: "2027-05-05", amountMinor: 120_00 },
        { day: "2027-05-12", amountMinor: 123_00 },
      ],
      steps
    );
    assert.deepEqual(jar, { totalMinor: 7_00 + 77_00, count: 2, payments: 3 });
  });

  it("rounds only discretionary payments that left the user's own account", () => {
    assert.ok(roundsUp(pay(123_00)));
    // The whole amount that left is rounded, even when only a share counts.
    assert.ok(roundsUp({ amountMinor: 1_203_00, countedAmountMinor: 401_00 }));
    assert.ok(!roundsUp(pay(123_00, { offLedger: true })));
    assert.ok(!roundsUp(pay(15_000_00, { commitmentId: "rent" })));
    assert.ok(!roundsUp(pay(199_00, { subscriptionId: "netflix" })));
    assert.ok(!roundsUp(pay(5_000_00, { emiRole: "INSTALMENT" })));
    assert.ok(!roundsUp(pay(2_000_00, { depositParts: [{}] })));
    // A transfer counts nothing, so it never reaches here: countedAmountMinor 0.
    assert.ok(!roundsUp({ amountMinor: 500_00, countedAmountMinor: 0 }));
  });

  it("asks for what is in the jar, in whole rupees, after what is moved and planned", () => {
    assert.deepEqual(jarOf(184_50, 0, 0), { inJarMinor: 184_50, askMinor: 184_00 });
    assert.deepEqual(jarOf(184_50, 100_00, 50_00), { inJarMinor: 34_50, askMinor: 34_00 });
    // A refund can shrink the jar below what was moved: never negative.
    assert.deepEqual(jarOf(50_00, 100_00, 0), { inJarMinor: 0, askMinor: 0 });
  });

  it("asks once a week, counted from the day the jar started", () => {
    assert.equal(nextRoundUpDay("2027-05-01", "2027-05-01"), "2027-05-08");
    assert.equal(nextRoundUpDay("2027-05-01", "2027-05-05"), "2027-05-08");
    assert.equal(nextRoundUpDay("2027-05-01", "2027-05-08"), "2027-05-08");
    assert.equal(nextRoundUpDay("2027-05-01", "2027-05-09"), "2027-05-15");
  });
});

// ---------------------------------------------------------------------------
// Leftover sweep
// ---------------------------------------------------------------------------

describe("Leftover sweep: the day and the amount", () => {
  it("sweeps on a month's last day, the day before salary, and a few days late", () => {
    // A month paid on the 15th runs to the 14th.
    assert.equal(sweepWindow("2027-05-14", "2027-05-13"), "BEFORE");
    assert.equal(sweepWindow("2027-05-14", "2027-05-14"), "DUE");
    assert.equal(sweepWindow("2027-05-14", "2027-05-19"), "LATE");
    assert.equal(sweepWindow("2027-05-14", "2027-05-20"), "MISSED");
    // No salary day: the calendar month's last day.
    assert.equal(sweepWindow("2027-02-28", "2027-02-28"), "DUE");
  });

  it("sweeps the budget less what was spent, in whole rupees, never below zero, and needs a budget", () => {
    assert.equal(sweepAmount(40_000_00, 31_250_50), 8_749_00);
    assert.equal(sweepAmount(40_000_00, 45_000_00), 0);
    assert.equal(sweepAmount(null, 1_000_00), null);
    assert.equal(sweepAmount(undefined, 0), null);
  });
});

// ---------------------------------------------------------------------------
// Merchant detox
// ---------------------------------------------------------------------------

describe("Merchant detox: baseline, proration and saved", () => {
  it("averages the three full months, an empty month counting as nothing", () => {
    assert.equal(detoxBaseline([3_000_00, 0, 6_000_00]), 3_000_00);
    assert.equal(detoxBaseline([1_000_00, 1_000_00, 1_001_00]), 1_000_33);
    assert.equal(detoxBaseline([]), 0);
  });

  it("prorates the baseline to the days gone and floors saved at zero", () => {
    const base = { startOn: "2027-05-01", endOn: "2027-05-30", baselineMinor: 3_000_00, capMinor: 500_00 };
    const day1 = detoxProgress({ ...base, today: "2027-05-01", spentMinor: 0 });
    assert.deepEqual([day1.daysGone, day1.daysLeft, day1.expectedMinor, day1.savedMinor, day1.status], [1, 29, 100_00, 100_00, "RUNNING"]);
    const day15 = detoxProgress({ ...base, today: "2027-05-15", spentMinor: 400_00 });
    assert.equal(day15.expectedMinor, 1_500_00);
    assert.equal(day15.savedMinor, 1_100_00);
    assert.equal(day15.capLeftMinor, 100_00);
    // Spending more than usual so far: nothing saved, never negative.
    const heavy = detoxProgress({ ...base, today: "2027-05-02", spentMinor: 900_00 });
    assert.equal(heavy.savedMinor, 0);
    assert.equal(heavy.overCap, true);
    assert.equal(heavy.status, "RUNNING");
  });

  it("ends kept under the cap or broken, and quitting is a cap of zero", () => {
    const base = { startOn: "2027-05-01", endOn: "2027-05-30", baselineMinor: 3_000_00, today: "2027-06-02" };
    const kept = detoxProgress({ ...base, capMinor: 500_00, spentMinor: 500_00 });
    assert.deepEqual([kept.daysGone, kept.status, kept.savedMinor], [30, "KEPT", 2_500_00]);
    assert.equal(detoxProgress({ ...base, capMinor: 500_00, spentMinor: 500_01 }).status, "BROKE");
    assert.equal(detoxProgress({ ...base, capMinor: 0, spentMinor: 0 }).status, "KEPT");
    assert.equal(detoxProgress({ ...base, capMinor: 0, spentMinor: 1 }).status, "BROKE");
    assert.equal(detoxProgress({ ...base, today: "2027-05-10", capMinor: 0, spentMinor: 0, stopped: true }).status, "STOPPED");
  });
});

// ---------------------------------------------------------------------------
// Raise matching
// ---------------------------------------------------------------------------

describe("Raise matching: detection and the monthly share", () => {
  const credits = (...amounts: number[]) => amounts.map((amountMinor, i) => ({ day: `2027-0${i + 1}-01`, amountMinor }));

  it("compares the latest salary credit with the average of the three before it", () => {
    const check = detectRaise(credits(50_000_00, 50_000_00, 50_000_00, 60_000_00));
    assert.deepEqual(check, { enough: true, detected: true, newMinor: 60_000_00, oldMinor: 50_000_00, raiseMinor: 10_000_00, on: "2027-04-01" });
    // Order of the list does not matter: the newest day is the latest.
    assert.equal(detectRaise([...credits(50_000_00, 50_000_00, 50_000_00, 60_000_00)].reverse()).detected, true);
    // Only the three before the latest are averaged.
    const older = detectRaise(credits(10_000_00, 50_000_00, 50_000_00, 50_000_00, 60_000_00).map((c, i) => ({ ...c, day: `2027-0${i + 1}-01` })));
    assert.equal(older.oldMinor, 50_000_00);
  });

  it("needs at least 5% and at least ₹1,000 more", () => {
    // Exactly 5% and ₹2,000: a raise.
    assert.equal(detectRaise(credits(40_000_00, 40_000_00, 40_000_00, 42_000_00)).detected, true);
    // 4.9%: not.
    assert.equal(detectRaise(credits(50_000_00, 50_000_00, 50_000_00, 52_450_00)).detected, false);
    // 10%, but only ₹900: not.
    assert.equal(detectRaise(credits(9_000_00, 9_000_00, 9_000_00, 9_900_00)).detected, false);
    // ₹1,000 and 5% of ₹20,000: a raise.
    assert.ok(isRaise(20_000_00, 21_000_00));
    assert.ok(!isRaise(20_000_00, 20_999_00));
    // A salary that went down.
    assert.equal(detectRaise(credits(50_000_00, 50_000_00, 50_000_00, 40_000_00)).detected, false);
  });

  it("says when there are not enough salary credits to tell", () => {
    const check = detectRaise(credits(50_000_00, 50_000_00, 60_000_00));
    assert.equal(check.enough, false);
    assert.equal(check.detected, false);
    assert.equal(check.newMinor, 60_000_00);
    assert.equal(detectRaise([]).newMinor, null);
  });

  it("saves the share of the raise each month, in whole rupees", () => {
    assert.equal(raiseShare(50_000_00, 60_000_00, 50), 5_000_00);
    assert.equal(raiseShare(50_000_00, 60_000_00, 100), 10_000_00);
    assert.equal(raiseShare(50_000_00, 53_333_00, 50), 1_666_00);
    assert.equal(raiseShare(50_000_00, 50_001_00, 50), 0);
  });
});
