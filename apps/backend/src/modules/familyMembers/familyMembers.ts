import { Types } from "mongoose";
import { Contact, FamilyMember, FamilyMemberDoc, Transaction } from "../../models";
import { userMonth } from "../budget/budget.months";

/**
 * The user's family, and what was spent on each of them.
 *
 * A payment can be marked as for one family member, or split between
 * several - groceries for the house, half Mother's and half Puku's. Unlike
 * a split with friends nobody owes anything: it is only where the money
 * went, so it counts as the user's spending exactly as before
 * (forFamily never touches countedAmountMinor).
 *
 * A member may be one of the user's contacts, or not. Linked, they take
 * the contact's name and number when they are added; nothing else ties
 * the two, so a contact deleted later leaves the member as they were.
 */

export class FamilyPartError extends Error {}

export interface FamilyPartInput {
  memberId: string;
  amountMinor: number;
}

/** Checked against the payment: the user's own members, each once, no more than it. */
export async function checkFamilyParts(
  userId: Types.ObjectId,
  paymentMinor: number,
  parts: FamilyPartInput[]
): Promise<{ memberId: Types.ObjectId; amountMinor: number }[]> {
  if (parts.length === 0) return [];
  const ids = parts.map((part) => part.memberId);
  if (new Set(ids).size !== ids.length) throw new FamilyPartError("The same family member is on it twice.");
  const known = await FamilyMember.countDocuments({ userId, _id: { $in: ids.map((id) => new Types.ObjectId(id)) } });
  if (known !== ids.length) throw new FamilyPartError("Unknown family member");
  const total = parts.reduce((sum, part) => sum + part.amountMinor, 0);
  if (total > paymentMinor) {
    throw new FamilyPartError(
      `That's ₹${(total / 100).toFixed(2)} for the family, but the payment is ₹${(paymentMinor / 100).toFixed(2)}.`
    );
  }
  return parts.map((part) => ({ memberId: new Types.ObjectId(part.memberId), amountMinor: part.amountMinor }));
}

/** A new member: what was given, filled in from the contact where it was left out. */
export async function memberFields(
  userId: Types.ObjectId,
  input: { name?: string | null; relation: string; phone?: string | null; contactId?: string | null }
): Promise<{ name: string; relation: string; phone: string | null; contactId: Types.ObjectId | null } | { error: string }> {
  let contact = null;
  if (input.contactId) {
    contact = await Contact.findOne({ _id: input.contactId, userId });
    if (!contact) return { error: "Unknown contact" };
  }
  const name = input.name?.trim() || contact?.name;
  if (!name) return { error: "Give them a name, or pick a contact." };
  return {
    name,
    relation: input.relation.trim(),
    phone: input.phone?.trim() || contact?.phone || null,
    contactId: contact?._id ?? null,
  };
}

export interface MemberSpend {
  id: string;
  name: string;
  relation: string;
  phone: string | null;
  contactId: string | null;
  /// What was spent on them in the month asked for, and on how many payments.
  amountMinor: number;
  count: number;
}

/** Every member with what was spent on them in the user's month (`key`, or this one). */
export async function familySpend(userId: Types.ObjectId, key?: string, now = new Date()) {
  const month = await userMonth(userId, key, now);
  const [members, totals] = await Promise.all([
    FamilyMember.find({ userId }).sort({ createdAt: 1 }).lean<FamilyMemberDoc[]>(),
    Transaction.aggregate<{ _id: Types.ObjectId; amountMinor: number; count: number }>([
      { $match: { userId, type: "DEBIT", "forFamily.0": { $exists: true }, occurredAt: { $gte: month.start, $lt: month.end } } },
      { $unwind: "$forFamily" },
      { $group: { _id: "$forFamily.memberId", amountMinor: { $sum: "$forFamily.amountMinor" }, count: { $sum: 1 } } },
    ]),
  ]);
  const byMember = new Map(totals.map((row) => [row._id.toString(), row]));
  const rows: MemberSpend[] = members.map((member) => ({
    id: member._id.toString(),
    name: member.name,
    relation: member.relation,
    phone: member.phone ?? null,
    contactId: member.contactId?.toString() ?? null,
    amountMinor: byMember.get(member._id.toString())?.amountMinor ?? 0,
    count: byMember.get(member._id.toString())?.count ?? 0,
  }));
  return {
    month: { key: month.key, from: month.from, to: month.to },
    totalMinor: rows.reduce((sum, row) => sum + row.amountMinor, 0),
    members: rows,
  };
}

