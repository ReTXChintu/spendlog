import express, { NextFunction, Request, Response, Router } from "express";
import { Types } from "mongoose";
import { currentUserId, requireAuth } from "../../middleware/auth";
import { validObjectIdParam } from "../../middleware/validate";
import { Transaction, TransactionReceipt, User } from "../../models";
import { AiError, withModel } from "../ai/ai.gemini";
import { decryptPassword } from "../statements/statements.crypto";
import {
  MAX_RECEIPT_BYTES,
  MAX_RECEIPTS,
  ReceiptStoreError,
  cleanReceiptName,
  deleteReceiptFile,
  readReceiptFile,
  saveReceiptFile,
  sniffReceiptType,
} from "./receipts.files";
import { readBill } from "./receipts.read";

/**
 * Bills and invoices kept against a payment - the "Paid for" part of the
 * editor - and reading what was bought off one.
 *
 * Mounted at /transactions/:transactionId/receipts rather than on
 * /transactions itself, so its auth check and its raw body parser run on
 * these paths and nowhere else.
 */
export const receiptsRouter = Router({ mergeParams: true });
receiptsRouter.use(requireAuth, validObjectIdParam("transactionId"));

const MB = Math.round(MAX_RECEIPT_BYTES / (1024 * 1024));

/**
 * The bytes of one file, as sent - raw, not base64 in JSON and not
 * multipart: a photo of a bill is a few megabytes and either of those
 * would add to it for nothing. Any Content-Type is taken, because a phone
 * sends application/octet-stream as readily as image/jpeg; the bytes are
 * checked for what they really are below.
 */
const rawFile = express.raw({ type: () => true, limit: MAX_RECEIPT_BYTES });

/** Too big is the caller's to fix, and says so rather than a 500. */
function tooBig(err: unknown, _req: Request, res: Response, next: NextFunction) {
  const type = (err as { type?: string } | null)?.type;
  if (type === "entity.too.large") {
    return res.status(413).json({ error: `That file is over ${MB} MB. Take a smaller photo or attach a smaller file.` });
  }
  next(err);
}

/** A receipt as the clients see it. */
function receiptJson(receipt: TransactionReceipt) {
  return {
    id: receipt._id.toString(),
    fileName: receipt.fileName,
    mimeType: receipt.mimeType,
    size: receipt.size,
    uploadedAt: receipt.uploadedAt,
  };
}

/**
 * POST /transactions/:transactionId/receipts?name=bill.jpg — one file, raw.
 *
 * The name can come as ?name= or an X-File-Name header, URL-encoded either
 * way. Answers 201 with the receipt.
 */
receiptsRouter.post("/", rawFile, tooBig, async (req: Request, res: Response) => {
  const userId = currentUserId(req);
  const bytes = req.body;
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
    return res.status(400).json({ error: "Send the file itself as the request body." });
  }

  const mimeType = sniffReceiptType(bytes);
  if (!mimeType) {
    return res.status(415).json({ error: "Only photos (JPEG, PNG, WebP, HEIC) and PDFs can be attached." });
  }

  const payment = await Transaction.findOne({ _id: req.params.transactionId, userId }).select("receipts");
  if (!payment) return res.status(404).json({ error: "Not found" });
  if ((payment.receipts?.length ?? 0) >= MAX_RECEIPTS) {
    return res.status(400).json({ error: `A payment can have up to ${MAX_RECEIPTS} bills. Remove one first.` });
  }

  const receipt: TransactionReceipt = {
    _id: new Types.ObjectId(),
    fileName: cleanReceiptName(req.query.name ?? req.headers["x-file-name"], mimeType),
    mimeType,
    size: bytes.length,
    uploadedAt: new Date(),
  };

  try {
    await saveReceiptFile(receipt._id, bytes);
  } catch (error) {
    if (error instanceof ReceiptStoreError) return res.status(503).json({ error: error.message });
    throw error;
  }

  // Pushed only while there is still room, so two uploads at once cannot
  // both squeeze in as the tenth.
  const added = await Transaction.updateOne(
    { _id: payment._id, userId, [`receipts.${MAX_RECEIPTS - 1}`]: { $exists: false } },
    { $push: { receipts: receipt } }
  );
  if (added.modifiedCount === 0) {
    await deleteReceiptFile(receipt._id);
    return res.status(400).json({ error: `A payment can have up to ${MAX_RECEIPTS} bills. Remove one first.` });
  }

  res.status(201).json(receiptJson(receipt));
});

