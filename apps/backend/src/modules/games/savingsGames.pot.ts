import { Types } from "mongoose";
import { Account, SavingsGame, SavingsGameClaim, User } from "../../models";
import { IST_OFFSET_MS, istDayKey } from "../../time";
import { accountLabel } from "../accounts/accounts.label";
import { AccountLedger, DRIFT_TOLERANCE_MINOR, accountLedgers } from "../accounts/accounts.balance";
import { sendNotification } from "../family/family.push";
import { SpokenVoice, voiceFor } from "../rewards/voice";
import { GAME_KINDS, isTileKind } from "./savingsGames.rules";

/**
 * The money the savings games put into an account, and whether it is still
 * there.
 *
 * A savings account often holds other money too - rent passing through, a
 * balance from before - so a payment out of it is not by itself a dip into
 * savings. What the running games have moved in is protected: while the
 * account's balance is at least that, nothing is asked. Once it is below,
 * the gap is what has to be put back, and it is asked for until it is.
 *
 * Only games still running protect anything. Leave a game, or finish its
 * year, and that money is the user's to spend.
 *
 * PUTTING BACK IS NOT SAVING MORE. A transfer that arrives while the
 * account is short, for no more than the gap, puts money back: it does not
 * pay a tile by itself (see isPutBack, used by reconcile). Otherwise every
 * rupee put back would count as new savings to protect, and the gap would
 * never close. A transfer the user planned tiles for still pays them.
 */

/** A claim, as far as this file cares: how much, and which transfer. */
export interface HeldClaim {
  transactionId: Types.ObjectId;
  amountMinor: number;
}

type Ledger = Pick<AccountLedger, "entries" | "expectedNowMinor">;

/** The games still running for a user, and what protects what. */
async function runningGames(userId: Types.ObjectId, today: string) {
  const games = await SavingsGame.find({ userId, leftAt: null }).select("kind year accountId").sort({ createdAt: 1 }).lean();
  return games.filter((game) => !isTileKind(game.kind) || `${game.year}-12-31` >= today);
}

export async function accountLedger(userId: Types.ObjectId, accountId: Types.ObjectId): Promise<Ledger | null> {
  const accounts = await Account.find({ userId }).select("accountType linkedAccountId openingBalanceMinor openingBalanceAt").lean();
  return (await accountLedgers(userId, accounts, [accountId.toString()])).get(accountId.toString()) ?? null;
}

/** Where each transfer stands in the passbook. One from before it starts is in the opening balance. */
const seqs = (ledger: Ledger) =>
  new Map(ledger.entries.filter((e) => e.transactionId).map((e) => [e.transactionId!, e] as const));

/**
 * Whether a transfer into savings put money back: when it arrived the
 * account held less than the games had put in by then, and it is no more
 * than the gap. `others` are the claims of the account's other games.
 */
export function putBackCheck(ledger: Ledger | null, others: HeldClaim[]) {
  const at = ledger ? seqs(ledger) : new Map();
  return (transfer: { id: string; amountMinor: number }, own: HeldClaim[]): boolean => {
    const entry = at.get(transfer.id);
    if (!entry) return false;
    const held = [...others, ...own]
      .filter((claim) => (at.get(claim.transactionId.toString())?.seq ?? -1) < entry.seq)
      .reduce((sum, claim) => sum + claim.amountMinor, 0);
    const before = entry.runningMinor - transfer.amountMinor;
    const gap = Math.min(held, held - before);
    return gap > DRIFT_TOLERANCE_MINOR && transfer.amountMinor <= gap;
  };
}

export interface ShortStand {
  /// How far the account is below what the games put in. 0 when it is not.
  putBackMinor: number;
  /// The day the account first went below, and the most it has been short
  /// since: what has gone back already is the difference.
  since: string | null;
  worstMinor: number;
}

/** How short an account is of its games' money, and since when. */
export function shortOf(ledger: Ledger, claims: HeldClaim[]): ShortStand {
  const at = seqs(ledger);
  const byTransaction = new Map<string, number>();
  let held = 0;
  for (const claim of claims) {
    const id = claim.transactionId.toString();
    if (at.has(id)) byTransaction.set(id, (byTransaction.get(id) ?? 0) + claim.amountMinor);
    else held += claim.amountMinor;
  }
  let since: string | null = null;
  let worst = 0;
  let gap = 0;
  for (const entry of ledger.entries) {
    held += byTransaction.get(entry.transactionId ?? "") ?? 0;
    // Never more than the games put in: an overdrawn account owes the rest to the bank.
    gap = Math.min(held, held - entry.runningMinor);
    if (gap <= DRIFT_TOLERANCE_MINOR) {
      since = null;
      worst = 0;
      continue;
    }
    since ??= istDayKey(entry.at);
    worst = Math.max(worst, gap);
  }
  return since ? { putBackMinor: gap, since, worstMinor: worst } : { putBackMinor: 0, since: null, worstMinor: 0 };
}

export interface SavingsPot extends ShortStand {
  accountId: string;
  accountLabel: string;
  /// What the running games have put in, all together and each.
  gamesMinor: number;
  games: { id: string; name: string; savedMinor: number }[];
  /// What the account holds. Null when it has no starting balance to count
  /// from, so there is nothing to tell a dip by.
  balanceMinor: number | null;
  /// The part of the balance that did not come from the games.
  otherMinor: number | null;
}

