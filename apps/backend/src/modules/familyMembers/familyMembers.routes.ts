import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { currentUserId, requireAuth } from "../../middleware/auth";
import { validObjectIdParam } from "../../middleware/validate";
import { FamilyMember, Transaction } from "../../models";
import { familySpend, memberFields } from "./familyMembers";

/** The user's family members, and what was spent on each. */
export const familyMembersRouter = Router();
familyMembersRouter.use(requireAuth);

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;
const MONTH = /^\d{4}-\d{2}$/;

const memberSchema = z.object({
  /// Left out when a contact is picked: theirs is used.
  name: z.string().trim().max(80).nullable().optional(),
  relation: z.string().trim().min(1, "Say how they're related.").max(40),
  phone: z.string().trim().max(30).nullable().optional(),
  contactId: z.string().regex(OBJECT_ID).nullable().optional(),
});

const firstProblem = (error: z.ZodError) => error.issues[0]?.message ?? "That doesn't look right.";

// GET /family-members?month=YYYY-MM - every member, with what was spent on
// them that month (the user's own month; this one when left out).
familyMembersRouter.get("/", async (req, res) => {
  const month = typeof req.query.month === "string" && MONTH.test(req.query.month) ? req.query.month : undefined;
  res.json(await familySpend(currentUserId(req), month));
});

// POST /family-members
familyMembersRouter.post("/", async (req, res) => {
  const parsed = memberSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: firstProblem(parsed.error) });
  const userId = currentUserId(req);
  const fields = await memberFields(userId, parsed.data);
  if ("error" in fields) return res.status(400).json({ error: fields.error });
  const member = await FamilyMember.create({ userId, ...fields });
  res.status(201).json(member.toJSON());
});

// PATCH /family-members/:id
familyMembersRouter.patch("/:id", validObjectIdParam("id"), async (req, res) => {
  const parsed = memberSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: firstProblem(parsed.error) });
  const userId = currentUserId(req);
  const member = await FamilyMember.findOne({ _id: req.params.id, userId });
  if (!member) return res.status(404).json({ error: "Not found" });
  const { name, relation, phone, contactId } = parsed.data;
  if (name !== undefined) {
    if (!name?.trim()) return res.status(400).json({ error: "Give them a name." });
    member.name = name.trim();
  }
  if (relation !== undefined) member.relation = relation;
  if (phone !== undefined) member.phone = phone?.trim() || null;
  if (contactId !== undefined) member.contactId = contactId ? new Types.ObjectId(contactId) : null;
  await member.save();
  res.json(member.toJSON());
});

// DELETE /family-members/:id - and off every payment that was for them.
familyMembersRouter.delete("/:id", validObjectIdParam("id"), async (req, res) => {
  const userId = currentUserId(req);
  const member = await FamilyMember.findOneAndDelete({ _id: req.params.id, userId });
  if (!member) return res.status(404).json({ error: "Not found" });
  await Transaction.updateMany({ userId, "forFamily.memberId": member._id }, { $pull: { forFamily: { memberId: member._id } } });
  res.status(204).end();
});
