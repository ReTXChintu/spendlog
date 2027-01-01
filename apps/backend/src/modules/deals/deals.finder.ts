import { Types } from "mongoose";
import { Account, AccountDoc, Contact, DealFind, Transaction, User } from "../../models";
import { runDailyJob } from "../../jobs/daily";
import { istDayKey, istDayStart } from "../../time";
import { AiError, SEARCH_MODELS, SearchSource, askForJson, askWithSearch, withModel } from "../ai/ai.gemini";
import { decryptPassword } from "../statements/statements.crypto";
import { CleanFind, RawFind, TOP_SHOPS, TOP_SHOPS_DAYS, TOP_SHOPS_FROM, cleanFinds } from "./deals.rules";

/**
 * Looking for offers online: once a morning, with the user's own Gemini
 * key, for the cards they hold and the shops they pay most.
 *
 * Two calls. The first searches and writes down what it found in plain
 * words, with the pages it read. The second turns those notes into figures
 * in a fixed shape - a search and a fixed shape cannot be asked for
 * together on every model that can search. What comes back is still only a
 * claim, so deals.rules.ts throws away everything that does not name a
 * page, a worth and (for a card offer) a card the user holds.
 *
 * Only shop names and card names leave the server. No amounts, no dates,
 * and nobody from the user's contacts.
 */

export const DEAL_FINDER_HOUR_IST = 7;
const JOB_KEY = "dealFinder";
/// A dismissed find is remembered this long, so it does not come back the
/// next morning; after that the offer has changed or gone.
const DISMISSED_KEPT_MS = 60 * 24 * 60 * 60 * 1000;
/// Looking again by hand within this long of the last look is refused: the
/// answer would be the same, and each look spends search queries.
export const LOOK_AGAIN_AFTER_MS = 60 * 60 * 1000;

export interface Finder {
  search(instruction: string, prompt: string): Promise<{ text: string; sources: SearchSource[] }>;
  shape(instruction: string, prompt: string): Promise<{ offers?: RawFind[] }>;
}

const nullable = (type: string) => ({ type, nullable: true });

const FINDS_SCHEMA = {
  type: "OBJECT",
  properties: {
    offers: {
      type: "ARRAY",
      maxItems: 20,
      items: {
        type: "OBJECT",
        properties: {
          title: { type: "STRING", maxLength: 120 },
          merchant: { type: "STRING", nullable: true, maxLength: 80 },
          card: { type: "STRING", nullable: true, maxLength: 12 },
          kind: { type: "STRING", enum: ["COUPON", "CARD_OFFER"] },
          percent: nullable("NUMBER"),
          flatRupees: nullable("NUMBER"),
          maxDiscountRupees: nullable("NUMBER"),
          minSpendRupees: nullable("NUMBER"),
          code: { type: "STRING", nullable: true, maxLength: 30 },
          expiresOn: { type: "STRING", nullable: true, maxLength: 10 },
          source: { type: "INTEGER" },
        },
        required: ["title", "kind", "source"],
      },
    },
  },
  required: ["offers"],
};

const SEARCH_INSTRUCTION = [
  "You look up offers that are running in India today, for one person, using Google Search.",
  "Report only what a page you read during this search says. Never make up a code, a figure or a date: if the page does not state it, leave it out.",
  "Leave out offers that have ended, offers for new customers only, and anything you are not sure is still running.",
  "Write plain text, one offer to a line.",
].join(" ");

const SHAPE_INSTRUCTION = [
  "You are given notes about offers and a numbered list of the pages they were read on.",
  "Turn each offer in the notes into one item. Copy what the notes say; add nothing, and leave a field empty when the notes do not state it.",
  "kind is CARD_OFFER when the offer needs one of the listed cards, otherwise COUPON.",
  "card is the card's label from the notes (C1, C2 ...) or empty. source is the number of the page the offer was read on, or 0 if the notes do not say.",
  "percent is the percentage off or back. flatRupees is a fixed amount off, only when there is no percentage. expiresOn is YYYY-MM-DD or empty.",
  "title is a short label a person would recognise, such as '10% off on Swiggy with HDFC cards'.",
].join(" ");

