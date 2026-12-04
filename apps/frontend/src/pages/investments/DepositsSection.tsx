import { useState } from "react";
import { Icon } from "../../components/Icon";
import { api } from "../../lib/api";
import { formatMoney, formatMoneyShort, formatShortDate } from "../../lib/format";
import { Loading, Modal, rupeesText, toMinor, useAction, useLoad } from "./kit";
import { Deposit, DepositList } from "./types";

interface DepositPayment {
  transactionId: string;
  merchant: string | null;
  occurredAt: string;
  paymentMinor: number;
  amountMinor: number;
}

/**
 * RDs and FDs as running totals: what each holds, what goes in a month,
 * and the payments that went in. No interest and no maturity date - the
 * passbook's figure is the one to trust, and can be given any time.
 */
export function DepositsSection() {
  const { data, failed, reload } = useLoad<DepositList>("/deposits");
  const [editing, setEditing] = useState<Deposit | "new" | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  if (!data) return <Loading failed={failed} onRetry={reload} />;

  return (
    <div className="stack">
      <div className="stat-tiles">
        <div className="stat-tile">
          <p className="label">Held in deposits</p>
          <div className="value num">{formatMoneyShort(data.totalMinor)}</div>
          <div className="foot">{data.deposits.filter((d) => d.isActive).length} open</div>
        </div>
        <div className="stat-tile">
          <p className="label">Going in a month</p>
          <div className="value num">{formatMoneyShort(data.monthlyMinor)}</div>
          <div className="foot">Across the RDs</div>
        </div>
      </div>

      <div className="card card-flush">
        <div className="card-head inv-card-head">
          <h2>RDs and FDs</h2>
          <span className="spacer" />
          <button className="btn btn-primary btn-sm" onClick={() => setEditing("new")}>
            <Icon name="ic-plus" /> Add an RD or FD
          </button>
        </div>
        {data.deposits.length === 0 ? (
          <p className="inv-empty">
            None yet. Add one with what it holds today; then marking a payment — Investment, then Deposit — adds to its total.
            One payment can go into several.
          </p>
        ) : (
          <div className="inv-rows">
            {data.deposits.map((d) => (
              <div key={d.id}>
                <div className={`inv-row is-static${d.isActive ? "" : " is-faint"}`}>
                  <button className="inv-row-main inv-plain" onClick={() => setOpen(open === d.id ? null : d.id)}>
                    <span className="inv-row-title">
                      {d.name}
                      <span className="badge badge-ac inv-inline">{d.kind}</span>
                      {!d.isActive && <span className="badge badge-neutral inv-inline">Closed</span>}
                    </span>
                    <span className="inv-row-sub">
                      {[
                        d.institution,
                        d.monthlyMinor ? `${formatMoneyShort(d.monthlyMinor)} a month` : null,
                        d.addedThisMonthMinor ? `${formatMoneyShort(d.addedThisMonthMinor)} in this month` : null,
                        d.lastAddedAt ? `last on ${formatShortDate(d.lastAddedAt)}` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </button>
                  <span className="num inv-row-value">{formatMoneyShort(d.totalMinor)}</span>
                  <button className="btn btn-sm btn-ghost" onClick={() => setEditing(d)} aria-label={`Edit ${d.name}`}>
                    <Icon name="ic-pencil" />
                  </button>
                </div>
                {open === d.id && <Payments depositId={d.id} />}
              </div>
            ))}
          </div>
        )}
      </div>

      {editing && (
        <DepositModal
          deposit={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

function Payments({ depositId }: { depositId: string }) {
  const { data, failed, reload } = useLoad<DepositPayment[]>(`/deposits/${depositId}/payments`);
  if (!data) return <Loading failed={failed} onRetry={reload} />;
  if (data.length === 0) return <p className="inv-empty inv-nested">No payments into it since it was added.</p>;
  return (
    <div className="inv-nested">
      {data.map((p) => (
        <div key={p.transactionId} className="inv-row is-static">
          <span className="inv-row-main">
            <span className="inv-row-title">{p.merchant ?? "Payment"}</span>
            <span className="inv-row-sub">
              {formatShortDate(p.occurredAt)}
              {p.paymentMinor !== p.amountMinor && ` · part of ${formatMoney(p.paymentMinor)}`}
            </span>
          </span>
          <span className="num inv-row-value">{formatMoney(p.amountMinor)}</span>
        </div>
      ))}
    </div>
  );
}

function DepositModal({ deposit, onClose, onSaved }: { deposit: Deposit | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(deposit?.name ?? "");
  const [kind, setKind] = useState<Deposit["kind"]>(deposit?.kind ?? "RD");
  const [institution, setInstitution] = useState(deposit?.institution ?? "");
  const [monthly, setMonthly] = useState(rupeesText(deposit?.monthlyMinor ?? null));
  const [total, setTotal] = useState(rupeesText(deposit?.totalMinor ?? null));
  const [active, setActive] = useState(deposit?.isActive ?? true);
  const { busy, error, setError, run } = useAction();

  async function save() {
    const totalMinor = toMinor(total || "0");
    if (totalMinor === null) return setError("Type what it holds as a number.");
    const common = { name: name.trim(), institution: institution.trim() || null, monthlyMinor: toMinor(monthly) };
    const changedTotal = !deposit || totalMinor !== deposit.totalMinor;
    const done = await run(() =>
      deposit
        ? api.patch(`/deposits/${deposit.id}`, { ...common, isActive: active, ...(changedTotal ? { totalMinor } : {}) })
        : api.post("/deposits", { ...common, kind, totalMinor })
    );
    if (done !== null) onSaved();
  }

  return (
    <Modal
      title={deposit ? `Edit ${deposit.name}` : "Add an RD or FD"}
      icon="ic-piggy-bank"
      onClose={onClose}
      error={error}
      actions={
        <>
          {deposit && (
            <button
              className="btn btn-danger-text"
              disabled={busy}
              onClick={async () => {
                if (!window.confirm(`Remove ${deposit.name}? The payments into it stay, no longer counted towards it.`)) return;
                const done = await run(() => api.delete(`/deposits/${deposit.id}`));
                if (done !== null) onSaved();
              }}
            >
              Remove
            </button>
          )}
          <span className="spacer" />
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy || !name.trim()} onClick={save}>
            Save
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label className="field">
          <span>Name</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Post office RD" />
        </label>
        <label className="field">
          <span>Kind</span>
          <select value={kind} disabled={Boolean(deposit)} onChange={(e) => setKind(e.target.value as Deposit["kind"])}>
            <option value="RD">RD — something every month</option>
            <option value="FD">FD — put in once</option>
          </select>
        </label>
        <label className="field">
          <span>Bank or post office (optional)</span>
          <input value={institution} onChange={(e) => setInstitution(e.target.value)} />
        </label>
        <label className="field">
          <span>Each month (₹, optional)</span>
          <input value={monthly} onChange={(e) => setMonthly(e.target.value)} inputMode="decimal" />
        </label>
        <label className="field">
          <span>What it holds now (₹)</span>
          <input value={total} onChange={(e) => setTotal(e.target.value)} inputMode="decimal" />
          <span className="field-hint">
            {deposit ? "From the passbook, say. Counted from now: payments already in are part of it." : "Payments marked into it add to this."}
          </span>
        </label>
        {deposit && (
          <label className="field field-wide inv-check">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            <span>Still open</span>
          </label>
        )}
      </div>
    </Modal>
  );
}
