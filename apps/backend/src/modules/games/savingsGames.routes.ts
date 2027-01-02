import { Request, Response, Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { currentUserId, requireAuth } from "../../middleware/auth";
import { validObjectIdParam } from "../../middleware/validate";
import { Account, DETOX_TARGETS, GameDetox, SAVINGS_GAME_KINDS, SavingsGame, SavingsGameClaim, SavingsGameKind, SavingsGameSettings, User } from "../../models";
import { istDayKey, istToday } from "../../time";
import { userMonths } from "../budget/budget.months";
import { monthlyBudgetFor } from "../budget/budget.monthly";
import { offerFor } from "./savingsGames.amount";
import { categoryOf, detoxBaselineMonths, salaryCredits } from "./savingsGames.ledger";
import { potsOf } from "./savingsGames.pot";
import { GAME_KINDS, isTileKind } from "./savingsGames.rules";
import {
  DETOX_DAYS,
  MAX_RUNNING_DETOXES,
  NO_SPEND_DEFAULT_TARGET,
  RAISE_DEFAULT_SHARE,
  RAISE_MIN_MINOR,
  RAISE_MIN_PERCENT,
  ROUND_UP_STEPS,
  addDays,
  detectRaise,
  detoxBaseline,
  raiseShare,
} from "./savingsGames.spend.rules";
import {
  GameChange,
  GameError,
  addAmountPlan,
  addPlan,
  claimAmount,
  claimTiles,
  gamesOf,
  ignore,
  savingsAccountsOf,
  unclaim,
  withGame,
} from "./savingsGames.service";

/**
 * Savings games: the tile games (365 Challenge, 52-week ladder) and the
 * games that ask for amounts (no-spend days, round-up jar, leftover sweep,
 * merchant detox, raise matching). Every read brings the game up to date
 * with the ledger first (see savingsGames.service.ts), so what it says
 * paid is what the transfers into savings say.
 *
 * Every game is opt-in: nothing here runs for a game the user has not
 * started, and a game they left only shows its history.
 */
export const savingsGamesRouter = Router();
savingsGamesRouter.use(requireAuth);

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;
const tiles = z.array(z.number().int().min(1).max(366)).min(1).max(366);
const roundTo = z.union([z.literal(ROUND_UP_STEPS[0]), z.literal(ROUND_UP_STEPS[1]), z.literal(ROUND_UP_STEPS[2])]);
const money = z.number().int().positive().max(1_00_00_000_00);

/** Runs a change to one game and answers with the game, or with what went wrong. */
async function answer(req: Request, res: Response, change?: GameChange, status = 200, gameId: string = req.params.id) {
  try {
    res.status(status).json(await withGame(currentUserId(req), gameId, change));
  } catch (error) {
    if (error instanceof GameError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
}

/** The years a tile game can be started for: this one, and next (from December, say). */
function startableYears() {
  const year = Number(istToday().slice(0, 4));
  return [year, year + 1];
}

// GET /savings-games — the games there are, the user's own, and what starting one needs.
savingsGamesRouter.get("/", async (req, res) => {
  const userId = currentUserId(req);
  const now = new Date();
  const [games, savingsAccounts, user] = await Promise.all([
    gamesOf(userId, now),
    savingsAccountsOf(userId),
    User.findById(userId).select("salaryDay").lean(),
  ]);
  res.json({
    kinds: SAVINGS_GAME_KINDS.map((kind) => ({
      kind,
      name: GAME_KINDS[kind].name,
      blurb: GAME_KINDS[kind].blurb,
      /// A board of tiles, one game a calendar year; otherwise one game, running until left.
      isTile: isTileKind(kind),
    })),
    games,
    /// Each account the running games save into: what they put in, what it
    /// holds, and what has to go back. Read after the games, whose
    /// transfers they have just counted.
    pots: await potsOf(userId, now),
    savingsAccounts,
    salaryDay: user?.salaryDay ?? null,
    years: startableYears(),
  });
});

// GET /savings-games/raise-check — whether the latest salary credit is a raise, for starting Raise matching.
savingsGamesRouter.get("/raise-check", async (req, res) => {
  const check = detectRaise(await salaryCredits(currentUserId(req)));
  res.json({
    ...check,
    minPercent: RAISE_MIN_PERCENT,
    minMinor: RAISE_MIN_MINOR,
    defaultSharePercent: RAISE_DEFAULT_SHARE,
    shareMinor: check.detected && check.oldMinor && check.newMinor ? raiseShare(check.oldMinor, check.newMinor, RAISE_DEFAULT_SHARE) : null,
  });
});

const detoxSchema = z
  .object({
    target: z.enum(DETOX_TARGETS),
    merchant: z.string().trim().min(1).max(120).optional(),
    categoryId: z.string().regex(OBJECT_ID).optional(),
    capMinor: z.number().int().min(0).max(1_00_00_000_00).default(0),
  })
  .refine((detox) => (detox.target === "MERCHANT" ? Boolean(detox.merchant) : Boolean(detox.categoryId)), {
    message: "Pick a merchant or a category.",
  });
type DetoxInput = z.infer<typeof detoxSchema>;

/** What a detox is about, checked: the merchant as given, or one of the user's categories. */
async function detoxTarget(userId: Types.ObjectId, input: Pick<DetoxInput, "target" | "merchant" | "categoryId">) {
  if (input.target === "MERCHANT") return { target: input.target, merchant: input.merchant!, categoryId: null, label: input.merchant! };
  const categoryId = new Types.ObjectId(input.categoryId);
  const category = await categoryOf(userId, categoryId);
  if (!category) throw new GameError(400, "Unknown category");
  if (category.direction === "IN") throw new GameError(400, `${category.name} is for money coming in, so there is nothing to cut.`);
  return { target: input.target, merchant: null, categoryId, label: category.name };
}

/** A new detox from today, with its baseline worked out now. */
async function newDetox(userId: Types.ObjectId, input: DetoxInput, now: Date): Promise<GameDetox> {
  const target = await detoxTarget(userId, input);
  const months = await detoxBaselineMonths(userId, target, now);
  const today = istDayKey(now);
  return {
    _id: new Types.ObjectId(),
    ...target,
    capMinor: input.capMinor,
    startOn: today,
    endOn: addDays(today, DETOX_DAYS - 1),
    baselineMinor: detoxBaseline(months.map((month) => month.spentMinor)),
    stoppedAt: null,
    createdAt: now,
  };
}

// GET /savings-games/detox-baseline?merchant=Swiggy (or categoryId=...) — what it usually costs a month.
savingsGamesRouter.get("/detox-baseline", async (req, res) => {
  const parsed = z
    .object({ merchant: z.string().trim().min(1).max(120).optional(), categoryId: z.string().regex(OBJECT_ID).optional() })
    .refine((q) => Boolean(q.merchant) !== Boolean(q.categoryId), { message: "Give a merchant or a category." })
    .safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const userId = currentUserId(req);
  try {
    const target = await detoxTarget(userId, { target: parsed.data.merchant ? "MERCHANT" : "CATEGORY", ...parsed.data });
    const months = await detoxBaselineMonths(userId, target, new Date());
    res.json({ label: target.label, months, baselineMinor: detoxBaseline(months.map((month) => month.spentMinor)) });
  } catch (error) {
    if (error instanceof GameError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

const createSchema = z.object({
  kind: z.enum(SAVINGS_GAME_KINDS).default("DAY_365"),
  // A tile game's year and multiplier.
  year: z.number().int().optional(),
  multiplier: z.number().int().min(1).max(100).optional(),
  // Needed only when there is more than one savings account.
  accountId: z.string().regex(OBJECT_ID).optional(),
  // No-spend days.
  monthlyTarget: z.number().int().min(1).max(31).optional(),
  suggestMove: z.boolean().optional(),
  // Round-up jar.
  roundToMinor: roundTo.optional(),
  // Raise matching: figures typed in; left out, they are found in the salary credits.
  sharePercent: z.number().int().min(1).max(100).optional(),
  oldSalaryMinor: money.optional(),
  newSalaryMinor: money.optional(),
  // Merchant detox: the first one, optional.
  detox: detoxSchema.optional(),
});
type CreateInput = z.infer<typeof createSchema>;

/** The savings account a game goes into: the one asked for, or the only one. */
async function savingsAccountFor(userId: Types.ObjectId, accountId: string | undefined): Promise<Types.ObjectId> {
  if (accountId) {
    const account = await Account.findOne({ _id: accountId, userId, isSavings: true }).select("_id").lean();
    if (!account) throw new GameError(400, "That isn't one of your savings accounts.");
    return account._id;
  }
  const accounts = await savingsAccountsOf(userId);
  if (accounts.length === 0) throw new GameError(400, "Mark one of your accounts as savings first.");
  if (accounts.length > 1) throw new GameError(400, "Pick which savings account the money goes into.");
  return new Types.ObjectId(accounts[0].id);
}

/** The user's month running now (salary to salary, or the calendar month). */
async function currentMonthKey(userId: Types.ObjectId, now: Date) {
  return (await userMonths(userId, now, 1)).recent[0].key;
}

/** What an amount game starts with, by kind; checked. */
async function settingsFor(userId: Types.ObjectId, kind: SavingsGameKind, input: CreateInput, now: Date): Promise<{ settings: SavingsGameSettings; detoxes: GameDetox[] }> {
  const today = istDayKey(now);
  switch (kind) {
    case "NO_SPEND":
      return { settings: { monthlyTarget: input.monthlyTarget ?? NO_SPEND_DEFAULT_TARGET, suggestMove: input.suggestMove ?? true }, detoxes: [] };
    case "ROUND_UP":
      return { settings: { roundSteps: [{ from: today, stepMinor: input.roundToMinor ?? ROUND_UP_STEPS[0] }] }, detoxes: [] };
    case "LEFTOVER_SWEEP": {
      const user = await User.findById(userId).select("monthlyBudgetHistory").lean();
      if (!user || !monthlyBudgetFor(user, await currentMonthKey(userId, now))) {
        throw new GameError(400, "Leftover sweep needs a monthly budget to sweep from. Set one in Budget first.");
      }
      return { settings: {}, detoxes: [] };
    }
    case "MERCHANT_DETOX":
      return { settings: {}, detoxes: input.detox ? [await newDetox(userId, input.detox, now)] : [] };
    case "RAISE_MATCH": {
      let { oldSalaryMinor, newSalaryMinor } = input;
      let raiseSource: "DETECTED" | "MANUAL" = "MANUAL";
      if (oldSalaryMinor === undefined || newSalaryMinor === undefined) {
        const check = detectRaise(await salaryCredits(userId));
        if (!check.detected) {
          throw new GameError(400, "No raise shows in your salary credits yet. Type your old and new monthly salary instead.");
        }
        oldSalaryMinor = check.oldMinor!;
        newSalaryMinor = check.newMinor!;
        raiseSource = "DETECTED";
      }
      if (newSalaryMinor <= oldSalaryMinor) throw new GameError(400, "The new salary has to be more than the old one.");
      if (raiseShare(oldSalaryMinor, newSalaryMinor, input.sharePercent ?? RAISE_DEFAULT_SHARE) < 100) {
        throw new GameError(400, "That share of the raise comes to less than ₹1 a month.");
      }
      return {
        settings: {
          sharePercent: input.sharePercent ?? RAISE_DEFAULT_SHARE,
          oldSalaryMinor,
          newSalaryMinor,
          raiseSource,
          raiseFromMonth: await currentMonthKey(userId, now),
        },
        detoxes: [],
      };
    }
    default:
      return { settings: {}, detoxes: [] };
  }
}

// POST /savings-games — start (enrol in) a game: a tile game once a year, any other once.
savingsGamesRouter.post("/", async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const userId = currentUserId(req);
  const { kind } = parsed.data;
  const now = new Date();
  const today = istDayKey(now);
  try {
    if (isTileKind(kind)) {
      const { year, multiplier } = parsed.data;
      if (year === undefined || multiplier === undefined) return res.status(400).json({ error: "Pick the year and the multiplier." });
      if (!startableYears().includes(year)) return res.status(400).json({ error: "Start a game for this year or next." });
      const accountId = await savingsAccountFor(userId, parsed.data.accountId);
      if (await SavingsGame.exists({ userId, kind, year })) {
        return res.status(409).json({ error: `You already have a ${GAME_KINDS[kind].name} for ${year}.` });
      }
      const game = await SavingsGame.create({
        userId,
        kind,
        year,
        multiplier,
        accountId,
        startedOn: today > `${year}-01-01` ? today : `${year}-01-01`,
      });
      return answer(req, res, undefined, 201, game._id.toString());
    }

    const accountId = await savingsAccountFor(userId, parsed.data.accountId);
    if (await SavingsGame.exists({ userId, kind })) {
      return res.status(409).json({ error: `You already have ${GAME_KINDS[kind].name}. Open it, or rejoin it if you left.` });
    }
    const { settings, detoxes } = await settingsFor(userId, kind, parsed.data, now);
    const game = await SavingsGame.create({
      userId,
      kind,
      year: Number(today.slice(0, 4)),
      multiplier: 1,
      accountId,
      startedOn: today,
      settings,
      detoxes,
    });
    return answer(req, res, undefined, 201, game._id.toString());
  } catch (error) {
    if (error instanceof GameError) return res.status(error.status).json({ error: error.message });
    // Two starts at once: the index keeps it to one.
    if ((error as { code?: number }).code === 11000) return res.status(409).json({ error: "You already have that game." });
    throw error;
  }
});

// GET /savings-games/:id — the game, up to date with the ledger.
savingsGamesRouter.get("/:id", validObjectIdParam("id"), (req, res) => answer(req, res));

const updateSchema = z.object({
  multiplier: z.number().int().min(1).max(100).optional(),
  accountId: z.string().regex(OBJECT_ID).optional(),
  monthlyTarget: z.number().int().min(1).max(31).optional(),
  suggestMove: z.boolean().optional(),
  roundToMinor: roundTo.optional(),
  sharePercent: z.number().int().min(1).max(100).optional(),
  oldSalaryMinor: money.optional(),
  newSalaryMinor: money.optional(),
});

// PATCH /savings-games/:id — a tile game's multiplier, any game's account (both only while
// nothing counts yet), and an amount game's own settings.
savingsGamesRouter.patch("/:id", validObjectIdParam("id"), async (req, res) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const userId = currentUserId(req);
  await answer(req, res, async ({ game, claims }, _transfers, { today, now }) => {
    const input = parsed.data;
    const moving = input.accountId !== undefined && !game.accountId.equals(input.accountId);
    const rescaling = input.multiplier !== undefined && input.multiplier !== game.multiplier;
    if (rescaling && !isTileKind(game.kind)) throw new GameError(400, "This game has no multiplier.");
    if ((moving || rescaling) && claims.length > 0) {
      throw new GameError(409, isTileKind(game.kind) ? "Tiles are already paid, so this can't change now." : "Transfers already count, so the account can't change now.");
    }
    if (moving) game.accountId = await savingsAccountFor(userId, input.accountId);
    if (rescaling) game.multiplier = input.multiplier!;
    if (moving || rescaling) {
      // A plan's total was worked out at the old figures, or for the old account.
      for (const plan of game.plans) {
        if (plan.status === "OPEN") {
          plan.status = "CANCELLED";
          plan.closedAt = now;
        }
      }
    }

    const settings = (game.settings ??= {});
    if (game.kind === "NO_SPEND") {
      if (input.monthlyTarget !== undefined) settings.monthlyTarget = input.monthlyTarget;
      if (input.suggestMove !== undefined) settings.suggestMove = input.suggestMove;
    }
    if (game.kind === "ROUND_UP" && input.roundToMinor !== undefined) {
      // From today on; payments before keep the step they were rounded by.
      const steps = (settings.roundSteps ?? []).filter((step) => step.from < today);
      steps.push({ from: today, stepMinor: input.roundToMinor });
      settings.roundSteps = steps;
    }
    if (game.kind === "RAISE_MATCH" && (input.sharePercent !== undefined || input.oldSalaryMinor !== undefined || input.newSalaryMinor !== undefined)) {
      const oldMinor = input.oldSalaryMinor ?? settings.oldSalaryMinor ?? 0;
      const newMinor = input.newSalaryMinor ?? settings.newSalaryMinor ?? 0;
      const percent = input.sharePercent ?? settings.sharePercent ?? RAISE_DEFAULT_SHARE;
      if (newMinor <= oldMinor) throw new GameError(400, "The new salary has to be more than the old one.");
      const share = raiseShare(oldMinor, newMinor, percent);
      if (share < 100) throw new GameError(400, "That share of the raise comes to less than ₹1 a month.");
      if (input.oldSalaryMinor !== undefined || input.newSalaryMinor !== undefined) settings.raiseSource = "MANUAL";
      Object.assign(settings, { oldSalaryMinor: oldMinor, newSalaryMinor: newMinor, sharePercent: percent });
      // Months still waiting ask for the new share.
      for (const plan of game.plans) if (plan.status === "OPEN" && plan.key?.startsWith("raise:")) plan.totalMinor = share;
    }
  });
});

// DELETE /savings-games/:id — the game and its history gone, its transfers free for
// another game. The app leaves a game instead (below); this is for a game started by mistake.
savingsGamesRouter.delete("/:id", validObjectIdParam("id"), async (req, res) => {
  const deleted = await SavingsGame.findOneAndDelete({ _id: req.params.id, userId: currentUserId(req) });
  if (!deleted) return res.status(404).json({ error: "Not found" });
  // Its transfers are free for another game to count.
  await SavingsGameClaim.deleteMany({ gameId: deleted._id });
  res.status(204).end();
});

// POST /savings-games/:id/leave — stop the game: no matching, no suggestions,
// its history kept as it stands. Its counted transfers stay counted unless
// `release` is asked for, which frees them for another game.
savingsGamesRouter.post("/:id/leave", validObjectIdParam("id"), async (req, res) => {
  const parsed = z.object({ release: z.boolean().default(false) }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const userId = currentUserId(req);
  const game = await SavingsGame.findOne({ _id: req.params.id, userId });
  if (!game) return res.status(404).json({ error: "Not found" });
  if (!game.leftAt) {
    // Brought up to date first, so what is frozen is what the ledger says now.
    await withGame(userId, game._id.toString());
    const now = new Date();
    await SavingsGame.updateOne(
      { _id: game._id, userId },
      { $set: { leftAt: now, "plans.$[open].status": "CANCELLED", "plans.$[open].closedAt": now } },
      { arrayFilters: [{ "open.status": "OPEN" }] }
    );
  }
  if (parsed.data.release) await SavingsGameClaim.deleteMany({ gameId: game._id });
  await answer(req, res);
});

// POST /savings-games/:id/rejoin — back in: matching starts again from the ledger as it is.
savingsGamesRouter.post("/:id/rejoin", validObjectIdParam("id"), async (req, res) => {
  const updated = await SavingsGame.updateOne({ _id: req.params.id, userId: currentUserId(req) }, { $set: { leftAt: null } });
  if (updated.matchedCount === 0) return res.status(404).json({ error: "Not found" });
  await answer(req, res);
});

const planSchema = z.union([
  // A tile game: "I'll pay 365 and 300 now".
  z.object({ tiles }),
  // An amount game: one of its offers, by key ("move ₹420 for today").
  z.object({ key: z.string().min(1).max(80) }),
]);

// POST /savings-games/:id/plans — plan tiles, or take one of an amount game's offers:
// a transfer of the total pays it.
savingsGamesRouter.post("/:id/plans", validObjectIdParam("id"), async (req, res) => {
  const parsed = planSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const body = parsed.data;
  await answer(
    req,
    res,
    async (state, _transfers, context) => {
      if (isTileKind(state.game.kind)) {
        if (!("tiles" in body)) throw new GameError(400, "Pick the tiles to plan.");
        return addPlan(state, body.tiles, context.now);
      }
      if (!("key" in body)) throw new GameError(400, "This game has no tiles.");
      // Worked out again from the ledger: the amount is never the app's.
      const offer = await offerFor(state, context, body.key);
      if (!offer) throw new GameError(409, "That isn't on offer any more. Pull to refresh.");
      addAmountPlan(state.game, { key: offer.key, label: offer.label, totalMinor: offer.amountMinor }, context.now);
    },
    201
  );
});

// DELETE /savings-games/:id/plans/:planId — not paying it after all (a raise month: skipped).
savingsGamesRouter.delete("/:id/plans/:planId", validObjectIdParam("id"), validObjectIdParam("planId"), async (req, res) => {
  await answer(req, res, ({ game }) => {
    const plan = game.plans.find((p) => p._id.equals(req.params.planId) && p.status === "OPEN");
    if (!plan) throw new GameError(404, "Not found");
    plan.status = "CANCELLED";
    plan.closedAt = new Date();
  });
});

const claimSchema = z.object({
  transactionId: z.string().regex(OBJECT_ID),
  // A tile game: the tiles it pays.
  tiles: tiles.optional(),
  // SPLIT when the suggested split was accepted as it was.
  how: z.enum(["SPLIT", "CHOSEN"]).default("CHOSEN"),
  // An amount game: the plan it pays, or none to count it as it is.
  planId: z.string().regex(OBJECT_ID).optional(),
});

// POST /savings-games/:id/claims — count a transfer: as tiles (a split accepted, or tiles
// chosen), or on an amount game for one of its plans, or as it is.
savingsGamesRouter.post("/:id/claims", validObjectIdParam("id"), async (req, res) => {
  const parsed = claimSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { transactionId, how, planId } = parsed.data;
  await answer(
    req,
    res,
    (state, transfers, context) => {
      const transfer = transfers.find((t) => t.id === transactionId);
      if (isTileKind(state.game.kind)) {
        if (!parsed.data.tiles) throw new GameError(400, "Pick tiles for this transfer.");
        return claimTiles(state, transfer, parsed.data.tiles, how, context.now);
      }
      claimAmount(state, transfer, planId ? new Types.ObjectId(planId) : null, context.now);
    },
    201
  );
});

// DELETE /savings-games/:id/claims/:transactionId — that transfer wasn't for the game: what it paid opens again.
savingsGamesRouter.delete("/:id/claims/:transactionId", validObjectIdParam("id"), validObjectIdParam("transactionId"), async (req, res) => {
  await answer(req, res, (state) => unclaim(state, new Types.ObjectId(req.params.transactionId)));
});

// POST /savings-games/:id/ignored — a transfer into savings that isn't for the game.
savingsGamesRouter.post("/:id/ignored", validObjectIdParam("id"), async (req, res) => {
  const parsed = z.object({ transactionId: z.string().regex(OBJECT_ID) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  await answer(req, res, ({ game, claims }, transfers) => {
    const id = new Types.ObjectId(parsed.data.transactionId);
    if (!transfers.some((t) => t._id.equals(id))) throw new GameError(404, "Not found");
    if (claims.some((claim) => claim.transactionId.equals(id))) {
      throw new GameError(409, "That transfer counts. Take it off the game instead.");
    }
    ignore(game, id);
  });
});

// DELETE /savings-games/:id/ignored/:transactionId — count it after all.
savingsGamesRouter.delete("/:id/ignored/:transactionId", validObjectIdParam("id"), validObjectIdParam("transactionId"), async (req, res) => {
  await answer(req, res, ({ game }) => {
    const before = game.ignoredTransactionIds.length;
    game.ignoredTransactionIds = game.ignoredTransactionIds.filter((ignored) => !ignored.equals(req.params.transactionId));
    if (game.ignoredTransactionIds.length === before) throw new GameError(404, "Not found");
  });
});

/** The same merchant (without case) or category. */
const sameTarget = (a: Pick<GameDetox, "target" | "merchant" | "categoryId">, b: Pick<GameDetox, "target" | "merchant" | "categoryId">) =>
  a.target === b.target &&
  (a.target === "MERCHANT" ? (a.merchant ?? "").toLowerCase() === (b.merchant ?? "").toLowerCase() : Boolean(a.categoryId && b.categoryId?.equals(a.categoryId)));

// POST /savings-games/:id/detoxes — another detox: several can run at once, one per merchant or category.
savingsGamesRouter.post("/:id/detoxes", validObjectIdParam("id"), async (req, res) => {
  const parsed = detoxSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const userId = currentUserId(req);
  await answer(
    req,
    res,
    async ({ game }, _transfers, { today, now }) => {
      if (game.kind !== "MERCHANT_DETOX") throw new GameError(400, "Only a merchant detox has detoxes.");
      const detox = await newDetox(userId, parsed.data, now);
      const running = (game.detoxes ?? []).filter((d) => !d.stoppedAt && d.endOn >= today);
      if (running.some((d) => sameTarget(d, detox))) throw new GameError(409, `A detox on ${detox.label} is already running.`);
      if (running.length >= MAX_RUNNING_DETOXES) throw new GameError(409, `At most ${MAX_RUNNING_DETOXES} detoxes can run at once.`);
      (game.detoxes ??= []).push(detox);
    },
    201
  );
});

// DELETE /savings-games/:id/detoxes/:detoxId — stop a detox early; what it saved and moved stays.
savingsGamesRouter.delete("/:id/detoxes/:detoxId", validObjectIdParam("id"), validObjectIdParam("detoxId"), async (req, res) => {
  await answer(req, res, ({ game }, _transfers, { today, now }) => {
    const detox = (game.detoxes ?? []).find((d) => d._id.equals(req.params.detoxId));
    if (!detox) throw new GameError(404, "Not found");
    if (detox.stoppedAt || detox.endOn < today) throw new GameError(409, "That detox is already over.");
    detox.stoppedAt = now;
    for (const plan of game.plans) {
      if (plan.status === "OPEN" && plan.key?.startsWith(`detox:${detox._id}:`)) {
        plan.status = "CANCELLED";
        plan.closedAt = now;
      }
    }
  });
});
