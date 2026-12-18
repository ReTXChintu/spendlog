import { ChangeEvent, ReactNode, useEffect, useRef, useState } from "react";
import { ApiError, api } from "../../lib/api";
import { ReceiptReading, Transaction, TransactionItem, TransactionReceipt, TransactionType } from "../../types";
import { Icon } from "../Icon";
import { formatAmount } from "../TransactionRow";
import { Kind } from "./kinds";

/**
 * "Paid for": what a payment bought, under "Paid to" (the merchant). A few
 * lines of name, quantity and price - or one line saying what it was - and
 * the bills it came with: photos or PDFs, which the user's own Gemini key
 * can read the products off. What is read is put in the rows to check, and
 * only saved with the payment.
 *
 * A saved payment's bills go up and come off at once. A new one has no id
 * to hang them on yet, so they wait here and go up right after it is made.
 */

/** As the server takes them (POST /transactions/:id/receipts). */
const MAX_RECEIPTS = 10;
const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
const MAX_ITEMS = 100;
const NAME_MAX = 120;
const QUANTITY_MAX = 40;

interface Row {
  key: number;
  name: string;
  quantity: string;
  /** Rupees, as typed. */
  price: string;
}

interface PendingFile {
  key: number;
  file: File;
}

let nextKey = 1;
const newKey = () => nextKey++;

const rupeesOf = (minor: number) => (minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2));

/** A typed price in paise; null when empty, NaN when it isn't an amount. */
function priceMinor(text: string): number | null {
  const cleaned = text.replace(/[,₹\s]/g, "");
  if (!cleaned) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : Number.NaN;
}

function rowOf(item: TransactionItem): Row {
  return {
    key: newKey(),
    name: item.name,
    quantity: item.quantity ?? "",
    price: item.amountMinor === null || item.amountMinor === undefined ? "" : rupeesOf(item.amountMinor),
  };
}

const isBlank = (row: Row) => !row.name.trim() && !row.quantity.trim() && !row.price.trim();

/** Photos and PDFs only. iPhones' HEIC can arrive with no type at all. */
function fileProblem(file: File): string | null {
  const type = file.type.toLowerCase();
  const heic = /\.(heic|heif)$/i.test(file.name);
  if (!type.startsWith("image/") && type !== "application/pdf" && !heic)
    return `“${file.name}” isn't a photo or a PDF.`;
  if (file.size > MAX_RECEIPT_BYTES) return `“${file.name}” is over 10 MB. Try a smaller photo.`;
  return null;
}

const isPdf = (mimeType: string, fileName: string) => mimeType === "application/pdf" || /\.pdf$/i.test(fileName);

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export interface PaidForArgs {
  transaction: Transaction | null;
  /** The payment's id once there is one: the transaction's, or the one just made. */
  savedId: string | null;
  type: TransactionType;
  kind: Kind;
  totalMinor: number;
  /** What "Paid to" says now, to offer the bill's own name when it differs. */
  merchant: string;
  onUseMerchant: (name: string) => void;
}

