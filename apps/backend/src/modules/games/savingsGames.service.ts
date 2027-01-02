import { Types } from "mongoose";
import {
  Account,
  GameClaimHow,
  GamePlan,
  SavingsGame,
  SavingsGameClaim,
  SavingsGameClaimDoc,
  SavingsGameDoc,
  Transaction,
  User,
} from "../../models";
import { istDayEnd, istDayKey, istDayStart } from "../../time";
import { accountLabel } from "../accounts/accounts.label";
import { AmountView, GameContext, amountGameView, ensureAutoPlans } from "./savingsGames.amount";
import {
  Board,
  GAME_KINDS,
  PaidTiles,
  Split,
  TileKind,
  dayKey,
  dayNumber,
  isTileKind,
  openTiles,
  paceOn,
  splitInto,
  suggestFor,
  tileKind,
  totalMinor,
} from "./savingsGames.rules";
import { HeldClaim, accountLedger, claimsElsewhere, putBackCheck } from "./savingsGames.pot";
import { addDays } from "./savingsGames.spend.rules";

/**
 * Savings games, against the ledger: which transfers into savings paid
 * what in which game, and everything the game screens show.
 *
 * WHERE MATCHING RUNS. Transfers are matched when a game is read
 * (reconcile, called through withGame by every route here), not when
 * transactions are written. A transfer into savings can arrive by hand,
 * from an SMS, from a Gmail alert, from a statement, as the leg SpendLog
 * writes for the other side of a transfer, by a merge, an unmerge or an
 * edit that turns a row into a transfer - and leave again by a delete, a
 * merge, a fresh start or an edit of its amount, account, date or goal
 * marks. Hooking every one of those writes (and every one added later) is
 * how matches go stale. Read time sees the ledger as it is: each claim is
 * checked against the transfer it names - still there, still into this
 * account, in the game's span, the same amount, not marked for a goal or a
 * deposit - and dropped, putting its tiles (or its plan) back, when it is
 * not. Then transfers nobody has claimed are matched. Claims are stored
 * (one SavingsGameClaim per transaction, across every game), so a transfer
 * is claimed once, by one game, and keeps what it paid across reads; the
 * work per read is one query for the transfers into one account.
 *
 * TWO SHAPES OF GAME. A tile game (the 365 Challenge, the 52-week ladder)
 * has a board for a calendar year: plans name tiles, and a transfer of one
 * open tile's value pays it by itself. Every other game asks for amounts:
 * it stores a plan with no tiles ("transfer ₹420 to savings", with a key
 * saying what it is for), and a transfer of exactly that amount pays it.
 * Both get the same matching, "not counted yet", accept, choose and ignore;
 * what each amount game asks for, and when, is savingsGames.amount.ts.
 *
 * A PLAN ANYWHERE BEATS AN EXACT TILE. ₹420 is both tile 420 of a 365
 * Challenge and the ₹420 a no-spend day asked for. A tile game does not
 * claim a transfer as one exact tile while another of the user's running
 * games has an open plan of that amount: that transfer is the plan's.
 *
 * PUTTING BACK BEATS AN EXACT TILE TOO. While the account holds less than
 * the games put in, a transfer no plan asked for, of no more than the gap,
 * puts money back rather than saving more (savingsGames.pot.ts). It is
 * shown as that, and the user can still count it as tiles.
 *
 * ENROLMENT. A game runs only for a user who started it (the SavingsGame
 * is the enrolment), and only until they leave it (leftAt): a left game is
 * shown from what it stored, never reconciled, and refuses changes. A user
 * with no games costs nothing here - no ledger query is ever made for them.
 */

export class GameError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
  }
}

/** A transfer into the game's savings account, as the game sees it. */
export interface TransferIn {
  id: string;
  _id: Types.ObjectId;
  amountMinor: number;
  occurredAt: Date;
  /// The IST day it came in.
  on: string;
  label: string;
}

/** A claim, stored or about to be (no _id yet). */
export type Claim = Omit<SavingsGameClaimDoc, "_id"> & { _id?: Types.ObjectId };

export type GameRow = Pick<
  SavingsGameDoc,
  | "_id"
  | "userId"
  | "kind"
  | "year"
  | "multiplier"
  | "accountId"
  | "startedOn"
  | "plans"
  | "ignoredTransactionIds"
  | "settings"
  | "detoxes"
  | "leftAt"
  | "updatedAt"
>;