/** Every account the user's running games save into, with what is in it. */
export async function potsOf(userId: Types.ObjectId, now = new Date()): Promise<SavingsPot[]> {
  const games = await runningGames(userId, istDayKey(now));
  if (games.length === 0) return [];
  const [claims, accounts] = await Promise.all([
    SavingsGameClaim.find({ userId, gameId: { $in: games.map((game) => game._id) } }).select("gameId transactionId amountMinor").lean(),
    Account.find({ userId }).select("nickname bankName last4 accountType linkedAccountId openingBalanceMinor openingBalanceAt").lean(),
  ]);
  const ids = [...new Set(games.map((game) => game.accountId.toString()))];
  const ledgers = await accountLedgers(userId, accounts, ids);

  return ids.flatMap((id) => {
    const account = accounts.find((a) => a._id.toString() === id);
    if (!account) return [];
    const into = games.filter((game) => game.accountId.toString() === id);
    const held = claims.filter((claim) => into.some((game) => game._id.equals(claim.gameId)));
    const gamesMinor = held.reduce((sum, claim) => sum + claim.amountMinor, 0);
    const ledger = ledgers.get(id) ?? null;
    return [
      {
        accountId: id,
        accountLabel: accountLabel(account),
        gamesMinor,
        games: into.map((game) => ({
          id: game._id.toString(),
          name: GAME_KINDS[game.kind].name,
          savedMinor: held.filter((claim) => claim.gameId.equals(game._id)).reduce((sum, claim) => sum + claim.amountMinor, 0),
        })),
        balanceMinor: ledger?.expectedNowMinor ?? null,
        otherMinor: ledger ? Math.max(0, ledger.expectedNowMinor - gamesMinor) : null,
        ...(ledger ? shortOf(ledger, held) : { putBackMinor: 0, since: null, worstMinor: 0 }),
      },
    ];
  });
}

/** The claims of a user's other running games on one account. */
export async function claimsElsewhere(userId: Types.ObjectId, gameId: Types.ObjectId, accountId: Types.ObjectId, today: string): Promise<HeldClaim[]> {
  const others = (await runningGames(userId, today)).filter((game) => !game._id.equals(gameId) && game.accountId.equals(accountId));
  if (others.length === 0) return [];
  return SavingsGameClaim.find({ userId, gameId: { $in: others.map((game) => game._id) } }).select("transactionId amountMinor").lean();
}

// ---------------------------------------------------------------------------
// Saying so
// ---------------------------------------------------------------------------

const rupees = (minor: number) => `₹${Math.ceil(minor / 100).toLocaleString("en-IN")}`;
const NOTICE_FROM_HOUR = 8;
const NOTICE_UNTIL_HOUR = 22;

export function putBackNotice(pot: Pick<SavingsPot, "accountLabel" | "putBackMinor" | "gamesMinor">, voice: SpokenVoice): { title: string; body: string } {
  const amount = rupees(pot.putBackMinor);
  switch (voice) {
    case "cheeky":
      return { title: `Your savings want ${amount} back`, body: `${pot.accountLabel} is short of what your games saved. Put it back before it becomes a habit.` };
    case "hinglish":
      return { title: `Savings mein ${amount} wapas daalo`, body: `${pot.accountLabel} mein games ke paise kam pad gaye. Jitna jaldi, utna achha.` };
    default:
      return { title: `Put ${amount} back into savings`, body: `${pot.accountLabel} holds less than the ${rupees(pot.gamesMinor)} your games saved. Transfer it back as soon as you can.` };
  }
}

/**
 * Tells everyone whose savings are short: soon after it happens (this is
 * asked every half hour), again if the gap grows, and once a day until it
 * is put back. Never at night.
 */
export async function runPutBackNotices(now = new Date()): Promise<number> {
  const hour = new Date(now.getTime() + IST_OFFSET_MS).getUTCHours();
  if (hour < NOTICE_FROM_HOUR || hour >= NOTICE_UNTIL_HOUR) return 0;
  const today = istDayKey(now);
  const userIds: Types.ObjectId[] = await SavingsGame.distinct("userId", { leftAt: null });
  let sent = 0;
  for (const userId of userIds) {
    try {
      const pot = (await potsOf(userId, now)).sort((a, b) => b.putBackMinor - a.putBackMinor)[0];
      const user = await User.findById(userId).select("putBackSaid").lean();
      const said = user?.putBackSaid ?? null;
      if (!pot || pot.putBackMinor === 0) {
        if (said) await User.updateOne({ _id: userId }, { $set: { putBackSaid: null } });
        continue;
      }
      if (said && said.day === today && pot.putBackMinor <= said.minor + DRIFT_TOLERANCE_MINOR) continue;
      // Marked first, so a slow send is not said twice.
      await User.updateOne({ _id: userId }, { $set: { putBackSaid: { day: today, minor: pot.putBackMinor } } });
      const result = await sendNotification(userId, { ...putBackNotice(pot, await voiceFor(userId, now, 5)), data: { type: "SAVINGS_PUT_BACK" } });
      if (result.sent) sent += 1;
    } catch (error) {
      console.error("Put-back notice failed:", (error as Error).message);
    }
  }
  return sent;
}
