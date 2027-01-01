/**
 * The one sentence of a bank's alert email that reports the payment.
 *
 * An email is mostly not the payment: greetings above it, and below it
 * helplines, "never share your OTP", a link to the monthly statement. The
 * parser rightly refuses a message that talks about OTPs and statements,
 * so a whole email can't be handed to it - and Gmail's short preview,
 * which used to be handed over instead, often stops before the payment is
 * even described (HDFC's card UPI alerts) or runs into the small print
 * (its "charge just happened" ones).
 *
 * So for the alerts whose wording is known, the sentence is cut out here
 * and stored as the message. It has to read on its own afterwards, because
 * stored messages are parsed again later (splitting a row, filling in
 * references): what the parser needs and the sentence lacks - which bank,
 * or AM from PM - is written in.
 *
 * Anything not recognised is null, and is read from its preview as before.
 */

interface AlertFormat {
  pattern: RegExp;
  text: (match: RegExpMatchArray, receivedAt: Date) => string;
}

const AMOUNT = String.raw`(?:rs\.?|inr|₹)\s?\d[\d,]*(?:\.\d{1,2})?`;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const HALF_DAY_MINUTES = 12 * 60;

/**
 * Whether a twelve-hour clock time printed without AM or PM was one or the
 * other: ICICI's email says "at 10:50:36" for 10:50 at night. The email
 * follows the payment by minutes, so it is whichever is nearer its arrival.
 */
function meridiemFor(hour: number, minute: number, receivedAt: Date): "AM" | "PM" {
  const arrived = new Date(receivedAt.getTime() + IST_OFFSET_MS);
  const arrivedMinutes = arrived.getUTCHours() * 60 + arrived.getUTCMinutes();
  const morning = (hour % 12) * 60 + minute;
  // Round the clock: 11:58 PM is four minutes before 12:02 AM.
  const away = (minutes: number) => {
    const gap = Math.abs(minutes - arrivedMinutes);
    return Math.min(gap, 24 * 60 - gap);
  };
  return away(morning) <= away(morning + HALF_DAY_MINUTES) ? "AM" : "PM";
}