/** A game and the claims it holds: what withGame reads, changes and stores. */
export interface GameState {
  game: GameRow;
  claims: Claim[];
}

export const boardOf = (game: Pick<GameRow, "kind" | "year" | "multiplier">): Board => {
  if (!isTileKind(game.kind)) throw new GameError(400, "This game has no tiles.");
  return tileKind(game.kind).board(game.year, game.multiplier);
};

const isTileGame = (game: Pick<GameRow, "kind">): game is Pick<GameRow, "kind"> & { kind: TileKind } => isTileKind(game.kind);

/**
 * The days whose transfers a game reads: a tile game's year, or an amount
 * game's days from its start to today.
 */
export function spanOf(game: Pick<GameRow, "kind" | "year" | "multiplier" | "startedOn">, today: string): { start: string; end: string } {
  if (isTileGame(game)) {
    const board = boardOf(game);
    return { start: board.start, end: board.end };
  }
  return { start: game.startedOn, end: today > game.startedOn ? today : game.startedOn };
}

const has = (parts: unknown[] | undefined | null) => Array.isArray(parts) && parts.length > 0;

/**
 * Money that came into `accountId` from the user's own accounts between
 * two days, as SpendLog keeps transfers:
 *
 * - a credit on the savings account marked as a transfer: its own bank's
 *   message, a statement line, or the leg written in for a transfer marked
 *   on the other side (transactions.transfer.ts);
 * - a transfer marked on the account the money left, naming savings as the
 *   other account, with no leg of its own on savings (older rows, or one
 *   whose written-in leg was deleted): that one row is the money arriving.
 *
 * Never anything marked for a savings goal or a deposit, on either leg:
 * that money is already spoken for. Never money that is not a transfer -
 * interest, salary, a friend paying back. Never a transfer another game
 * (`gameId` is this one) has claimed.
 */
export async function transfersInto(
  userId: Types.ObjectId,
  accountId: Types.ObjectId,
  from: string,
  to: string,
  gameId: Types.ObjectId
): Promise<TransferIn[]> {
  const rows = await Transaction.find({
    userId,
    isTransfer: true,
    offLedger: { $ne: true },
    occurredAt: { $gte: istDayStart(from), $lte: istDayEnd(to) },
    $or: [
      { type: "CREDIT", accountId },
      { type: "DEBIT", transferAccountId: accountId, transferPairId: null, accountId: { $ne: accountId } },
    ],
  })
    .select("type amountMinor occurredAt merchant accountId transferAccountId transferPairId autoLegOf goalParts depositParts")
    .lean();
  if (rows.length === 0) return [];

  const legIds = rows.flatMap((row) => [row.transferPairId, row.autoLegOf]).filter((id): id is Types.ObjectId => Boolean(id));
  const [legs, accounts, elsewhere] = await Promise.all([
    legIds.length > 0 ? Transaction.find({ userId, _id: { $in: legIds } }).select("goalParts depositParts").lean() : [],
    Account.find({ userId }).select("nickname bankName last4").lean(),
    SavingsGameClaim.find({ userId, gameId: { $ne: gameId }, transactionId: { $in: rows.map((row) => row._id) } })
      .select("transactionId")
      .lean(),
  ]);
  const markedLegs = new Set(legs.filter((leg) => has(leg.goalParts) || has(leg.depositParts)).map((leg) => leg._id.toString()));
  const otherGames = new Set(elsewhere.map((claim) => claim.transactionId.toString()));
  const names = new Map(accounts.map((account) => [account._id.toString(), accountLabel(account)]));

  return rows
    .filter((row) => row.amountMinor > 0 && !has(row.goalParts) && !has(row.depositParts))
    .filter((row) => ![row.transferPairId, row.autoLegOf].some((id) => id && markedLegs.has(id.toString())))
    .filter((row) => !otherGames.has(row._id.toString()))
    .map((row) => {
      const source = row.type === "CREDIT" ? row.transferAccountId : row.accountId;
      const sourceName = source ? names.get(source.toString()) : undefined;
      return {
        id: row._id.toString(),
        _id: row._id,
        amountMinor: row.amountMinor,
        occurredAt: row.occurredAt,
        on: istDayKey(row.occurredAt),
        // The account it came from, which the bank's own wording rarely says.
        label: sourceName ? `From ${sourceName}` : row.merchant || "Transfer",
      };
    })
    .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime() || a.id.localeCompare(b.id));
}

