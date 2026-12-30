import { Request, Response, Router } from "express";
import { z } from "zod";
import { currentUserId, requireAuth } from "../../middleware/auth";
import { validObjectIdParam } from "../../middleware/validate";
import { Account, CardBenefit, DealFind, Perk, User } from "../../models";
import { BENEFIT_KINDS, BENEFIT_PERIODS } from "../../types";
import { AiError } from "../ai/ai.gemini";
import { NO_KEY, benefitsFor, suggestBenefits, suggesterFor } from "./deals.benefits";
import { feedFor } from "./deals.feed";
import { LOOK_AGAIN_AFTER_MS, cardLabel, findDeals, finderFor } from "./deals.finder";

/**
 * Deals: the feed, the offers found online, and what each card gives.
 * Saved coupons and card offers themselves stay under /perks.
 */
export const dealsRouter = Router();
dealsRouter.use(requireAuth);

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/);

// GET /deals — the whole feed in one read.
dealsRouter.get("/", async (req: Request, res: Response) => {
  res.json(await feedFor(currentUserId(req)));
});

// POST /deals/finder — looking online, on or off.
dealsRouter.post("/finder", async (req: Request, res: Response) => {
  const enabled = (req.body as { enabled?: unknown } | undefined)?.enabled;
  if (typeof enabled !== "boolean") return res.status(400).json({ error: "Say whether looking online is on." });
  await User.updateOne({ _id: currentUserId(req) }, { $set: { findDeals: enabled } });
  res.json({ enabled });
});

// POST /deals/find — look online now, for someone who does not want to
// wait for the morning. Refused within an hour of the last look.
dealsRouter.post("/find", async (req: Request, res: Response) => {
  const userId = currentUserId(req);
  const finder = await finderFor(userId);
  if (!finder) return res.status(409).json({ error: "Add a Gemini API key in Settings to look for offers online." });

  const user = await User.findById(userId).select("dealsFoundAt dealsProblem");
  const since = user?.dealsFoundAt ? Date.now() - user.dealsFoundAt.getTime() : null;
  // A look that failed may be tried again at once; one that worked may not.
  if (since !== null && since < LOOK_AGAIN_AFTER_MS && !user?.dealsProblem) {
    const minutes = Math.max(1, Math.ceil((LOOK_AGAIN_AFTER_MS - since) / 60_000));
    return res.status(429).json({ error: `Looked a little while ago. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.` });
  }

  const result = await findDeals(userId, new Date(), finder);
  res.json({ ...result, feed: await feedFor(userId) });
});

// POST /deals/found/:id/save — a find becomes one of the user's perks,
// still marked as unchecked.
dealsRouter.post("/found/:id/save", validObjectIdParam("id"), async (req: Request, res: Response) => {
  const userId = currentUserId(req);
  const find = await DealFind.findOne({ _id: req.params.id, userId });
  if (!find) return res.status(404).json({ error: "Not found" });
  if (find.savedPerkId) return res.json({ perkId: find.savedPerkId.toString() });

  const perk = await Perk.create({
    userId,
    kind: find.kind,
    title: find.title,
    accountId: find.accountId ?? null,
    merchants: find.merchant ? [find.merchant] : [],
    percent: find.percent ?? null,
    flatMinor: find.flatMinor ?? null,
    maxDiscountMinor: find.maxDiscountMinor ?? null,
    minSpendMinor: find.minSpendMinor ?? null,
    code: find.code ?? null,
    expiresOn: find.expiresOn ?? null,
    source: find.sourceName ?? null,
    notes: `Found online${find.sourceName ? ` on ${find.sourceName}` : ""}. Check it before you use it.`,
    needsReview: true,
    foundOnline: true,
  });
  find.savedPerkId = perk._id;
  await find.save();
  res.status(201).json({ perkId: perk._id.toString() });
});

