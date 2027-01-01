import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { alertSentence, readAlertEmail } from "./emailAlert";
import { parseStatedFigures } from "./balance";
import { statedMoment } from "./moment";
import { parseTransactionText } from "./parser";
import { transactionReference } from "./reference";

// The emails as htmlToText leaves them, small print included.
const ist = (wall: string) => new Date(`${wall}+05:30`);

const HDFC_CHARGE = `Dear Customer,
Thank you for using your HDFC Bank Card XX9249 for Rs. 450.0 at RAZ*CRUNCHYROLL INDIA on 19-12-2026 22:52:17 .
Authorization code: 049716
Please note that this transaction was conducted without OTP/PIN.
Important Note:
If you did not authorise this transaction, please act immediately.`;

const HDFC_UPI = `Dear Customer ,
Greetings from HDFC Bank!
We're sharing this alert to help you quickly check a recent UPI transaction made using your RuPay Credit Card.
Transaction Details:
Rs.50.00 has been debited from your RuPay Credit Card (ending 1377)
Paid to ******7464@ybl
Date: 19-12-26
UPI Transaction Reference Number: 635339750914
Important Note:
If you made this transaction, no action is needed.`;

const icici = (at: string) => `Dear Customer,
Your ICICI Bank Credit Card XX2009 has been used for a transaction of INR 450.00 on Dec 19, 2026 at ${at}. Info: RAZ*CRUNCHYROLL INDIA PRI.
The Available Credit Limit on your card is INR 70,890.68 and Total Credit Limit is INR 1,00,000.00.
Never share your OTP, URN, CVV or passwords with anyone.`;

// The stray "-->" is the end of a comment in the bank's own HTML.
const federal = (type: string, particulars: string) => `Transaction Alert
Dear Customer,
Please find the details of your transaction below:
Transaction Amount
INR 360
Date & Time
01-01-2027 15:22:00 IST
Transaction Type
${type}
Account Number
1234xxxxxx5130
Cheque Details
Cheque Details
{Cheque Number / NA}
-->
Transaction ID
S12345678
Effective Available Balance
INR 1167.31
Transaction Particulars
${particulars}
If this transaction has not been done by you, Register your complaint via:
Never share sensitive details such as Card Number, CVV, PIN, OTP with anyone.
Warm regards,
Federal Bank`;

