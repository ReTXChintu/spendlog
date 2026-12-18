import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { billPaymentAccount, parseTransactionText } from "./parser";

// The four message formats that actually dominate this user's inbox.
// These are regression tests — if a parser change breaks one of these,
// real transactions start silently going missing.
describe("real-world SMS formats", () => {
  it("parses an HDFC card UPI txn with no direction verb", () => {
    const result = parseTransactionText(
      [
        "Txn Rs.105.00",
        "On HDFC Bank Card 1377",
        "At paytmqr6g6fjc@ptys ",
        "by UPI 661266604357",
        "On 03-09",
        "Not You?",
        "Call 18002586161/SMS BLOCK CC 1377 to 7308080808",
      ].join("\n")
    );

    assert.ok(result, "should not be ignored");
    assert.equal(result.amountMinor, 10500);
    assert.equal(result.type, "DEBIT");
    assert.equal(result.merchant, "paytmqr6g6fjc@ptys");
    assert.equal(result.account?.bankName, "HDFC Bank");
    assert.equal(result.account?.last4, "1377");
    assert.equal(result.account?.accountType, "CARD");
  });

  it("parses a Federal Bank UPI debit to a person", () => {
    const result = parseTransactionText(
      "Debited Rs 161.00 from a/c X5130 on 02Sep26 20:51 via UPI to Dharmendra S. Ref 661165147047.Bal Rs 13392.47. Not you?Call 18004251199 -Federal Bank"
    );

    assert.ok(result);
    assert.equal(result.amountMinor, 16100);
    assert.equal(result.type, "DEBIT");
    assert.equal(result.merchant, "Dharmendra S");
    assert.equal(result.account?.bankName, "Federal Bank");
    assert.equal(result.account?.last4, "5130");
    assert.equal(result.account?.accountType, "BANK");
  });

  it("reads the account from 'account ending', not the masked phone number in the payee's UPI handle", () => {
    const result = parseTransactionText(
      "Dear Customer, Greetings from HDFC Bank! Rs.10000.00 is debited from your account ending 8342 towards VPA ******9438@yescred (BISWAJIT PANDA) on 27-10-26. UPI transaction reference no.: 666605021296."
    );

    assert.ok(result);
    assert.equal(result.amountMinor, 1000000);
    assert.equal(result.type, "DEBIT");
    assert.equal(result.account?.bankName, "HDFC Bank");
    assert.equal(result.account?.last4, "8342");
    assert.equal(result.account?.accountType, "BANK");
  });

  it("never takes a masked number inside a UPI handle for the account", () => {
    const result = parseTransactionText("Rs.250.00 debited towards VPA xxxxxx4321@ybl on 27-10-26 -HDFC Bank");
    assert.ok(result);
    assert.notEqual(result.account?.last4, "4321");
  });

  it("parses a CSB/Jupiter credit card payment", () => {
    const result = parseTransactionText(
      "₹654.00 paid from your Edge CSB Bank RuPay Credit Card to FlipkartInternetPvtLtd Bengaluru kaIN on 2026-09-02T20:14:43.739597+05:30 IST. To raise an issue, call 8655055086. Thank you for using Jupiter."
    );

    assert.ok(result);
    assert.equal(result.amountMinor, 65400);
    assert.equal(result.type, "DEBIT");
    assert.match(result.merchant ?? "", /Flipkart/i);
    assert.equal(result.account?.bankName, "CSB Bank");
    assert.equal(result.account?.accountType, "CARD");
  });

  it("parses an ICICI card spend without grabbing the helpline number", () => {
    const result = parseTransactionText(
      "INR 8,000.00 spent using ICICI Bank Card XX2009 on 02-Sep-26 on TITANCOMPANY. Avl Limit: INR 44,021.93. If not you, call 1800 2662/SMS BLOCK 2009 to 9215676766."
    );

    assert.ok(result);
    assert.equal(result.amountMinor, 800000);
    assert.equal(result.type, "DEBIT");
    assert.equal(result.merchant, "TITANCOMPANY");
    assert.equal(result.account?.bankName, "ICICI Bank");
    assert.equal(result.account?.last4, "2009");
    assert.equal(result.account?.accountType, "CARD");
  });
});

