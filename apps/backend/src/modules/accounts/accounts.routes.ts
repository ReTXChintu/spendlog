import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { currentUserId, requireAuth } from "../../middleware/auth";
import { validObjectIdParam } from "../../middleware/validate";
import { Account, CardVault, Transaction } from "../../models";
import { cardStatuses } from "../cards/cards.status";
import { userMonth, userMonths } from "../budget/budget.months";
import { cycleFor } from "../cards/cards.cycle";
import { cycleDaysFor } from "../cards/cards.learn";
import { istDayKey } from "../../time";
import { upcomingBills } from "../statements/statements.bills";
import { expectedBalances, tracksBalance } from "./accounts.balance";
import { freshStartRouter } from "./accounts.freshStart";
import { settleMissingCredits, suggestsNoCreditAlerts, textCountsFor } from "./accounts.missingCredits";
import { missingCreditsRouter } from "./accounts.missingCredits.routes";
import { passbookRouter } from "./accounts.passbook.routes";
import { markPocketMoney, pocketStatuses, pocketToKeep } from "./accounts.pocket";
import { ACCOUNT_TYPES } from "../../types";

export const accountsRouter = Router();
accountsRouter.use(requireAuth);
// The passbook, the reconciler and the drift alerts, money that came in
// without a message, and starting the balances fresh. Mounted first so
// /accounts/alerts, /accounts/missing-credits and /accounts/start-fresh
// are never read as an account id by the routes below.
accountsRouter.use(passbookRouter);
accountsRouter.use(missingCreditsRouter);
accountsRouter.use(freshStartRouter);

// GET /accounts — the bank accounts and cards, whether detected from
// messages or added by hand.
accountsRouter.get("/", async (req, res) => {
  const accounts = await Account.find({ userId: currentUserId(req) }).sort({
    isActive: -1,
    bankName: 1,
    last4: 1,
  });
  res.json(accounts);
});

/**
 * GET /accounts/overview — every account with everything its own panel
 * shows, in one request.
 *
 * The accounts screen draws a card per account: what it is, where it
 * stands this cycle, when its statement and its bill fall, whether a
 * statement password and card details are stored. Left to the client that
 * is four requests per account and a waterfall; the figures already exist
 * together on the server, because the dashboard needs the same ones.
 */
