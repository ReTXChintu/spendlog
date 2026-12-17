import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { istDayKey } from "../../time";
import { readerFor, readers } from "./statements.issuers";
import { parseStatementRow, parseStatementRows } from "./statements.parse";

/**
 * Rows as each issuer's statement lays them out, taken from real ones.
 *
 * The text is what the extractor produces from a table: the cells of a row
 * joined left to right with single spaces. So an empty column disappears,
 * and a column with something in it becomes another word between the
 * description and the amount - which is exactly what defeats a reader
 * written for a different bank.
 */

describe("ICICI (Amazon Pay)", () => {
  const rows = [
    "Date SerNo. Transaction Details Reward Points Intl.# amount Amount (in₹)",
    "4315XXXXXXXX2009",
    "12/08/2026 13967833420 AMAZON PAY IN UTILITY BANGALORE IN 95 4,750.00",
    "13/08/2026 13973995748 PVR INOX LIMITED AHMEDABAD IN 5 520.00",
    "13/08/2026 13974203817 SHREE JAHU PETROLEUM P AHMEDABAD IN 0 431.97",
    "14/08/2026 13975063452 Fuel Surcharges 0 4.27 CR",
    "15/08/2026 13980001263 BBPS Payment received 0 29,693.53 CR",
    "18/08/2026 14006967238 AMAZON PAY IN E COMMERC BANGALORE -32 653.90 CR",
    "IN",
    "18/08/2026 14007245945 AMAZON PAY IN E COMMERC BANGALORE IN 92 1,854.20",
  ];

  it("is recognised by its own columns", () => {
    assert.equal(readerFor(rows).name, "ICICI");
  });

  it("keeps the serial number and the reward points out of the merchant", () => {
    // The two columns that would otherwise be glued onto the name: an
    // eleven-digit serial in front, a points figure behind.
    const line = parseStatementRow(rows[2], readers.icici)!;
    assert.equal(line.description, "AMAZON PAY IN UTILITY BANGALORE IN");
    assert.equal(line.amountMinor, 475000);
    assert.equal(line.type, "DEBIT");
  });

  it("does not mistake the points for the amount", () => {
    assert.equal(parseStatementRow(rows[3], readers.icici)!.amountMinor, 52000);
    assert.equal(parseStatementRow(rows[4], readers.icici)!.amountMinor, 43197);
  });

  it("reads the trailing CR as a credit", () => {
    const payment = parseStatementRow(rows[6], readers.icici)!;
    assert.equal(payment.type, "CREDIT");
    assert.equal(payment.kind, "PAYMENT", "the bill being paid, never added");
  });

  it("treats a surcharge given back as money returning", () => {
    const waiver = parseStatementRow(rows[5], readers.icici)!;
    assert.equal(waiver.type, "CREDIT");
    assert.equal(waiver.kind, "REVERSAL");
    assert.equal(waiver.amountMinor, 427);
  });

  it("copes with negative reward points on a refund", () => {
    const refund = parseStatementRow(rows[7], readers.icici)!;
    assert.equal(refund.amountMinor, 65390);
    assert.equal(refund.type, "CREDIT");
  });

  it("joins a merchant name back together when it wrapped", () => {
    const parsed = parseStatementRows(rows);
    const wrapped = parsed.lines.find((line) => line.amountMinor === 65390)!;
    assert.equal(wrapped.description, "AMAZON PAY IN E COMMERC BANGALORE IN");
  });

  it("finds the card from the masked number in the header", () => {
    assert.equal(parseStatementRows(rows).last4, "2009");
  });

  it("reads every transaction row and nothing else", () => {
    const parsed = parseStatementRows(rows);
    assert.equal(parsed.issuer, "ICICI");
    assert.equal(parsed.lines.length, 7);
    assert.equal(istDayKey(parsed.lines[0].date), "2026-08-12");
  });
});