describe("amounts that aren't there", () => {
  it("skips an empty amount cell rather than reading a bare comma as NaN", () => {
    assert.equal(parseTransactionText("Amount debited: Rs. , from your A/c XX1234 on 12-10-26"), null);
  });

  it("reads past an empty amount to the real one", () => {
    const result = parseTransactionText("Charges Rs. , · Rs.2,500.00 debited from A/c XX1234");
    assert.equal(result?.amountMinor, 250_000);
  });

  it("skips a zero amount", () => {
    assert.equal(parseTransactionText("Rs. ,00 debited from your A/c XX1234"), null);
  });
});

describe("other common formats", () => {
  it("parses a UPI debit and strips trailing punctuation from the VPA", () => {
    const result = parseTransactionText(
      "Rs.500.00 debited from A/c XX1234 on 12-08-26 to VPA merchant@upi. Ref No 123456789. -HDFC Bank"
    );

    assert.ok(result);
    assert.equal(result.amountMinor, 50000);
    assert.equal(result.merchant, "merchant@upi");
    assert.equal(result.account?.last4, "1234");
  });

  it("prefers the sender signature over a bank name inside a UPI handle", () => {
    const result = parseTransactionText(
      "Rs 349 debited from A/c XX9876 on 15-08-26 to VPA swiggy@icici Ref 4433221100 -Axis Bank"
    );

    assert.ok(result);
    assert.equal(result.account?.bankName, "Axis Bank");
    assert.equal(result.merchant, "swiggy@icici");
  });

  it("parses an incoming credit", () => {
    const result = parseTransactionText(
      "Your a/c XX5678 is credited with Rs 85,000.00 on 01-08-26 towards SALARY. -ICICI Bank"
    );

    assert.ok(result);
    assert.equal(result.type, "CREDIT");
    assert.equal(result.amountMinor, 8500000);
    assert.equal(result.account?.bankName, "ICICI Bank");
  });

  it("parses an ATM withdrawal without picking up the running balance", () => {
    const result = parseTransactionText(
      "Rs.2000 withdrawn from A/c XX1234 at ATM on 12-08-26. Avl Bal Rs.43,320.75 -SBI"
    );

    assert.ok(result);
    assert.equal(result.type, "DEBIT");
    assert.equal(result.amountMinor, 200000);
  });

  it("parses a card spend phrased as 'was used for'", () => {
    const result = parseTransactionText(
      "Your Card ending 4321 was used for Rs.899.00 at RELIANCE SMART on 14-08-26."
    );

    assert.ok(result, "should not be ignored");
    assert.equal(result.type, "DEBIT");
    assert.equal(result.amountMinor, 89900);
    assert.equal(result.merchant, "RELIANCE SMART");
    assert.equal(result.account?.last4, "4321");
  });

  it("parses a spend phrased as 'towards', which bank emails favour", () => {
    const result = parseTransactionText(
      "Dear Customer, Rs 349.00 has been debited from your Axis Bank A/c XX9876 on 15-08-26 towards SWIGGY ORDER. Ref 4433221100."
    );

    assert.ok(result, "should not be ignored");
    assert.equal(result.amountMinor, 34900);
    assert.equal(result.merchant, "SWIGGY ORDER");
  });

  it("does not read the date as the merchant when 'towards' follows it", () => {
    // "on <date> towards <merchant>" is the trap: the "on" pattern would
    // otherwise take the date and the merchant as one string.
    const result = parseTransactionText(
      "Rs 1250 debited towards BIG BAZAAR on 02-09-26 from A/c XX1234 -HDFC Bank"
    );

    assert.equal(result?.merchant, "BIG BAZAAR");
  });
});

describe("messages that must be ignored", () => {
  const ignored = [
    ["an OTP", "123456 is your OTP for transaction of Rs.5000 at Amazon. Do not share with anyone."],
    ["a bill reminder", "Your HDFC Credit Card bill of Rs.12,500 is due on 25-08-26. Minimum due Rs.625."],
    ["a promo", "Get 50% off up to Rs.150 on your next order. Use code SAVE50. T&C apply."],
    ["a balance enquiry", "Available balance in your A/c XX1234 is Rs.45,320.75 as on 12-08-26."],
    ["an autopay pre-notice", "Rs.499 will be debited from your A/c XX1234 on 05-09-26 towards Netflix."],
    ["a collect request", "Rs.250 has been requested by scammer@upi. Pay only if you know the sender."],
    [
      "a promo mentioning a txn",
      "Flat Rs.100 cashback on your next txn above Rs.500. Offer valid till 30-09-26.",
    ],
    [
      "a loan advert that says money is sent",
      "Get a personal loan of Rs. 3,000 on Meesho sent directly to your bank account. Check your offer now: https://ltl.sh/1z15jfkk5d6",
    ],
    ["a pre-approved loan offer", "You are eligible for a pre-approved loan of Rs 50,000 credited instantly. Apply now."],
  ] as const;

  it("still reads a real alert that ends with an offer", () => {
    const parsed = parseTransactionText(
      "Rs 500.00 debited from a/c XX1234 on 12-10-26 to VPA shop@okaxis. Get a personal loan of Rs 2 lakh, apply now."
    );
    assert.equal(parsed?.amountMinor, 50000);
    assert.equal(parsed?.type, "DEBIT");
  });

  for (const [label, text] of ignored) {
    it(`ignores ${label}`, () => {
      assert.equal(parseTransactionText(text), null);
    });
  }
});

