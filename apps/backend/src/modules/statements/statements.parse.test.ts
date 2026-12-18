import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { istDayKey } from "../../time";
import { classifyStatementLine, countsAsStatementSpend, isLedgerWorthy } from "./statements.classify";
import { extractStatementRows, StatementLockedError } from "./statements.pdf";
import { readers } from "./statements.issuers";
import { parseStatementDate, parseStatementRow, parseStatementRows } from "./statements.parse";

const FIXTURES = path.join(__dirname, "fixtures");
const plain = () => fs.readFileSync(path.join(FIXTURES, "statement.pdf"));
const locked = () => fs.readFileSync(path.join(FIXTURES, "statement-locked.pdf"));

describe("the billing period a statement prints", () => {
  const period = (rows: string[]) => {
    const parsed = parseStatementRows(rows);
    return [parsed.periodStart, parsed.periodEnd, parsed.statementDate].map((date) => (date ? istDayKey(date) : null));
  };

  it("is read as printed, whatever the first and last lines' dates", () => {
    // Jupiter's Edge+: the range on a row of its own, a purchase posted late from the cycle before.
    assert.deepEqual(
      period([
        "EDGE CSB BANK CREDIT CARD STATEMENT", "17 OCT 2026 - 16 NOV 2026", "BISWAJIT PANDA",
        "Rs. 13,567 01 Dec 2026", "Rs. 500.00 17/11/2026",
        "Rupay Transactions - 6623", "15 Oct 26 MYNTRADESIGNSPVTLTD BANGALORE kaIN Rs. 357.00", "13 Nov 26 Swiggy Ltd Rs. 178.00",
      ]),
      ["2026-10-17", "2026-11-16", "2026-11-17"]
    );
    // HDFC: labelled on the same row, "01 Nov, 2026" with its comma.
    assert.deepEqual(
      period(["Statement Date 01 Nov, 2026", "AHMEDABAD 380059 GUJ", "Billing Period 02 Oct, 2026 - 01 Nov, 2026"]).slice(0, 2),
      ["2026-10-02", "2026-11-01"]
    );
    // IndusInd: the label, then the table's heading, then the range.
    assert.deepEqual(
      period(["Statement Period", "Date Transaction Details Merchant Category CRED Points Amount", "14/11/2026 To 13/12/2026"]).slice(0, 2),
      ["2026-11-14", "2026-12-13"]
    );
  });

  it("dates a card statement on its period's last day when the date itself can't be read", () => {
    // ICICI prints the statement date in a font that extracts as noise.
    assert.deepEqual(
      period(["STATEMENT DATE STATEMENT DATE", "ëÉÉÉël»æén", "Statement period : November 13, 2026 to December 12, 2026"]),
      ["2026-11-13", "2026-12-12", "2026-12-12"]
    );
  });

  it("is no offer's dates, nor a range no statement covers", () => {
    const parsed = parseStatementRows(["Get 5% back on fuel. Offer valid 01/01/2027 to 31/03/2027 at partner outlets.", "Year 01/01/2026 - 31/12/2026"]);
    assert.equal(parsed.periodStart, null);
    assert.equal(parsed.periodEnd, null);
  });
});

describe("parseStatementDate", () => {
  it("reads the Indian day-first formats a statement prints", () => {
    for (const raw of ["02/09/2026", "02-09-2026", "02.09.26", "02 Sep 2026", "2-September-2026"]) {
      assert.equal(istDayKey(parseStatementDate(raw)!), "2026-09-02", raw);
    }
  });

  it("puts the date at midnight IST, not midnight UTC", () => {
    // The difference is what decides which day the ledger files it under.
    assert.equal(parseStatementDate("02/09/2026")!.toISOString(), "2026-09-01T18:30:00.000Z");
  });

  it("reads a bare day and month against the statement's year", () => {
    assert.equal(istDayKey(parseStatementDate("02 Sep", 2026)!), "2026-09-02");
    assert.equal(parseStatementDate("02 Sep"), null);
  });

  it("rejects a day that does not exist rather than rolling it forward", () => {
    assert.equal(parseStatementDate("31/02/2026"), null);
    assert.equal(parseStatementDate("31/04/2026"), null);
    assert.equal(istDayKey(parseStatementDate("29/02/2024")!), "2024-02-29");
  });
});

