import { z } from "zod";
import { isMonth, MIN_SIP_MINOR, SipPlan, sipToStore } from "./funds.sip";

/**
 * What a request may say about a SIP, the same for a fund and for gold or
 * silver: the SIP itself, and the changes made to it later - a step-up, a
 * month skipped, a pause. funds.sip.ts says how each is read.
 */

export const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
export const month = z.string().refine(isMonth, "Use YYYY-MM");

export const sipAmount = z.number().int().min(MIN_SIP_MINOR, "Each SIP amount has to be at least ₹1.");
export const sipDay = z.number().int().min(1).max(31);

const stepSchema = z.object({ fromOn: day, amountMinor: sipAmount, dayOfMonth: sipDay.nullable().optional() });
const pauseSchema = z
  .object({ fromOn: day, toOn: day.nullable().optional() })
  .refine((pause) => !pause.toOn || pause.toOn >= pause.fromOn, { message: "A pause can't end before it starts." });

/**
 * A SIP: what it started at (`amountMinor`), and its history - every
 * change of amount (`steps`, all of them or only those after the start),
 * months skipped and runs paused.
 */
export const sipSchema = z
  .object({
    amountMinor: sipAmount.optional(),
    dayOfMonth: sipDay,
    startOn: day,
    endOn: day.nullable().optional(),
    active: z.boolean().optional(),
    steps: z.array(stepSchema).max(240).optional(),
    skips: z.array(month).max(600).optional(),
    pauses: z.array(pauseSchema).max(120).optional(),
  })
  .refine((sip) => !sip.endOn || sip.endOn >= sip.startOn, { message: "The SIP can't end before it starts." });

/** A request's SIP as stored, or what's wrong with it. null clears it. */
export function storeSip(sip: z.infer<typeof sipSchema> | null, today: string, stored?: SipPlan | null) {
  if (!sip) return { sip: null };
  const result = sipToStore(sip, today, stored);
  return "error" in result ? { error: result.error } : { sip: result };
}

/** The amount from a month on: a step-up or step-down. */
export const changeSchema = z.object({ fromOn: day, amountMinor: sipAmount, dayOfMonth: sipDay.nullable().optional() });

export const skipSchema = z.object({ month });

export const pauseRequestSchema = z
  .object({ fromOn: day, toOn: day.nullable().optional() })
  .refine((pause) => !pause.toOn || pause.toOn >= pause.fromOn, { message: "A pause can't end before it starts." });

export const resumeSchema = z.object({ fromOn: day.optional() });

/** The first thing wrong with a request, in words. */
export const firstProblem = (error: z.ZodError) => error.issues[0]?.message ?? "That doesn't look right.";