accountsRouter.get("/overview", async (req, res) => {
  const userId = currentUserId(req);

  const now = new Date();

  // Missing credits the rows now explain are closed before the balances
  // count the open ones in.
  await settleMissingCredits(userId);
  const [accounts, statuses, vaults, bills, monthSpend] = await Promise.all([
    Account.find({ userId }).sort({ isActive: -1, accountType: 1, bankName: 1, last4: 1 }),
    cardStatuses(userId, now),
    CardVault.find({ userId }).select("accountId last4"),
    upcomingBills(userId),
    spentThisMonth(userId, now),
  ]);
  const [balances, pockets, texted] = await Promise.all([
    expectedBalances(userId, accounts),
    pocketStatuses(userId, accounts, now),
    textCountsFor(userId, accounts, now),
  ]);

  const statusFor = new Map(statuses.map((status) => [status.accountId, status]));
  const nameFor = new Map(
    accounts.map((account) => [account._id.toString(), account.nickname || account.bankName])
  );

  const cardsOn = new Map<string, typeof accounts>();
  for (const account of accounts) {
    if (account.accountType !== "DEBIT" || !account.linkedAccountId) continue;
    const key = account.linkedAccountId.toString();
    cardsOn.set(key, [...(cardsOn.get(key) ?? []), account]);
  }
  const vaultFor = new Map(vaults.map((vault) => [vault.accountId.toString(), vault]));
  const billFor = new Map(bills.map((bill) => [bill.accountId, bill]));

  res.json(
    accounts.map((account) => {
      const id = account._id.toString();
      const status = statusFor.get(id) ?? null;

      return {
        ...account.toJSON(),
        /// A credit card's own billing cycle and where it stands against its
        /// credit limit. Everything here is about a period that ends in a
        /// bill, and it is the card's own period - never the salary month.
        cycle: status
          ? {
              cycleKnown: status.cycleKnown,
              statementOn: status.statementOn,
              dueOn: status.dueOn,
              floatDays: status.floatDays,
              unbilledMinor: status.unbilledMinor,
              billedUnpaidMinor: status.billedUnpaidMinor,
              outstandingMinor: status.outstandingMinor,
              outstandingIsEstimate: status.outstandingIsEstimate,
              creditLimitMinor: status.creditLimitMinor,
              usedMinor: status.groupUsedMinor ?? status.usedMinor,
              availableMinor: status.availableMinor,
              availableSource: status.availableSource,
              availableAsOf: status.availableAsOf,
              availableLimitAnchorMinor: status.availableLimitAnchorMinor,
              chargedSinceAnchorMinor: status.chargedSinceAnchorMinor,
              paidSinceAnchorMinor: status.paidSinceAnchorMinor,
              state: status.state,
            }
          : null,
        /// What this account has spent this month, salary day to salary
        /// day - the user's month, which is what a bank account is read by.
        month: {
          spentMinor: monthSpend.get(id) ?? 0,
        },
        /// The last bill read off a statement, which is the only figure
        /// here that comes from the bank rather than from adding up
        /// messages.
        bill: billFor.get(id)
          ? {
              totalDueMinor: billFor.get(id)!.totalDueMinor,
              dueOn: billFor.get(id)!.dueDate,
              daysUntilDue: billFor.get(id)!.daysUntilDue,
              isPaid: billFor.get(id)!.isPaid,
            }
          : null,
        hasCardDetails: vaultFor.has(id),
        /// Whether this account can have a starting balance at all, and
        /// what it should hold now if it has one.
        tracksBalance: tracksBalance(account),
        balance: balances.get(id) ?? null,
        /// For a bank account: how many debits and credits it was texted
        /// about lately, and whether that looks like a bank that never
        /// texts money in. Only ever a suggestion - noCreditAlerts is the
        /// user's to set.
        textMessages: account.accountType === "BANK" ? (texted.get(id) ?? { debits: 0, credits: 0, days: 90 }) : null,
        suggestNoCreditAlerts: suggestsNoCreditAlerts(account, texted.get(id)),
        /// Spent and left this month, for a pocket-money account.
        pocket: pockets.get(id) ?? null,
        /// What a debit card draws on, named rather than referenced - the
        /// panel says "draws on HDFC Savings", and an id would mean the
        /// client holding the whole list to turn it into that.
        linkedAccount: account.linkedAccountId
          ? (nameFor.get(account.linkedAccountId.toString()) ?? null)
          : null,
        /// For a bank account, the debit cards that reach it. Its spending
        /// includes theirs.
        debitCards: (cardsOn.get(id) ?? []).map((card) => ({
          id: card._id.toString(),
          name: card.nickname || card.bankName,
          last4: card.last4 ?? null,
          network: card.cardNetwork ?? null,
        })),
      };
    })
  );
});

/**
 * What each account has spent this month - the user's month, salary day
 * to salary day where there is one.
 *
 * One aggregation rather than one per account: this runs on every load of
 * the accounts screen, and a query per account is a query per account.
 *
 * Counted on countedAmountMinor, like every other total in the app, so a
 * rent payment split three ways counts the third that was actually yours.
 */
async function spentThisMonth(userId: Types.ObjectId, now: Date): Promise<Map<string, number>> {
  const rows = await Transaction.aggregate<{ _id: Types.ObjectId | null; total: number }>([
    {
      $match: {
        userId,
        type: "DEBIT",
        occurredAt: { $gte: (await userMonth(userId, undefined, now)).start, $lte: now },
      },
    },
    { $group: { _id: "$accountId", total: { $sum: "$countedAmountMinor" } } },
  ]);

  return new Map(rows.filter((row) => row._id).map((row) => [row._id!.toString(), row.total]));
}