/** The tiles every claim holds. */
function paidTiles(claims: Claim[]): Set<number> {
  return new Set(claims.flatMap((claim) => claim.tiles));
}

/** Plans still waiting, oldest first. */
export const openPlans = (game: Pick<GameRow, "plans">) =>
  game.plans.filter((plan) => plan.status === "OPEN").sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

/**
 * The first day a transfer can pay an amount plan: the day before the plan
 * was made, so "I moved it, then pressed the button" still matches.
 */
export const planFirstDay = (plan: Pick<GamePlan, "createdAt">) => addDays(istDayKey(plan.createdAt), -1);

/** A plan that lost one of its tiles to another transfer is cancelled. */
function cancelBrokenPlans(game: GameRow, paid: Set<number>, now: Date) {
  for (const plan of game.plans) {
    if (plan.status === "OPEN" && plan.tiles.some((n) => paid.has(n))) {
      plan.status = "CANCELLED";
      plan.closedAt = now;
    }
  }
}

export interface ReconcileOptions {
  /// Amounts another running game has an open plan for: a tile game does
  /// not take a transfer of one of these as an exact tile.
  held?: Set<number>;
  /// Whether a transfer put back money taken out of savings, given what
  /// this game has claimed: see savingsGames.pot.ts.
  isPutBack?: (transfer: TransferIn, claims: HeldClaim[]) => boolean;
}

/**
 * Brings a game's claims in line with the ledger, in place.
 *
 * 1. A claim whose transfer is gone - deleted, moved to another account or
 *    out of the game's span, a new amount, now marked for a goal or a
 *    deposit - is dropped and its tiles are open again. A plan it paid is
 *    open again.
 * 2. Each transfer nobody has claimed, oldest first, from the day the game
 *    started and not ignored:
 *    - the amount of an open plan claims that plan (oldest plan first; on
 *      a tile game only while all its tiles are still open, on an amount
 *      game only from the day before the plan was made);
 *    - on a tile game, otherwise the amount of exactly one open tile claims
 *      that tile (unless another game's plan holds that amount);
 *    - otherwise it waits in "not counted yet" for the user to say.
 *    Money put back into savings is none of these, unless a plan asked for
 *    it: the ids of those transfers are returned.
 * A tile plan any of whose tiles was paid some other way is cancelled.
 */
export function reconcile(state: GameState, transfers: TransferIn[], now = new Date(), options: ReconcileOptions = {}): Set<string> {
  const { game } = state;
  const putBack = new Set<string>();
  const tile = isTileGame(game);
  const board = tile ? boardOf(game) : null;
  const byId = new Map(transfers.map((transfer) => [transfer.id, transfer]));

  const paid = new Set<number>();
  state.claims = state.claims.filter((claim) => {
    const transfer = byId.get(claim.transactionId.toString());
    if (!transfer || transfer.amountMinor !== claim.amountMinor || claim.tiles.some((n) => paid.has(n))) return false;
    for (const n of claim.tiles) paid.add(n);
    return true;
  });
  const claimed = new Set(state.claims.map((claim) => claim.transactionId.toString()));

  for (const plan of game.plans) {
    if (plan.status === "PAID" && !(plan.transactionId && claimed.has(plan.transactionId.toString()))) {
      plan.status = "OPEN";
      plan.transactionId = null;
      plan.closedAt = null;
    }
  }
  cancelBrokenPlans(game, paid, now);

  const ignored = new Set(game.ignoredTransactionIds.map((id) => id.toString()));
  const claim = (transfer: TransferIn, tiles: number[], how: GameClaimHow, planId: Types.ObjectId | null = null) => {
    state.claims.push({
      userId: game.userId,
      gameId: game._id,
      transactionId: transfer._id,
      tiles,
      amountMinor: transfer.amountMinor,
      how,
      planId,
      on: transfer.on,
      label: transfer.label,
      claimedAt: now,
    });
    for (const n of tiles) paid.add(n);
    claimed.add(transfer.id);
  };

  for (const transfer of transfers) {
    if (claimed.has(transfer.id) || ignored.has(transfer.id) || transfer.on < game.startedOn) continue;
    const plan = openPlans(game).find(
      (p) =>
        p.totalMinor === transfer.amountMinor &&
        (tile ? p.tiles.every((n) => !paid.has(n)) : transfer.on >= planFirstDay(p))
    );
    if (plan) {
      claim(transfer, [...plan.tiles], "PLAN", plan._id);
      plan.status = "PAID";
      plan.transactionId = transfer._id;
      plan.closedAt = now;
    } else if (options.isPutBack?.(transfer, state.claims)) {
      putBack.add(transfer.id);
    } else if (board && transfer.amountMinor % board.unitMinor === 0 && !options.held?.has(transfer.amountMinor)) {
      const n = transfer.amountMinor / board.unitMinor;
      if (n >= 1 && n <= board.tiles && !paid.has(n)) claim(transfer, [n], "EXACT");
    }
    cancelBrokenPlans(game, paid, now);
  }
  return putBack;
}

