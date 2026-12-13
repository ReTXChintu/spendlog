import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Icon } from "../../components/Icon";
import { api } from "../../lib/api";
import { formatMoney, formatMoneyShort, istToday } from "../../lib/format";
import { Gain, Loading, Modal, Sparkline, formatIsoDay, rupeesText, toMinor, useAction, useLoad } from "./kit";
import { MetalHolding, MetalPurity, MetalSignal, MetalsView, signedPercent } from "./types";

const PURITY_LABEL: Record<MetalPurity, string> = { "24K": "24K gold", "22K": "22K gold", "18K": "18K gold", SILVER: "Silver" };
const KIND_LABEL: Record<MetalHolding["kind"], string> = { DIGITAL: "Digital", JEWELLERY: "Jewellery", OTHER: "Coins, bars, other" };

const grams = (value: number) => `${value.toLocaleString("en-IN", { maximumFractionDigits: 4 })} g`;

/** Gold and silver: today's IBJA rates, and what is held. */
export function GoldSection() {
  const rates = useLoad<MetalsView>("/metals");
  const holdings = useLoad<MetalHolding[]>("/metals/holdings");
  const [editing, setEditing] = useState<MetalHolding | "new" | null>(null);
  const navigate = useNavigate();
  const { busy, run } = useAction();

  if (!rates.data || !holdings.data) {
    return <Loading failed={rates.failed ?? holdings.failed} onRetry={() => { rates.reload(); holdings.reload(); }} />;
  }
  const r = rates.data;
  const list = holdings.data;
  const active = list.filter((h) => h.isActive);
  const worth = active.reduce((sum, h) => sum + (h.valueMinor ?? 0), 0);

  return (
    <div className="stack">
      <div className="inv-two">
        <div className="stack inv-grow">
          <div className="card">
            <div className="card-head">
              <h2>Today's rates</h2>
              <span className="meta">
                {r.available ? `${r.isToday ? "Today" : formatIsoDay(r.day)}${r.session ? ` · ${r.session}` : ""} · ${r.source.name}` : "Not out yet"}
              </span>
              <span className="spacer" />
              <label className="inv-check inv-inline">
                <input
                  type="checkbox"
                  checked={r.push}
                  disabled={busy}
                  onChange={(e) =>
                    run(() => api.patch<MetalsView>("/metals/settings", { push: e.target.checked })).then((next) => next && rates.setData(next))
                  }
                />
                <span>Tell me each day's rate</span>
              </label>
            </div>
            {r.available ? (
              <div className="inv-rates">
                <Rate
                  title="Gold, 24K"
                  perGram={r.gold.perGramMinor["24K"]}
                  withGst={r.gold.withGstPerGramMinor}
                  signal={r.gold.signal}
                  history={r.gold.history.map((point) => point.perGramMinor)}
                  extra={`22K ${r.gold.perGramMinor["22K"] === null ? "—" : formatMoney(r.gold.perGramMinor["22K"])} · 18K ${r.gold.perGramMinor["18K"] === null ? "—" : formatMoney(r.gold.perGramMinor["18K"])}`}
                />
                <Rate
                  title="Silver"
                  perGram={r.silver.perGramMinor}
                  withGst={r.silver.withGstPerGramMinor}
                  signal={r.silver.signal}
                  history={r.silver.history.map((point) => point.perGramMinor)}
                  extra={r.silver.perKgMinor === null ? "" : `${formatMoneyShort(r.silver.perKgMinor)} a kg`}
                />
              </div>
            ) : (
              <p className="field-hint">IBJA hasn't published a rate yet. It does on working days, morning and evening.</p>
            )}
          </div>

          <div className="card card-flush">
            <div className="card-head inv-card-head">
              <h2>What you hold</h2>
              {active.length > 0 && <span className="meta">{formatMoneyShort(worth)} today</span>}
              <span className="spacer" />
              <button className="btn btn-primary btn-sm" onClick={() => setEditing("new")}>
                <Icon name="ic-plus" /> Add gold or silver
              </button>
            </div>
            {list.length === 0 ? (
              <p className="inv-empty">
                Nothing yet. Add what you hold — digital gold, jewellery, coins — and any monthly SIP into it. Payments marked as
                buying it add grams at that day's rate.
              </p>
            ) : (
              <div className="inv-rows">
                {list.map((h) => (
                  <div key={h.id}>
                    <div className={`inv-row is-static${h.isActive ? "" : " is-faint"}`}>
                      <button className="inv-row-main inv-plain" onClick={() => navigate(`/investments/gold/${h.id}`)}>
                        <span className="inv-row-title">
                          {h.name}
                          {!h.isActive && <span className="badge badge-neutral inv-inline">Closed</span>}
                        </span>
                        <span className="inv-row-sub">
                          {PURITY_LABEL[h.purity]} · {KIND_LABEL[h.kind]} · {grams(h.grams)}
                          {h.purchases > 0 && ` · ${h.purchases} purchases`}
                          {h.boughtThisMonthGrams > 0 && ` · ${grams(h.boughtThisMonthGrams)} this month`}
                          {h.monthlySipMinor ? ` · SIP ${formatMoneyShort(h.monthlySipMinor)} a month` : h.sipPaused ? " · SIP paused" : ""}
                        </span>
                      </button>
                      <span className="inv-row-end">
                        <span className="num inv-row-value">{h.valueMinor === null ? "—" : formatMoneyShort(h.valueMinor)}</span>
                        <span className="inv-row-sub">
                          <Gain minor={h.gainMinor} />
                        </span>
                      </span>
                      <button className="btn btn-sm btn-ghost" onClick={() => setEditing(h)} aria-label={`Edit ${h.name}`}>
                        <Icon name="ic-pencil" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="stack inv-side">
          <div className="card card-dashed">
            <div className="card-head">
              <h3>How it's worked out</h3>
            </div>
            <p className="field-hint">
              A purchase adds grams at that day's IBJA rate for its purity, with 3% GST — ₹500 of digital gold on a day 24K is
              ₹14,089 a gram comes to 0.0345 g. A jeweller's making charges mean fewer grams, so type them for a piece.
              Everything is valued at today's rate before GST: about what it would sell for.
            </p>
            <p className="field-hint">
              A SIP buys grams the same way each month, and a real payment for it takes the instalment's place. Open a holding
              to change its SIP, skip a month or pause it.
            </p>
            <p className="field-hint">Mark a payment from its editor: Investment, then Gold.</p>
          </div>
        </div>
      </div>

      {editing && (
        <HoldingModal
          holding={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            holdings.reload();
          }}
        />
      )}
    </div>
  );
}

function Rate({
  title,
  perGram,
  withGst,
  signal,
  history,
  extra,
}: {
  title: string;
  perGram: number | null;
  withGst: number | null;
  signal: MetalSignal;
  history: number[];
  extra: string;
}) {
  return (
    <div className="inv-rate">
      <div className="t-label">{title}</div>
      <div className="inv-rate-value num">{perGram === null ? "—" : `${formatMoney(perGram)}/g`}</div>
      <div className="inv-row-sub">
        {withGst !== null && `${formatMoney(withGst)}/g with GST`}
        {signal.changePercent !== null && ` · ${signedPercent(signal.changePercent, 2)} on the day`}
      </div>
      {signal.isGoodDay && signal.belowAveragePercent !== null && (
        <span className="badge badge-good">{signal.belowAveragePercent.toFixed(1)}% below its 30-day average</span>
      )}
      <Sparkline values={history} height={56} />
      {extra && <div className="inv-row-sub">{extra}</div>}
    </div>
  );
}

function HoldingModal({ holding, onClose, onSaved }: { holding: MetalHolding | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(holding?.name ?? "");
  const [purity, setPurity] = useState<MetalPurity>(holding?.purity ?? "24K");
  const [kind, setKind] = useState<MetalHolding["kind"]>(holding?.kind ?? "DIGITAL");
  const [gramsText, setGrams] = useState(holding ? String(holding.openingGrams) : "");
  const [invested, setInvested] = useState(rupeesText(holding?.investedMinor ?? null));
  const [payee, setPayee] = useState(holding?.payee ?? "");
  const [active, setActive] = useState(holding?.isActive ?? true);
  const [runsSip, setRunsSip] = useState(false);
  const [sipAmount, setSipAmount] = useState("");
  const [sipDay, setSipDay] = useState("");
  const [sipStart, setSipStart] = useState(istToday());
  const { busy, error, setError, run } = useAction();

  async function save() {
    const gramsValue = Number.parseFloat(gramsText || "0");
    let sip: { amountMinor: number; dayOfMonth: number; startOn: string } | undefined;
    if (!holding && runsSip) {
      const amountMinor = toMinor(sipAmount);
      const dayOfMonth = Number.parseInt(sipDay, 10);
      if (!amountMinor || amountMinor < 100) return setError("Enter the SIP amount.");
      if (!(dayOfMonth >= 1 && dayOfMonth <= 31)) return setError("The SIP day is a date of the month, 1 to 31.");
      sip = { amountMinor, dayOfMonth, startOn: sipStart };
    }
    const body = holding
      ? { name: name.trim(), kind, openingGrams: gramsValue, payee: payee.trim() || null, isActive: active }
      : { name: name.trim(), purity, kind, grams: gramsValue, investedMinor: toMinor(invested), payee: payee.trim() || null, ...(sip ? { sip } : {}) };
    const done = await run(() => (holding ? api.patch(`/metals/holdings/${holding.id}`, body) : api.post("/metals/holdings", body)));
    if (done !== null) onSaved();
  }

  return (
    <Modal
      title={holding ? "Edit holding" : "Add gold or silver"}
      icon="ic-trophy"
      onClose={onClose}
      error={error}
      sub={holding ? "Grams held at the start; purchases since stay on top." : "What you hold today. Purchases add to it from now."}
      actions={
        <>
          {holding && (
            <button
              className="btn btn-danger-text"
              disabled={busy}
              onClick={async () => {
                if (!window.confirm(`Remove ${holding.name}? Its purchases stay as payments, no longer buying it.`)) return;
                const done = await run(() => api.delete(`/metals/holdings/${holding.id}`));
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
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Digital gold" />
        </label>
        <label className="field">
          <span>Purity</span>
          <select value={purity} disabled={Boolean(holding)} onChange={(e) => setPurity(e.target.value as MetalPurity)}>
            {(Object.keys(PURITY_LABEL) as MetalPurity[]).map((p) => (
              <option key={p} value={p}>
                {PURITY_LABEL[p]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Kind</span>
          <select value={kind} onChange={(e) => setKind(e.target.value as MetalHolding["kind"])}>
            {(Object.keys(KIND_LABEL) as MetalHolding["kind"][]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Grams held{holding ? " at the start" : " today"}</span>
          <input value={gramsText} onChange={(e) => setGrams(e.target.value)} inputMode="decimal" placeholder="0" />
        </label>
        {!holding && (
          <label className="field">
            <span>What it cost (₹, optional)</span>
            <input value={invested} onChange={(e) => setInvested(e.target.value)} inputMode="decimal" />
            <span className="field-hint">Without it, the gain is only known for what's bought from now.</span>
          </label>
        )}
        <label className="field">
          <span>Paid to (optional)</span>
          <input value={payee} onChange={(e) => setPayee(e.target.value)} placeholder="SafeGold" />
          <span className="field-hint">A payment naming them is put down as a purchase as it arrives.</span>
        </label>
        {holding && (
          <label className="field field-wide inv-check">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            <span>Still held</span>
          </label>
        )}
        {!holding && (
          <label className="field field-wide inv-check">
            <input type="checkbox" checked={runsSip} onChange={(e) => setRunsSip(e.target.checked)} />
            <span>I run a SIP into it — an amount each month on the same day</span>
          </label>
        )}
        {!holding && runsSip && (
          <>
            <label className="field">
              <span>SIP amount (₹)</span>
              <input value={sipAmount} onChange={(e) => setSipAmount(e.target.value)} inputMode="decimal" placeholder="1000" />
            </label>
            <label className="field">
              <span>Day of the month</span>
              <input value={sipDay} onChange={(e) => setSipDay(e.target.value)} inputMode="numeric" placeholder="5" />
            </label>
            <label className="field">
              <span>Started on</span>
              <input type="date" value={sipStart} onChange={(e) => setSipStart(e.target.value)} />
            </label>
            <p className="field-hint field-wide">
              Each instalment buys grams at that day's IBJA rate with 3% GST. With grams held today above, the instalments up
              to today are taken as inside them; with 0, every instalment since it started counts.
            </p>
          </>
        )}
      </div>
    </Modal>
  );
}