const accountFields = {
  bankName: z.string().min(1).max(80),
  last4: z.string().regex(/^\d{2,6}$/).nullable().optional(),
  accountType: z.enum(ACCOUNT_TYPES),
  nickname: z.string().max(60).nullable().optional(),
  issuer: z.string().max(80).nullable().optional(),
  cardNetwork: z.string().max(40).nullable().optional(),
  cardProduct: z.string().trim().max(80).nullable().optional(),
  linkedAccountId: z
    .string()
    .regex(/^[0-9a-fA-F]{24}$/)
    .nullable()
    .optional(),
  sharesLimitWith: z
    .string()
    .regex(/^[0-9a-fA-F]{24}$/)
    .nullable()
    .optional(),
  creditLimitMinor: z.number().int().nonnegative().nullable().optional(),
  /// A credit card's limit left, as the bank's app shows it. Null clears
  /// it. Without a moment given, it is as of now.
  availableLimitMinor: z.number().int().nonnegative().max(1_000_000_000_00).nullable().optional(),
  availableLimitAt: z.coerce.date().nullable().optional(),
  statementDay: z.number().int().min(1).max(31).nullable().optional(),
  dueDay: z.number().int().min(1).max(31).nullable().optional(),
  isActive: z.boolean().optional(),
  color: z.string().max(20).nullable().optional(),
  /// Null clears it. Without a moment given, the balance is as of now.
  openingBalanceMinor: z.number().int().min(-1_000_000_000_00).max(1_000_000_000_00).nullable().optional(),
  openingBalanceAt: z.coerce.date().nullable().optional(),
  /// The emergency fund: kept out of the money on hand. One at a time.
  isSavings: z.boolean().optional(),
  /// This bank texts money out and never money in.
  noCreditAlerts: z.boolean().optional(),
  /// Pocket money for someone who spends from this account. null stops it.
  pocketMoney: z
    .object({
      holder: z.string().trim().min(1).max(40),
      limitMinor: z.number().int().min(0).max(1_000_000_00),
      renewDay: z.number().int().min(1).max(31),
    })
    .nullable()
    .optional(),
};

const createAccountSchema = z.object(accountFields);

/**
 * A starting balance always has a moment it was true at. Typed in off the
 * bank's app with no date, that moment is now; cleared, the moment goes
 * with it.
 */
function withBalanceMoment<T extends { openingBalanceMinor?: number | null; openingBalanceAt?: Date | null }>(
  data: T
): T {
  if (data.openingBalanceMinor === null) return { ...data, openingBalanceAt: null };
  if (data.openingBalanceMinor !== undefined && !data.openingBalanceAt) {
    return { ...data, openingBalanceAt: new Date() };
  }
  return data;
}

/**
 * The same for a card's limit left: as of now when no moment is given,
 * and the moment cleared with the figure.
 */
function withLimitMoment<T extends { availableLimitMinor?: number | null; availableLimitAt?: Date | null }>(
  data: T
): T {
  if (data.availableLimitMinor === null) return { ...data, availableLimitAt: null };
  if (data.availableLimitMinor !== undefined && !data.availableLimitAt) {
    return { ...data, availableLimitAt: new Date() };
  }
  return data;
}

/**
 * Splits a card's limit left off the rest of an edit, when the card draws
 * on another card's limit: the bank's figure is the pot's, so it is kept
 * on the holder, where every card in the group reads it. Returns what to
 * set on the account itself and what, if anything, on the holder.
 */
function limitAnchorFor<T extends { availableLimitMinor?: number | null; availableLimitAt?: Date | null }>(
  data: T,
  holderId: Types.ObjectId | null
): { own: T; holder: { availableLimitMinor: number | null; availableLimitAt: Date | null } | null } {
  const timed = withLimitMoment(data);
  if (!holderId || timed.availableLimitMinor === undefined) return { own: timed, holder: null };
  const { availableLimitMinor, availableLimitAt, ...rest } = timed;
  return {
    own: rest as T,
    holder: { availableLimitMinor: availableLimitMinor ?? null, availableLimitAt: availableLimitAt ?? null },
  };
}

const LIMIT_ON_CARDS_ONLY = "Only a credit card has a limit left to set.";

// POST /accounts — for an account no message has revealed yet, typically
// cash or a bank that never texts.
accountsRouter.post("/", async (req, res) => {
  const parsed = createAccountSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const userId = currentUserId(req);
  const { bankName, last4 = null, accountType } = parsed.data;

  // One cash account is enough; a second would only split the same pocket
  // in two.
  if (accountType === "CASH") {
    const existing = await Account.findOne({ userId, accountType: "CASH" });
    if (existing) {
      return res.status(409).json({ error: "You already have a cash account", accountId: existing.id });
    }
  }

  // The same real account added twice would break self-transfer detection,
  // which relies on one row per account.
  const clash = await Account.findOne({
    userId,
    $or: [{ bankName, last4, accountType }, { aliases: { $elemMatch: { bankName, last4, accountType } } }],
  });
  if (clash) {
    return res.status(409).json({ error: "That account already exists", accountId: clash.id });
  }

  const link = await resolveLink(userId, parsed.data);
  if (typeof link === "string") return res.status(400).json({ error: link });

  const shares = await resolveSharedLimit(userId, null, parsed.data);
  if (typeof shares === "string") return res.status(400).json({ error: shares });

  if (parsed.data.availableLimitMinor != null && accountType !== "CARD") {
    return res.status(400).json({ error: LIMIT_ON_CARDS_ONLY });
  }
  const limit = limitAnchorFor(withBalanceMoment(parsed.data), shares);

  const created = await Account.create({
    userId,
    ...limit.own,
    pocketMoney: parsed.data.pocketMoney ? pocketToKeep(parsed.data.pocketMoney, null) : null,
    last4,
    linkedAccountId: link,
    sharesLimitWith: shares,
  });
  if (limit.holder) await Account.updateOne({ _id: shares, userId }, { $set: limit.holder });
  res.status(201).json(created);
});