const FORMATS: AlertFormat[] = [
  // HDFC, a card charged with no OTP: "Thank you for using your HDFC Bank
  // Card XX9249 for Rs. 450.0 at RAZ*CRUNCHYROLL INDIA on 19-12-2026 22:52:17".
  {
    pattern: new RegExp(
      String.raw`thank you for using your hdfc bank (?:credit |debit )?card (?:ending )?x*\d{4} for ${AMOUNT} at .{2,60}? on \d{1,2}-\d{1,2}-\d{4} \d{1,2}:\d{2}:\d{2}`,
      "i"
    ),
    text: (match) => match[0],
  },
  // HDFC, UPI on a RuPay card: "Rs.50.00 has been debited from your RuPay
  // Credit Card (ending 1377) Paid to ******7464@ybl Date: 19-12-26 UPI
  // Transaction Reference Number: 635339750914".
  {
    pattern: new RegExp(
      String.raw`hdfc bank.*?(${AMOUNT} has been debited from your .{0,30}?card) \(?ending (\d{4})\)? (paid to .{2,80}?) date: (\d{1,2}-\d{1,2}-\d{2,4}) (upi transaction reference number: \d{12})`,
      "i"
    ),
    text: (match) => `HDFC Bank: ${match[1]} ending ${match[2]}, ${match[3]} on ${match[4]}. ${match[5]}`,
  },
  // ICICI: "Your ICICI Bank Credit Card XX2009 has been used for a
  // transaction of INR 450.00 on Dec 19, 2026 at 10:50:36. Info:
  // RAZ*CRUNCHYROLL INDIA PRI. The Available Credit Limit on your card is
  // INR 70,890.68".
  {
    pattern: new RegExp(
      String.raw`(your icici bank credit card x*\d{4} has been used for a transaction of ${AMOUNT} on [a-z]{3,9} \d{1,2}, \d{4} at (\d{1,2}):(\d{2}):\d{2})\.( info: .{1,80}?\.)(?= the available credit limit)( the available credit limit on your card is ${AMOUNT})?`,
      "i"
    ),
    text: (match, receivedAt) => {
      const hour = Number(match[2]);
      // 13 and up is a 24-hour clock already.
      const half = hour >= 1 && hour <= 12 ? ` ${meridiemFor(hour, Number(match[3]), receivedAt)}` : "";
      return `${match[1]}${half}.${match[4]}${match[5] ?? ""}`;
    },
  },
  // Federal Bank, a table and not a sentence: "Transaction Amount INR 360
  // Date & Time 01-01-2027 15:22:00 IST Transaction Type Debit Account
  // Number 7777xxxxxx5130 ... Transaction ID S52485674 Effective Available
  // Balance INR 1167.31 Transaction Particulars UPIOUT/736727404391/
  // name@bank/Paid /0000 If this transaction has not been done by you".
  // Nothing in it says debited or credited, so the sentence is written here.
  {
    pattern: new RegExp(
      String.raw`transaction amount:? (${AMOUNT}) date & time:? (\d{1,2}-\d{1,2}-\d{4} \d{1,2}:\d{2}:\d{2})(?: ist)? transaction type:? (debit|credit) account number:? [\dx*]*(\d{4})\b(.{0,250}?)transaction particulars:? (.{1,120}?) if this transaction(?=.*federal bank)`,
      "i"
    ),
    text: (match) => {
      const debit = match[3].toLowerCase() === "debit";
      const balance = match[5].match(new RegExp(String.raw`available balance:? (${AMOUNT})`, "i"));
      // "UPIOUT/<UPI reference>/<their handle>/<note>"; any other kind of
      // payment is kept as the bank put it.
      const upi = match[6].match(/^UPI[^/]*\/\s*(\d{12})\s*\/\s*([\w.-]+@[\w.-]+)?/i);
      const bankId = match[5].match(/transaction id:? ([a-z0-9]{6,30})/i);
      const who = upi?.[2] ? ` ${debit ? "to" : "from"} ${upi[2]}` : "";
      return [
        `Federal Bank: ${match[1]} ${debit ? "debited from" : "credited to"} your A/c XX${match[4]} on ${match[2]}`,
        upi ? ` via UPI${who}. UPI Ref No ${upi[1]}.` : `. Info: ${match[6].trim()}.${bankId ? ` Transaction ID ${bankId[1]}.` : ""}`,
        balance ? ` Available Balance ${balance[1]}` : "",
      ].join("");
    },
  },
];

/** The payment's own sentence out of a whole alert email, or null for one not known. */
export function alertSentence(email: string | null | undefined, receivedAt: Date): string | null {
  if (!email) return null;
  const flat = email.replace(/\s+/g, " ").trim();
  for (const format of FORMATS) {
    const match = flat.match(format.pattern);
    if (match) return format.text(match, receivedAt).trim();
  }
  return null;
}

export interface EmailParts {
  plain: string | null;
  /// The HTML part as the text a person reads in it.
  html: string | null;
  /// Gmail's short preview.
  snippet: string | null;
}

/**
 * What to read out of an email: the text to parse as the message, and the
 * whole of it for the bank's reference.
 *
 * A known alert is looked for in both parts. Federal Bank's plain-text part
 * says only "Please use HTML enabled email client to view this email", with
 * the payment in the HTML one. An email that is no known alert is read from
 * its plain part as before, placeholder or not: read from its preview
 * instead, Amazon Pay's news about a credit would be booked as income.
 */
export function readAlertEmail(parts: EmailParts, receivedAt: Date): { bodyText: string; detailText: string | null } {
  const fromPlain = alertSentence(parts.plain, receivedAt);
  const fromHtml = fromPlain ? null : alertSentence(parts.html, receivedAt);
  return {
    bodyText: fromPlain ?? fromHtml ?? parts.plain ?? parts.snippet ?? "",
    detailText: fromHtml ? parts.html : (parts.plain ?? parts.html),
  };
}