describe("parseStatementRow", () => {
  it("reads a date, a description and an amount", () => {
    const line = parseStatementRow("18/08/2026 AMZNIN MUMBAI IN 1,240.00", readers.generic)!;
    assert.equal(line.description, "AMZNIN MUMBAI IN");
    assert.equal(line.amountMinor, 124000);
    assert.equal(line.type, "DEBIT");
    assert.equal(line.kind, "SPEND");
  });

  it("treats a Cr marker as the credit it is", () => {
    const line = parseStatementRow("22/08/2026 PAYMENT RECEIVED - THANK YOU 25,000.00 Cr", readers.generic)!;
    assert.equal(line.type, "CREDIT");
    assert.equal(line.kind, "PAYMENT");
  });

  it("keeps digits inside a merchant's name out of the amount", () => {
    // The amount is taken from the end of the row for exactly this case.
    const line = parseStatementRow("05/09/2026 SHELL 1234 BANGALORE 890.10", readers.generic)!;
    assert.equal(line.description, "SHELL 1234 BANGALORE");
    assert.equal(line.amountMinor, 89010);
  });

  it("drops a second date column without eating the merchant", () => {
    const line = parseStatementRow("18/08/2026 20/08/2026 AMZNIN MUMBAI IN 1,240.00", readers.generic)!;
    assert.equal(line.description, "AMZNIN MUMBAI IN");
  });

  it("reads Indian digit grouping", () => {
    assert.equal(parseStatementRow("01/09/2026 CAR INSURANCE 1,24,000.50", readers.generic)!.amountMinor, 12400050);
  });

  it("ignores anything that is not a dated row ending in an amount", () => {
    for (const row of [
      "Transaction Details",
      "Earn 5X reward points on 10 categories",
      "Card No: 4854 XXXX XXXX 1377",
      "18/08/2026",
    ]) {
      assert.equal(parseStatementRow(row, readers.generic), null, row);
    }
  });
});

describe("classifyStatementLine", () => {
  it("never lets a bill payment become a transaction", () => {
    // The one that would do real damage: a credit invented on the card
    // against the debit already recorded on the account it was paid from.
    for (const description of [
      "PAYMENT RECEIVED - THANK YOU",
      "PAYMENT VIA NEFT",
      "AUTOPAY RECEIVED",
      "Thank You For Your Payment",
    ]) {
      assert.equal(classifyStatementLine(description, "CREDIT"), "PAYMENT", description);
    }
    assert.equal(isLedgerWorthy("PAYMENT"), false);
  });

  it("treats an unexplained credit as a payment rather than a refund", () => {
    // Leaving it alone is the recoverable mistake; adding it is not.
    assert.equal(classifyStatementLine("SOME UNREADABLE CREDIT", "CREDIT"), "PAYMENT");
  });

  it("picks out the charges no message ever announces", () => {
    for (const description of [
      "FINANCE CHARGES",
      "IGST-VPS@18%",
      "ANNUAL FEE",
      "LATE PAYMENT CHARGE",
      "CASH ADVANCE FEE",
    ]) {
      assert.equal(classifyStatementLine(description, "DEBIT"), "FEE", description);
    }
    assert.equal(isLedgerWorthy("FEE"), true);
  });

  it("recognises a reversal as money coming back", () => {
    assert.equal(classifyStatementLine("REVERSAL AMZNIN MUMBAI IN", "CREDIT"), "REVERSAL");
    assert.equal(isLedgerWorthy("REVERSAL"), true);
    // Excluded from the spend figure so it is compared like with like.
    assert.equal(countsAsStatementSpend("REVERSAL"), false);
  });

  it("drops the summary rows that carry a date and an amount", () => {
    for (const description of ["Opening Balance", "Total Amount Due", "Reward Points Earned"]) {
      assert.equal(classifyStatementLine(description, "DEBIT"), "NOISE", description);
    }
    assert.equal(isLedgerWorthy("NOISE"), false);
  });
});

describe("extractStatementRows", () => {
  it("rebuilds the table from positioned text", async () => {
    const rows = await extractStatementRows(plain());
    assert.ok(rows.includes("18/08/2026 AMZNIN MUMBAI IN 1,240.00"));
    assert.ok(rows.includes("Card No: 4854 XXXX XXXX 1377"));
  });

  it("says a statement is locked rather than reading nothing", async () => {
    await assert.rejects(
      () => extractStatementRows(locked()),
      (error: unknown) => error instanceof StatementLockedError && error.wrongPassword === false
    );
  });

  it("tells a wrong password apart from a missing one", async () => {
    // Different problems with different fixes, so the UI has to know which.
    await assert.rejects(
      () => extractStatementRows(locked(), "NOTTHEONE"),
      (error: unknown) => error instanceof StatementLockedError && error.wrongPassword === true
    );
  });

  it("opens a locked statement with the right password", async () => {
    const rows = await extractStatementRows(locked(), "OPENME");
    assert.ok(rows.includes("18/08/2026 AMZNIN MUMBAI IN 1,240.00"));
  });
});