/** The payment and one of its receipts, or null for either missing. */
async function findReceipt(req: Request) {
  const payment = await Transaction.findOne({
    _id: req.params.transactionId,
    userId: currentUserId(req),
  }).select("receipts amountMinor");
  const receipt = payment?.receipts.find((entry) => entry._id.toString() === req.params.receiptId) ?? null;
  return payment && receipt ? { payment, receipt } : null;
}

// GET /transactions/:transactionId/receipts/:receiptId — the file itself.
receiptsRouter.get("/:receiptId", validObjectIdParam("receiptId"), async (req, res) => {
  const found = await findReceipt(req);
  if (!found) return res.status(404).json({ error: "Not found" });

  const bytes = await readReceiptFile(found.receipt._id);
  if (!bytes) return res.status(404).json({ error: "That bill's file is missing on the server." });

  const name = found.receipt.fileName;
  res.setHeader("Content-Type", found.receipt.mimeType);
  // A bill is nobody's to cache: not a proxy's, and not the browser's
  // after the tab is closed.
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader(
    "Content-Disposition",
    `inline; filename="${name.replace(/[^\w.\- ]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`
  );
  res.send(bytes);
});

// DELETE /transactions/:transactionId/receipts/:receiptId
receiptsRouter.delete("/:receiptId", validObjectIdParam("receiptId"), async (req, res) => {
  const userId = currentUserId(req);
  const found = await findReceipt(req);
  if (!found) return res.status(404).json({ error: "Not found" });

  await Transaction.updateOne({ _id: found.payment._id, userId }, { $pull: { receipts: { _id: found.receipt._id } } });
  await forgetReceiptFiles(userId, [found.receipt]);
  res.status(204).end();
});

/**
 * POST /transactions/:transactionId/receipts/:receiptId/read — what was
 * bought, read off the bill with the user's own Gemini key.
 *
 * Saves nothing: answers { items, totalMinor, merchant, date, model } for
 * the editor to fill in and the person to check before Save.
 */
receiptsRouter.post("/:receiptId/read", validObjectIdParam("receiptId"), async (req, res) => {
  const userId = currentUserId(req);
  const found = await findReceipt(req);
  if (!found) return res.status(404).json({ error: "Not found" });

  const user = await User.findById(userId).select("geminiApiKeyEnc geminiModel").orFail();
  const key = decryptPassword(user.geminiApiKeyEnc);
  if (!key) return res.status(409).json({ error: "Add a Gemini API key in Settings first." });

  const bytes = await readReceiptFile(found.receipt._id);
  if (!bytes) return res.status(404).json({ error: "That bill's file is missing on the server." });

  try {
    const { result, model } = await withModel(user.geminiModel ?? null, (candidate) =>
      readBill(key, candidate, { mimeType: found.receipt.mimeType, data: bytes })
    );
    if (result.items.length === 0) {
      return res.status(422).json({ error: "Couldn't find anything bought on that bill. Add the items by hand." });
    }
    res.json({ ...result, paymentMinor: found.payment.amountMinor, model });
  } catch (error) {
    if (error instanceof AiError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

/**
 * The files of receipts that have left a payment - taken off it, or gone
 * with it - unless another of the user's rows still has them. One can: a
 * merge carries a bill to the surviving row, and an unmerge gives it back
 * to the restored one as well.
 */
export async function forgetReceiptFiles(userId: Types.ObjectId, receipts: { _id: Types.ObjectId }[]): Promise<void> {
  for (const receipt of receipts) {
    if (await Transaction.exists({ userId, "receipts._id": receipt._id })) continue;
    await deleteReceiptFile(receipt._id);
  }
}