/**
 * The card whose limit this card draws on, checked before it is stored.
 *
 * Only a credit card shares a limit, and only with another credit card of
 * this user's. Chains are flattened rather than followed: if the card
 * named already shares its limit with a third, this one is pointed at the
 * third directly, so every member of a group names the same holder and
 * nothing has to walk a list at read time. A card cannot share with
 * itself, and a card that others share with cannot itself be pointed
 * elsewhere - that would strand them.
 *
 * Returns the id to store, null for no sharing, or a sentence saying why not.
 */
async function resolveSharedLimit(
  userId: Types.ObjectId,
  selfId: Types.ObjectId | null,
  fields: { accountType?: string; sharesLimitWith?: string | null }
): Promise<Types.ObjectId | null | string> {
  if (fields.sharesLimitWith === undefined) return null;
  if (fields.sharesLimitWith === null) return null;

  if (fields.accountType !== undefined && fields.accountType !== "CARD") {
    return "Only a credit card shares a limit.";
  }
  if (selfId && selfId.toString() === fields.sharesLimitWith) {
    return "A card cannot share a limit with itself.";
  }

  const holder = await Account.findOne({ _id: fields.sharesLimitWith, userId, accountType: "CARD" });
  if (!holder) return "That is not one of your credit cards.";

  if (selfId) {
    const dependants = await Account.countDocuments({ userId, sharesLimitWith: selfId });
    if (dependants > 0) {
      return "Other cards share this card's limit. Point them elsewhere first.";
    }
  }

  return holder.sharesLimitWith ?? holder._id;
}

/**
 * The bank account a debit card draws on, checked before it is stored.
 *
 * Only a debit card has one, and it must point at a bank account of this
 * user's. A link to a credit card or to somebody else's account would make
 * the reconciler treat two unrelated pots as one, and it would do it
 * quietly.
 *
 * Returns the id to store, null for no link, or a sentence saying why not.
 */
async function resolveLink(
  userId: Types.ObjectId,
  fields: { accountType?: string; linkedAccountId?: string | null }
): Promise<Types.ObjectId | null | string> {
  if (fields.linkedAccountId === undefined) return null;
  if (fields.linkedAccountId === null) return null;

  if (fields.accountType !== undefined && fields.accountType !== "DEBIT") {
    return "Only a debit card draws on a bank account.";
  }

  const bank = await Account.findOne({
    _id: fields.linkedAccountId,
    userId,
    accountType: "BANK",
  });
  if (!bank) return "That is not one of your bank accounts.";

  return bank._id;
}

// Identity is editable, but changing it moves what incoming messages match.
const updateAccountSchema = z.object(accountFields).partial();

