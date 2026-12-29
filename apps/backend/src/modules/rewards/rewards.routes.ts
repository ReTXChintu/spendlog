import { Request, Response, Router } from "express";
import { currentUserId, requireAuth } from "../../middleware/auth";
import { RewardError, buyFreeze, checkIn, rewardsFor } from "./rewards.service";
import { User } from "../../models";
import { isNoteVoice, saveVoice } from "./voice";

/**
 * Rewards: coins, the streak, quests, levels, badges and the family
 * league. One read (`GET /rewards`) carries all of it, and settles what
 * has been earned since the last look before it answers.
 */
export const rewardsRouter = Router();
rewardsRouter.use(requireAuth);

async function answer(res: Response, work: () => Promise<unknown>) {
  try {
    res.json(await work());
  } catch (error) {
    if (error instanceof RewardError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
}

// GET /rewards — everything the Home streak card, Play and Rewards show.
rewardsRouter.get("/", (req: Request, res: Response) => answer(res, () => rewardsFor(currentUserId(req))));

// POST /rewards/check-in — today's check-in. Safe to call again.
rewardsRouter.post("/check-in", (req: Request, res: Response) => answer(res, () => checkIn(currentUserId(req))));

// POST /rewards/freeze — spend coins on a streak freeze.
rewardsRouter.post("/freeze", (req: Request, res: Response) => answer(res, () => buyFreeze(currentUserId(req))));

// POST /rewards/voice — the voice notifications speak in, as picked on the
// phone: mix | cheeky | hinglish | coach.
rewardsRouter.post("/voice", async (req: Request, res: Response) => {
  const voice = (req.body as { voice?: unknown } | undefined)?.voice;
  if (!isNoteVoice(voice)) return res.status(400).json({ error: "Pick a voice: mix, cheeky, hinglish or coach." });
  await saveVoice(currentUserId(req), voice);
  res.json({ voice });
});

// POST /rewards/pings — spend pings on or off.
rewardsRouter.post("/pings", async (req: Request, res: Response) => {
  const enabled = (req.body as { enabled?: unknown } | undefined)?.enabled;
  if (typeof enabled !== "boolean") return res.status(400).json({ error: "Say whether spend pings are on." });
  await User.updateOne({ _id: currentUserId(req) }, { $set: { spendPings: enabled } });
  res.json({ spendPings: enabled });
});
