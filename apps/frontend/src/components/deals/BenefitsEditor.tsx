import { FormEvent, useEffect, useId, useRef, useState } from "react";
import {
  BenefitKind,
  BenefitPeriod,
  CardBenefit,
  perPeriod,
  removeBenefit,
  saveBenefit,
  suggestBenefits,
  useDeals,
} from "../../lib/deals";
import { say } from "../../lib/say";
import { Account } from "../../types";
import { Icon } from "../Icon";
import "../../styles/deals.css";

/** What the user calls a card. */
function cardName(card: Account): string {
  return card.nickname?.trim() || card.bankName;
}

/** What to ask about a card by: the name it is sold under, or the bank and what the user calls it. */
function productGuess(card: Account): string {
  const kept = card.cardProduct?.trim();
  if (kept) return kept;
  const nickname = card.nickname?.trim() ?? "";
  if (!nickname) return card.bankName;
  return nickname.toLowerCase().includes(card.bankName.toLowerCase()) ? nickname : `${card.bankName} ${nickname}`;
}

/**
 * One card's benefits: fill them in with AI, add one by hand, correct or
 * remove any. A benefit AI suggested carries "To check" until it is saved.
 *
 * One dialog with two faces: the card's list, and the form for one benefit.
 * It mirrors the phone's sheets (widgets/deals/benefit_sheet.dart).
 */