/** What a card is called when asking about its offers. */
export function cardLabel(card: Pick<AccountDoc, "bankName" | "nickname" | "cardProduct" | "cardNetwork">): string {
  const product = card.cardProduct?.trim();
  if (product) return product;
  const nickname = card.nickname?.trim();
  const name = nickname && !nickname.toLowerCase().includes(card.bankName.toLowerCase()) ? `${card.bankName} ${nickname}` : nickname || card.bankName;
  return card.cardNetwork ? `${name} credit card (${card.cardNetwork})` : `${name} credit card`;
}

export function questionFor(cards: readonly { label: string; name: string }[], shops: readonly string[], today: string): string {
  const lines = [`Today is ${today}. Find offers that are running in India now.`, ""];
  if (cards.length > 0) {
    lines.push("Credit cards this person holds:", ...cards.map((card) => `${card.label}: ${card.name}`), "");
  }
  if (shops.length > 0) {
    lines.push("Shops and apps they pay most:", ...shops.map((shop) => `- ${shop}`), "");
  }
  lines.push("Look for:");
  if (cards.length > 0) lines.push("- bank and card offers for these cards" + (shops.length > 0 ? ", at these shops first" : ""));
  if (shops.length > 0) lines.push("- coupon codes for these shops that any customer can use");
  lines.push(
    "",
    "For each offer write one line with: the shop; the card's label (C1, C2 ...) if it needs that card; what it gives, as a percentage or in rupees, with any cap and any minimum spend; the code, if there is one; the last date, if the page states it; and the website it is on.",
    "At most 15 offers, the most useful first."
  );
  return lines.join("\n");
}

/** The shops paid most often lately, leaving out people the user knows. */
export async function shopsPaidMost(userId: Types.ObjectId, now = new Date()): Promise<{ merchant: string; count: number }[]> {
  const from = new Date(istDayStart(istDayKey(now)).getTime() - TOP_SHOPS_DAYS * 24 * 60 * 60 * 1000);
  const [rows, contacts] = await Promise.all([
    Transaction.aggregate<{ _id: string; name: string; count: number }>([
      {
        $match: {
          userId,
          type: "DEBIT",
          isTransfer: false,
          // Paying a friend back is not shopping.
          isSettlement: { $ne: true },
          merchant: { $nin: [null, ""] },
          occurredAt: { $gte: from, $lte: now },
        },
      },
      { $sort: { occurredAt: 1 } },
      { $group: { _id: { $toLower: "$merchant" }, name: { $last: "$merchant" }, count: { $sum: 1 } } },
      { $match: { count: { $gte: TOP_SHOPS_FROM } } },
      { $sort: { count: -1, _id: 1 } },
      { $limit: TOP_SHOPS * 4 },
    ]),
    Contact.find({ userId }).select("name").lean(),
  ]);

  const people = new Set(contacts.map((contact) => contact.name.trim().toLowerCase()));
  return rows
    .filter((row) => !people.has(row._id.trim()))
    .slice(0, TOP_SHOPS)
    .map((row) => ({ merchant: row.name.trim(), count: row.count }));
}

/** The finder for this user, or null when they have given no Gemini key. */
export async function finderFor(userId: Types.ObjectId): Promise<Finder | null> {
  const user = await User.findById(userId).select("geminiApiKeyEnc geminiModel");
  const key = decryptPassword(user?.geminiApiKeyEnc);
  if (!user || !key) return null;

  const models = [...new Set([user.geminiModel, ...SEARCH_MODELS].filter((model): model is string => Boolean(model)))];
  return {
    // Search is not offered to every key on every model, so each model is
    // tried in turn and only a rejected key ends it early. A refusal for
    // want of allowance (429) says more than a model that is not there, so
    // it is the one reported when both happen.
    async search(instruction, prompt) {
      let last: unknown = null;
      let refused: unknown = null;
      for (const model of models) {
        try {
          return await askWithSearch(key, model, instruction, prompt);
        } catch (error) {
          last = error;
          if (!(error instanceof AiError) || /api key/i.test(error.message)) throw error;
          if (error.status === 429) refused = error;
        }
      }
      throw refused ?? last;
    },
    async shape(instruction, prompt) {
      const { result } = await withModel(user.geminiModel ?? null, (model) =>
        askForJson<{ offers?: RawFind[] }>(key, model, instruction, prompt, FINDS_SCHEMA, undefined, { temperature: 0, maxOutputTokens: 4096 })
      );
      return result;
    },
  };
}

export interface FindResult {
  /// False when nothing was asked: no key, switched off, or nothing to ask about.
  looked: boolean;
  found: number;
  problem: string | null;
}