export function usePaidFor(args: PaidForArgs) {
  const { transaction, savedId, type, kind, totalMinor, merchant, onUseMerchant } = args;
  const isDebit = type === "DEBIT";
  // A transfer or a card bill only moved money: nothing was bought.
  const applies = isDebit && kind !== "transfer" && kind !== "cardBill";

  // One empty line to start with: often a word is all it needs.
  const [rows, setRows] = useState<Row[]>(() =>
    transaction?.items?.length ? transaction.items.map(rowOf) : [{ key: newKey(), name: "", quantity: "", price: "" }]
  );
  // The row "Add item" just made, which takes the cursor.
  const addedKey = useRef<number | null>(null);
  const [receipts, setReceipts] = useState<TransactionReceipt[]>(transaction?.receipts ?? []);
  const [pending, setPending] = useState<PendingFile[]>([]);
  const [uploading, setUploading] = useState(0);
  const [readingId, setReadingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; merchant: string | null } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  // What the bill took off the items' prices and added on top of them. The
  // items keep the bill's own prices; these make them come to what was paid.
  const [discount, setDiscount] = useState(() =>
    transaction?.itemsDiscountMinor ? rupeesOf(transaction.itemsDiscountMinor) : ""
  );
  const [charges, setCharges] = useState(() =>
    transaction?.itemsChargesMinor ? rupeesOf(transaction.itemsChargesMinor) : ""
  );
  const [showAdjust, setShowAdjust] = useState(
    Boolean(transaction?.itemsDiscountMinor || transaction?.itemsChargesMinor)
  );

  /* ---- the things bought ---- */

  const filled = rows.filter((row) => !isBlank(row));
  const pricedMinor = filled.reduce((sum, row) => {
    const minor = priceMinor(row.price);
    return minor !== null && Number.isFinite(minor) ? sum + minor : sum;
  }, 0);
  const anyPriced = filled.some((row) => priceMinor(row.price) !== null);
  const discountMinor = priceMinor(discount);
  const chargesMinor = priceMinor(charges);
  const validMinor = (minor: number | null) => (minor !== null && Number.isFinite(minor) ? minor : 0);
  const adjusted = validMinor(discountMinor) > 0 || validMinor(chargesMinor) > 0;
  /** What the list comes to with the bill's charges added and its discount taken off. */
  const listedMinor = pricedMinor + validMinor(chargesMinor) - validMinor(discountMinor);
  const overMinor = listedMinor - totalMinor;
  const overText =
    overMinor > 0
      ? `The things listed come to ${formatAmount(listedMinor)}${adjusted ? " after the discount and charges" : ""}, ` +
        `but the payment is ${formatAmount(totalMinor)}. Check the prices.`
      : null;

  function changeRow(key: number, change: Partial<Row>) {
    setRows((list) => list.map((row) => (row.key === key ? { ...row, ...change } : row)));
  }

  function addRow() {
    if (rows.length >= MAX_ITEMS) return;
    const key = newKey();
    addedKey.current = key;
    setRows((list) => [...list, { key, name: "", quantity: "", price: "" }]);
  }

  function removeRow(key: number) {
    setRows((list) => list.filter((row) => row.key !== key));
  }

  /* ---- bills ---- */

  const receiptCount = receipts.length + pending.length;

  async function upload(id: string, file: File): Promise<TransactionReceipt> {
    return api.upload<TransactionReceipt>(`/transactions/${id}/receipts?name=${encodeURIComponent(file.name)}`, file);
  }

  async function pickFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    // The same file picked twice in a row still fires.
    event.target.value = "";
    if (files.length === 0) return;
    setFileError(null);
    setNotice(null);

    const problems: string[] = [];
    let room = MAX_RECEIPTS - receiptCount;
    const accepted: File[] = [];
    for (const file of files) {
      const wrong = fileProblem(file);
      if (wrong) problems.push(wrong);
      else if (room <= 0) problems.push(`A payment can have up to ${MAX_RECEIPTS} bills.`);
      else {
        accepted.push(file);
        room -= 1;
      }
    }

    if (!savedId) {
      setPending((list) => [...list, ...accepted.map((file) => ({ key: newKey(), file }))]);
    } else {
      setUploading((count) => count + accepted.length);
      for (const file of accepted) {
        try {
          const receipt = await upload(savedId, file);
          setReceipts((list) => [...list, receipt]);
        } catch (err) {
          problems.push(`Couldn't attach “${file.name}”: ${err instanceof Error ? err.message : "try again"}`);
        } finally {
          setUploading((count) => count - 1);
        }
      }
    }
    if (problems.length > 0) setFileError(Array.from(new Set(problems)).join(" "));
  }

  async function removeReceipt(receipt: TransactionReceipt) {
    if (!savedId) return;
    setFileError(null);
    try {
      await api.delete(`/transactions/${savedId}/receipts/${receipt.id}`);
      setReceipts((list) => list.filter((other) => other.id !== receipt.id));
    } catch (err) {
      setFileError(err instanceof Error ? err.message : "Couldn't remove that bill.");
    }
  }

  async function readReceipt(receipt: TransactionReceipt) {
    if (!savedId || readingId) return;
    setReadingId(receipt.id);
    setFileError(null);
    setNotice(null);
    try {
      const reading = await api.post<ReceiptReading>(`/transactions/${savedId}/receipts/${receipt.id}/read`);
      const found = reading.items.filter((item) => item.name?.trim());
      if (found.length === 0) {
        setFileError("Nothing to list was found on that bill. Type what it was for instead.");
        return;
      }
      const keep = rows.filter((row) => !isBlank(row));
      const room = MAX_ITEMS - keep.length;
      const added = found.slice(0, Math.max(0, room)).map((item) =>
        rowOf({
          name: item.name.trim().slice(0, NAME_MAX),
          quantity: item.quantity ? item.quantity.slice(0, QUANTITY_MAX) : null,
          amountMinor: item.amountMinor,
        })
      );
      const replaced = keep.length === 0;
      setRows(replaced ? added : [...keep, ...added]);
      // The bill's own discount and charges - over what was typed only when
      // the lines were replaced too.
      if (reading.discountMinor && (replaced || !discount.trim())) setDiscount(rupeesOf(reading.discountMinor));
      if (reading.chargesMinor && (replaced || !charges.trim())) setCharges(rupeesOf(reading.chargesMinor));
      if (reading.discountMinor || reading.chargesMinor) setShowAdjust(true);

      const parts = [
        replaced
          ? `Filled in ${plural(added.length, "item")} from the bill.`
          : `Added ${plural(added.length, "item")} from the bill after the ${plural(keep.length, "one")} already listed.`,
      ];
      if (added.length < found.length) parts.push(`Only the first ${MAX_ITEMS} fit.`);
      if (reading.totalMinor !== null && reading.totalMinor !== reading.paymentMinor)
        parts.push(
          `The bill's total is ${formatAmount(reading.totalMinor)}; the payment is ${formatAmount(reading.paymentMinor)}.`
        );
      parts.push("Check them before saving.");
      const billName = reading.merchant?.trim() || null;
      setNotice({
        text: parts.join(" "),
        merchant: billName && billName.toLowerCase() !== merchant.trim().toLowerCase() ? billName : null,
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 422)
        setFileError("Nothing to list was found on that bill. Type what it was for instead.");
      else setFileError(err instanceof Error ? err.message : "Couldn't read that bill.");
    } finally {
      setReadingId(null);
    }
  }

  /* ---- saving ---- */

  /** Whatever would make the save fail, said the way the server would. */
  function problem(): string | null {
    if (!applies) return null;
    const nameless = filled.find((row) => !row.name.trim());
    if (nameless) return "Name each thing under Paid for, or remove the row.";
    const badPrice = filled.find((row) => Number.isNaN(priceMinor(row.price)));
    if (badPrice) return `Type the price of “${badPrice.name.trim()}” as an amount, like 450.`;
    if (Number.isNaN(discountMinor)) return "Type the discount as an amount, like 500.";
    if (Number.isNaN(chargesMinor)) return "Type the charges as an amount, like 5.";
    if (validMinor(discountMinor) > pricedMinor + validMinor(chargesMinor))
      return `The discount of ${formatAmount(validMinor(discountMinor))} is more than the things listed. Check it.`;
    return overText;
  }

  /** Only a payment has items; an empty list clears them, and the discount and charges with them. */
  function fields(): { items?: TransactionItem[]; itemsDiscountMinor?: number; itemsChargesMinor?: number } {
    if (!isDebit) return {};
    if (!applies) return { items: [], itemsDiscountMinor: 0, itemsChargesMinor: 0 };
    const any = filled.length > 0;
    return {
      items: filled.map((row) => ({
        name: row.name.trim(),
        quantity: row.quantity.trim() || null,
        amountMinor: priceMinor(row.price),
      })),
      itemsDiscountMinor: any ? validMinor(discountMinor) : 0,
      itemsChargesMinor: any ? validMinor(chargesMinor) : 0,
    };
  }

  /**
   * Bills picked before the payment existed, attached now that it does.
   * Any that fail stay picked, so saving again tries them again.
   */
  async function afterSave(id: string): Promise<{ attached: TransactionReceipt[]; failed: string[] }> {
    if (!applies || pending.length === 0) return { attached: [], failed: [] };
    const attached: TransactionReceipt[] = [];
    const failed: string[] = [];
    const left: PendingFile[] = [];
    for (const item of pending) {
      try {
        attached.push(await upload(id, item.file));
      } catch (err) {
        failed.push(`“${item.file.name}”: ${err instanceof Error ? err.message : "try again"}`);
        left.push(item);
      }
    }
    setReceipts((list) => [...list, ...attached]);
    setPending(left);
    return { attached, failed };
  }

  /* ---- the section ---- */

  const section: ReactNode = applies ? (
    <section className="field tx-paidfor" aria-labelledby="tx-paidfor-title">
      <div className="tx-paidfor-head">
        <span id="tx-paidfor-title" className="field-label">
          Paid for
        </span>
        <span className="field-hint">What it bought — list the things, or just say what it was.</span>
      </div>

      {rows.length > 0 && (
        <div className="tx-items" role="group" aria-label="Things bought">
          {rows.map((row, index) => {
            const label = row.name.trim() || `item ${index + 1}`;
            return (
              <div key={row.key} className="tx-item">
                <input
                  className="filter-input tx-item-name"
                  placeholder="What did you buy?"
                  aria-label={`Item ${index + 1}: what was it`}
                  maxLength={NAME_MAX}
                  value={row.name}
                  autoFocus={addedKey.current === row.key}
                  onChange={(e) => changeRow(row.key, { name: e.target.value })}
                />
                <input
                  className="filter-input tx-item-qty"
                  placeholder="Qty"
                  aria-label={`How many or how much of ${label}`}
                  maxLength={QUANTITY_MAX}
                  value={row.quantity}
                  onChange={(e) => changeRow(row.key, { quantity: e.target.value })}
                />
                <input
                  className={`filter-input tx-item-price${Number.isNaN(priceMinor(row.price)) ? " is-invalid" : ""}`}
                  placeholder="₹"
                  inputMode="decimal"
                  aria-label={`Price of ${label}`}
                  aria-invalid={Number.isNaN(priceMinor(row.price)) || undefined}
                  value={row.price}
                  onChange={(e) => changeRow(row.key, { price: e.target.value })}
                />
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => removeRow(row.key)}
                  aria-label={`Remove ${label}`}
                  title="Remove"
                >
                  <Icon name="ic-x" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {showAdjust && (
        <div className="tx-items tx-items-adjust" role="group" aria-label="The bill's discount and charges">
          <div className="tx-item">
            <span className="tx-item-name tx-adjust-label">
              Discount <span className="field-hint">voucher, coupon, cashback</span>
            </span>
            <input
              className={`filter-input tx-item-price${Number.isNaN(discountMinor) ? " is-invalid" : ""}`}
              placeholder="− ₹"
              inputMode="decimal"
              aria-label="Discount taken off the bill"
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
            />
          </div>
          <div className="tx-item">
            <span className="tx-item-name tx-adjust-label">
              Charges <span className="field-hint">taxes added, fees, delivery</span>
            </span>
            <input
              className={`filter-input tx-item-price${Number.isNaN(chargesMinor) ? " is-invalid" : ""}`}
              placeholder="+ ₹"
              inputMode="decimal"
              aria-label="Charges added on the bill"
              value={charges}
              onChange={(e) => setCharges(e.target.value)}
            />
          </div>
        </div>
      )}

      <div className="tx-items-foot">
        <button type="button" className="btn btn-sm" onClick={addRow} disabled={rows.length >= MAX_ITEMS}>
          <Icon name="ic-plus" /> Add item
        </button>
        {!showAdjust && (
          <button type="button" className="btn btn-sm" onClick={() => setShowAdjust(true)}>
            Discount or charges
          </button>
        )}
        {overText ? (
          <p className="form-error tx-inline-error" role="alert">
            {formatAmount(listedMinor)} of {formatAmount(totalMinor)} listed — {formatAmount(overMinor)} more than the
            payment. Check the prices.
          </p>
        ) : anyPriced ? (
          <p className="field-hint">
            {formatAmount(listedMinor)} of {formatAmount(totalMinor)} listed{adjusted ? " after discount and charges" : ""}
          </p>
        ) : null}
      </div>

      <div className="tx-bills">
        <div className="tx-bills-actions">
          <label className={`btn btn-sm tx-file-btn${receiptCount >= MAX_RECEIPTS ? " is-disabled" : ""}`}>
            <Icon name="ic-upload" /> Attach bill or invoice
            <input
              type="file"
              className="sr-only"
              accept="image/*,application/pdf"
              multiple
              disabled={receiptCount >= MAX_RECEIPTS}
              onChange={pickFiles}
            />
          </label>
          <label className={`btn btn-sm tx-file-btn${receiptCount >= MAX_RECEIPTS ? " is-disabled" : ""}`}>
            Take photo
            <input
              type="file"
              className="sr-only"
              accept="image/*"
              capture="environment"
              disabled={receiptCount >= MAX_RECEIPTS}
              onChange={pickFiles}
            />
          </label>
          {uploading > 0 && (
            <span className="field-hint" role="status">
              Attaching {plural(uploading, "bill")}…
            </span>
          )}
        </div>

        {receiptCount > 0 && (
          <ul className="tx-receipts" aria-label="Bills attached">
            {receipts.map((receipt) => (
              <SavedReceipt
                key={receipt.id}
                transactionId={savedId!}
                receipt={receipt}
                reading={readingId === receipt.id}
                busy={readingId !== null}
                onRead={() => void readReceipt(receipt)}
                onRemove={() => removeReceipt(receipt)}
              />
            ))}
            {pending.map((item) => (
              <PendingReceipt
                key={item.key}
                file={item.file}
                onRemove={() => setPending((list) => list.filter((other) => other.key !== item.key))}
              />
            ))}
          </ul>
        )}

        {pending.length > 0 && (
          <p className="field-hint">
            {plural(pending.length, "bill")} will be attached when you save. Save first to read the bill.
          </p>
        )}

        {notice && (
          <div className="tx-paidfor-notice" role="status">
            <Icon name="ic-sparkles" />
            <span className="tx-paidfor-notice-text">{notice.text}</span>
            {notice.merchant && (
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  onUseMerchant(notice.merchant!);
                  setNotice({ ...notice, merchant: null });
                }}
              >
                Use “{notice.merchant}” as Paid to
              </button>
            )}
          </div>
        )}
        {fileError && (
          <p className="form-error tx-inline-error" role="alert">
            {fileError}
          </p>
        )}
      </div>
    </section>
  ) : null;

  return { applies, section, problem, fields, afterSave, hasPending: pending.length > 0 };
}

/* ------------------------------------------------------------------ tiles */

/** An attached bill: its picture (fetched with the session), or a PDF chip. */
function SavedReceipt({
  transactionId,
  receipt,
  reading,
  busy,
  onRead,
  onRemove,
}: {
  transactionId: string;
  receipt: TransactionReceipt;
  reading: boolean;
  busy: boolean;
  onRead: () => void;
  onRemove: () => Promise<void>;
}) {
  const pdf = isPdf(receipt.mimeType, receipt.fileName);
  const path = `/transactions/${transactionId}/receipts/${receipt.id}`;
  const [thumb, setThumb] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  // A PDF is only fetched when opened; its URL lives until the editor closes.
  const pdfUrl = useRef<string | null>(null);

  useEffect(() => {
    if (pdf) return;
    let url: string | null = null;
    let live = true;
    api
      .blob(path)
      .then((blob) => {
        if (!live) return;
        url = URL.createObjectURL(blob);
        setThumb(url);
      })
      .catch(() => live && setFailed("Couldn't open it."));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path, pdf]);

  useEffect(
    () => () => {
      if (pdfUrl.current) URL.revokeObjectURL(pdfUrl.current);
    },
    []
  );

  async function openPdf() {
    // Opened now, while it still counts as the click: after the fetch a
    // browser would take it for a pop-up.
    const tab = window.open("", "_blank");
    try {
      if (!pdfUrl.current) pdfUrl.current = URL.createObjectURL(await api.blob(path));
      if (tab) tab.location.href = pdfUrl.current;
      else setFailed("Allow pop-ups for SpendLog to open the PDF.");
    } catch {
      tab?.close();
      setFailed("Couldn't open it.");
    }
  }

  async function remove() {
    setRemoving(true);
    await onRemove();
    setRemoving(false);
    setConfirming(false);
  }

  return (
    <li className="tx-receipt">
      {pdf ? (
        <button type="button" className="tx-receipt-thumb is-file" onClick={() => void openPdf()} title="Open the PDF">
          <span aria-hidden="true">PDF</span>
          <span className="sr-only">Open {receipt.fileName}</span>
        </button>
      ) : thumb ? (
        <a className="tx-receipt-thumb" href={thumb} target="_blank" rel="noreferrer" title="Open the photo">
          <img src={thumb} alt={`Bill: ${receipt.fileName}`} />
        </a>
      ) : (
        <span className="tx-receipt-thumb is-file" aria-hidden="true">
          {failed ? "!" : "…"}
        </span>
      )}
      <div className="tx-receipt-main">
        <span className="tx-receipt-name" title={receipt.fileName}>
          {receipt.fileName}
        </span>
        {failed && <span className="tx-receipt-sub">{failed}</span>}
        {confirming ? (
          <span className="tx-receipt-actions">
            <span className="tx-receipt-sub">Remove this bill?</span>
            <button type="button" className="btn btn-sm btn-danger-text" onClick={() => void remove()} disabled={removing}>
              {removing ? "Removing…" : "Remove"}
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setConfirming(false)}>
              Keep
            </button>
          </span>
        ) : (
          <span className="tx-receipt-actions">
            <button type="button" className="btn btn-sm" onClick={onRead} disabled={busy} aria-busy={reading || undefined}>
              <Icon name="ic-sparkles" />
              {reading ? "Reading the bill…" : "Read products from the bill"}
            </button>
          </span>
        )}
      </div>
      {!confirming && (
        <button
          type="button"
          className="icon-btn"
          onClick={() => setConfirming(true)}
          aria-label={`Remove ${receipt.fileName}`}
          title="Remove"
          disabled={reading}
        >
          <Icon name="ic-trash" />
        </button>
      )}
    </li>
  );
}

/** A bill picked for a payment not saved yet: shown from the file itself. */
function PendingReceipt({ file, onRemove }: { file: File; onRemove: () => void }) {
  const pdf = isPdf(file.type, file.name);
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    const made = URL.createObjectURL(file);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [file]);

  return (
    <li className="tx-receipt">
      {url && (
        <a
          className={`tx-receipt-thumb${pdf ? " is-file" : ""}`}
          href={url}
          target="_blank"
          rel="noreferrer"
          title={pdf ? "Open the PDF" : "Open the photo"}
        >
          {pdf ? <span aria-hidden="true">PDF</span> : <img src={url} alt={`Bill: ${file.name}`} />}
          {pdf && <span className="sr-only">Open {file.name}</span>}
        </a>
      )}
      <div className="tx-receipt-main">
        <span className="tx-receipt-name" title={file.name}>
          {file.name}
        </span>
        <span className="tx-receipt-sub">Attached when you save · save first to read the bill</span>
      </div>
      <button type="button" className="icon-btn" onClick={onRemove} aria-label={`Remove ${file.name}`} title="Remove">
        <Icon name="ic-x" />
      </button>
    </li>
  );
}
