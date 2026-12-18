import fs from "node:fs/promises";
import path from "node:path";
import { Types } from "mongoose";
import { decryptBytes, encryptBytes, encryptionAvailable } from "../statements/statements.crypto";

/**
 * Bills, invoices and photos of them, on disk and encrypted.
 *
 * Kept the way the statement PDFs are (statements.files.ts) and for the
 * same reasons: a bill names a shop, an address and sometimes a phone
 * number, so it is encrypted with the same key as everything else that
 * would be awkward on a stolen disk; and a few photos a week for a year is
 * far too much to put in Mongo.
 *
 * One file per receipt, named by the receipt's own id - not the payment's,
 * because one payment can have several bills and a receipt can outlive the
 * payment it was first put on when two rows are merged.
 */

const DEFAULT_DIR = path.join(process.cwd(), "data", "receipts");

/** What can be kept: photos the phone takes or has, and PDFs. */
export const RECEIPT_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf"];

/** 10 MB a file: a full-size phone photo, with room to spare. */
export const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;

/** And ten to a payment - a big shop's bill is three photos, not thirty. */
export const MAX_RECEIPTS = 10;

export class ReceiptStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReceiptStoreError";
  }
}

/** Read at call time, so a test can point it at a temporary directory. */
function storeDir(): string {
  return process.env.RECEIPT_FILE_DIR?.trim() || DEFAULT_DIR;
}

function fileFor(receiptId: Types.ObjectId | string): string {
  // Asserted, not assumed: this ends up in a filesystem path.
  const id = receiptId.toString();
  if (!/^[0-9a-f]{24}$/i.test(id)) throw new Error(`Not a receipt id: ${id}`);

  return path.join(storeDir(), `${id}.enc`);
}

/** Whether a receipt can be stored at all. */
export function receiptStoreAvailable(): boolean {
  return encryptionAvailable();
}

/**
 * Keep one receipt's bytes.
 *
 * Unlike a statement, this throws when it cannot: somebody is waiting on
 * the upload, and "saved" when it was not would lose their bill.
 */
export async function saveReceiptFile(receiptId: Types.ObjectId | string, bytes: Buffer): Promise<void> {
  if (!encryptionAvailable()) {
    throw new ReceiptStoreError("The server has no encryption key set, so it can't keep bills. Ask whoever runs it.");
  }

  await fs.mkdir(storeDir(), { recursive: true });

  // Written beside the target and moved into place, so a crash midway
  // leaves no half-file.
  const target = fileFor(receiptId);
  const temporary = `${target}.${process.pid}.part`;

  await fs.writeFile(temporary, encryptBytes(bytes), { mode: 0o600 });
  await fs.rename(temporary, target);
}

/** The bytes back, or null if there is no file or the key no longer opens it. */
export async function readReceiptFile(receiptId: Types.ObjectId | string): Promise<Buffer | null> {
  try {
    return decryptBytes(await fs.readFile(fileFor(receiptId)));
  } catch {
    return null;
  }
}

/** Forget one. A file already gone is a success. */
export async function deleteReceiptFile(receiptId: Types.ObjectId | string): Promise<void> {
  try {
    await fs.unlink(fileFor(receiptId));
  } catch {
    // Already gone, or never there.
  }
}

/**
 * What a file really is, from its first bytes, or null when it is none of
 * the kinds kept. The Content-Type a client sends is a claim; a phone
 * labels a HEIC as a JPEG often enough that the bytes are what to believe,
 * and a file that is not a picture or a PDF at all is refused outright.
 */
export function sniffReceiptType(bytes: Buffer): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "image/png";
  }
  if (bytes.length >= 12 && bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") {
    return "image/webp";
  }
  if (bytes.length >= 5 && bytes.toString("latin1", 0, 5) === "%PDF-") return "application/pdf";
  // HEIC and HEIF: an ISO box whose type is ftyp, with a brand that says so.
  if (bytes.length >= 12 && bytes.toString("latin1", 4, 8) === "ftyp") {
    const brand = bytes.toString("latin1", 8, 12);
    if (["heic", "heix", "hevc", "hevx", "heim", "heis"].includes(brand)) return "image/heic";
    if (["mif1", "msf1"].includes(brand)) return "image/heif";
  }
  return null;
}

/** A file name safe to put in a header and short enough to show. */
export function cleanReceiptName(raw: unknown, mimeType: string): string {
  const fallback = mimeType === "application/pdf" ? "bill.pdf" : `bill.${mimeType.split("/")[1] ?? "jpg"}`;
  if (typeof raw !== "string") return fallback;

  let name = raw;
  try {
    name = decodeURIComponent(raw);
  } catch {
    // Not encoded after all; taken as it is.
  }
  // Only the last part of a path, and nothing that is not printable.
  name = name.split(/[\\/]/).pop() ?? "";
  name = name.replace(/[\u0000-\u001f\u007f"]/g, "").trim().slice(0, 200);
  return name || fallback;
}