export type GameChange = (state: GameState, transfers: TransferIn[], context: GameContext) => void | Promise<void>;

// What makes two claims the same claim. Not the label or the day: a transfer
// re-dated within the year keeps its tiles.
const claimKey = (claim: Claim) => `${claim.transactionId}:${claim.tiles.join(",")}:${claim.amountMinor}:${claim.how}:${claim.planId ?? ""}`;
const isDuplicate = (error: unknown) => (error as { code?: number }).code === 11000;

/** What a game stores besides its claims; a change to any of it is written back. */
const stored = (game: GameRow) => JSON.stringify([game.plans, game.ignoredTransactionIds, game.multiplier, game.accountId, game.settings ?? null, game.detoxes ?? []]);

/** Amounts another of the user's running games has an open plan for. */
async function heldElsewhere(game: GameRow): Promise<Set<number>> {
  const others = await SavingsGame.find({ userId: game.userId, _id: { $ne: game._id }, leftAt: null, "plans.status": "OPEN" })
    .select("plans.status plans.totalMinor")
    .lean();
  return new Set(others.flatMap((other) => other.plans.filter((plan) => plan.status === "OPEN").map((plan) => plan.totalMinor)));
}

/**
 * Reads a game, reconciles it, applies `change` (if any), and stores the
 * result. The game's write is guarded by updatedAt and the claims by their
 * unique transaction, so a write that raced another - here, or another
 * game claiming the same transfer - starts again from what that one left.
 */
export async function withGame(userId: Types.ObjectId, gameId: string, change?: GameChange, now = new Date()) {
  for (let attempt = 0; ; attempt += 1) {
    const game = await SavingsGame.findOne({ _id: gameId, userId }).lean<SavingsGameDoc>();
    if (!game) throw new GameError(404, "Not found");
    game.settings ??= {};
    game.detoxes ??= [];
    const storedClaims = await SavingsGameClaim.find({ gameId: game._id }).lean();
    const state: GameState = { game, claims: [...storedClaims] };
    const today = istDayKey(now);
    const context: GameContext = { userId, now, today };
    // Left: frozen as it stood. Nothing is read from the ledger or changed.
    if (game.leftAt) {
      if (change) throw new GameError(409, "You've left this game. Rejoin it to change anything.");
      return gameView(state, [], context);
    }
    const before = stored(game);

    const span = spanOf(game, today);
    const putBackInto = async (accountId: Types.ObjectId) => {
      const [ledger, others] = await Promise.all([accountLedger(userId, accountId), claimsElsewhere(userId, game._id, accountId, today)]);
      return putBackCheck(ledger, others);
    };
    const options: ReconcileOptions = {
      held: isTileGame(game) ? await heldElsewhere(game) : undefined,
      isPutBack: await putBackInto(game.accountId),
    };
    let transfers = await transfersInto(userId, game.accountId, span.start, span.end, game._id);
    let putBack = reconcile(state, transfers, now, options);
    // A game that asks on its own (a month's raise share) adds what is due.
    if (await ensureAutoPlans(state, context)) putBack = reconcile(state, transfers, now, options);
    if (change) {
      const accountId = game.accountId;
      const unit = isTileGame(game) ? boardOf(game).unitMinor : 0;
      await change(state, transfers, context);
      // Again, after it: a transfer counted again or a new plan may match now.
      if (!game.accountId.equals(accountId) || (isTileGame(game) && boardOf(game).unitMinor !== unit)) {
        transfers = await transfersInto(userId, game.accountId, span.start, span.end, game._id);
        options.isPutBack = await putBackInto(game.accountId);
      }
      putBack = reconcile(state, transfers, now, options);
    }

    const kept = new Set(state.claims.map(claimKey));
    const dropped = storedClaims.filter((claim) => !kept.has(claimKey(claim)));
    const storedKeys = new Set(storedClaims.map(claimKey));
    const added = state.claims.filter((claim) => !storedKeys.has(claimKey(claim)));
    const gameChanged = stored(game) !== before;

    if (gameChanged || dropped.length > 0 || added.length > 0) {
      // The game first: its guard is what tells two writers apart.
      const result = await SavingsGame.updateOne(
        { _id: game._id, userId, updatedAt: game.updatedAt },
        {
          $set: {
            multiplier: game.multiplier,
            accountId: game.accountId,
            plans: game.plans,
            ignoredTransactionIds: game.ignoredTransactionIds,
            settings: game.settings,
            detoxes: game.detoxes,
          },
        }
      );
      let raced = result.matchedCount === 0;
      if (!raced) {
        if (dropped.length > 0) await SavingsGameClaim.deleteMany({ _id: { $in: dropped.map((claim) => claim._id) } });
        if (added.length > 0) {
          try {
            await SavingsGameClaim.insertMany(added.map(({ _id, ...claim }) => claim), { ordered: false });
          } catch (error) {
            // Another game got to one of these transfers first: read again.
            if (!isDuplicate(error)) throw error;
            raced = true;
          }
        }
      }
      if (raced) {
        if (attempt < 3) continue;
        throw new GameError(409, "The game changed while saving. Try again.");
      }
    }
    return gameView(state, transfers, context, putBack);
  }
}