export function BenefitsEditor({
  cards,
  accountId,
  onClose,
}: {
  /** The user's credit cards. Never empty. */
  cards: Account[];
  /** The card to open on; the first one otherwise. */
  accountId?: string;
  onClose: () => void;
}) {
  const { deals } = useDeals();
  const [cardId, setCardId] = useState(() => (cards.find((card) => card.id === accountId) ?? cards[0]).id);
  const card = cards.find((item) => item.id === cardId) ?? cards[0];
  const [product, setProduct] = useState(() => productGuess(card));
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState<{ text: string; problem: boolean } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  /** The form: null is the list, { benefit: null } is a new one. */
  const [editing, setEditing] = useState<{ benefit: CardBenefit | null } | null>(null);
  const dialog = useRef<HTMLDivElement | null>(null);
  const productId = useId();

  const benefits = (deals?.benefits ?? []).filter((benefit) => benefit.accountId === card.id);

  // Escape steps back from the form to the list, and from the list out.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (editing) setEditing(null);
      else onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [editing, onClose]);

  // Focus comes into the dialog when it opens and goes back to whatever opened it.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    return () => opener?.focus?.();
  }, []);

  // Back on the list after the form: focus returns to the dialog, not the page behind.
  const wasEditing = useRef(false);
  useEffect(() => {
    if (wasEditing.current && !editing) dialog.current?.focus();
    wasEditing.current = editing !== null;
  }, [editing]);

  function pick(next: Account) {
    setCardId(next.id);
    setProduct(productGuess(next));
    setNote(null);
  }

  async function suggest() {
    setAsking(true);
    setNote(null);
    const { suggested, problem } = await suggestBenefits(card.id, product);
    setAsking(false);
    setNote(
      problem
        ? { text: problem, problem: true }
        : {
            text:
              suggested === 0
                ? "AI did not find anything it was sure this card gives. Check the card's name, or add one by hand."
                : `AI filled in ${suggested}. Check each against your card and open it to confirm or correct.`,
            problem: false,
          }
    );
  }

  async function remove(benefit: CardBenefit) {
    setRemoving(benefit.id);
    const problem = await removeBenefit(benefit);
    setRemoving(null);
    if (problem) say(problem);
    else dialog.current?.focus();
  }

  const title = editing ? (editing.benefit ? "Edit benefit" : "Add a benefit") : "Card benefits";

  return (
    <div
      className="overlay"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal modal-wide benefits-modal" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={dialog}>
        <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
          <Icon name="ic-x" />
        </button>

        {editing ? (
          <BenefitForm
            key={editing.benefit?.id ?? "new"}
            accountId={card.id}
            cardName={cardName(card)}
            benefit={editing.benefit}
            onBack={() => setEditing(null)}
          />
        ) : (
          <>
            <h3>Card benefits</h3>
            <div className="modal-sub">What each card gives, and what is left of it</div>

            {cards.length > 1 && (
              <div className="chip-row benefits-cards" role="group" aria-label="Which card">
                {cards.map((item) => (
                  <button type="button" key={item.id} className="chip benefits-chip" aria-pressed={item.id === card.id} onClick={() => pick(item)}>
                    {cardName(item)}
                  </button>
                ))}
              </div>
            )}

            {benefits.length === 0 ? (
              <p className="benefits-none">Nothing added for {cardName(card)} yet.</p>
            ) : (
              <ul className="benefits-list">
                {benefits.map((benefit) => (
                  <li className="benefits-item" key={benefit.id}>
                    <button
                      type="button"
                      className="benefits-open"
                      onClick={() => setEditing({ benefit })}
                      aria-label={`Edit ${benefit.title}${benefit.needsReview ? ", to check" : ""}`}
                    >
                      <span className="benefits-open-title">
                        {benefit.title}
                        {benefit.needsReview && <span className="badge badge-warn">To check</span>}
                      </span>
                      <span className="benefits-open-detail">
                        {benefit.value} · {benefit.detail}
                      </span>
                      {benefit.notes && <span className="benefits-open-notes">{benefit.notes}</span>}
                    </button>
                    <button
                      type="button"
                      className="icon-btn benefits-remove"
                      onClick={() => remove(benefit)}
                      disabled={removing === benefit.id}
                      aria-label={`Remove ${benefit.title}`}
                      title={`Remove ${benefit.title}`}
                    >
                      <Icon name="ic-trash" />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div className="field benefits-product">
              <label className="field-label" htmlFor={productId}>
                The card, as the bank sells it
              </label>
              <input
                id={productId}
                value={product}
                maxLength={80}
                onChange={(event) => setProduct(event.target.value)}
                placeholder="Bank and card name"
                aria-describedby={`${productId}-help`}
              />
              <p className="field-hint" id={`${productId}-help`}>
                For example HDFC Regalia Gold. AI fills in its benefits from this name. They can be wrong for your card, so check
                each one.
              </p>
            </div>

            <div className="benefits-buttons">
              <button type="button" className="btn btn-primary" onClick={suggest} disabled={asking}>
                {asking ? <span className="spinner sm" aria-hidden="true" /> : <Icon name="ic-sparkles" />}
                {asking ? "Asking…" : "Fill in with AI"}
              </button>
              <button type="button" className="btn" onClick={() => setEditing({ benefit: null })}>
                <Icon name="ic-plus" /> Add one by hand
              </button>
            </div>

            <div role="status">
              {note && (
                <div className={`callout benefits-note ${note.problem ? "callout-crit" : "callout-info"}`}>
                  <Icon name={note.problem ? "ic-alert-triangle" : "ic-sparkles"} />
                  <p className="callout-body">{note.text}</p>
                </div>
              )}
            </div>

            <div className="modal-actions">
              <button type="button" className="btn" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Paise as rupees, for a field somebody types into. */
function rupeesOf(minor: number | null | undefined): string {
  return minor == null ? "" : String(minor / 100);
}

/** Rupees typed into a field, as paise; null when it is empty or not a number. */
function minorOf(raw: string): number | null {
  const text = raw.trim().replace(/,/g, "");
  if (!text) return null;
  const rupees = Number(text);
  return Number.isFinite(rupees) && rupees >= 0 ? Math.round(rupees * 100) : null;
}

const PERIODS: [BenefitPeriod, string][] = [
  ["MONTH", "Month"],
  ["QUARTER", "Quarter"],
  ["YEAR", "Year"],
];

/** Add a benefit, or correct one. Saving a suggested one confirms it. */
function BenefitForm({
  accountId,
  cardName: name,
  benefit,
  onBack,
}: {
  accountId: string;
  cardName: string;
  /** null means "add a new one". */
  benefit: CardBenefit | null;
  onBack: () => void;
}) {
  const [kind, setKind] = useState<BenefitKind>(benefit?.kind ?? "COUNT");
  const [period, setPeriod] = useState<BenefitPeriod>(benefit?.period ?? "QUARTER");
  const [title, setTitle] = useState(benefit?.title ?? "");
  const [allowance, setAllowance] = useState(benefit?.allowance?.toString() ?? "");
  const [percent, setPercent] = useState(String(benefit?.percent ?? 1));
  const [cap, setCap] = useState(rupeesOf(benefit?.capMinor));
  const [min, setMin] = useState(rupeesOf(benefit?.minTxnMinor));
  const [max, setMax] = useState(rupeesOf(benefit?.maxTxnMinor));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ids = useId();
  const suggested = benefit?.needsReview ?? false;

  function pickKind(next: BenefitKind) {
    setKind(next);
    if (next === "FUEL") {
      if (!title.trim()) setTitle("Fuel surcharge waiver");
      setPeriod("MONTH");
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const named = title.trim();
    const count = /^\d+$/.test(allowance.trim()) ? Number(allowance.trim()) : null;
    if (!named) return setError("Give it a name, such as Domestic lounge visits.");
    if (kind === "COUNT" && (count === null || count < 1)) return setError(`Say how many it gives ${perPeriod(period)}.`);
    if (kind === "COUNT" && count !== null && count > 999) return setError("That is more than a card gives. Use 999 or fewer.");
    const waived = Number(percent.trim());
    if (kind === "FUEL" && percent.trim() && !(Number.isFinite(waived) && waived >= 0 && waived <= 100)) {
      return setError("Waived % is a number from 0 to 100.");
    }
    for (const [label, raw] of [
      [`Most ${perPeriod(period)}`, cap],
      ["Smallest fuel payment", min],
      ["Largest", max],
    ] as const) {
      if (kind === "FUEL" && raw.trim() && minorOf(raw) === null) return setError(`${label} is an amount in rupees, such as 100.`);
    }

    setSaving(true);
    setError(null);
    const fuel = kind === "FUEL";
    const problem = await saveBenefit(
      {
        ...(benefit ? {} : { accountId }),
        kind,
        title: named,
        period,
        allowance: fuel ? null : count,
        percent: fuel ? (percent.trim() ? waived : 1) : null,
        capMinor: fuel ? minorOf(cap) : null,
        minTxnMinor: fuel ? minorOf(min) : null,
        maxTxnMinor: fuel ? minorOf(max) : null,
      },
      benefit?.id
    );
    if (!problem) return onBack();
    setSaving(false);
    setError(problem);
  }

  return (
    <form onSubmit={save} noValidate>
      <h3>{benefit ? "Edit benefit" : "Add a benefit"}</h3>
      <div className="modal-sub">{name}</div>

      {suggested && (
        <div className="callout callout-info benefits-note">
          <Icon name="ic-sparkles" />
          <p className="callout-body">
            AI filled this in from the card's name. Correct anything that is off, then save to confirm it.
          </p>
        </div>
      )}

      {/* What kind it is can only be chosen for a new one. */}
      {!benefit && (
        <div className="seg benefits-seg" role="group" aria-label="What kind of benefit">
          <button type="button" aria-pressed={kind === "COUNT"} onClick={() => pickKind("COUNT")}>
            Counted
          </button>
          <button type="button" aria-pressed={kind === "FUEL"} onClick={() => pickKind("FUEL")}>
            Fuel waiver
          </button>
        </div>
      )}

      <div className="form-grid">
        <div className="field form-row-wide">
          <label className="field-label" htmlFor={`${ids}-name`}>
            Name
          </label>
          <input
            id={`${ids}-name`}
            autoFocus
            value={title}
            maxLength={80}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={kind === "COUNT" ? "Domestic lounge visits" : "Fuel surcharge waiver"}
          />
        </div>

        <div className="field form-row-wide">
          <span className="field-label" id={`${ids}-period`}>
            Starts again every
          </span>
          <div className="seg benefits-seg" role="group" aria-labelledby={`${ids}-period`}>
            {PERIODS.map(([value, label]) => (
              <button type="button" key={value} aria-pressed={period === value} onClick={() => setPeriod(value)}>
                {label}
              </button>
            ))}
          </div>
        </div>

        {kind === "COUNT" ? (
          <div className="field form-row-wide">
            <label className="field-label" htmlFor={`${ids}-count`}>
              How many {perPeriod(period)}
            </label>
            <input
              id={`${ids}-count`}
              value={allowance}
              onChange={(event) => setAllowance(event.target.value)}
              placeholder="3"
              inputMode="numeric"
              aria-describedby={`${ids}-count-help`}
            />
            <p className="field-hint" id={`${ids}-count-help`}>
              Tick one off on Deals each time you use it.
            </p>
          </div>
        ) : (
          <>
            <div className="field">
              <label className="field-label" htmlFor={`${ids}-percent`}>
                Waived %
              </label>
              <input id={`${ids}-percent`} value={percent} onChange={(event) => setPercent(event.target.value)} placeholder="1" inputMode="decimal" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor={`${ids}-cap`}>
                Most {perPeriod(period)} (₹)
              </label>
              <input id={`${ids}-cap`} value={cap} onChange={(event) => setCap(event.target.value)} placeholder="100" inputMode="decimal" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor={`${ids}-min`}>
                Smallest fuel payment (₹)
              </label>
              <input id={`${ids}-min`} value={min} onChange={(event) => setMin(event.target.value)} placeholder="400" inputMode="decimal" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor={`${ids}-max`}>
                Largest (₹)
              </label>
              <input id={`${ids}-max`} value={max} onChange={(event) => setMax(event.target.value)} placeholder="5000" inputMode="decimal" />
            </div>
            <p className="field-hint form-row-wide">
              Worked out from fuel paid on this card. Leave a box empty if the card has no such limit.
            </p>
          </>
        )}
      </div>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      <div className="modal-actions">
        <button type="button" className="btn btn-ghost" onClick={onBack}>
          Back
        </button>
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving ? "Saving…" : suggested ? "Looks right, save" : "Save"}
        </button>
      </div>
    </form>
  );
}