describe("the account a card bill payment is filed under", () => {
  // The bank's side names the account debited and the card paid. The
  // account is the bank's; the card is linked as the bill paid instead.
  const bankSide: [string, string, { bankName: string; last4: string | null } | null][] = [
    [
      "HDFC, towards the card by number",
      "Rs.15,000.00 debited from A/c **9876 on 05-10-26 towards HDFC Bank Credit Card XX5678. Avl bal Rs 42,000.00 -HDFC Bank",
      { bankName: "HDFC Bank", last4: "9876" },
    ],
    [
      "ICICI, which masks its own account to three digits",
      "ICICI Bank Acct XX876 debited for Rs 15000.00 on 05-Oct-26; ICICI Bank Credit Card XX2009 credited. UPI:627812345678. Call 18002662 for dispute.",
      { bankName: "ICICI Bank", last4: null },
    ],
    [
      "SBI Card, from an SBI account",
      "Your A/C XXXXX9876 Debited INR 15,000.00 on 05/10/26 -Transferred to SBI Card. Avl Balance INR 40,000.00-SBI",
      { bankName: "SBI", last4: "9876" },
    ],
    [
      "Axis, over UPI to AXIS CC",
      "INR 15000.00 debited A/c no. XX9876 05-10-26, 11:22:33 UPI/P2M/627812345678/AXIS CC Not you? SMS BLOCKUPI Cust ID to 919951860002 Axis Bank",
      { bankName: "Axis Bank", last4: "9876" },
    ],
    [
      "one bank's account paying another bank's card",
      "Rs 15,000.00 sent from HDFC Bank A/c XX9876 to ICICI Bank Credit Card XX2009 on 05-10-26",
      { bankName: "HDFC Bank", last4: "9876" },
    ],
    [
      "a card's bill handle, whose digits are the card's",
      "Rs.15000.00 debited on 05-10-26 to VPA ccpay.4375xxxxxxxx2009@icici. -Kotak Bank",
      { bankName: "Kotak Bank", last4: null },
    ],
    [
      "BBPS, which never says the account",
      "Thank you for payment of Rs.15000.00 for ICICI Credit Card XX2009 on 05-10-2026 via Bharat BillPay (BBPS).",
      null,
    ],
  ];

  for (const [name, text, expected] of bankSide) {
    it(`files the bank's side under the account debited: ${name}`, () => {
      // The parser alone takes the card's number for the account.
      const account = billPaymentAccount(text, "PAYMENT");
      assert.deepEqual(account, expected && { ...expected, accountType: "BANK" });
    });
  }

  const cardSide: [string, string, { bankName: string; last4: string | null }][] = [
    [
      "ICICI's Card Account 4XXX2009",
      "Dear Customer, Payment of INR 15,000.00 has been received on your ICICI Bank Credit Card Account 4XXX2009 on 06-Oct-26. Thank you.",
      { bankName: "ICICI Bank", last4: "2009" },
    ],
    [
      "HDFC, card ending",
      "DEAR CARDMEMBER, PAYMENT OF RS 15000.00 RECEIVED TOWARDS YOUR HDFC BANK CREDIT CARD ENDING 5678 ON 06/OCT/2026.",
      { bankName: "HDFC Bank", last4: "5678" },
    ],
    [
      "American Express, which prints five digits",
      "We have received your payment of Rs 15,000.00 towards your American Express Card ending 51004. Thank you.",
      { bankName: "American Express", last4: "1004" },
    ],
  ];

  for (const [name, text, expected] of cardSide) {
    it(`files the card's side under the card: ${name}`, () => {
      assert.deepEqual(billPaymentAccount(text, "PAYMENT_RECEIVED"), { ...expected, accountType: "CARD" });
    });
  }

  it("is what the parser alone gets wrong", () => {
    // The two cases this exists for, as the general parse reads them.
    const paid = parseTransactionText(bankSide[0][1]);
    assert.deepEqual(paid?.account, { bankName: "HDFC Bank", last4: "5678", accountType: "CARD" });
    const received = parseTransactionText(cardSide[0][1]);
    assert.deepEqual(received?.account, { bankName: "ICICI Bank", last4: "2009", accountType: "BANK" });
  });
});

