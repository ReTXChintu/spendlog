import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Icon } from "../../components/Icon";
import { StateBlock } from "../../components/States";
import { api } from "../../lib/api";
import { formatMoney, formatMoneyShort, formatShortDate, istToday } from "../../lib/format";
import { Gain, Loading, Modal, formatIsoDay, flagLabel, toMinor, useAction, useLoad } from "./kit";
import { FundPortfolio, FundSearchResult, LinkSuggestions, shortSchemeName, signedPercent } from "./types";

const ASSET_LABEL: Record<string, string> = { equity: "Equity", debt: "Debt", hybrid: "Hybrid", other: "Other" };

/** Mutual funds: the portfolio, each fund, and what's waiting to be linked. */
export function FundsSection() {
  const { data, failed, reload } = useLoad<FundPortfolio>("/funds/portfolio");
  const links = useLoad<LinkSuggestions>("/funds/link-suggestions");
  const [adding, setAdding] = useState(false);
  const navigate = useNavigate();

  if (!data) return <Loading failed={failed} onRetry={reload} />;

  const add = (
    <button className="btn btn-primary" onClick={() => setAdding(true)}>
      <Icon name="ic-plus" /> Add a fund
    </button>
  );
  const addModal = adding && (
    <AddFundModal
      onClose={() => setAdding(false)}
      onAdded={(id) => {
        setAdding(false);
        navigate(`/investments/funds/${id}`);
      }}
    />
  );

  if (data.holdings.length === 0) {
    return (
      <>
        <StateBlock
          icon="ic-trending-up"
          title="Track your mutual funds"
          body="Add a fund with its SIP, or the units you already hold from a statement. Its value follows the NAV every day, and the payments that buy it can be linked so nothing counts twice."
          actions={add}
        />
        {addModal}
      </>
    );
  }

  const t = data.totals;
  return (
    <div className="stack">
      {data.error && (
        <div className="callout callout-warn">
          <Icon name="ic-alert-triangle" />
          <div className="callout-body">NAVs couldn't be refreshed: {data.error} Showing the last ones known.</div>
        </div>
      )}

      <div className="stat-tiles">
        <Tile label="Current value" value={formatMoneyShort(t.valueMinor)} foot={data.lastNavDate ? `NAV of ${formatIsoDay(data.lastNavDate)}` : ""} />
        <Tile label="Invested" value={formatMoneyShort(t.investedMinor)} foot={`${data.holdings.length} ${data.holdings.length === 1 ? "fund" : "funds"}`} />
        <Tile label="Gain" value={<Gain minor={t.gainMinor} percent={t.gainPercent} />} foot={<>Today <Gain minor={t.dayChangeMinor} percent={t.dayChangePercent} /></>} />
        <Tile label="XIRR (a year)" value={signedPercent(t.xirrPercent)} foot="On every rupee, when it went in" />
        <Tile label="SIPs a month" value={formatMoneyShort(t.monthlySipMinor)} foot="Running now" />
      </div>

      <div className="inv-two">
        <div className="card card-flush inv-grow">
          <div className="card-head inv-card-head">
            <h2>Funds</h2>
            <span className="spacer" />
            {add}
          </div>
          <div className="inv-table-wrap">
            <table className="inv-table">
              <thead>
                <tr>
                  <th>Fund</th>
                  <th className="r">Invested</th>
                  <th className="r">Value</th>
                  <th className="r">Gain</th>
                  <th className="r">XIRR</th>
                  <th className="r">SIP</th>
                </tr>
              </thead>
              <tbody>
                {data.holdings.map((h) => (
                  <tr key={h.id} className="inv-click" onClick={() => navigate(`/investments/funds/${h.id}`)}>
                    <td>
                      <div className="inv-fund-name">{shortSchemeName(h.schemeName)}</div>
                      <div className="inv-row-sub">
                        {h.categoryLabel}
                        {h.isRegular && " · Regular"}
                        {h.pendingCount > 0 && ` · ${h.pendingCount} waiting for NAV`}
                      </div>
                      {h.flags.length > 0 && (
                        <div className="chip-row inv-flags">
                          {h.flags.map((flag) => (
                            <span key={flag} className="badge badge-warn">
                              {flagLabel(flag)}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="r num">{formatMoneyShort(h.investedMinor)}</td>
                    <td className="r num">{formatMoneyShort(h.valueMinor)}</td>
                    <td className="r">
                      <Gain minor={h.gainMinor} percent={h.gainPercent} />
                    </td>
                    <td className="r num">{signedPercent(h.xirrPercent)}</td>
                    <td className="r num">
                      {h.sip ? (h.sipPaused ? "Paused" : formatMoneyShort(h.monthlySipMinor)) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="stack inv-side">
          <div className="card">
            <div className="card-head">
              <h2>Allocation</h2>
            </div>
            {data.allocation
              .filter((a) => a.valueMinor > 0)
              .map((a, index) => (
                <div key={a.assetClass} className="inv-alloc">
                  <div className="inv-alloc-head">
                    <span>{ASSET_LABEL[a.assetClass] ?? a.assetClass}</span>
                    <span className="num">{a.percent}% · {formatMoneyShort(a.valueMinor)}</span>
                  </div>
                  <div className="inv-meter">
                    <span style={{ width: `${a.percent}%`, background: `var(--c${(index % 5) + 1})` }} />
                  </div>
                </div>
              ))}
          </div>
          {links.data && (links.data.suggestions.length > 0 || links.data.commitments.length > 0) && (
            <LinkSuggestionsCard links={links.data} portfolio={data} onChanged={() => { reload(); links.reload(); }} />
          )}
        </div>
      </div>
      {addModal}
    </div>
  );
}

function Tile({ label, value, foot }: { label: string; value: React.ReactNode; foot?: React.ReactNode }) {
  return (
    <div className="stat-tile">
      <p className="label">{label}</p>
      <div className="value num">{value}</div>
      {foot && <div className="foot">{foot}</div>}
    </div>
  );
}

const REASON: Record<string, string> = {
  sip_words: "Looks like a fund purchase",
  fund_house: "Names the fund house",
  amount: "Same amount as the SIP",
  amount_near: "Close to the SIP amount",
  day: "On the SIP day",
  day_near: "Near the SIP day",
};

/**
 * Payments that look like a fund's instalments, and SIP fixed costs that
 * could be a fund's. Nothing is linked until it is said to be.
 */
function LinkSuggestionsCard({
  links,
  portfolio,
  onChanged,
}: {
  links: LinkSuggestions;
  portfolio: FundPortfolio;
  onChanged: () => void;
}) {
  const { busy, error, run } = useAction();
  const fundName = (id: string | null) =>
    shortSchemeName(portfolio.holdings.find((h) => h.id === id)?.schemeName ?? "a fund");

  return (
    <div className="card">
      <div className="card-head">
        <h2>To link</h2>
        <span className="badge badge-ac">{links.suggestions.length + links.commitments.length}</span>
      </div>
      <p className="field-hint">Linked, a payment buys units at that day's NAV in place of the month's scheduled instalment. It still counts as spending.</p>
      <div className="inv-rows">
        {links.suggestions.slice(0, 8).map((s) => (
          <div key={s.transactionId} className="inv-row is-static">
            <span className="inv-row-main">
              <span className="inv-row-title">
                {formatMoney(s.amountMinor)} · {formatShortDate(s.occurredAt)}
              </span>
              <span className="inv-row-sub">
                {s.merchant ?? "Payment"} → {shortSchemeName(s.schemeName)} · {s.reasons.map((r) => REASON[r] ?? r).join(", ")}
              </span>
            </span>
            <button
              className="btn btn-sm"
              disabled={busy}
              onClick={() => run(() => api.post(`/funds/holdings/${s.holdingId}/link`, { transactionId: s.transactionId })).then((ok) => ok && onChanged())}
            >
              Link
            </button>
          </div>
        ))}
        {links.commitments.map((c) => (
          <div key={c.commitmentId} className="inv-row is-static">
            <span className="inv-row-main">
              <span className="inv-row-title">{c.name} · {formatMoneyShort(c.amountMinor)} a month</span>
              <span className="inv-row-sub">
                A SIP fixed cost{c.matchedDebits > 0 ? ` with ${c.matchedDebits} payments` : ""}
                {c.suggestedHoldingId ? ` — looks like ${fundName(c.suggestedHoldingId)}` : ""}
              </span>
            </span>
            {c.suggestedHoldingId && (
              <button
                className="btn btn-sm"
                disabled={busy}
                onClick={() =>
                  run(() => api.patch(`/funds/holdings/${c.suggestedHoldingId}`, { commitmentId: c.commitmentId })).then((ok) => ok && onChanged())
                }
              >
                Connect
              </button>
            )}
          </div>
        ))}
      </div>
      {error && <p className="modal-error">{error}</p>}
    </div>
  );
}

/**
 * A fund found by name, with its SIP and the units already held - either
 * or both, or neither for a fund that's only being watched.
 */
function AddFundModal({ onClose, onAdded }: { onClose: () => void; onAdded: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<FundSearchResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState<FundSearchResult | null>(null);
  const [sipAmount, setSipAmount] = useState("");
  const [sipDay, setSipDay] = useState("");
  const [sipStart, setSipStart] = useState(istToday());
  const [units, setUnits] = useState("");
  const [invested, setInvested] = useState("");
  const [asOf, setAsOf] = useState(istToday());
  const [folio, setFolio] = useState("");
  const { busy, error, setError, run } = useAction();

  useEffect(() => {
    if (picked || query.trim().length < 2) {
      setResults(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setSearching(true);
      api
        .get<{ results: FundSearchResult[] }>(`/funds/search?q=${encodeURIComponent(query.trim())}`)
        .then((body) => setResults(body.results))
        .catch(() => setResults([]))
        .finally(() => setSearching(false));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query, picked]);

  async function save() {
    if (!picked) return;
    const sipMinor = toMinor(sipAmount);
    const day = Number.parseInt(sipDay, 10);
    const unitCount = Number.parseFloat(units);
    const investedMinor = toMinor(invested);
    if (sipAmount && (!sipMinor || !(day >= 1 && day <= 31))) return setError("Give the SIP an amount and a day of the month, or leave both empty.");
    if (units && (!(unitCount > 0) || investedMinor === null)) return setError("Give the units held and what they cost, or leave both empty.");
    const body = {
      schemeCode: picked.schemeCode,
      folio: folio.trim() || null,
      sip: sipMinor ? { amountMinor: sipMinor, dayOfMonth: day, startOn: sipStart } : null,
      opening: units ? { units: unitCount, investedMinor, asOf } : null,
    };
    const created = await run(() => api.post<{ id: string }>("/funds/holdings", body));
    if (created) onAdded(created.id);
  }

  return (
    <Modal
      title="Add a fund"
      icon="ic-trending-up"
      wide
      onClose={onClose}
      error={error}
      sub="Find it by name. A SIP adds an instalment every month on its day; units already held come from a statement."
      actions={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={save} disabled={busy || !picked}>
            {busy ? "Adding…" : "Add fund"}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label className="field field-wide">
          <span>Fund</span>
          {picked ? (
            <div className="inv-picked">
              <span>{picked.schemeName}</span>
              <button className="btn btn-sm btn-ghost" onClick={() => setPicked(null)}>
                Change
              </button>
            </div>
          ) : (
            <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Parag Parikh Flexi Cap" />
          )}
        </label>
        {!picked && (
          <div className="field field-wide">
            {searching && <span className="field-hint">Searching…</span>}
            {results && results.length === 0 && <span className="field-hint">Nothing by that name.</span>}
            {results && results.length > 0 && (
              <div className="inv-results">
                {results.slice(0, 12).map((r) => (
                  <button key={r.schemeCode} className="inv-result" onClick={() => setPicked(r)}>
                    <span>{r.schemeName}</span>
                    <span className="chip-row">
                      {r.isDirect && <span className="badge badge-good">Direct</span>}
                      {r.isRegular && <span className="badge badge-warn">Regular</span>}
                      {r.isGrowth && <span className="badge badge-neutral">Growth</span>}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        <label className="field">
          <span>SIP amount (₹)</span>
          <input value={sipAmount} onChange={(e) => setSipAmount(e.target.value)} inputMode="decimal" placeholder="2000" />
        </label>
        <label className="field">
          <span>SIP day of the month</span>
          <input value={sipDay} onChange={(e) => setSipDay(e.target.value)} inputMode="numeric" placeholder="5" />
        </label>
        <label className="field">
          <span>SIP started on</span>
          <input type="date" value={sipStart} max={istToday()} onChange={(e) => setSipStart(e.target.value)} />
        </label>
        <label className="field">
          <span>Folio (optional)</span>
          <input value={folio} onChange={(e) => setFolio(e.target.value)} />
        </label>
        <label className="field">
          <span>Units already held</span>
          <input value={units} onChange={(e) => setUnits(e.target.value)} inputMode="decimal" placeholder="From a statement" />
        </label>
        <label className="field">
          <span>What they cost (₹)</span>
          <input value={invested} onChange={(e) => setInvested(e.target.value)} inputMode="decimal" />
        </label>
        <label className="field">
          <span>As of</span>
          <input type="date" value={asOf} max={istToday()} onChange={(e) => setAsOf(e.target.value)} />
        </label>
      </div>
    </Modal>
  );
}
