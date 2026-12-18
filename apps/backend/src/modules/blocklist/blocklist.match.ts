import { Types } from "mongoose";
import { Account } from "../../models";
import { AccountType } from "../../types";
import { decryptPassword } from "../statements/statements.crypto";
import { BlockedItem, BlockedItemDoc } from "./blocklist.model";

/**
 * Whether something arriving is on the user's Blocked list.
 *
 * Asked once per SMS, email and statement, so the list is read once and
 * kept for a short while rather than fetched for every message in a batch
 * of two hundred. Blocking or unblocking forgets it at once in this
 * process; another process sees the change within CACHE_MS.
 */

const CACHE_MS = 30 * 1000;

type Rules = Pick<
  BlockedItemDoc,
  "kind" | "bankName" | "last4" | "accountType" | "aliases" | "mailKey" | "fileHash" | "sourceRef" | "text" | "statementPassword"
>[];

const cache = new Map<string, { rules: Rules; at: number }>();

async function rulesFor(userId: Types.ObjectId): Promise<Rules> {
  const key = userId.toString();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.rules;

  const rules = (await BlockedItem.find({ userId })
    .select("kind bankName last4 accountType aliases mailKey fileHash sourceRef text statementPassword")
    .lean()) as Rules;
  cache.set(key, { rules, at: Date.now() });
  return rules;
}

/** After the list changes: read it afresh next time. */
export function forgetBlockedCache(userId: Types.ObjectId): void {
  cache.delete(userId.toString());
}

/**
 * "HDFC Bank", "HDFC", "hdfc bank ltd" are one bank. Compared without
 * case, punctuation or the words every bank's name carries.
 */
export function sameBank(a: string | null | undefined, b: string | null | undefined): boolean {
  const norm = (name: string | null | undefined) =>
    (name ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, " ")
      .replace(/\b(bank|ltd|limited|of|the|payments?|card|cards)\b/g, " ")
      .replace(/\s+/g, "");
  return norm(a) === norm(b);
}

export interface AccountTuple {
  bankName: string;
  last4: string | null;
  accountType: AccountType;
}

/**
 * Whether an account rule covers this bank + last four.
 *
 * With last four digits, the bank only has to agree when the rule names
 * one, and the sort of account is not asked: the same number read once as
 * a card and once as an account is still the one the user blocked. With
 * none (a UPI handle's account), everything has to agree.
 */
export function ruleCoversAccount(
  rule: { bankName?: string | null; last4?: string | null; accountType?: AccountType | null; aliases?: AccountTuple[] },
  account: AccountTuple
): boolean {
  const identities: { bankName?: string | null; last4?: string | null; accountType?: AccountType | null }[] = [
    rule,
    ...(rule.aliases ?? []),
  ];
  return identities.some((identity) => {
    if (identity.last4) {
      return identity.last4 === account.last4 && (!identity.bankName || sameBank(identity.bankName, account.bankName));
    }
    return (
      !account.last4 &&
      !!identity.bankName &&
      sameBank(identity.bankName, account.bankName) &&
      (!identity.accountType || identity.accountType === account.accountType)
    );
  });
}

/** Whether a message's text contains a blocked phrase. */
export function textIsBlocked(phrase: string, rawText: string): boolean {
  const squash = (value: string) => value.toLowerCase().replace(/\s+/g, " ").trim();
  const wanted = squash(phrase);
  return wanted.length > 0 && squash(rawText).includes(wanted);
}

/**
 * Whether an SMS or email should be dropped before anything is stored:
 * it names a blocked account, or says something blocked.
 */
export async function messageIsBlocked(
  userId: Types.ObjectId,
  message: {
    rawText: string;
    /// The account the parser read off the message.
    account: AccountTuple | null;
    /// The account it is really filed under, when that was worked out
    /// otherwise: a card bill payment's bank side, which the parser alone
    /// would put on the card. Checked instead of `account` when given.
    accountId?: Types.ObjectId | null;
  }
): Promise<boolean> {
  const rules = await rulesFor(userId);
  if (rules.length === 0) return false;

  let account = message.account;
  if (message.accountId !== undefined && rules.some((rule) => rule.kind === "ACCOUNT")) {
    const filed = message.accountId
      ? await Account.findOne({ _id: message.accountId, userId }).select("bankName last4 accountType").lean()
      : null;
    account = filed ? { bankName: filed.bankName, last4: filed.last4 ?? null, accountType: filed.accountType } : null;
  }

  return rules.some((rule) => {
    if (rule.kind === "TEXT") return !!rule.text && textIsBlocked(rule.text, message.rawText);
    if (rule.kind === "ACCOUNT") return !!account && ruleCoversAccount(rule, account);
    return false;
  });
}

/**
 * Whether a statement in the mailbox should be left unread. Asked as each
 * part of it becomes known - the mail first, then the file, then the
 * account number printed inside - so a blocked one is skipped as early as
 * it can be told apart.
 */
export async function statementIsBlocked(
  userId: Types.ObjectId,
  statement: { mailKey?: string | null; fileHash?: string | null; sourceRef?: string | null; last4?: string | null; kind?: "BANK" | "CARD" | null }
): Promise<boolean> {
  const rules = await rulesFor(userId);
  if (rules.length === 0) return false;

  return rules.some((rule) => {
    if (rule.kind === "STATEMENT") {
      return (
        (!!statement.mailKey && rule.mailKey === statement.mailKey) ||
        (!!statement.fileHash && rule.fileHash === statement.fileHash) ||
        (!!statement.sourceRef && rule.sourceRef === statement.sourceRef)
      );
    }
    if (rule.kind === "ACCOUNT" || rule.kind === "ACCOUNT_STATEMENTS") {
      if (!statement.last4) return false;
      // An issuer's name on a statement is rarely spelled the way its SMS
      // spells it, so the number decides - and the sort of account, where
      // the rule knows it, so a card is never mistaken for an account.
      const type = rule.accountType;
      const ruleKind = type === "CARD" ? "CARD" : type === "BANK" || type === "DEBIT" ? "BANK" : null;
      const numbers = [rule.last4, ...(rule.aliases ?? []).map((alias) => alias.last4)].filter(Boolean);
      return numbers.includes(statement.last4) && (!ruleKind || !statement.kind || ruleKind === statement.kind);
    }
    return false;
  });
}

/**
 * The statement passwords of blocked accounts. Tried on the mailbox's
 * statements like any card's, so a blocked account's statement opens, is
 * recognised by its number, and is skipped - rather than sitting on the
 * Statements list as one nobody can open.
 */
export async function blockedStatementPasswords(userId: Types.ObjectId): Promise<string[]> {
  const rules = await rulesFor(userId);
  return rules
    .filter((rule) => rule.kind === "ACCOUNT" || rule.kind === "ACCOUNT_STATEMENTS")
    .map((rule) => decryptPassword(rule.statementPassword))
    .filter((password): password is string => Boolean(password));
}