accountsRouter.patch("/:id", validObjectIdParam("id"), async (req, res) => {
  const parsed = updateAccountSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const userId = currentUserId(req);
  const account = await Account.findOne({ _id: req.params.id, userId });
  if (!account) return res.status(404).json({ error: "Not found" });

  // Checked against what the account will be, not what it is: a card can
  // be made a debit card and linked in the same edit.
  const link = await resolveLink(userId, {
    accountType: parsed.data.accountType ?? account.accountType,
    linkedAccountId: parsed.data.linkedAccountId,
  });
  if (typeof link === "string") return res.status(400).json({ error: link });

  const shares = await resolveSharedLimit(userId, account._id, {
    accountType: parsed.data.accountType ?? account.accountType,
    sharesLimitWith: parsed.data.sharesLimitWith,
  });
  if (typeof shares === "string") return res.status(400).json({ error: shares });

  // Clearing is harmless on anything; a figure only means something on a
  // credit card, as it will be after this edit.
  if (parsed.data.availableLimitMinor != null && (parsed.data.accountType ?? account.accountType) !== "CARD") {
    return res.status(400).json({ error: LIMIT_ON_CARDS_ONLY });
  }
  const holderId = parsed.data.sharesLimitWith === undefined ? (account.sharesLimitWith ?? null) : shares;
  const limit = limitAnchorFor(withBalanceMoment(parsed.data), holderId);

  const updated = await Account.findOneAndUpdate(
    { _id: req.params.id, userId },
    {
      $set: {
        ...limit.own,
        ...(parsed.data.pocketMoney ? { pocketMoney: pocketToKeep(parsed.data.pocketMoney, account.pocketMoney) } : {}),
        ...(parsed.data.linkedAccountId === undefined ? {} : { linkedAccountId: link }),
        ...(parsed.data.sharesLimitWith === undefined ? {} : { sharesLimitWith: shares }),
      },
    },
    { new: true, runValidators: true }
  );
  if (!updated) return res.status(404).json({ error: "Not found" });
  if (limit.holder) await Account.updateOne({ _id: holderId, userId }, { $set: limit.holder });

  // What is already on it is the holder's too, from when it started.
  if (parsed.data.pocketMoney || parsed.data.linkedAccountId) await markPocketMoney(userId);

  // One emergency fund: marking this one unmarks whichever was before.
  if (parsed.data.isSavings) {
    await Account.updateMany({ userId, _id: { $ne: updated._id }, isSavings: true }, { $set: { isSavings: false } });
  }

  res.json(updated);
});

// DELETE /accounts/:id — refused while transactions still point at it, so
// history is never silently detached. ?unassign=true clears them instead.
accountsRouter.delete("/:id", validObjectIdParam("id"), async (req, res) => {
  const userId = currentUserId(req);
  const account = await Account.findOne({ _id: req.params.id, userId });
  if (!account) return res.status(404).json({ error: "Not found" });

  // Cash is a fixture, not something the user added — every account needs
  // somewhere to put a payment that came out of a pocket. Closing it hides
  // it from the pickers without losing what was already filed under it.
  if (account.accountType === "CASH") {
    return res.status(400).json({
      error: "Cash can't be deleted. Mark it closed instead if you never use it.",
    });
  }

  const inUse = await Transaction.countDocuments({ userId, accountId: account._id });
  if (inUse > 0 && req.query.unassign !== "true") {
    return res.status(409).json({
      error: `${inUse} ${inUse === 1 ? "transaction uses" : "transactions use"} this account`,
      transactionCount: inUse,
      hint: "Merge it into another account, or delete with ?unassign=true to clear it from them",
    });
  }

  if (inUse > 0) {
    await Transaction.updateMany({ userId, accountId: account._id }, { $set: { accountId: null } });
  }
  await account.deleteOne();

  res.status(204).end();
});

const mergeAccountSchema = z.object({
  // The account being absorbed. Its transactions and identity move across.
  fromId: z.string().regex(/^[0-9a-fA-F]{24}$/),
});

// POST /accounts/:id/merge — the same real account detected twice, because
// one bank writes "HDFC" in an SMS and "HDFC Bank" in an email.
accountsRouter.post("/:id/merge", validObjectIdParam("id"), async (req, res) => {
  const parsed = mergeAccountSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  if (parsed.data.fromId === req.params.id) {
    return res.status(400).json({ error: "An account cannot be merged into itself" });
  }

  const userId = currentUserId(req);
  const [target, source] = await Promise.all([
    Account.findOne({ _id: req.params.id, userId }),
    Account.findOne({ _id: parsed.data.fromId, userId }),
  ]);
  if (!target || !source) return res.status(404).json({ error: "Not found" });

  await Transaction.updateMany(
    { userId, accountId: source._id },
    { $set: { accountId: target._id } }
  );
  if (target.pocketMoney) await markPocketMoney(userId);

  // The absorbed account's identity — and anything it had already absorbed
  // — becomes an alias, so the next message that spells it that way lands
  // on the survivor instead of recreating the row just deleted.
  const incoming = [
    { bankName: source.bankName, last4: source.last4 ?? null, accountType: source.accountType },
    ...source.aliases,
  ];
  for (const alias of incoming) {
    const known = target.aliases.some(
      (a) =>
        a.bankName === alias.bankName &&
        (a.last4 ?? null) === (alias.last4 ?? null) &&
        a.accountType === alias.accountType
    );
    const isTargetItself =
      target.bankName === alias.bankName &&
      (target.last4 ?? null) === (alias.last4 ?? null) &&
      target.accountType === alias.accountType;

    if (!known && !isTargetItself) target.aliases.push(alias);
  }

  await source.deleteOne();
  await target.save();

  res.json(target);
});

