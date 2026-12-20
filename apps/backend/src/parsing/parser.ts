import { AccountType, TransactionType } from "../types";

export interface ParsedTransaction {
  amountMinor: number;
  currency: string;
  type: TransactionType;
  merchant: string | null;
  account: {
    bankName: string;
    last4: string | null;
    accountType: AccountType;
  } | null;
  occurredAt: Date | null; // null = caller should fall back to message timestamp
}

// At least one digit: statement emails print "Rs. ," or "INR ,00" in empty
// table cells, and a bare comma parsed as NaN.
const AMOUNT_RE = /(?:rs\.?|inr|₹)\s?(,*\d[\d,]*(?:\.\d{1,2})?)/i;

// An amount with no currency before it, read only straight after the verb
// that moved it: SBI's UPI alerts say "debited by 954.69 on date 18Nov26".
// Anywhere else a bare number is a date, a reference or a phone number.
const UNMARKED_AMOUNT_RE = /\b(?:debited|credited)\s+(?:by|with|for)\s+(\d[\d,]*(?:\.\d{1,2})?)(?![\d/-])/i;

// Phrases that mean "this is not a completed transaction" — OTPs, bill
// reminders, autopay pre-notifications, balance enquiries. Checked before
// anything else so these never produce a transaction.
// "One-Time Password" is ICICI's spelling: an OTP for a purchase is not the
// purchase, which its own "spent using" message reports once it goes
// through. "Investment processing ... will be processed" is a fund
// platform confirming a debit the bank has already texted.
// A card's bill reminder ("Pay Total Amount Due of INR 26,612.49 ... Ignore
// if paid") names the whole bill and the word "paid", and was booked as a
// purchase of it. Only a reminder's own wording, though: a card's thanks
// for a payment can mention what is still due.
const NOISE_RE =
  /\b(otp|one[\s-]time[\s-]password|will be debited|will be processed|investment processing|is due|due on|minimum due|minimum amount due|pay (?:the |your )?total amount due|payment due date|ignore if (?:already )?paid|statement|verification code|has been requested|requesting money|collect request)\b/i;

// "RAZ*CRUNCHYROLL INDIA PRI refund of Rs 1.00 credited to ICICI Bank Credit
// Card XX2009 on 19-DEC-26. Revised total due Rs 0, minimum due Rs .00":
// money that has landed, followed by what the bill comes to now. Read whole,
// its "minimum due" made it a bill reminder and the refund was never seen.
// Only that tail is taken off; every other noise word still counts.
const REFUND_LANDED_RE =
  /\brefund of (?:rs\.?|inr|₹)\s?[\d,]+(?:\.\d{1,2})?\s+(?:(?:has been|is|was)\s+)?credited to\b/i;