describe("a bank's alert email", () => {
  it("is read when HDFC charges a card without an OTP", () => {
    const at = ist("2026-12-19T22:52:26");
    const text = alertSentence(HDFC_CHARGE, at)!;
    const parsed = parseTransactionText(text)!;
    assert.equal(parsed.amountMinor, 45000);
    assert.equal(parsed.type, "DEBIT");
    assert.equal(parsed.merchant, "CRUNCHYROLL INDIA");
    assert.deepEqual(parsed.account, { bankName: "HDFC Bank", last4: "9249", accountType: "CARD" });
    assert.equal(statedMoment(text, at)?.toISOString(), ist("2026-12-19T22:52:17").toISOString());
  });

  it("is read for HDFC's UPI on a RuPay card, with its reference", () => {
    const text = alertSentence(HDFC_UPI, ist("2026-12-19T09:29:05"))!;
    const parsed = parseTransactionText(text)!;
    assert.equal(parsed.amountMinor, 5000);
    assert.equal(parsed.type, "DEBIT");
    assert.deepEqual(parsed.account, { bankName: "HDFC Bank", last4: "1377", accountType: "CARD" });
    assert.deepEqual(transactionReference(text), { kind: "RRN", value: "635339750914" });
  });

  it("is read for ICICI, whose clock doesn't say AM or PM", () => {
    const at = ist("2026-12-19T22:50:50");
    const text = alertSentence(icici("10:50:36"), at)!;
    const parsed = parseTransactionText(text)!;
    assert.equal(parsed.amountMinor, 45000);
    assert.equal(parsed.type, "DEBIT");
    assert.equal(parsed.merchant, "CRUNCHYROLL INDIA PRI");
    assert.deepEqual(parsed.account, { bankName: "ICICI Bank", last4: "2009", accountType: "CARD" });
    assert.equal(parseStatedFigures(text).availableLimitMinor, 7089068);
    assert.equal(statedMoment(text, at)?.toISOString(), ist("2026-12-19T22:50:36").toISOString());
  });

  it("tells morning from night, and either side of midnight and noon", () => {
    const read = (clock: string, arrived: string) => {
      const at = ist(arrived);
      return statedMoment(alertSentence(icici(clock), at), at)?.toISOString();
    };
    assert.equal(read("09:41:31", "2026-12-19T09:41:36"), ist("2026-12-19T09:41:31").toISOString());
    assert.equal(read("12:05:00", "2026-12-19T12:06:00"), ist("2026-12-19T12:05:00").toISOString());
    assert.equal(read("12:05:00", "2026-12-19T00:06:00"), ist("2026-12-19T00:05:00").toISOString());
    assert.equal(read("11:58:00", "2026-12-20T00:02:00"), ist("2026-12-19T23:58:00").toISOString());
  });

  it("is read when the shop's name is one letter", () => {
    const email = icici("07:35:35").replace("RAZ*CRUNCHYROLL INDIA PRI", "W");
    const text = alertSentence(email, ist("2026-12-19T19:35:40"));
    assert.equal(parseTransactionText(text ?? "")?.amountMinor, 45000);
  });

  it("is read from Federal Bank's table, hours after the payment", () => {
    const at = ist("2027-01-01T21:20:20");
    const text = alertSentence(federal("Debit", "UPIOUT/636727404391/corner.shop@okbank/Paid /0000"), at)!;
    const parsed = parseTransactionText(text)!;
    assert.equal(parsed.amountMinor, 36000);
    assert.equal(parsed.type, "DEBIT");
    assert.equal(parsed.merchant, "corner.shop@okbank");
    assert.deepEqual(parsed.account, { bankName: "Federal Bank", last4: "5130", accountType: "BANK" });
    assert.equal(parseStatedFigures(text).balanceMinor, 116731);
    assert.deepEqual(transactionReference(text), { kind: "RRN", value: "636727404391" });
    assert.equal(statedMoment(text, at)?.toISOString(), ist("2027-01-01T15:22:00").toISOString());
  });

  it("is read from Federal Bank's table for money in, and for a payment that isn't UPI", () => {
    const at = ist("2027-01-01T15:25:00");
    const credit = alertSentence(federal("Credit", "UPI IN/636727404391/a.friend@okbank/Paid /0000"), at)!;
    assert.equal(parseTransactionText(credit)?.type, "CREDIT");
    assert.equal(parseTransactionText(credit)?.merchant, "a.friend@okbank");

    const transfer = alertSentence(federal("Debit", "NFT/RENT"), at)!;
    const parsed = parseTransactionText(transfer)!;
    assert.equal(parsed.amountMinor, 36000);
    assert.equal(parsed.type, "DEBIT");
    assert.equal(parsed.account?.last4, "5130");
    assert.deepEqual(transactionReference(transfer), { kind: "TXN", value: "S12345678" });
    assert.equal(parseStatedFigures(transfer).balanceMinor, 116731);
  });

  it("is left alone when it isn't one of these", () => {
    const at = ist("2026-12-19T22:55:34");
    assert.equal(alertSentence("CRUNCHYROLL INDIA PRIVATE LIMITED ₹ 450.00 Refund has been initiated", at), null);
    assert.equal(alertSentence("Your OTP for INR 450.00 at CRUNCHYROLL is 123456", at), null);
    assert.equal(alertSentence(null, at), null);
  });
});

describe("a thank-you that isn't a payment", () => {
  it("is still boilerplate", () => {
    assert.equal(parseTransactionText("Thank you for using your HDFC Bank Card. Enjoy Rs 500 off at Myntra"), null);
  });
});

describe("which part of an email is read", () => {
  const at = ist("2027-01-01T21:20:20");
  const PLACEHOLDER =
    "For easy reading and better experience, this email is sent in HTML format. Please use HTML enabled email client to view this email.";

  it("is the HTML when the plain part only asks for an HTML reader", () => {
    const html = federal("Debit", "UPIOUT/636727404391/corner.shop@okbank/Paid /0000");
    const read = readAlertEmail({ plain: PLACEHOLDER, html, snippet: "Transaction Alert Dear Customer" }, at);
    assert.equal(parseTransactionText(read.bodyText)?.amountMinor, 36000);
    assert.equal(read.detailText, html);
  });

  it("is still the placeholder when the HTML is no known alert, so its preview books nothing", () => {
    const read = readAlertEmail({ plain: PLACEHOLDER, html: "Rs 510 credited", snippet: "Rs 510 credited" }, at);
    assert.equal(read.bodyText, PLACEHOLDER);
    assert.equal(parseTransactionText(read.bodyText), null);
  });

  it("is the preview when there is only HTML, and no known alert in it", () => {
    const read = readAlertEmail({ plain: null, html: "Hello", snippet: "Rs 20 debited" }, at);
    assert.deepEqual(read, { bodyText: "Rs 20 debited", detailText: "Hello" });
  });

  it("is the plain part when that is the email", () => {
    const plain = "Rs 20.00 debited from A/c XX1234";
    assert.deepEqual(readAlertEmail({ plain, html: "<b>", snippet: "Rs" }, at), { bodyText: plain, detailText: plain });
    assert.deepEqual(readAlertEmail({ plain: null, html: null, snippet: null }, at), { bodyText: "", detailText: null });
  });
});
