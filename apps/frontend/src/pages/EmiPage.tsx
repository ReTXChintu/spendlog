import { useState } from "react";
import { Icon } from "../components/Icon";
import { StateBlock } from "../components/States";
import { ApiError, api } from "../lib/api";
import { formatMoney, formatMoneyShort, istToday } from "../lib/format";
import { Loading, Modal, formatIsoDay, rupeesText, toMinor, useAction, useLoad } from "./investments/kit";
import { Account } from "../types";
import "../styles/investments.css";

interface Instalment {
  id: string;
  seq: number;
  dueDate: string;
  amountMinor: number;
  status: "DUE" | "PAID" | "SKIPPED" | string;
  transactionId: string | null;
  paidAt: string | null;
  paidBeforeTracking: boolean;
}

interface EmiPlan {
  id: string;
  origin: "CONVERTED" | "EXISTING";
  accountId: { id: string; bankName: string; last4: string | null; nickname?: string | null } | string | null;
  label: string | null;
  principalMinor: number;
  months: number;
  monthlyAmountMinor: number;
  totalPayableMinor: number;
  interestRatePctAnnual: number | null;
  processingFeeMinor: number | null;
  startDate: string;
  status: "ACTIVE" | "CLOSED" | string;
  instalments: Instalment[];
  paidCount: number;
  paidMinor: number;
  paidBeforeTrackingCount: number;
  remainingMinor: number;
  nextDue: { seq: number; dueDate: string; amountMinor: number } | null;
}

const cardName = (plan: EmiPlan) =>
  plan.accountId && typeof plan.accountId === "object"
    ? `${plan.accountId.nickname || plan.accountId.bankName}${plan.accountId.last4 ? ` ·${plan.accountId.last4}` : ""}`
    : "A card";

/**
 * Card EMIs: a purchase turned into monthly instalments, or one that was
 * already running when SpendLog started. Each instalment is matched to the
 * card debit that paid it, or marked paid by hand.
 */
