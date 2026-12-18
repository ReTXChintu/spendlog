import { Router } from "express";
import { z } from "zod";
import { currentUserId, requireAuth } from "../../middleware/auth";
import { validObjectIdParam } from "../../middleware/validate";
import { ACCOUNT_TYPES } from "../../types";
import { BlockError, applyBlock, listBlocked, planBlock, previewOf, unblock } from "./blocklist.service";

/**
 * The Blocked list: accounts, statements and messages the user never wants
 * in SpendLog. What blocking does is in blocklist.service.ts; where it is
 * enforced, in blocklist.match.ts.
 */
export const blocklistRouter = Router();
blocklistRouter.use(requireAuth);

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

const blockSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("ACCOUNT"),
    accountId: z.string().regex(OBJECT_ID).optional(),
    bankName: z.string().trim().max(60).nullable().optional(),
    last4: z.string().trim().max(4).nullable().optional(),
    accountType: z.enum(ACCOUNT_TYPES).nullable().optional(),
  }),
  z.object({ kind: z.literal("STATEMENT"), statementId: z.string().regex(OBJECT_ID) }),
  // One of the two; the service says so when neither is given.
  z.object({
    kind: z.literal("ACCOUNT_STATEMENTS"),
    accountId: z.string().regex(OBJECT_ID).optional(),
    statementId: z.string().regex(OBJECT_ID).optional(),
  }),
  z.object({ kind: z.literal("TEXT"), text: z.string().max(200) }),
]);

const firstProblem = (error: z.ZodError) => error.issues[0]?.message ?? "That doesn't look right.";

// GET /blocked - everything blocked, newest first.
blocklistRouter.get("/", async (req, res) => {
  const items = await listBlocked(currentUserId(req));
  res.json(items.map((item) => item.toJSON()));
});

// POST /blocked/preview - what blocking this would take away, without
// doing any of it. Asked before every block that the client confirms.
blocklistRouter.post("/preview", async (req, res) => {
  const parsed = blockSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: firstProblem(parsed.error) });
  try {
    res.json(previewOf(await planBlock(currentUserId(req), parsed.data)));
  } catch (error) {
    if (error instanceof BlockError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

// POST /blocked - block it, and remove what the preview said would go.
blocklistRouter.post("/", async (req, res) => {
  const parsed = blockSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: firstProblem(parsed.error) });
  try {
    const { item, removed } = await applyBlock(currentUserId(req), parsed.data);
    res.status(201).json({ item: item.toJSON(), removed });
  } catch (error) {
    if (error instanceof BlockError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

// DELETE /blocked/:id - unblock. New messages about it are kept again;
// what blocking removed does not come back.
blocklistRouter.delete("/:id", validObjectIdParam("id"), async (req, res) => {
  const removed = await unblock(currentUserId(req), req.params.id);
  if (!removed) return res.status(404).json({ error: "Not found" });
  res.status(204).end();
});