// SBI's own formats, as a real inbox has them (numbers made up). Before
// these, every one was dropped: the UPI alert gives its amount with no
// "Rs", and the branch alerts say "has a debit by" rather than "debited".
describe("SBI's formats", () => {
  const upi = (amount: string, payee: string) =>
    `Dear UPI user A/C X4716 debited by ${amount} on date 18Nov26 trf to ${payee} Refno 612345678931 ` +
    "If not u? call-1800111109 for other services-18001234-SBI";

  it("reads a UPI payment with no Rs before its amount, paid to whom it says", () => {
    const result = parseTransactionText(upi("954.69", "SILU PANDA"));
    assert.ok(result);
    assert.equal(result.amountMinor, 95469);
    assert.equal(result.type, "DEBIT");
    assert.equal(result.merchant, "SILU PANDA");
    assert.equal(result.account?.bankName, "SBI");
    assert.equal(result.account?.last4, "4716");
  });

  it("keeps a payee's whole name, mixed case and all", () => {
    assert.equal(parseTransactionText(upi("40.00", "Maa tarini verit"))?.merchant, "Maa tarini verit");
    assert.equal(parseTransactionText(upi("1,084.00", "Amazon India"))?.amountMinor, 108400);
  });

  it("reads the branch's credits and debits, named for what moved the money", () => {
    const bulk = parseTransactionText(
      "Your A/C XXXXXXX4716 has credit for BULK of Rs 14,401.00 on 07/11/26. Avl Bal Rs 80,032.43.-SBI"
    );
    assert.equal(bulk?.type, "CREDIT");
    assert.equal(bulk?.amountMinor, 1440100);
    assert.equal(bulk?.merchant, "BULK");

    const nach = parseTransactionText(
      "Dear Customer, Your A/C XXXXXXX4716 has a debit by NACH of Rs 2,000.00 on 10/11/26. Avl Bal Rs 69,739.43. Download YONO - SBI"
    );
    assert.equal(nach?.type, "DEBIT");
    assert.equal(nach?.amountMinor, 200000);
    assert.equal(nach?.merchant, "NACH");

    const cheque = parseTransactionText(
      "Dear Customer, Your A/C XXXXXXX4716 has a credit by Cheque of Rs 5,000.00 on 17/10/26. Avl Bal Rs 67,075.43.-SBI"
    );
    assert.equal(cheque?.type, "CREDIT");
    assert.equal(cheque?.amountMinor, 500000);
  });

  it("reads a standing instruction as money out of the account it names first", () => {
    const result = parseTransactionText(
      "Dear Customer, Standing Instruction has been successfully executed for Rs. 5,000.00 from your A/c No.XXXXXXX4716 to A/c No.XXXXXXX1208 on 10/11/26. - SBI."
    );
    assert.equal(result?.type, "DEBIT");
    assert.equal(result?.amountMinor, 500000);
    assert.equal(result?.account?.last4, "4716");
    assert.equal(result?.merchant, "Standing instruction");
  });

  it("still leaves alone what only looks like money", () => {
    // A minimum-balance warning, and an autopay's notice before it runs.
    assert.equal(
      parseTransactionText(
        "Your A/c XX3312345626 having balance Rs. 37.03 is below than required minimum balance of Rs.250. Please deposit fund to avoid charges.UCO Bank"
      ),
      null
    );
    assert.equal(
      parseTransactionText(
        "For the upcoming UPI AutoPay Mandate set for 13-10-2024 02:48:00 , your account will be debited with Rs.199.00 towards Netflix"
      ),
      null
    );
  });
});

describe("a bank saying a payment reached its payee", () => {
  it("is money out, to that payee, though it says received", () => {
    const result = parseTransactionText(
      "Digital Gold India Private Limited has received Rs 500.00 from your A/c 5130 via NEFT on 17-Nov-2026 12:36:42. Ref no. FBBT000000000000 - Federal Bank"
    );
    assert.equal(result?.type, "DEBIT");
    assert.equal(result?.amountMinor, 50000);
    assert.equal(result?.merchant, "Digital Gold India Private Limited");
    assert.equal(result?.account?.last4, "5130");
  });

  it("is still money in when it is the user who received it", () => {
    assert.equal(parseTransactionText("You have received Rs 500.00 from A PERSON in your A/c XX5130 -Federal Bank")?.type, "CREDIT");
    assert.equal(parseTransactionText("Your A/c XX5130 has received Rs 500.00 from A PERSON -Federal Bank")?.type, "CREDIT");
  });
});