// ---------------------------------------------------------------------------
// Changes the routes make
// ---------------------------------------------------------------------------

export const rupees = (minor: number) => `₹${(minor / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/** Tiles on this game's board, once each. */
export function checkTiles(board: Board, tiles: number[]) {
  if (tiles.length === 0) throw new GameError(400, "Pick at least one tile.");
  if (new Set(tiles).size !== tiles.length) throw new GameError(400, "The same tile is in it twice.");
  if (tiles.some((n) => !Number.isInteger(n) || n < 1 || n > board.tiles)) throw new GameError(400, `Tiles go from 1 to ${board.tiles}.`);
}

function checkTransfer(state: GameState, transfer: TransferIn | undefined): asserts transfer is TransferIn {
  if (!transfer) throw new GameError(400, "That isn't a transfer into this game's savings account that it can count.");
  if (state.claims.some((claim) => claim.transactionId.equals(transfer._id))) throw new GameError(409, "That transfer already counts.");
}

/** Counts a transfer as tiles the user picked (a split accepted, or chosen), checked. */
export function claimTiles(state: GameState, transfer: TransferIn | undefined, tiles: number[], how: GameClaimHow, now = new Date()) {
  const { game } = state;
  checkTransfer(state, transfer);
  const board = boardOf(game);
  checkTiles(board, tiles);
  const paid = paidTiles(state.claims);
  if (tiles.some((n) => paid.has(n))) throw new GameError(409, "Some of those tiles are already paid.");
  const sum = tiles.reduce((total, n) => total + n, 0) * board.unitMinor;
  if (sum !== transfer.amountMinor) {
    throw new GameError(400, `Those tiles come to ${rupees(sum)}, but the transfer was ${rupees(transfer.amountMinor)}.`);
  }
  state.claims.push({
    userId: game.userId,
    gameId: game._id,
    transactionId: transfer._id,
    tiles: [...tiles].sort((a, b) => b - a),
    amountMinor: sum,
    how,
    planId: null,
    on: transfer.on,
    label: transfer.label,
    claimedAt: now,
  });
  game.ignoredTransactionIds = game.ignoredTransactionIds.filter((id) => !id.equals(transfer._id));
  cancelBrokenPlans(game, paidTiles(state.claims), now);
}

/**
 * Counts a transfer for a game without tiles, whatever its amount: for one
 * of the game's open plans (CHOSEN - the plan is paid by it, even though
 * the amounts differ), or as it is, for no plan (ACCEPTED).
 */
export function claimAmount(state: GameState, transfer: TransferIn | undefined, planId: Types.ObjectId | null, now = new Date()) {
  const { game } = state;
  if (isTileGame(game)) throw new GameError(400, "Pick tiles for this transfer.");
  checkTransfer(state, transfer);
  const plan = planId ? game.plans.find((p) => p._id.equals(planId) && p.status === "OPEN") : null;
  if (planId && !plan) throw new GameError(404, "That plan isn't waiting for a transfer.");
  state.claims.push({
    userId: game.userId,
    gameId: game._id,
    transactionId: transfer._id,
    tiles: [],
    amountMinor: transfer.amountMinor,
    how: plan ? "CHOSEN" : "ACCEPTED",
    planId: plan?._id ?? null,
    on: transfer.on,
    label: transfer.label,
    claimedAt: now,
  });
  if (plan) {
    plan.status = "PAID";
    plan.transactionId = transfer._id;
    plan.closedAt = now;
  }
  game.ignoredTransactionIds = game.ignoredTransactionIds.filter((id) => !id.equals(transfer._id));
}

/** "That transfer wasn't for the game": its tiles (or plan) open again, and it is not claimed straight back. */
export function unclaim(state: GameState, transactionId: Types.ObjectId) {
  const { game } = state;
  const before = state.claims.length;
  state.claims = state.claims.filter((claim) => !claim.transactionId.equals(transactionId));
  if (state.claims.length === before) throw new GameError(404, "Not found");
  ignore(game, transactionId);
  for (const plan of game.plans) {
    if (plan.status === "PAID" && plan.transactionId?.equals(transactionId)) {
      plan.status = "OPEN";
      plan.transactionId = null;
      plan.closedAt = null;
    }
  }
}

export function ignore(game: GameRow, transactionId: Types.ObjectId) {
  if (!game.ignoredTransactionIds.some((id) => id.equals(transactionId))) game.ignoredTransactionIds.push(transactionId);
}

/** Plans a set of open tiles, not already in another plan. */
export function addPlan(state: GameState, tiles: number[], now = new Date()) {
  const { game } = state;
  const board = boardOf(game);
  checkTiles(board, tiles);
  const paid = paidTiles(state.claims);
  if (tiles.some((n) => paid.has(n))) throw new GameError(409, "Some of those tiles are already paid.");
  const planned = new Set(openPlans(game).flatMap((plan) => plan.tiles));
  if (tiles.some((n) => planned.has(n))) throw new GameError(409, "Some of those tiles are already in a plan.");
  game.plans.push({
    _id: new Types.ObjectId(),
    tiles: [...tiles].sort((a, b) => b - a),
    totalMinor: tiles.reduce((total, n) => total + n, 0) * board.unitMinor,
    status: "OPEN",
    transactionId: null,
    key: null,
    label: null,
    createdAt: now,
    closedAt: null,
  } as GamePlan);
}

/** "Transfer ₹X to savings" on a game without tiles: a plan of that amount, with what it is for. */
export function addAmountPlan(game: GameRow, plan: { key: string; label: string; totalMinor: number }, now = new Date()) {
  if (plan.totalMinor < 100) throw new GameError(400, "There's nothing to transfer yet.");
  if (game.plans.some((p) => p.key === plan.key && p.status !== "CANCELLED")) throw new GameError(409, "That's already planned.");
  game.plans.push({
    _id: new Types.ObjectId(),
    tiles: [],
    totalMinor: plan.totalMinor,
    status: "OPEN",
    transactionId: null,
    key: plan.key,
    label: plan.label,
    createdAt: now,
    closedAt: null,
  } as GamePlan);
}

// ---------------------------------------------------------------------------
// What the app shows
// ---------------------------------------------------------------------------

export type GameStatus = "UPCOMING" | "RUNNING" | "OVER" | "LEFT";

const planJson = (plan: GamePlan) => ({
  id: plan._id.toString(),
  tiles: plan.tiles,
  totalMinor: plan.totalMinor,
  key: plan.key ?? null,
  label: plan.label ?? null,
  createdAt: plan.createdAt.toISOString(),
});

/** Everything a game screen shows: what every game has, then its own part. */
export async function gameView(state: GameState, transfers: TransferIn[], context: GameContext, putBack: Set<string> = new Set()) {
  const { game, claims } = state;
  const { today } = context;
  const [user, account] = await Promise.all([
    User.findById(game.userId).select("salaryDay").lean(),
    Account.findOne({ _id: game.accountId, userId: game.userId }).select("nickname bankName last4 isSavings").lean(),
  ]);
  const byId = new Map(transfers.map((transfer) => [transfer.id, transfer]));
  const claimed = new Set(claims.map((claim) => claim.transactionId.toString()));
  const ignored = new Set(game.ignoredTransactionIds.map((id) => id.toString()));
  const plansById = new Map(game.plans.map((plan) => [plan._id.toString(), plan]));

  const common = {
    id: game._id.toString(),
    kind: game.kind,
    name: GAME_KINDS[game.kind].name,
    isTile: isTileGame(game),
    year: game.year,
    startedOn: game.startedOn,
    accountId: game.accountId.toString(),
    accountLabel: account ? accountLabel(account) : null,
    accountIsSavings: Boolean(account?.isSavings),
    leftAt: game.leftAt ? game.leftAt.toISOString() : null,
    claims: claims
      .map((claim) => {
        const transfer = byId.get(claim.transactionId.toString());
        const plan = claim.planId ? plansById.get(claim.planId.toString()) : undefined;
        return {
          transactionId: claim.transactionId.toString(),
          tiles: claim.tiles,
          amountMinor: claim.amountMinor,
          how: claim.how,
          on: transfer?.on ?? claim.on,
          label: transfer?.label ?? claim.label,
          planLabel: plan?.label ?? null,
          planKey: plan?.key ?? null,
        };
      })
      .sort((a, b) => ((a.on ?? "") < (b.on ?? "") ? 1 : -1)),
    ignored: transfers
      .filter((transfer) => ignored.has(transfer.id) && !claimed.has(transfer.id))
      .map((transfer) => ({ transactionId: transfer.id, amountMinor: transfer.amountMinor, on: transfer.on, label: transfer.label })),
    /// Transfers that put back money taken out of savings: not new savings.
    putBack: transfers
      .filter((transfer) => putBack.has(transfer.id))
      .reverse()
      .map((transfer) => ({ transactionId: transfer.id, amountMinor: transfer.amountMinor, on: transfer.on, label: transfer.label })),
  };

  if (!isTileGame(game)) {
    const status: GameStatus = game.leftAt ? "LEFT" : "RUNNING";
    const plans = status === "RUNNING" ? openPlans(game) : [];
    // Transfers no claim holds, from the day before the oldest open plan:
    // an amount game only asks for money through its plans, so a transfer
    // from before it asked for anything was not meant for it.
    const firstDay = plans.length > 0 ? plans.map(planFirstDay).sort()[0] : null;
    const unmatched =
      firstDay === null
        ? []
        : transfers
            .filter((t) => !claimed.has(t.id) && !ignored.has(t.id) && !putBack.has(t.id) && t.on >= firstDay && t.on >= game.startedOn)
            .reverse()
            .map((t) => ({ transactionId: t.id, amountMinor: t.amountMinor, on: t.on, label: t.label, beforeStart: false, split: null, problem: null }));
    const savedMinor = claims.reduce((sum, claim) => sum + claim.amountMinor, 0);
    const amount: AmountView =
      status === "LEFT"
        ? { details: null, offers: [], prompt: null, summary: `${rupees(savedMinor)} moved to savings` }
        : await amountGameView(state, context);
    return {
      ...common,
      multiplier: 1,
      unitMinor: 0,
      tiles: 0,
      totalMinor: 0,
      savedMinor,
      leftMinor: 0,
      paidCount: claims.length,
      isComplete: false,
      status,
      paid: [] as number[],
      pace: null,
      cycle: null,
      months: [],
      rhythm: null,
      suggestion: null,
      tomorrow: null,
      plans: plans.map(planJson),
      unmatched,
      milestones: [],
      ...amount,
    };
  }

  const board = boardOf(game);
  const kind = tileKind(game.kind);
  const total = totalMinor(board);
  const paid = paidTiles(claims);
  const savedMinor = [...paid].reduce((sum, n) => sum + n, 0) * board.unitMinor;
  const status: GameStatus = game.leftAt
    ? "LEFT"
    : today < board.start
      ? "UPCOMING"
      : today > board.end
        ? "OVER"
        : "RUNNING";
  const live = status === "RUNNING" || status === "UPCOMING";

  // Plans lapse with the year (no transfer after it can pay them), and with leaving.
  const plans = live ? openPlans(game) : [];
  const reserved = plans.flatMap((plan) => plan.tiles);
  const paidByDay: PaidTiles[] = claims.map((claim) => ({
    tiles: claim.tiles,
    on: byId.get(claim.transactionId.toString())?.on ?? claim.on,
  }));
  const salaryDay = user?.salaryDay ?? null;
  const suggestOn = (day: string) => suggestFor({ board, today: day, salaryDay, paid: paidByDay, reserved, rhythm: kind.rhythm, startedOn: game.startedOn });
  const todays = status === "RUNNING" ? suggestOn(today) : null;
  const tomorrow = dayKey(dayNumber(today) + 1);
  const next = live && tomorrow >= board.start && tomorrow <= board.end ? suggestOn(tomorrow) : null;
  // A weekly game reminds once a week: tomorrow's only when tomorrow starts a week.
  const nextSuggestion = next && (kind.rhythm === "DAILY" || next.cycle.week?.startsToday) ? next.suggestion : null;

  // Transfers no claim holds, each with a split into open tiles. Splits are
  // handed out in turn, so two transfers are never offered the same tile.
  const offered = new Set<number>();
  const prefer = todays?.suggestion?.tiles ?? [];
  const unmatched = transfers
    .filter((transfer) => !claimed.has(transfer.id) && !ignored.has(transfer.id) && !putBack.has(transfer.id))
    .reverse()
    .map((transfer) => {
      let split: Split = splitInto(transfer.amountMinor, board.unitMinor, openTiles(board.tiles, [...paid, ...offered], reserved), prefer);
      // Only planned tiles make it: offer those rather than nothing.
      if (split.problem === "NO_SPLIT") {
        const wider = splitInto(transfer.amountMinor, board.unitMinor, openTiles(board.tiles, [...paid, ...offered]), prefer);
        if (wider.tiles) split = wider;
      }
      for (const n of split.tiles ?? []) offered.add(n);
      return {
        transactionId: transfer.id,
        amountMinor: transfer.amountMinor,
        on: transfer.on,
        label: transfer.label,
        beforeStart: transfer.on < game.startedOn,
        split: split.tiles,
        problem: split.problem,
      };
    });

  const milestones = [10_000_00, 25_000_00, 50_000_00, 1_00_000_00]
    .map((minor) => minor * game.multiplier)
    .filter((minor) => minor < total)
    .concat(total)
    .map((minor) => ({ minor, reached: savedMinor >= minor, isFinish: minor === total }));

  return {
    ...common,
    multiplier: game.multiplier,
    /// What tile 1 is worth; tile n is n of these.
    unitMinor: board.unitMinor,
    tiles: board.tiles,
    totalMinor: total,
    savedMinor,
    leftMinor: total - savedMinor,
    paidCount: paid.size,
    isComplete: paid.size === board.tiles,
    status,
    /// Every paid tile, largest first.
    paid: [...paid].sort((a, b) => b - a),
    pace: status === "UPCOMING" || status === "LEFT" ? null : paceOn(board, savedMinor, today),
    cycle: todays?.cycle ?? null,
    /// The year a pay month at a time: what each came to, or is to come to.
    months: (todays ?? next)?.months ?? [],
    rhythm: kind.rhythm,
    suggestion: todays?.suggestion ?? null,
    /// Tomorrow's, as things stand: what a morning reminder says.
    tomorrow: nextSuggestion,
    plans: plans.map(planJson),
    unmatched,
    milestones,
    details: null,
    offers: [],
    prompt: null,
    summary: `${rupees(savedMinor)} of ${rupees(total)} · ${paid.size} of ${board.tiles} tiles`,
  };
}

export type GameView = Awaited<ReturnType<typeof gameView>>;

/** The savings accounts a game can use: marked isSavings, still in use. */
export async function savingsAccountsOf(userId: Types.ObjectId) {
  const accounts = await Account.find({ userId, isSavings: true, isActive: { $ne: false } })
    .select("nickname bankName last4")
    .lean();
  return accounts.map((account) => ({ id: account._id.toString(), label: accountLabel(account) }));
}

/**
 * Every game of the user's, each brought up to date (left ones as they
 * stood), in the order the games list shows the kinds, newest year first.
 */
export async function gamesOf(userId: Types.ObjectId, now = new Date()): Promise<GameView[]> {
  const games = await SavingsGame.find({ userId }).sort({ year: -1, createdAt: 1 }).select("_id kind").lean();
  // One at a time: two games on one account must not race for a transfer.
  // Amount games first, so a transfer a plan asked for is the plan's before
  // a tile game sees it among its "not counted yet".
  const order = Object.keys(GAME_KINDS);
  const reads = [...games].sort((a, b) => Number(isTileKind(a.kind)) - Number(isTileKind(b.kind)));
  const views = new Map<string, GameView>();
  for (const game of reads) views.set(game._id.toString(), await withGame(userId, game._id.toString(), undefined, now));
  return games
    .map((game) => views.get(game._id.toString())!)
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}