describe("HDFC (IOCL and Tata Neu)", () => {
  const iocl = [
    "Domestic Transactions",
    "DATE & TIME TRANSACTION DESCRIPTION AMOUNT PI",
    "BISWAJIT PANDA [CKYC ID : 10006640951746 ]",
    "15/08/2026| 11:49 BPPY CC PAYMENT DP016227114912uTWx8 (Ref# ST262280083000010107605) + ₹ 405.00",
  ];

  const tataNeu = [
    "DATE & TIME TRANSACTION DESCRIPTION Base NeuCoins* AMOUNT PI",
    "03/08/2026| 10:30 UPI-JAY MEWAD RAJAVADICHA ₹ 143.00",
    "03/08/2026| 19:51 UPI-Virmal ₹ 20.00",
    "04/08/2026| 19:57 EMI UPI-TANISHQ ₹ 8,000.00",
    "04/08/2026| 02:16 UPI-SHREE KRISHNA PANPARLOUR ₹ 105.00",
  ];

  it("is recognised by its date-and-time column", () => {
    assert.equal(readerFor(iocl).name, "HDFC");
    assert.equal(readerFor(tataNeu).name, "HDFC");
  });

  it("reads the time off the date without losing either", () => {
    const line = parseStatementRow(tataNeu[1], readers.hdfc)!;
    assert.equal(istDayKey(line.date), "2026-08-03");
    assert.equal(line.description, "UPI-JAY MEWAD RAJAVADICHA");
    assert.equal(line.amountMinor, 14300);
    assert.equal(line.type, "DEBIT");
  });

  it("takes a leading plus as the credit marker this issuer uses", () => {
    const line = parseStatementRow(iocl[3], readers.hdfc)!;
    assert.equal(line.type, "CREDIT");
    assert.equal(line.kind, "PAYMENT", "a card payment, never added");
    assert.equal(line.amountMinor, 40500);
  });

  it("keeps the EMI badge out of the merchant's name", () => {
    const line = parseStatementRow(tataNeu[3], readers.hdfc)!;
    assert.equal(line.description, "UPI-TANISHQ");
    assert.equal(line.amountMinor, 800000);
  });

  it("reads a reference number in the description without tripping on it", () => {
    assert.ok(
      parseStatementRow(iocl[3], readers.hdfc)!.description.includes("ST262280083000010107605"),
      "the ref is part of what was written, not a second amount"
    );
  });

  it("leaves the name and KYC header alone", () => {
    const parsed = parseStatementRows(iocl);
    assert.equal(parsed.lines.length, 1);
    assert.equal(parsed.last4, null, "no card number is printed on this page");
  });

  it("reads a page of them", () => {
    const parsed = parseStatementRows(tataNeu);
    assert.equal(parsed.lines.length, 4);
    assert.deepEqual(
      parsed.lines.map((line) => line.amountMinor),
      [14300, 2000, 800000, 10500]
    );
  });
});

describe("Jupiter (CSB)", () => {
  const rows = [
    "Date Transaction details Amount (INR)",
    "17 Jul 26 08: Repayment - Thank You Rs. 21,286.25",
    "28 am",
    "17 Jul 26 08: NARENDRA SINGH CHAUHAN Rs. 170.00",
    "59 am",
    "17 Jul 26 08: Blinkit Rs. 1,489",
    "08 pm",
    "18 Jul 26 04: REFUND Rs. 1,345",
    "31 pm",
    "19 Jul 26 08: Instamart Grocery Bangalore KAIN Rs. 294.00",
    "28 am",
  ];

  it("is recognised by its own columns", () => {
    assert.equal(readerFor(rows).name, "Jupiter");
  });

  it("reads a date whose timestamp wrapped onto the next line", () => {
    const line = parseStatementRow(rows[3], readers.jupiter)!;
    assert.equal(istDayKey(line.date), "2026-07-17");
    assert.equal(line.description, "NARENDRA SINGH CHAUHAN");
    assert.equal(line.amountMinor, 17000);
  });

  it("reads an amount printed without decimals", () => {
    assert.equal(parseStatementRow(rows[5], readers.jupiter)!.amountMinor, 148900);
  });

  it("works out a credit from the words, since nothing else says so", () => {
    // This issuer marks a credit by printing it in a different colour, and
    // colour is not in a PDF's text stream. The words are all there is.
    const repayment = parseStatementRow(rows[1], readers.jupiter)!;
    assert.equal(repayment.type, "CREDIT");
    assert.equal(repayment.kind, "PAYMENT");

    const refund = parseStatementRow(rows[7], readers.jupiter)!;
    assert.equal(refund.type, "CREDIT");
    assert.equal(refund.kind, "REVERSAL");
  });

  it("treats an ordinary row as a debit", () => {
    // The recoverable mistake. A debit read as a credit would quietly
    // remove real spending from the totals.
    assert.equal(parseStatementRow(rows[9], readers.jupiter)!.type, "DEBIT");
  });

  it("does not read the stray half of a timestamp as anything", () => {
    for (const orphan of ["28 am", "31 pm", "08 pm"]) {
      assert.equal(parseStatementRow(orphan, readers.jupiter), null, orphan);
    }

    const parsed = parseStatementRows(rows);
    assert.equal(parsed.lines.length, 5);
    assert.ok(
      parsed.lines.every((line) => !/\b\d{2}\s(am|pm)$/.test(line.description)),
      "and never joins one onto a merchant"
    );
  });
});

