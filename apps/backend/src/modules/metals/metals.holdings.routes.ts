import { Request, Response, Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { currentUserId, requireAuth } from "../../middleware/auth";
import { validObjectIdParam } from "../../middleware/validate";
import { FixedCommitment, FundHolding, METAL_HOLDING_KINDS, METAL_PURITIES, MetalHolding, MetalHoldingDoc, Transaction } from "../../models";
import { istDayKey } from "../../time";
import {
  isMonth,
  monthOf,
  resumedFrom,
  SipInput,
  SipPlan,
  sipToStore,
  withAmountFrom,
  withoutSkip,
  withPause,
  withSkip,
} from "../funds/funds.sip";
import {
  changeSchema,
  firstProblem,
  pauseRequestSchema,
  resumeSchema,
  sipSchema,
  skipSchema,
  storeSip,
} from "../funds/funds.sip.schema";
import { holdingDetail, holdingPurchases, holdingsOf, sipCommitments } from "./metals.holdings";

/**
 * The gold and silver the user owns, in grams - and a monthly SIP into
 * any of it, kept and changed exactly as a fund's is (funds.routes.ts).
 */
export const metalHoldingsRouter = Router();
metalHoldingsRouter.use(requireAuth);

const grams = z.number().min(0).max(100_000);
const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/);

// GET /metals/holdings — each holding with its grams, cost and today's value.
metalHoldingsRouter.get("/", async (req, res) => {
  res.json(await holdingsOf(currentUserId(req)));
});

// GET /metals/holdings/commitments — SIP commitments that could be
// connected to gold or silver, each with the holding it most likely is.
metalHoldingsRouter.get("/commitments", async (req, res) => {
  res.json({ commitments: await sipCommitments(currentUserId(req)) });
});

const createSchema = z.object({
  name: z.string().trim().min(1).max(80),
  purity: z.enum(METAL_PURITIES),
  kind: z.enum(METAL_HOLDING_KINDS).optional(),
  // What is held today, and what it cost if known.
  grams,
  investedMinor: z.number().int().min(0).nullable().optional(),
  payee: z.string().trim().max(120).nullable().optional(),
  sip: sipSchema.nullable().optional(),
});

// POST /metals/holdings — what is held today; purchases add to it from now.
metalHoldingsRouter.post("/", async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const userId = currentUserId(req);
  const sip = storeSip(parsed.data.sip ?? null, istDayKey(new Date()));
  if ("error" in sip) return res.status(400).json({ error: sip.error });
  const created = await MetalHolding.create({
    userId,
    name: parsed.data.name,
    purity: parsed.data.purity,
    kind: parsed.data.kind ?? "OTHER",
    openingGrams: parsed.data.grams,
    openingInvestedMinor: parsed.data.investedMinor ?? null,
    openingAt: new Date(),
    payee: parsed.data.payee || null,
    sip: sip.sip,
  });
  res.status(201).json((await holdingsOf(userId)).find((h) => h.id === created._id.toString()));
});

const updateSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  kind: z.enum(METAL_HOLDING_KINDS).optional(),
  // Corrects what was held at the start; purchases since stay on top.
  openingGrams: grams.optional(),
  openingInvestedMinor: z.number().int().min(0).nullable().optional(),
  payee: z.string().trim().max(120).nullable().optional(),
  isActive: z.boolean().optional(),
  /// A SIP sent without steps, skips or pauses keeps the ones stored.
  sip: sipSchema.nullable().optional(),
  /// A fixed commitment of kind SIP whose debits count as this holding's purchases.
  commitmentId: objectId.nullable().optional(),
});

// PATCH /metals/holdings/:id — answers with the holding as the list has
// it; send ?detail=1 for the holding's page instead.
metalHoldingsRouter.patch("/:id", validObjectIdParam("id"), async (req, res) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const userId = currentUserId(req);
  const holding = await MetalHolding.findOne({ _id: req.params.id, userId });
  if (!holding) return res.status(404).json({ error: "Not found" });

  if (parsed.data.commitmentId) {
    const commitment = await FixedCommitment.findOne({ _id: parsed.data.commitmentId, userId });
    if (!commitment) return res.status(404).json({ error: "That commitment wasn't found." });
    if (commitment.kind !== "SIP") return res.status(400).json({ error: "Only a SIP commitment can be connected." });
    if (await MetalHolding.exists({ userId, commitmentId: commitment._id, _id: { $ne: holding._id } })) {
      return res.status(409).json({ error: "That SIP is already connected to another holding." });
    }
    if (await FundHolding.exists({ userId, commitmentId: commitment._id })) {
      return res.status(409).json({ error: "That SIP is already connected to a fund." });
    }
  }

  const { payee, sip, commitmentId, ...rest } = parsed.data;
  holding.set(rest);
  if (payee !== undefined) holding.payee = payee || null;
  if (sip !== undefined) {
    const stored = storeSip(sip, istDayKey(new Date()), (holding.toObject() as MetalHoldingDoc).sip);
    if ("error" in stored) return res.status(400).json({ error: stored.error });
    holding.set({ sip: stored.sip });
  }
  if (commitmentId !== undefined) holding.set({ commitmentId: commitmentId ? new Types.ObjectId(commitmentId) : null });
  await holding.save();
  if (req.query.detail === "1") return res.json(await holdingDetail(userId, holding._id));
  res.json((await holdingsOf(userId)).find((h) => h.id === holding._id.toString()));
});