describe("messages that only look like money moving", () => {
  it("leaves an OTP alone however the bank spells it, and keeps the purchase it was for", () => {
    assert.equal(
      parseTransactionText("036957 is One-Time Password for INR 510.00 transaction towards AMAZON using ICICI Bank Credit Card XX2009. OTPs are SECRET. DO NOT disclose"),
      null
    );
    assert.equal(parseTransactionText("RESEND 1:681155 is One-Time Password for INR 2196.46 transaction towards IRCTC"), null);
    const spent = parseTransactionText("INR 510.00 spent using ICICI Bank Card XX2009 on 17-Dec-26 on AMAZON. Avl Limit: INR 62,402.85. If not you, call");
    assert.equal(spent?.type, "DEBIT");
    assert.equal(spent?.amountMinor, 51000);
  });

  it("is not money in when a fund platform says a SIP debit went through", () => {
    assert.equal(
      parseTransactionText(
        "Investment Processing Hi A PERSON, We have received confirmation from the bank that Rs. 1000.00 has been debited for your Monthly SIP instalment. Your investment will be processed within 7 days."
      ),
      null
    );
  });

  it("knows a BOBCARD is Bank of Baroda's", () => {
    const result = parseTransactionText(
      "Paid inr 942.00 with your BOBCARD Uni Credit Card 5380 to savana at 06:16:11 pm on 17-12-2026. Available Credit Limit - 19,058.00. Not done by you? Call08068216821"
    );
    assert.equal(result?.type, "DEBIT");
    assert.equal(result?.account?.bankName, "Bank of Baroda");
    assert.equal(result?.account?.last4, "5380");
    // The payee ends where the time of day starts.
    assert.equal(result?.merchant, "savana");
    const titan = parseTransactionText(
      "Paid inr 8,000.00 with your BOBCARD Uni Credit Card 5380 to titancompany at 05:57:12 pm on 04-12-2026. Available Credit Limit -  12,000.00. Not done by you? Call 08068216821"
    );
    assert.equal(titan?.merchant, "titancompany");
    assert.equal(titan?.amountMinor, 800000);
  });

  it("names the shop, not the gateway before it or the card after it", () => {
    const icici = parseTransactionText(
      "INR 1.00 spent using ICICI Bank Card XX2009 on 18-Dec-26 on RAZ*CRUNCHYROLL. Avl Limit: INR 71,341.68. If not you, call 1800 2662/SMS BLOCK 2009 to 9215676766."
    );
    assert.equal(icici?.merchant, "CRUNCHYROLL");
    assert.equal(icici?.amountMinor, 100);
    assert.equal(
      parseTransactionText("Rs 500.00 debited from A/c XX1234 towards AMAZON PAY using UPI. Ref 123")?.merchant,
      "AMAZON PAY"
    );
    assert.equal(
      parseTransactionText(
        "387645 is One-Time Password for INR 1.00 transaction towards CRUNCHYROLL using ICICI Bank Credit Card XX2009. OTPs are SECRET. DO NOT disclose"
      ),
      null,
      "the OTP before it is no payment"
    );
  });

  it("is no purchase when a card's bill reminder names the whole bill", () => {
    for (const text of [
      "Dear Customer, Pay Total Amount Due of Rs 26,612.49 for ICICI Bank Credit Card XX2009 before the due date. Ignore if paid.",
      "ICICI Bank Credit Card XX2009: Total Amount Due Rs 26,612.49, Minimum Amount Due Rs 1,331.00. Payment Due Date 05-Dec-26. Ignore if already paid.",
      "Pay Total Amount Due of INR 26,612.49 or Minimum Amount Due of INR 1,331.00 on ICICI Bank Credit Card XX2009 by 05-DEC-26.",
    ]) {
      assert.equal(parseTransactionText(text), null, text);
    }
    // The card's thanks for the payment is still the payment arriving.
    const paid = parseTransactionText(
      "Dear Customer, Payment of INR 26,612.49 has been received on your ICICI Bank Credit Card Account XX2009 on 24-Nov-26. Thank you."
    );
    assert.equal(paid?.type, "CREDIT");
  });
});