describe("parseStatementRows", () => {
  it("reads a whole statement end to end", async () => {
    const parsed = parseStatementRows(await extractStatementRows(plain()));

    assert.equal(parsed.last4, "1377");
    assert.equal(istDayKey(parsed.statementDate!), "2026-09-17");
    assert.equal(istDayKey(parsed.dueDate!), "2026-10-07");
    assert.equal(parsed.totalDueMinor, 4785025);
    assert.equal(parsed.minimumDueMinor, 239300);

    const kinds = parsed.lines.map((line) => `${line.kind}:${line.description}`);
    assert.deepEqual(kinds, [
      "SPEND:AMZNIN MUMBAI IN",
      "SPEND:SWIGGY BANGALORE IN",
      "PAYMENT:PAYMENT RECEIVED - THANK YOU",
      "SPEND:IRCTC NEW DELHI IN",
      "FEE:FINANCE CHARGES",
      "FEE:IGST-VPS@18%",
      "SPEND:BIGBASKET BANGALORE",
      "REVERSAL:REVERSAL AMZNIN MUMBAI IN",
    ]);
  });

  it("covers the period the lines span", async () => {
    const parsed = parseStatementRows(await extractStatementRows(plain()));
    assert.equal(istDayKey(parsed.periodStart!), "2026-08-18");
    assert.equal(istDayKey(parsed.periodEnd!), "2026-09-12");
  });

  describe("a summary card with no labels on it", () => {
    // As extracted, byte for byte, from a real Jupiter "Edge" statement -
    // only the name on the second row changed. The bill summary renders as
    // a card rather than a table, and every label in it - "Total amount
    // due", "Payment due date", all fourteen of them - extracts to
    // nothing. What is left is bare figures, each paired with the date or
    // the figure printed beside it.
    const SUMMARY_ROWS = [
      "17 AUG 2026 - 16 SEP 2026",
      "A CARDHOLDER",
      "Rs. 13,920.89 01 Oct 2026",
      "Rs. 500.00 17/09/2026",
      "Rs. 25,000 Rs. 11,079.11",
      "Pay your bill now",
      "17/08/2026 Rs. 11,003",
      "Rs. 21,290.89",
      "Rs. 0.00",
      "Rs. 0.00",
      "Rs. 0.00",
      "Rs. 10,547",
      "Rs. 7,826",
      "Rs. 0.00",
      "Rs. 13,920.89",
      "Page 1 of 15",
      "17 AUG 2026 - 16 SEP 2026",
      "Rupay Transactions - 6623",
      "16 Aug 26 SWIGGY BANGALORE kaIN Rs. 176.00",
      "12:00 pm",
    ];

    it("reads the total due from the amount paired with its due date", () => {
      const parsed = parseStatementRows(SUMMARY_ROWS);
      assert.equal(parsed.totalDueMinor, 1392089);
      assert.equal(istDayKey(parsed.dueDate!), "2026-10-01");
    });

    it("reads the statement date from the amount paired with it", () => {
      // Not the billing period's own end date - the day the bank actually
      // drew the bill, which "17/09/2026" is and "16 SEP 2026" is not by
      // one day. A card learning its cycle from the wrong one would learn
      // the wrong day of the month.
      const parsed = parseStatementRows(SUMMARY_ROWS);
      assert.equal(istDayKey(parsed.statementDate!), "2026-09-17");
      assert.equal(parsed.minimumDueMinor, 50000);
    });

    it("never mistakes a transaction for one of these rows", () => {
      // A transaction starts with its own date; a summary figure starts
      // with the amount. The one case that could collide - an amount
      // followed by something date-shaped - does not occur on a
      // transaction row here, but the reader still has to find the real
      // transaction table underneath the summary.
      const parsed = parseStatementRows(SUMMARY_ROWS);
      assert.equal(parsed.lines.length, 1);
      assert.equal(parsed.lines[0].description, "SWIGGY BANGALORE kaIN");
      assert.equal(parsed.lines[0].amountMinor, 17600);
    });

    it("leaves a statement that names its own figures alone", () => {
      // The fallback only fires once the labelled search has failed. A
      // statement with a real "Total Amount Due" label is never
      // second-guessed by a paired-row coincidence.
      const labelled = [
        "Total Amount Due Rs. 4,785.25",
        "Payment Due Date 07/10/2026",
        "Statement Date 17/09/2026",
        "Rs. 999.00 01 Jan 2099",
      ];
      const parsed = parseStatementRows(labelled);
      assert.equal(parsed.totalDueMinor, 478525);
      assert.equal(istDayKey(parsed.dueDate!), "2026-10-07");
    });
  });

  describe("a summary card that names its figures", () => {
    // Jupiter's Edge statement as it extracts since December 2026, from a
    // real one with the name and the figures changed. The labels now come
    // through, two to a row above the two figures they name - and the title
    // of the statement sits right above the billing period. The statement
    // date was read as 17 November, the period's first day, off the bare
    // word "STATEMENT" in that title: the label search did not know the
    // words "statement generation date".
    const LABELLED_ROWS = [
      "Issued by",
      "EDGE CSB BANK CREDIT CARD STATEMENT",
      "17 NOV 2026 - 16 DEC 2026",
      "PERSONAL DETAILS",
      "Name",
      "A CARDHOLDER",
      "BILL SUMMARY",
      "Total amount due Payment due date",
      "Rs. 4,321.50 01 Jan 2027",
      "Minimum amount due Statement generation date",
      "Rs. 500.00 17/12/2026",
      "Total credit limit Available credit limit",
      "Rs. 25,000 Rs. 20,678.50",
      "Pay your bill now",
      "STATEMENT SUMMARY",
      "Previous balance (as on 17/11/2026 ) Rs. 9,000",
      "Spends + Rs. 4,321.50",
      "Repayments −",
      "Rs. 9,000",
      "Total amount due",
      "Rs. 4,321.50",
      "Page 1 of 8",
      "Issued by",
      "EDGE CSB BANK CREDIT CARD STATEMENT",
      "17 NOV 2026 - 16 DEC 2026",
      "Rupay Transactions - 6623",
      "Date Transaction details Amount (INR)",
      "17 Nov 26 PAN PARLOUR Rs. 27.00",
      "07:13 pm",
      "24 Nov 26 Repayment - Thank You Rs. 9,000",
      "12:37 am",
      "11 Dec 26 SWIGGY BENGALURU KAIN Rs. 171.00",
      "08:41 pm",
    ];

    it("reads the statement date off its own label, not the billing period", () => {
      const parsed = parseStatementRows(LABELLED_ROWS);
      assert.equal(istDayKey(parsed.statementDate!), "2026-12-17");
    });

    it("reads the rest of the summary as before", () => {
      const parsed = parseStatementRows(LABELLED_ROWS);
      assert.equal(parsed.totalDueMinor, 432150);
      assert.equal(istDayKey(parsed.dueDate!), "2027-01-01");
      assert.equal(parsed.minimumDueMinor, 50000);
      assert.equal(parsed.last4, "6623");
      assert.equal(parsed.lines.length, 3);
    });

    it("takes the paired figure over the bare word when the label is missing", () => {
      // The same statement with its labels lost, as the older layout
      // extracted: the title still says STATEMENT above the period, and the
      // day the bill was drawn is only on the row beside the minimum due.
      const unlabelled = LABELLED_ROWS.filter((row) => !/due|limit/i.test(row));
      assert.equal(istDayKey(parseStatementRows(unlabelled).statementDate!), "2026-12-17");
    });
  });

  describe("the fallback label searches", () => {
    // Regression coverage for a corruption that reached HEAD: a word
    // boundary (\b) in these two regexes had turned into a literal
    // backspace character, which cannot appear in extracted text and so
    // never matched anything - the fallback was silently dead on every
    // statement that relied on it.
    it("finds a statement date named by the bare word alone", () => {
      const rows = ["Statement", "17/09/2026", "16 Aug 26 SWIGGY Rs. 176.00"];
      assert.equal(istDayKey(parseStatementRows(rows).statementDate!), "2026-09-17");
    });

    it("finds a due date worded as pay by, without due date beside it", () => {
      const rows = ["Pay by 07/10/2026", "16 Aug 26 SWIGGY Rs. 176.00"];
      assert.equal(istDayKey(parseStatementRows(rows).dueDate!), "2026-10-07");
    });
  });
});
