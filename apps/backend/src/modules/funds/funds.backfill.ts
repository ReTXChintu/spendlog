import { Types } from "mongoose";
import { runOncePerUser } from "../../backfill";
import { FundCache, FundHolding, FundNav } from "../../models";
import { peerNames, refreshPeers } from "./funds.cache";
import { isBareSchemeName, isDirectPlan, isGrowthOption } from "./funds.sources";

/**
 * Gives every SIP stored as one amount a history of one step.
 *
 * Before steps, a SIP was an amount from its start date; now it is the
 * amounts it ran at, month by month (funds.sip.ts). One step at the old
 * amount from the old start is the same SIP, so no figure moves - units,
 * invested and XIRR come out exactly as they did. Written out rather than
 * only read that way so every SIP has the one shape to edit, though every
 * reader still treats a SIP without steps as that one step, so a row this
 * hasn't reached yet is never wrong.
 */
export const SIP_STEPS_BACKFILL = "sipSteps";
export const SIP_STEPS_BACKFILL_VERSION = 1;

/** One user's pass. Safe to run twice: the second finds nothing to do. */
export async function backfillSipSteps(userId: Types.ObjectId): Promise<number> {
  const result = await FundHolding.collection.updateMany(
    {
      userId,
      sip: { $type: "object" },
      $or: [{ "sip.steps": { $exists: false } }, { "sip.steps": null }, { "sip.steps": { $size: 0 } }],
    },
    [
      {
        $set: {
          "sip.steps": [{ fromOn: "$sip.startOn", amountMinor: "$sip.amountMinor", dayOfMonth: null }],
          "sip.skips": { $ifNull: ["$sip.skips", []] },
          "sip.pauses": { $ifNull: ["$sip.pauses", []] },
        },
      },
    ]
  );
  return result.modifiedCount;
}

/** Every user who has not had this pass yet. Called once at start-up. */
export async function runSipStepsBackfill(): Promise<void> {
  const { users, changed } = await runOncePerUser(SIP_STEPS_BACKFILL, SIP_STEPS_BACKFILL_VERSION, backfillSipSteps);
  if (changed > 0) console.log(`SIP steps backfill: gave ${changed} SIPs across ${users} users a one-step history.`);
}

/**
 * Names the plan of holdings added under a bare scheme name.
 *
 * mfapi copies the few AMFI rows that carry no plan or option ("Motilal
 * Oswal Midcap Fund", four schemes called just that), so a holding added
 * from one was stored as neither direct nor growth: no Direct badge, and
 * its flags hidden. The peer table now works those plans out
 * (inferBarePlans); this gives an existing holding the name the table
 * knows it by, and with it isDirect and isGrowth. One the table doesn't
 * have - a regular or IDCW plan, an ETF - is left as it is.
 *
 * The table on disk may have been built before the plans were worked
 * out, so when it lacks one of the codes it is rebuilt, once a run. When
 * AMFI can't be reached for that, the pass throws, leaving the user for
 * the next start.
 */
export const PLAN_NAMES_BACKFILL = "fundPlanNames";
export const PLAN_NAMES_BACKFILL_VERSION = 1;

let peersRebuilt: Promise<boolean> | null = null;

/** The peer table built afresh, once per run. True when that worked. */
function rebuildPeersOnce(): Promise<boolean> {
  peersRebuilt ??= (async () => {
    const started = new Date();
    await refreshPeers();
    const doc = await FundCache.findOne({ key: "peers" }).select("fetchedAt").lean<{ fetchedAt: Date | null }>();
    return !!doc?.fetchedAt && doc.fetchedAt >= started;
  })();
  return peersRebuilt;
}

/** One user's pass. Safe to run twice: a named holding isn't bare any more. */
export async function backfillPlanNames(userId: Types.ObjectId, rebuild = rebuildPeersOnce): Promise<number> {
  const holdings = await FundHolding.find({ userId }).select("schemeCode schemeName").lean();
  const bare = holdings.filter((holding) => isBareSchemeName(holding.schemeName));
  if (bare.length === 0) return 0;

  const codes = [...new Set(bare.map((holding) => holding.schemeCode))];
  let names = await peerNames(codes);
  if (codes.some((code) => !names.has(code))) {
    if (!(await rebuild())) throw new Error("AMFI couldn't be reached to name the fund plans; trying again next start.");
    names = await peerNames(codes);
  }

  let changed = 0;
  for (const holding of bare) {
    const name = names.get(holding.schemeCode);
    if (!name) continue;
    const result = await FundHolding.updateOne(
      { _id: holding._id },
      { $set: { schemeName: name, isDirect: isDirectPlan(name), isGrowth: isGrowthOption(name) } }
    );
    changed += result.modifiedCount;
    // The stored history too, so the next holding added from it starts right.
    await FundNav.updateOne({ schemeCode: holding.schemeCode, schemeName: holding.schemeName }, { $set: { schemeName: name } });
  }
  return changed;
}

/** Every user who has not had this pass yet. Called once at start-up. */
export async function runPlanNamesBackfill(): Promise<void> {
  const { users, changed } = await runOncePerUser(PLAN_NAMES_BACKFILL, PLAN_NAMES_BACKFILL_VERSION, (userId) => backfillPlanNames(userId));
  if (changed > 0) console.log(`Fund plan names backfill: named the plan of ${changed} holdings across ${users} users.`);
}