describe("an issuer nobody has written a reader for", () => {
  it("falls back to date, description, amount", () => {
    const rows = ["01/09/2026 SOME NEW BANK MERCHANT 1,240.00"];
    assert.equal(readerFor(rows).name, "generic");

    const parsed = parseStatementRows(rows);
    assert.equal(parsed.lines.length, 1);
    assert.equal(parsed.lines[0].amountMinor, 124000);
  });
});

describe("when the reader the headers chose finds nothing", () => {
  it("lets another reader have a go before giving up", () => {
    // Reported: an HDFC Tata Neu statement said "no transaction table could
    // be found in this file". The headers named HDFC, the HDFC reader did
    // not fit the real layout, and that was the end of it - even though the
    // rows were perfectly ordinary underneath.
    const rows = [
      "HDFC Bank Credit Card Statement",
      "Tata Neu Plus HDFC Bank Credit Card",
      // No time, no currency mark: neither of which the HDFC reader was
      // written to do without.
      "03/08/2026 UPI-JAY MEWAD RAJAVADICHA 143.00",
      "04/08/2026 UPI-SHREE KRISHNA PANPARLOUR 28.00",
      "05/08/2026 BIGBASKET BANGALORE 3,890.10",
    ];

    const parsed = parseStatementRows(rows);
    assert.equal(parsed.lines.length, 3);
    assert.deepEqual(
      parsed.lines.map((line) => line.amountMinor),
      [14300, 2800, 389010]
    );
  });

  it("keeps the reader that actually read it", () => {
    const rows = ["Some Bank Statement", "03/08/2026 A MERCHANT 143.00", "04/08/2026 ANOTHER 28.00"];
    assert.equal(parseStatementRows(rows).issuer, "generic");
  });
});

describe("HDFC, as a real statement rather than a screenshot", () => {
  it("reads a row with no time on it", () => {
    const line = parseStatementRow("03/08/2026 UPI-JAY MEWAD RAJAVADICHA 143.00", readers.hdfc)!;
    assert.equal(line.description, "UPI-JAY MEWAD RAJAVADICHA");
    assert.equal(line.amountMinor, 14300);
  });

  it("reads a row whose rupee sign came out as something else", () => {
    // A rupee sign in a subset font extracts as whatever glyph that subset
    // used - sometimes nothing, sometimes a character no pattern would
    // think to allow. The space where it belongs takes anything non-numeric.
    for (const mark of ["₹", "Rs.", "", "\uf0b9", "?"]) {
      const line = parseStatementRow(`03/08/2026| 10:30 SWIGGY BANGALORE ${mark} 432.50`, readers.hdfc);
      assert.equal(line?.amountMinor, 43250, `with "${mark}"`);
    }
  });

  it("reads seconds on the timestamp", () => {
    const line = parseStatementRow("03/08/2026| 10:30:15 SWIGGY BANGALORE 432.50", readers.hdfc)!;
    assert.equal(line.description, "SWIGGY BANGALORE");
  });

  it("still keeps the EMI badge out of the merchant", () => {
    const line = parseStatementRow("04/08/2026| 19:57 EMI UPI-TANISHQ 8,000.00", readers.hdfc)!;
    assert.equal(line.description, "UPI-TANISHQ");
  });

  it("does not read a date and a bare number as a payment", () => {
    // The looser pattern must not start claiming summary rows.
    assert.equal(parseStatementRow("Page 1 of 4", readers.hdfc), null);
    assert.equal(parseStatementRow("Statement Date 17/09/2026", readers.hdfc), null);
  });
});