/**
 * GET /accounts/:id/cycles — this account's billing cycles, newest first,
 * for looking at everything spent on it bill by bill.
 *
 * A credit card runs statement day to the day before the next - the same
 * cycle its bill covers - on its own statement day, stored or read off its
 * newest statement. A card with neither has no cycles to offer (cycleKnown
 * false), not the salary month in their place: its bill is not drawn on
 * payday, and a period that looks like a cycle but is not one is worse
 * than being told the billing date is missing. Anything that is not a
 * card (a bank account, a debit card) runs by the user's own months,
 * salary day to salary day.
 *
 * A card's cycle comes to what the bank charged it, net of credits back -
 * the same figure as its face's "spent since statement". Anything else's
 * comes to what was counted.
 */
accountsRouter.get("/:id/cycles", validObjectIdParam("id"), async (req, res) => {
  const userId = currentUserId(req);
  const account = await Account.findOne({ _id: req.params.id, userId });
  if (!account) return res.status(404).json({ error: "Not found" });

  const count = Math.min(Math.max(Number.parseInt(String(req.query.count ?? "12"), 10) || 12, 1), 36);
  const now = new Date();
  const ranges: { from: string; to: string; start: Date; end: Date }[] = [];

  const isCard = account.accountType === "CARD";
  const own = isCard
    ? (await cycleDaysFor(userId, [account])).get(account.id)!
    : { statementDay: account.statementDay ?? null, dueDay: account.dueDay ?? null, inferred: false };

  if (own.statementDay) {
    let at = now;
    for (let i = 0; i < count; i += 1) {
      const cycle = cycleFor(own, at)!;
      ranges.push({
        from: istDayKey(cycle.start),
        to: istDayKey(cycle.endsOn),
        start: cycle.start,
        end: cycle.statementOn,
      });
      at = new Date(cycle.start.getTime() - 1);
    }
  } else if (isCard) {
    return res.json({ byStatement: false, cycleKnown: false, cycles: [] });
  } else {
    const { recent } = await userMonths(userId, now, count);
    ranges.push(...recent.map((month) => ({ from: month.from, to: month.to, start: month.start, end: month.end })));
  }

  // What each cycle came to on this account, in one query.
  const rows = await Transaction.aggregate<{ _id: number; spentMinor: number; count: number }>([
    {
      $match: {
        userId,
        accountId: account._id,
        occurredAt: { $gte: ranges[ranges.length - 1].start, $lt: ranges[0].end },
        ...(isCard
          ? {
              cardPaymentFor: null,
              emiRole: { $ne: "PARENT" },
              $or: [{ type: "DEBIT" }, { type: "CREDIT", isTransfer: { $ne: true } }],
            }
          : { type: "DEBIT" }),
      },
    },
    {
      $group: {
        _id: {
          $switch: {
            branches: ranges.map((range, index) => ({
              case: { $and: [{ $gte: ["$occurredAt", range.start] }, { $lt: ["$occurredAt", range.end] }] },
              then: index,
            })),
            default: -1,
          },
        },
        spentMinor: isCard
          ? { $sum: { $cond: [{ $eq: ["$type", "DEBIT"] }, "$amountMinor", { $multiply: ["$amountMinor", -1] }] } }
          : { $sum: "$countedAmountMinor" },
        count: { $sum: { $cond: [{ $eq: ["$type", "DEBIT"] }, 1, 0] } },
      },
    },
  ]);

  res.json({
    byStatement: Boolean(own.statementDay),
    cycleKnown: true,
    cycles: ranges.map((range, index) => {
      const row = rows.find((candidate) => candidate._id === index);
      return {
        from: range.from,
        to: range.to,
        current: index === 0,
        spentMinor: Math.max(0, row?.spentMinor ?? 0),
        count: row?.count ?? 0,
      };
    }),
  });
});