// POST /deals/found/:id/dismiss — not interested; it will not be offered again.
dealsRouter.post("/found/:id/dismiss", validObjectIdParam("id"), async (req: Request, res: Response) => {
  const result = await DealFind.updateOne({ _id: req.params.id, userId: currentUserId(req) }, { $set: { dismissedAt: new Date() } });
  if (result.matchedCount === 0) return res.status(404).json({ error: "Not found" });
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// Card benefits
// ---------------------------------------------------------------------------

const benefitSchema = z.object({
  accountId: objectId,
  kind: z.enum(BENEFIT_KINDS),
  title: z.string().trim().min(1).max(80),
  period: z.enum(BENEFIT_PERIODS),
  allowance: z.number().int().min(1).max(999).nullable().optional(),
  percent: z.number().min(0).max(100).nullable().optional(),
  capMinor: z.number().int().min(0).nullable().optional(),
  minTxnMinor: z.number().int().min(0).nullable().optional(),
  maxTxnMinor: z.number().int().min(0).nullable().optional(),
  notes: z.string().trim().max(200).nullable().optional(),
});

/** A benefit nobody could count: a COUNT with no number to count down from. */
function problemWith(benefit: { kind?: string; allowance?: number | null }): string | null {
  return benefit.kind === "COUNT" && !benefit.allowance ? "Say how many it gives a period" : null;
}

async function card(req: Request, accountId: string) {
  return Account.findOne({ _id: accountId, userId: currentUserId(req), accountType: "CARD" });
}

// GET /deals/benefits?accountId= — one card's benefits, or every card's.
dealsRouter.get("/benefits", async (req: Request, res: Response) => {
  const accountId = objectId.safeParse(req.query.accountId);
  res.json(await benefitsFor(currentUserId(req), new Date(), accountId.success ? accountId.data : undefined));
});

// POST /deals/benefits/suggest — ask Gemini what this card gives. The
// answers are kept for review, not taken as true.
dealsRouter.post("/benefits/suggest", async (req: Request, res: Response) => {
  const parsed = z.object({ accountId: objectId, product: z.string().trim().min(2).max(80).optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const userId = currentUserId(req);
  const account = await card(req, parsed.data.accountId);
  if (!account) return res.status(404).json({ error: "No such card" });

  const suggest = await suggesterFor(userId);
  if (!suggest) return res.status(409).json({ error: NO_KEY });

  // The name the bank sells it under is worth keeping: the morning search
  // asks about the card by it too.
  if (parsed.data.product) {
    account.cardProduct = parsed.data.product;
    await account.save();
  }

  try {
    const suggested = await suggestBenefits(userId, account._id, cardLabel(account), suggest);
    res.json({ suggested, benefits: await benefitsFor(userId, new Date(), account.id) });
  } catch (error) {
    if (error instanceof AiError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

dealsRouter.post("/benefits", async (req: Request, res: Response) => {
  const parsed = benefitSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const problem = problemWith(parsed.data);
  if (problem) return res.status(400).json({ error: problem });
  if (!(await card(req, parsed.data.accountId))) return res.status(404).json({ error: "No such card" });

  const userId = currentUserId(req);
  const benefit = await CardBenefit.create({ ...parsed.data, userId, uses: [], needsReview: false });
  const [view] = (await benefitsFor(userId, new Date(), parsed.data.accountId)).filter((row) => row.id === benefit._id.toString());
  res.status(201).json(view);
});

// PATCH /deals/benefits/:id — correct it. Saving one a model suggested is
// what confirms it.
dealsRouter.patch("/benefits/:id", validObjectIdParam("id"), async (req: Request, res: Response) => {
  const parsed = benefitSchema.omit({ accountId: true }).partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const userId = currentUserId(req);
  const benefit = await CardBenefit.findOne({ _id: req.params.id, userId });
  if (!benefit) return res.status(404).json({ error: "Not found" });

  benefit.set({ ...parsed.data, needsReview: false });
  const problem = problemWith(benefit);
  if (problem) return res.status(400).json({ error: problem });
  await benefit.save();

  const [view] = (await benefitsFor(userId, new Date(), benefit.accountId.toString())).filter((row) => row.id === benefit._id.toString());
  res.json(view);
});

dealsRouter.delete("/benefits/:id", validObjectIdParam("id"), async (req: Request, res: Response) => {
  const deleted = await CardBenefit.findOneAndDelete({ _id: req.params.id, userId: currentUserId(req) });
  if (!deleted) return res.status(404).json({ error: "Not found" });
  res.status(204).end();
});

// POST /deals/benefits/:id/use — tick one off, or with {undo: true} take
// the last tick back.
dealsRouter.post("/benefits/:id/use", validObjectIdParam("id"), async (req: Request, res: Response) => {
  const userId = currentUserId(req);
  const benefit = await CardBenefit.findOne({ _id: req.params.id, userId });
  if (!benefit) return res.status(404).json({ error: "Not found" });
  if (benefit.kind !== "COUNT") return res.status(400).json({ error: "This one is worked out from your fuel payments" });

  if ((req.body as { undo?: unknown } | undefined)?.undo === true) {
    benefit.uses = [...benefit.uses].sort((a, b) => a.getTime() - b.getTime()).slice(0, -1);
  } else {
    benefit.uses = [...benefit.uses, new Date()];
  }
  await benefit.save();

  const [view] = (await benefitsFor(userId, new Date(), benefit.accountId.toString())).filter((row) => row.id === benefit._id.toString());
  res.json(view);
});