export function EmiPage({ embedded = false }: { embedded?: boolean }) {
  const { data, failed, reload } = useLoad<EmiPlan[]>("/emi");
  const accounts = useLoad<Account[]>("/accounts");
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<EmiPlan | null>(null);
  const { busy, error, run } = useAction();

  const active = data?.filter((p) => p.status === "ACTIVE") ?? [];
  const monthly = active.reduce((sum, p) => sum + (p.nextDue?.amountMinor ?? 0), 0);
  const remaining = active.reduce((sum, p) => sum + p.remainingMinor, 0);

  const addButton = (
    <button className={`btn ${embedded ? "btn-sm" : "btn-primary"}`} onClick={() => setAdding(true)}>
      <Icon name="ic-plus" /> Add one already running
    </button>
  );
  // Inside Loans & EMIs: a section with its own heading, not a page.
  const Wrapper = embedded ? "div" : "section";
  return (
    <Wrapper className={embedded ? "stack emi-embedded" : "screen inv-screen"}>
      {embedded ? (
        <div className="emi-section-head">
          <h2 className="section-title">Card EMIs</h2>
          {addButton}
        </div>
      ) : (
        <div className="screen-header">
          <h1 className="screen-title">Card EMIs</h1>
          <div className="screen-actions">{addButton}</div>
        </div>
      )}

      {!data ? (
        <Loading failed={failed} onRetry={reload} />
      ) : data.length === 0 ? (
        <StateBlock
          icon="ic-credit-card"
          title="No EMIs"
          body="Turn a card purchase into an EMI from its editor, or add one that was already running before SpendLog. Each instalment is matched to the card debit that pays it."
        />
      ) : (
        <div className="stack">
          <div className="stat-tiles">
            <div className="stat-tile">
              <p className="label">Running</p>
              <div className="value num">{active.length}</div>
            </div>
            <div className="stat-tile">
              <p className="label">Next instalments</p>
              <div className="value num">{formatMoneyShort(monthly)}</div>
              <div className="foot">One from each running EMI</div>
            </div>
            <div className="stat-tile">
              <p className="label">Still to pay</p>
              <div className="value num">{formatMoneyShort(remaining)}</div>
            </div>
          </div>

          {error && <p className="modal-error">{error}</p>}

          <div className="card card-flush">
            <div className="inv-rows">
              {data.map((plan) => {
                const percent = plan.months > 0 ? Math.round((plan.paidCount / plan.months) * 100) : 0;
                return (
                  <div key={plan.id}>
                    <div className={`inv-row is-static${plan.status === "ACTIVE" ? "" : " is-faint"}`}>
                      <button className="inv-row-main inv-plain" onClick={() => setOpen(open === plan.id ? null : plan.id)}>
                        <span className="inv-row-title">
                          {plan.label || "EMI"}
                          {plan.status !== "ACTIVE" && <span className="badge badge-neutral">Closed</span>}
                          {plan.origin === "EXISTING" && <span className="badge badge-outline">Added by hand</span>}
                        </span>
                        <span className="inv-row-sub">
                          {cardName(plan)} · {formatMoney(plan.monthlyAmountMinor)} × {plan.months} · {plan.paidCount} paid
                          {plan.nextDue && ` · next ${formatIsoDay(plan.nextDue.dueDate.slice(0, 10))}`}
                        </span>
                        <span className="inv-meter inv-emi-meter">
                          <span style={{ width: `${percent}%`, background: "var(--c1)" }} />
                        </span>
                      </button>
                      <span className="inv-row-end">
                        <span className="num inv-row-value">{formatMoneyShort(plan.remainingMinor)}</span>
                        <span className="inv-row-sub">left of {formatMoneyShort(plan.totalPayableMinor)}</span>
                      </span>
                      <button className="btn btn-sm btn-ghost" onClick={() => setEditing(plan)} aria-label="Edit">
                        <Icon name="ic-pencil" />
                      </button>
                    </div>
                    {open === plan.id && (
                      <div className="inv-nested">
                        <dl className="inv-facts inv-facts-tight inv-emi-facts">
                          <dt>Principal</dt>
                          <dd className="num">{formatMoney(plan.principalMinor)}</dd>
                          {plan.interestRatePctAnnual !== null && (
                            <>
                              <dt>Interest</dt>
                              <dd className="num">{plan.interestRatePctAnnual}% a year</dd>
                            </>
                          )}
                          {plan.processingFeeMinor ? (
                            <>
                              <dt>Processing fee</dt>
                              <dd className="num">{formatMoney(plan.processingFeeMinor)}</dd>
                            </>
                          ) : null}
                          <dt>Total</dt>
                          <dd className="num">{formatMoney(plan.totalPayableMinor)}</dd>
                        </dl>
                        {plan.instalments.map((i) => (
                          <div key={i.id} className="inv-row is-static">
                            <span className="inv-cal-day num">{i.seq}</span>
                            <span className="inv-row-main">
                              <span className="inv-row-title">{formatIsoDay(i.dueDate.slice(0, 10))}</span>
                              <span className="inv-row-sub">
                                {i.status === "PAID"
                                  ? i.paidBeforeTracking
                                    ? "Paid before SpendLog"
                                    : i.transactionId
                                      ? "Paid — matched to the card debit"
                                      : "Marked paid"
                                  : i.status === "SKIPPED"
                                    ? "Not owed — closed early"
                                    : i.dueDate.slice(0, 10) < istToday()
                                      ? "Due, no debit seen"
                                      : "Due"}
                              </span>
                            </span>
                            <span className="num inv-row-value">{formatMoney(i.amountMinor)}</span>
                            {i.status === "DUE" && (
                              <button
                                className="btn btn-sm"
                                disabled={busy}
                                onClick={() => run(() => api.post(`/emi/instalments/${i.id}/pay`, {})).then((done) => done !== null && reload())}
                              >
                                Mark paid
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {adding && (
        <ExistingModal
          accounts={(accounts.data ?? []).filter((a) => a.accountType === "CARD")}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            reload();
          }}
        />
      )}
      {editing && (
        <EditModal
          plan={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </Wrapper>
  );
}

function EditModal({ plan, onClose, onSaved }: { plan: EmiPlan; onClose: () => void; onSaved: () => void }) {
  const [label, setLabel] = useState(plan.label ?? "");
  const [monthly, setMonthly] = useState(rupeesText(plan.monthlyAmountMinor));
  const { busy, error, run } = useAction();
  const save = async (body: Record<string, unknown>) => {
    const done = await run(() => api.patch(`/emi/${plan.id}`, body));
    if (done !== null) onSaved();
  };
  return (
    <Modal
      title={plan.label || "EMI"}
      icon="ic-credit-card"
      onClose={onClose}
      error={error}
      actions={
        <>
          <button
            className="btn btn-danger-text"
            disabled={busy}
            onClick={async () => {
              if (!window.confirm("Delete this EMI? The purchase goes back to being one payment.")) return;
              const done = await run(() => api.delete(`/emi/${plan.id}`));
              if (done !== null) onSaved();
            }}
          >
            Delete
          </button>
          {plan.status === "ACTIVE" && (
            <button
              className="btn"
              disabled={busy}
              onClick={() => window.confirm("Close it early? What's left stops being owed.") && save({ status: "CLOSED" })}
            >
              Close early
            </button>
          )}
          <span className="spacer" />
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={busy}
            onClick={() =>
              save({
                label: label.trim() || null,
                ...(plan.origin === "EXISTING" && toMinor(monthly) !== plan.monthlyAmountMinor ? { monthlyAmountMinor: toMinor(monthly) } : {}),
              })
            }
          >
            Save
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label className="field">
          <span>Name</span>
          <input autoFocus value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Phone on EMI" />
        </label>
        <label className="field">
          <span>Each month (₹)</span>
          <input value={monthly} disabled={plan.origin !== "EXISTING"} onChange={(e) => setMonthly(e.target.value)} inputMode="decimal" />
          {plan.origin !== "EXISTING" && <span className="field-hint">From the statement. Delete it and convert again to change it.</span>}
        </label>
      </div>
    </Modal>
  );
}

/** An EMI that was already running when SpendLog started. */
function ExistingModal({ accounts, onClose, onSaved }: { accounts: Account[]; onClose: () => void; onSaved: () => void }) {
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [label, setLabel] = useState("");
  const [months, setMonths] = useState("");
  const [monthly, setMonthly] = useState("");
  const [principal, setPrincipal] = useState("");
  const [rate, setRate] = useState("");
  const [fee, setFee] = useState("");
  const [paid, setPaid] = useState("0");
  const [nextDue, setNextDue] = useState(istToday());
  const { busy, error, setError, run } = useAction();

  async function save(force = false) {
    const body = {
      accountId,
      label: label.trim(),
      months: Number.parseInt(months, 10),
      monthlyAmountMinor: toMinor(monthly),
      principalMinor: toMinor(principal),
      interestRatePctAnnual: rate ? Number.parseFloat(rate) : null,
      processingFeeMinor: toMinor(fee),
      paidCount: Number.parseInt(paid, 10) || 0,
      nextDueDate: `${nextDue}T12:00:00+05:30`,
      force,
    };
    setError(null);
    try {
      await api.post("/emi", body);
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && window.confirm(`${err.message} Add it anyway?`)) return save(true);
      await run(() => Promise.reject(err));
    }
  }

  return (
    <Modal
      title="Add an EMI already running"
      icon="ic-credit-card"
      onClose={onClose}
      error={error}
      sub="One that started before SpendLog. The months since tracking began look for the debits that already came; the ones before are marked paid."
      actions={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy || !accountId || !label.trim() || !months || !monthly} onClick={() => save()}>
            Add
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label className="field">
          <span>Card</span>
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            {accounts.length === 0 && <option value="">No cards</option>}
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.nickname || a.bankName}
                {a.last4 ? ` ·${a.last4}` : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>What for</span>
          <input autoFocus value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Laptop" />
        </label>
        <label className="field">
          <span>Months in all</span>
          <input value={months} onChange={(e) => setMonths(e.target.value)} inputMode="numeric" placeholder="12" />
        </label>
        <label className="field">
          <span>Each month (₹)</span>
          <input value={monthly} onChange={(e) => setMonthly(e.target.value)} inputMode="decimal" />
        </label>
        <label className="field">
          <span>Already paid</span>
          <input value={paid} onChange={(e) => setPaid(e.target.value)} inputMode="numeric" />
        </label>
        <label className="field">
          <span>Next one due</span>
          <input type="date" value={nextDue} onChange={(e) => setNextDue(e.target.value)} />
        </label>
        <label className="field">
          <span>Principal (₹, optional)</span>
          <input value={principal} onChange={(e) => setPrincipal(e.target.value)} inputMode="decimal" />
        </label>
        <label className="field">
          <span>Interest, % a year (optional)</span>
          <input value={rate} onChange={(e) => setRate(e.target.value)} inputMode="decimal" />
        </label>
        <label className="field">
          <span>Processing fee (₹, optional)</span>
          <input value={fee} onChange={(e) => setFee(e.target.value)} inputMode="decimal" />
        </label>
      </div>
    </Modal>
  );
}