// DELETE /metals/holdings/:id — gone, and its purchases go back to being
// plain payments.
metalHoldingsRouter.delete("/:id", validObjectIdParam("id"), async (req, res) => {
  const userId = currentUserId(req);
  const holding = await MetalHolding.findOneAndDelete({ _id: req.params.id, userId });
  if (!holding) return res.status(404).json({ error: "Not found" });
  await Transaction.updateMany({ userId, "metalBuys.holdingId": holding._id }, { $pull: { metalBuys: { holdingId: holding._id } } });
  res.status(204).end();
});

// GET /metals/holdings/:id — one holding with every line of its history,
// newest first, and its SIP month by month (the last 24 months and the
// next 3, oldest first).
metalHoldingsRouter.get("/:id", validObjectIdParam("id"), async (req, res) => {
  const detail = await holdingDetail(currentUserId(req), new Types.ObjectId(req.params.id));
  if (!detail) return res.status(404).json({ error: "Not found" });
  res.json(detail);
});

// GET /metals/holdings/:id/purchases — the payments that bought into it.
metalHoldingsRouter.get("/:id/purchases", validObjectIdParam("id"), async (req, res) => {
  const userId = currentUserId(req);
  const holding = await MetalHolding.findOne({ _id: req.params.id, userId }).select("_id");
  if (!holding) return res.status(404).json({ error: "Not found" });
  res.json(await holdingPurchases(userId, holding._id));
});

/**
 * Changes a holding's SIP history with `change` - which gives the SIP as
 * it should be, or what's wrong - and answers with the holding's page,
 * every figure worked out again.
 */
async function changeSip(req: Request, res: Response, change: (sip: SipPlan, today: string) => SipInput | string) {
  const userId = currentUserId(req);
  const today = istDayKey(new Date());
  const holding = await MetalHolding.findOne({ _id: req.params.id, userId });
  if (!holding) return res.status(404).json({ error: "Not found" });
  const stored = (holding.toObject() as MetalHoldingDoc).sip;
  if (!stored) return res.status(400).json({ error: "This holding has no SIP yet. Add one first." });

  const next = change(stored, today);
  if (typeof next === "string") return res.status(400).json({ error: next });
  const result = sipToStore(next, today, stored);
  if ("error" in result) return res.status(400).json({ error: result.error });
  holding.set({ sip: result });
  await holding.save();
  res.json(await holdingDetail(userId, holding._id));
}

// POST /metals/holdings/:id/sip/change — the amount from a month on.
metalHoldingsRouter.post("/:id/sip/change", validObjectIdParam("id"), async (req, res) => {
  const parsed = changeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: firstProblem(parsed.error) });
  const { fromOn, amountMinor, dayOfMonth } = parsed.data;
  await changeSip(req, res, (sip) =>
    monthOf(fromOn) < monthOf(sip.startOn)
      ? "That's before the SIP started. Change its start date instead."
      : withAmountFrom(sip, monthOf(fromOn), amountMinor, dayOfMonth)
  );
});

// POST /metals/holdings/:id/sip/skip — no instalment that month.
metalHoldingsRouter.post("/:id/sip/skip", validObjectIdParam("id"), async (req, res) => {
  const parsed = skipSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Pick a month, as YYYY-MM." });
  await changeSip(req, res, (sip) => withSkip(sip, parsed.data.month));
});

// DELETE /metals/holdings/:id/sip/skip/:month — it went in after all.
metalHoldingsRouter.delete("/:id/sip/skip/:month", validObjectIdParam("id"), async (req, res) => {
  const target = req.params.month;
  if (!isMonth(target)) return res.status(400).json({ error: "Pick a month, as YYYY-MM." });
  await changeSip(req, res, (sip) => withoutSkip(sip, target));
});

// POST /metals/holdings/:id/sip/pause — nothing going in from a month, to
// a month or until resumed.
metalHoldingsRouter.post("/:id/sip/pause", validObjectIdParam("id"), async (req, res) => {
  const parsed = pauseRequestSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: firstProblem(parsed.error) });
  const { fromOn, toOn } = parsed.data;
  await changeSip(req, res, (sip) => withPause(sip, monthOf(fromOn), toOn ? monthOf(toOn) : null));
});

// POST /metals/holdings/:id/sip/resume — going in again from a month (this one when not given).
metalHoldingsRouter.post("/:id/sip/resume", validObjectIdParam("id"), async (req, res) => {
  const parsed = resumeSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: firstProblem(parsed.error) });
  await changeSip(req, res, (sip, today) => resumedFrom(sip, monthOf(parsed.data.fromOn ?? today)));
});