const REVISED_DUE_RE = /\brevised total (?:amount )?due\b[\s\S]*$/i;
// Who gave it back, ahead of the word rather than after "from".
const REFUND_FROM_RE =
  /^\s*(?:dear\s+customer\s*[,:-]?\s*)?([A-Za-z0-9&'.*\- ]{2,50}?)\s+refund of\s+(?:rs\b|inr\b|₹)/i;

// "has (a) credit / debit" is SBI's branch wording: "Your A/C X has credit
// for BULK of Rs ...", "has a debit by NACH of Rs ...".
const CREDIT_RE = /\b(credited|received|deposited|refund(?:ed)?|credit of|added to|has (?:a )?credit)\b/i;
const DEBIT_RE =
  /\b(debited|spent|paid|sent|withdrawn|deducted|charged|purchase of|debit of|used for|was used|thank you for using your|has (?:a )?debit|standing instruction has been (?:successfully )?executed)\b/i;

// "Digital Gold India Private Limited has received Rs 500.00 from your A/c
// 5130 via NEFT": the bank saying a payment reached its payee. "Received"
// is the payee's word for it - the money left this account.
const PAYEE_RECEIVED_RE =
  /^\s*(?:dear\s+customer\s*[,:-]?\s*)?([A-Za-z0-9&'.\- ]{2,60}?)\s+has\s+received\s+(?:rs\.?|inr|₹)\s*[\d,.]+\s+from\s+(?:your|ur)\s+(?:a\/?c|acct|account)\b/i;

// A standing instruction names two accounts and no payee: it is named for
// what it is.
const STANDING_INSTRUCTION_RE = /\bstanding instruction has been (?:successfully )?executed\b/i;
// An advert's wording: "Get a personal loan of Rs. 3,000 on Meesho sent
// directly to your bank account. Check your offer now". It carries an
// amount and a verb ("sent"), so it is only told apart by what it asks
// for - and only trusted when the message names no account, card or UPI
// handle, since a real alert can carry an offer at its tail.
const ADVERT_RE =
  /\b(pre-?approved|check (?:your|the) offer|offer (?:now|ends|valid)|apply now|avail now|claim now|get (?:an? )?(?:instant |personal |quick )*loan|loan (?:of|upto|up to)|you are eligible|limited period)\b/i;

// Weak signal: card alerts often say only "Txn Rs.105.00". Only trusted
// when the message also identifies a specific account/card or a UPI handle,
// so marketing texts mentioning a "txn" don't become transactions.
const GENERIC_TXN_RE = /\b(txn|transaction)\b/i;

// Bank/card-issuer safety boilerplate. Everything from the first of these
// markers onward is dropped before extracting a merchant, so helpline
// numbers ("SMS BLOCK 2009 to 9215676766"), reference ids, and running
// balances can't be mistaken for transaction details. HDFC opens with a
// thank-you that is the payment itself ("Thank you for using your HDFC Bank
// Card XX9249 for Rs. 450.0 at ..."), so one naming an amount stays.
const BOILERPLATE_RE =
  /(not you\??|if not you|to raise an issue|to report|thank you for using(?! your [^.]{0,50}\bcard\b[^.]{0,20}\bfor (?:rs|inr|₹))|call \d{6,}|call \d{4}\s\d{4}|sms block|avl\.?\s*(?:bal|limit)|available balance|ref(?:erence)?\.?\s*(?:no\.?|#)?\s*:?\s*\d{6,}|\bbal\b\s*rs)/i;

const BANK_PATTERNS: { pattern: RegExp; name: string }[] = [
  { pattern: /\bhdfc\b/i, name: "HDFC Bank" },
  { pattern: /\bicici\b/i, name: "ICICI Bank" },
  { pattern: /\b(?:sbi|state bank)\b/i, name: "SBI" },
  { pattern: /\baxis\b/i, name: "Axis Bank" },
  { pattern: /\bkotak\b/i, name: "Kotak Bank" },
  { pattern: /\byes bank\b/i, name: "Yes Bank" },
  { pattern: /\bidfc\b/i, name: "IDFC First Bank" },
  { pattern: /\bindusind\b/i, name: "IndusInd Bank" },
  { pattern: /\b(?:pnb|punjab national)\b/i, name: "Punjab National Bank" },
  // BOBCARD is Bank of Baroda's card arm: "with your BOBCARD Uni Credit Card".
  { pattern: /\b(?:bank of baroda|bob(?:card|financial)?)\b/i, name: "Bank of Baroda" },
  { pattern: /\bcanara\b/i, name: "Canara Bank" },
  { pattern: /\bunion bank\b/i, name: "Union Bank" },
  { pattern: /\bfederal bank\b/i, name: "Federal Bank" },
  { pattern: /\bcsb\b/i, name: "CSB Bank" },
  { pattern: /\brbl\b/i, name: "RBL Bank" },
  { pattern: /\bidbi\b/i, name: "IDBI Bank" },
  { pattern: /\bindian bank\b/i, name: "Indian Bank" },
  { pattern: /\bbandhan\b/i, name: "Bandhan Bank" },
  { pattern: /\bau small finance\b/i, name: "AU Small Finance Bank" },
  { pattern: /\bstandard chartered\b/i, name: "Standard Chartered" },
  { pattern: /\b(?:amex|american express)\b/i, name: "American Express" },
  { pattern: /\bhsbc\b/i, name: "HSBC" },
  { pattern: /\bciti(?:bank)?\b/i, name: "Citibank" },
  { pattern: /\bdbs\b/i, name: "DBS Bank" },
  { pattern: /\bpaytm\b/i, name: "Paytm Payments Bank" },
  { pattern: /\bjupiter\b/i, name: "Jupiter" },
  { pattern: /\bslice\b/i, name: "Slice" },
  { pattern: /\bonecard\b/i, name: "OneCard" },
  { pattern: /\bfi money\b/i, name: "Fi" },
];

// "-Federal Bank" / "- HDFC Bank" style sender signature at the very end.
const SIGNATURE_RE = /[-–]\s*([A-Za-z][A-Za-z ]{2,30})\s*$/;

// "Card 1377", "Card XX2009", "Card ending 1234", "Card ending in 4321"
const CARD_LAST4_RE = /card\s*(?:no\.?\s*)?(?:ending(?:\s+in|\s+with)?\s*)?(?:x+|\*+)?\s*(\d{4})\b/i;
// "a/c X5130", "A/c XX1234", "ac no 1234", "account ending 8342"
const ACCOUNT_LAST4_RE = /a\/?c\s*(?:no\.?)?\s*(?:ending(?:\s+in|\s+with)?\s*)?(?:x+|\*+)?\s*(\d{4})\b/i;
const ACCOUNT_WORD_LAST4_RE = /account\s*(?:no\.?)?\s*(?:ending(?:\s+in|\s+with)?\s*)?(?:x+|\*+)?\s*(\d{4})\b/i;
const MASKED_LAST4_RE = /(?:x{2,}|\*{2,})\s*(\d{4})\b/i;

const CARD_CONTEXT_RE = /\b(credit card|debit card|rupay|visa|mastercard|card)\b/i;

// A UPI handle anywhere in the message ("At paytmqr6g6fjc@ptys",
// "to VPA swiggy@icici") is the most reliable merchant signal there is.
const VPA_RE = /\b([\w.\-]{2,64}@[\w.\-]{2,20})\b/;

const MERCHANT_PREFIX_RES = [
  // ICICI's card emails give the payee its own label: "on Dec 19, 2026 at
  // 10:50:36 PM. Info: RAZ*CRUNCHYROLL INDIA PRI."
  /\binfo:\s*([A-Za-z0-9&'*\- ]{2,50}?)(?=[.,]|$)/gi,
  // SBI's branch alerts name what moved the money rather than who: "has
  // credit for BULK of Rs", "has a debit by NACH of Rs".
  /\b(?:debit|credit)\s+(?:by|for)\s+([A-Za-z][A-Za-z ]{1,30}?)\s+of\b/gi,
  // Ahead of the others because it is the most specific: in "on 15-08-26
  // towards SWIGGY ORDER" the "on" pattern would otherwise swallow the
  // date and the merchant together, and then reject the lot as date-like.
  // Each ends at "using": "towards CRUNCHYROLL using ICICI Bank Credit
  // Card XX2009" names the card after the shop. A "*" is a payment
  // gateway's ("on RAZ*CRUNCHYROLL"), taken off in cleanMerchant.
  /\btowards\s+([A-Za-z0-9&'.*\- ]{2,50}?)(?=\s+on\b|\s+ref\b|\s+by\b|\s+using\b|[.,]|$)/gi,
  /\bat\s+([A-Za-z0-9&'.*\- ]{2,50}?)(?=\s+on\b|\s+ref\b|\s+by\b|\s+using\b|[.,]|$)/gi,
  // "to titancompany at 05:57:12 pm on 04-12-2026" (Bank of Baroda's
  // cards): the payee ends where the time of day begins.
  /\bto\s+([A-Za-z0-9&'.*\- ]{2,50}?)(?=\s+on\b|\s+ref\b|\s+by\b|\s+using\b|\s+at\s+\d|[.,]|$)/gi,
  /\bon\s+([A-Za-z0-9&'.*\- ]{2,50}?)(?=\s+on\b|\s+ref\b|\s+by\b|\s+using\b|[.,]|$)/gi,
];

const DATE_LIKE_RE =
  /^(?:\d{1,4}\s*[-/]?\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|\d)|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}$)/i;
const NON_MERCHANT_RE = /^(vpa|upi|your|a\/?c|account|card|the|ref|rs|inr|atm|no|info)\b/i;

function parseAmountToMinor(raw: string): number {
  const cleaned = raw.replace(/,/g, "");
  return Math.round(Number.parseFloat(cleaned) * 100);
}

/** Text with the trailing safety/helpline boilerplate removed. */
function stripBoilerplate(text: string): string {
  const match = text.match(BOILERPLATE_RE);
  return match?.index !== undefined ? text.slice(0, match.index) : text;
}

function isValidMerchant(candidate: string): boolean {
  const value = candidate.trim();
  if (value.length < 2 || value.length > 60) return false;
  if (/^\d+$/.test(value)) return false;
  // A masked number ("****1234", "XX1234"), not a name.
  if (/^(?:[*]+|x{2,})\s*\d/i.test(value) || /^[*]/.test(value)) return false;
  // Phone numbers, reference ids and the like.
  const digitCount = (value.match(/\d/g) ?? []).length;
  if (digitCount / value.length > 0.5) return false;
  if (DATE_LIKE_RE.test(value)) return false;
  if (NON_MERCHANT_RE.test(value)) return false;
  return true;
}

function cleanMerchant(value: string): string {
  return value
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[.,;:\s]+$/, "")
    // The gateway it went through: "RAZ*CRUNCHYROLL", "PAYU* SWIGGY".
    .replace(/^[A-Za-z]{2,6}\s?\*\s?(?=[A-Za-z0-9])/, "");
}

function extractMerchant(core: string): string | null {
  const payee = core.match(PAYEE_RECEIVED_RE);
  if (payee) return cleanMerchant(payee[1]);

  const refundFrom = core.match(REFUND_FROM_RE);
  if (refundFrom) {
    const candidate = cleanMerchant(refundFrom[1]);
    if (isValidMerchant(candidate)) return candidate;
  }

  const vpa = core.match(VPA_RE);
  if (vpa) return cleanMerchant(vpa[1]);

  for (const regex of MERCHANT_PREFIX_RES) {
    regex.lastIndex = 0;
    for (const match of core.matchAll(regex)) {
      const candidate = cleanMerchant(match[1]);
      if (isValidMerchant(candidate)) return candidate;
    }
  }

  return null;
}

function detectBankName(full: string): string | null {
  // A sender signature at the end of the message is more trustworthy than
  // a bank name appearing mid-text (e.g. the "icici" inside "swiggy@icici").
  const signature = full.trim().match(SIGNATURE_RE);
  if (signature) {
    for (const bank of BANK_PATTERNS) {
      if (bank.pattern.test(signature[1])) return bank.name;
    }
  }

  for (const bank of BANK_PATTERNS) {
    if (bank.pattern.test(full)) return bank.name;
  }

  return null;
}

function extractAccount(core: string, full: string): ParsedTransaction["account"] {
  const bankName = detectBankName(full);
  // A UPI handle is the payee's, and its digits are often a phone number
  // masked like an account's: "towards VPA ******9438@yescred" is not
  // account 9438. Numbers are looked for with every handle taken out.
  const numbers = core.replace(ANY_VPA_RE, " ");

  const cardMatch = numbers.match(CARD_LAST4_RE);
  if (cardMatch) {
    return { bankName: bankName ?? "Unknown Bank", last4: cardMatch[1], accountType: "CARD" };
  }

  const accountMatch =
    numbers.match(ACCOUNT_LAST4_RE) ?? numbers.match(ACCOUNT_WORD_LAST4_RE) ?? numbers.match(MASKED_LAST4_RE);
  if (accountMatch) {
    return { bankName: bankName ?? "Unknown Bank", last4: accountMatch[1], accountType: "BANK" };
  }

  if (!bankName) return null;

  // Known issuer but no visible number (common on co-branded card alerts).
  return {
    bankName,
    last4: null,
    accountType: CARD_CONTEXT_RE.test(core) ? "CARD" : "BANK",
  };
}

// A card a bank's message names as the thing being paid, with its issuer
// before it and its number after: "HDFC Bank Credit Card XX5678", "ICICI
// Credit Card XX2009", "SBI Card", "BILLDESK-HDFC CARDS", "CC XX5678".
// The words before it may not be the ones joining it to the sentence, or
// the bank being debited would go with it ("from HDFC Bank to ICICI
// Credit Card").
const NAMED_CARD_RE =
  /(?:\b(?!(?:from|to|towards|for|of|on|in|at|by|via|your|ur|the|and)\b)[a-z&]+[\s-]+){0,3}\b(?:credit\s*cards?|cards?|cc)\b(?:\s*(?:no\.?|number|account|a\/c|acct|ending(?:\s+(?:in|with))?))?\s*:?\s*(?:\d{0,6}[x*•]+\s?\d{4,5}|\d{4})?(?!\d)/gi;
// Every UPI handle. On a bank's debit they are the payee, never the
// account debited - and a card's bill handle carries the card's number.
const ANY_VPA_RE = /\b[\w.\-]{2,64}@[\w.\-]{2,20}\b/g;
// A card's number as the issuer writes it on its own message: "Card XX2009",
// "Card Account 4XXX2009", "Card No. 4375 XXXX XXXX 2009", "card ending 5678".
const CARD_NUMBER_RE =
  /\b(?:card|cc)\b\s*(?:no\.?|number|account|a\/c|acct)?\s*(?:no\.?)?\s*(?:ending(?:\s+(?:in|with))?)?\s*:?\s*(?:[\dx*•]+[\s-]?){0,4}?(\d{4})(?!\d)/i;

/**
 * The account a credit card bill payment belongs to, which is not always
 * the one extractAccount picks.
 *
 * The bank's side ("PAYMENT") names two accounts: the one debited and the
 * card being paid. extractAccount looks for a card number first, so "Rs
 * 15,000 debited from A/c XX1234 towards HDFC Credit Card XX5678" was
 * filed under the card and the bank's balance never saw the money go. Here
 * the card is taken out of the message before looking, and whatever is
 * left is a bank account - a card cannot pay its own bill. The card is not
 * lost: the recogniser links it as the bill paid (cardPaymentFor).
 *
 * The card's side ("PAYMENT_RECEIVED") is the other way round. The issuer
 * writes the card's number in ways the general patterns read as an
 * account's - "Card Account 4XXX2009" came out as a bank account ending
 * 2009 - so the number is looked for as a card's, and the result is a card.
 *
 * Only for a message the recogniser has already called a bill payment;
 * everything else is filed by extractAccount as before. Null when the
 * message names no account, which is what any other message naming none
 * gets.
 */
export function billPaymentAccount(
  text: string,
  side: "PAYMENT" | "PAYMENT_RECEIVED"
): ParsedTransaction["account"] {
  if (side === "PAYMENT") {
    const withoutCard = text.replace(NAMED_CARD_RE, " ").replace(ANY_VPA_RE, " ");
    const account = extractAccount(stripBoilerplate(withoutCard), withoutCard);
    return account ? { ...account, accountType: "BANK" } : null;
  }

  const core = stripBoilerplate(text);
  const last4 = core.match(CARD_NUMBER_RE)?.[1] ?? core.match(MASKED_LAST4_RE)?.[1] ?? null;
  const bankName = detectBankName(text);
  if (!last4 && !bankName) return null;
  return { bankName: bankName ?? "Unknown Bank", last4, accountType: "CARD" };
}

function detectType(core: string): TransactionType | null {
  if (PAYEE_RECEIVED_RE.test(core)) return "DEBIT";
  const creditMatch = core.match(CREDIT_RE);
  const debitMatch = core.match(DEBIT_RE);

  if (creditMatch && debitMatch) {
    // Both present (e.g. a reversal notice) — the verb that appears first
    // is the one describing this message's transaction.
    return (creditMatch.index ?? 0) < (debitMatch.index ?? 0) ? "CREDIT" : "DEBIT";
  }
  if (creditMatch) return "CREDIT";
  if (debitMatch) return "DEBIT";
  return null;
}

/**
 * Best-effort heuristic parser for bank/UPI transaction SMS and email text.
 * Returns null when the text doesn't look like a completed transaction
 * (OTP, promo, bill-due reminder, balance enquiry) so callers can silently
 * ignore it.
 */
export function parseTransactionText(message: string): ParsedTransaction | null {
  const text = REFUND_LANDED_RE.test(message) ? message.replace(REVISED_DUE_RE, "") : message;
  if (NOISE_RE.test(text)) return null;

  const core = stripBoilerplate(text);

  const amountMatch = core.match(AMOUNT_RE) ?? core.match(UNMARKED_AMOUNT_RE);
  if (!amountMatch) return null;

  const account = extractAccount(core, text);
  if (ADVERT_RE.test(core) && !account?.last4 && !VPA_RE.test(core)) return null;
  const merchant = STANDING_INSTRUCTION_RE.test(core) ? "Standing instruction" : extractMerchant(core);

  let type = detectType(core);
  if (!type) {
    // No explicit direction verb. Card alerts like "Txn Rs.105.00 On HDFC
    // Bank Card 1377" are debits, but only trust that when the message
    // actually identifies an account/card or UPI handle.
    const hasAccountContext = account?.last4 != null || VPA_RE.test(core);
    if (GENERIC_TXN_RE.test(core) && hasAccountContext) {
      type = "DEBIT";
    } else {
      return null;
    }
  }

  const amountMinor = parseAmountToMinor(amountMatch[1]);
  if (!Number.isFinite(amountMinor) || amountMinor <= 0) return null;

  return {
    amountMinor,
    currency: "INR",
    type,
    merchant,
    account,
    occurredAt: null,
  };
}