describe("the generic reader as a fallback", () => {
  it("strips a time the per-issuer reader would have handled", () => {
    // Otherwise a merchant reads as "10:30 SWIGGY BANGALORE", which is a
    // mistake on the row even though the amount beside it is right.
    const line = parseStatementRow("03/08/2026| 10:30 SWIGGY BANGALORE 432.50", readers.generic)!;
    assert.equal(line.description, "SWIGGY BANGALORE");
  });
});

/**
 * Laid out as the real one is, with other payees and references: the
 * summary panel beside the table has run into the first few rows.
 */
describe("IndusInd (CRED RuPay)", () => {
  const rows = [
    "CRED IndusInd Bank RuPay Credit Card",
    "Previous Balance",
    "0.00 DR",
    "Purchases & Other Charges",
    "405.42",
    "Effective 15th Jun'26, there will be changes in Late Payment Total Amount Due",
    "Excluding Air MCCs & Interest Calculation. For details, visit 405.00 DR",
    "Minimum Amount Due",
    "MARKETING MESSAGE 1: MARKETING MESSAGE 2:",
    "100.00",
    "Payment Due Date",
    "02/01/2027",
    "ACCOUNT SUMMARY",
    "Statement Period",
    "Date Transaction Details Merchant Category CRED Points Amount (in ` )",
    "14/11/2026 To 13/12/2026",
    "Purchases & Cash Transactions for A PERSON (Credit Card No. 3561XXXXXXXX4321)",
    "19/11/2026 UPI CORNER TEA STALL 600000000001 RESTAURANTS 0 38.00 DR Statement Date",
    "19/11/2026 UPI A SHOPKEEPER 600000000002 RESTAURANTS 0 77.00 DR 13/12/2026",
    "19/11/2026 UPI CORNER STORE 600000000003 GROCERY & 1 105.00 DR",
    "SUPERMARKET Total Outstanding",
    "(Including Loans)",
    "23/11/2026 UPI SNACK BAR 600000000004 RESTAURANTS 0 43.00 DR 405.42 DR",
    "24/11/2026 UPI CORNER STORE 600000000005 GROCERY & 0 140.00 DR",
    "SUPERMARKET",
    "29/11/2026 UPI FUEL SURCHARGE AND GST 600000000006 0 2.42 DR",
    "01/12/2026 PAYMENT RECEIVED THANK YOU 0 1,000.00 CR",
    "Total 1 405.42",
  ];

  it("is recognised by its bank and its columns", () => {
    assert.equal(readerFor(rows).name, "IndusInd");
  });

  it("reads each amount as its own, whatever the panel beside the table added", () => {
    const { lines } = parseStatementRows(rows);
    assert.deepEqual(
      lines.map((line) => [line.description, line.amountMinor, line.type]),
      [
        ["CORNER TEA STALL", 3800, "DEBIT"],
        ["A SHOPKEEPER", 7700, "DEBIT"],
        ["CORNER STORE", 10500, "DEBIT"],
        ["SNACK BAR", 4300, "DEBIT"],
        ["CORNER STORE", 14000, "DEBIT"],
        ["FUEL SURCHARGE AND GST", 242, "DEBIT"],
        ["PAYMENT RECEIVED THANK YOU", 100000, "CREDIT"],
      ]
    );
    const charged = lines.filter((line) => line.type === "DEBIT").reduce((sum, line) => sum + line.amountMinor, 0);
    assert.equal(charged, 40542, "what the statement says was charged");
    assert.equal(lines.at(-1)!.kind, "PAYMENT");
  });

  it("finds the statement's own date and figures", () => {
    const parsed = parseStatementRows(rows);
    assert.equal(istDayKey(parsed.statementDate!), "2026-12-13");
    assert.equal(istDayKey(parsed.dueDate!), "2027-01-02");
    assert.equal(parsed.totalDueMinor, 40500);
    assert.equal(parsed.minimumDueMinor, 10000);
    assert.equal(parsed.last4, "4321");
  });
});
