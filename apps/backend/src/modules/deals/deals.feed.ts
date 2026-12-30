import { Types } from "mongoose";
import { DealFind, DealFindDoc, Perk, User } from "../../models";
import { cardStatuses, pickCards } from "../cards/cards.status";
import { bestMerchantStrength, comparePerks, perkIsLive, perkReach, perkValueMinor } from "../perks/perks.match";
import { benefitsFor } from "./deals.benefits";
import { shopsPaidMost } from "./deals.finder";
import { EXPIRING_DAYS, stripFor } from "./deals.rules";

/**
 * The Deals feed: everything worth knowing before paying, put together in
 * one read. Nothing here asks a model anything - the search runs on its own
 * in the morning - so the feed is as quick as the lookup it sits above.
 *
 * The words on the strip are composed here, not on each client, so the
 * phone and the web cannot say different things about the same coupon.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

const daysUntil = (now: Date, date: Date) => Math.ceil((date.getTime() - now.getTime()) / DAY_MS);

const nameOf = (populated: unknown): string | null => {
  const account = populated as { nickname?: string | null; bankName?: string } | null;
  return account ? account.nickname?.trim() || account.bankName || null : null;
};

/**
 * A find as a screen needs it: what it says, where it was read, and the
 * card it is for by name. Nothing about who it belongs to or how it is kept.
 */
export function findView(find: DealFindDoc, now: Date) {
  return {
    id: find._id.toString(),
    kind: find.kind,
    title: find.title,
    merchant: find.merchant ?? null,
    cardName: nameOf(find.accountId),
    percent: find.percent ?? null,
    flatMinor: find.flatMinor ?? null,
    maxDiscountMinor: find.maxDiscountMinor ?? null,
    minSpendMinor: find.minSpendMinor ?? null,
    code: find.code ?? null,
    expiresOn: find.expiresOn ?? null,
    daysLeft: find.expiresOn ? daysUntil(now, find.expiresOn) : null,
    sourceName: find.sourceName ?? null,
    sourceUrl: find.sourceUrl ?? null,
  };
}

export async function feedFor(userId: Types.ObjectId, now = new Date()) {
  const [perks, cards, shops, finds, benefits, user] = await Promise.all([
    Perk.find({ userId, isActive: true, usedAt: null }).populate("accountId").populate("categoryId").sort({ createdAt: -1 }),
    cardStatuses(userId, now),
    shopsPaidMost(userId, now),
    DealFind.find({ userId, dismissedAt: null, savedPerkId: null }).populate("accountId").sort({ foundAt: -1, _id: 1 }),
    benefitsFor(userId, now),
    User.findById(userId).select("geminiApiKeyEnc findDeals dealsFoundAt dealsProblem"),
  ]);

  const live = perks
    .filter((perk) => perkIsLive(perk, now))
    .map((perk) => ({
      ...perk.toJSON(),
      id: perk._id.toString(),
      isLive: true,
      daysLeft: perk.expiresOn ? daysUntil(now, perk.expiresOn) : null,
      cardName: nameOf(perk.accountId),
      doc: perk,
    }));
  const plain = <T extends { doc: unknown }>({ doc: _doc, ...rest }: T) => rest;

  const expiring = live
    .filter((perk): perk is typeof perk & { daysLeft: number } => perk.daysLeft !== null && perk.daysLeft <= EXPIRING_DAYS)
    .sort((a, b) => a.daysLeft - b.daysLeft);

  // For each shop paid often, the best thing saved that names it.
  const forYou = shops
    .map((shop) => {
      const best = live
        .filter((perk) => perkReach(perk.doc, shop.merchant, null) === "MERCHANT")
        .map((perk) => ({
          perk,
          reach: "MERCHANT" as const,
          strength: bestMerchantStrength(perk.doc.merchants, shop.merchant),
          kind: perk.doc.kind,
          valueMinor: perkValueMinor(perk.doc, null),
          percent: perk.doc.percent,
        }))
        .sort(comparePerks)[0];
      return best ? { merchant: shop.merchant, count: shop.count, perk: best.perk } : null;
    })
    .filter((row): row is NonNullable<typeof row> => row !== null);

  const found = finds
    .filter((find) => !find.expiresOn || find.expiresOn.getTime() >= now.getTime())
    .map((find) => findView(find, now));

  const best = pickCards(cards).best;
  const cardToday = best
    ? { accountId: best.accountId, name: best.name, last4: best.last4, floatDays: best.floatDays, dueOn: best.dueOn }
    : null;

  const strip = stripFor({
    expiring: expiring.map((perk) => ({ id: perk.id, title: perk.title, code: perk.code, cardName: perk.cardName, merchant: perk.merchants[0] ?? null, daysLeft: perk.daysLeft })),
    forYou: forYou.map((row) => ({ id: row.perk.id, title: row.perk.title, code: row.perk.code, cardName: row.perk.cardName, merchant: row.merchant })),
    found,
    benefits: benefits.filter((benefit) => !benefit.needsReview),
    cardToday,
  });

  return {
    strip,
    cardToday,
    /// The shops paid most, offered as one-tap answers to "Where are you paying?"
    places: shops.map((shop) => shop.merchant),
    expiring: expiring.map(plain),
    forYou: forYou.map((row) => ({ merchant: row.merchant, count: row.count, perk: plain(row.perk) })),
    found,
    benefits,
    /// Perks read off a picture, and benefits a model suggested, that
    /// nobody has confirmed yet.
    toReview: perks.filter((perk) => perk.needsReview).length,
    benefitsToReview: benefits.filter((benefit) => benefit.needsReview).length,
    saved: live.length,
    finder: {
      /// Whether there is a Gemini key to look with at all.
      available: Boolean(user?.geminiApiKeyEnc),
      enabled: user?.findDeals !== false,
      lookedAt: user?.dealsFoundAt ?? null,
      problem: user?.dealsProblem ?? null,
    },
  };
}