/** Why a look did not work, in words for the Deals screen. */
export function problemFor(error: unknown): string {
  if (error instanceof AiError && /api key/i.test(error.message)) return error.message;
  // What Google answers when a key has no search allowance: a free key has
  // none, and a paid one can use its month's up.
  if (error instanceof AiError && error.status === 429) {
    return "Gemini would not search the web: this key has no Google Search allowance. A free key has none. Turn on billing for the key in Google AI Studio to get it. The rest of Deals works without it.";
  }
  const why = error instanceof AiError ? ` (${error.message.replace(/\.$/, "")})` : "";
  return `Gemini could not search the web with your key${why}.`;
}

/**
 * One person's look. What it finds replaces yesterday's finds, except the
 * ones they saved or dismissed, which are kept so they are not offered again.
 */
export async function findDeals(userId: Types.ObjectId, now = new Date(), finder?: Finder | null): Promise<FindResult> {
  const using = finder === undefined ? await finderFor(userId) : finder;
  if (!using) return { looked: false, found: 0, problem: null };

  const [cards, shops] = await Promise.all([
    Account.find({ userId, accountType: "CARD", isActive: true }).sort({ createdAt: 1 }),
    shopsPaidMost(userId, now),
  ]);
  if (cards.length === 0 && shops.length === 0) return { looked: false, found: 0, problem: null };

  const labelled = cards.slice(0, 8).map((card, index) => ({ label: `C${index + 1}`, name: cardLabel(card), accountId: card.id as string }));
  const today = istDayKey(now);

  let clean: CleanFind[];
  try {
    const { text, sources } = await using.search(SEARCH_INSTRUCTION, questionFor(labelled, shops.map((shop) => shop.merchant), today));
    // Nothing read, nothing found: an answer with no pages behind it is the
    // model's memory, which is exactly what this must not show.
    if (!text.trim() || sources.length === 0) {
      clean = [];
    } else {
      const pages = sources.map((source, index) => `${index + 1}. ${source.title || "a page"}`).join("\n");
      const shaped = await using.shape(SHAPE_INSTRUCTION, `Notes:\n${text}\n\nPages read:\n${pages}`);
      clean = cleanFinds(Array.isArray(shaped.offers) ? shaped.offers : [], {
        cards: new Map(labelled.map((card) => [card.label, card.accountId])),
        sources,
        today,
      });
    }
  } catch (error) {
    const problem = problemFor(error);
    await User.updateOne({ _id: userId }, { $set: { dealsFoundAt: now, dealsProblem: problem } });
    return { looked: true, found: 0, problem };
  }

  const keys = clean.map((find) => find.key);
  for (const find of clean) {
    const { key, expiresOn, ...fields } = find;
    await DealFind.updateOne(
      { userId, key },
      {
        $set: { ...fields, expiresOn: expiresOn ? new Date(`${expiresOn}T23:59:59+05:30`) : null, foundAt: now },
        $setOnInsert: { userId, key, dismissedAt: null, savedPerkId: null },
      },
      { upsert: true }
    );
  }
  await DealFind.deleteMany({ userId, key: { $nin: keys }, dismissedAt: null, savedPerkId: null });
  await DealFind.deleteMany({ userId, dismissedAt: { $lt: new Date(now.getTime() - DISMISSED_KEPT_MS) } });
  await User.updateOne({ _id: userId }, { $set: { dealsFoundAt: now, dealsProblem: null } });

  const found = await DealFind.countDocuments({ userId, key: { $in: keys }, dismissedAt: null, savedPerkId: null });
  return { looked: true, found, problem: null };
}

/** Everyone with a key who has it on, once a morning. Asked every half hour; runs when due. */
export async function runDealFinder(now = new Date()): Promise<{ ran: boolean; users: number; found: number }> {
  const run = await runDailyJob(JOB_KEY, { hour: DEAL_FINDER_HOUR_IST }, now, async () => {
    const owners = await User.find({ role: { $ne: "KID" }, findDeals: { $ne: false }, geminiApiKeyEnc: { $nin: [null, ""] } }).select("_id");
    let found = 0;
    for (const owner of owners) {
      const result = await findDeals(owner._id, now).catch(() => ({ found: 0 }));
      found += result.found;
    }
    return { users: owners.length, found };
  });
  return run.ran ? { ran: true, ...run.result } : { ran: false, users: 0, found: 0 };
}
