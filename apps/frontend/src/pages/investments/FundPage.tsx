import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Icon } from "../../components/Icon";
import { api } from "../../lib/api";
import { formatMoney, formatMoneyShort, formatShortDate, istToday } from "../../lib/format";
import {
  Gain,
  Loading,
  Modal,
  Sparkline,
  flagLabel,
  formatIsoDay,
  formatMonthShort,
  heldFor,
  rupeesText,
  toMinor,
  useAction,
  useLoad,
} from "./kit";
import { FundDetail, FundLedgerEntry, LinkSuggestions, shortSchemeName, signedPercent } from "./types";
import "../../styles/investments.css";

type Dialog = "sip" | "change" | "skip" | "pause" | "settings" | "opening" | "manual" | "link" | "delete" | null;

const KIND_LABEL: Record<string, string> = {
  OPENING: "Units already held",
  SIP_SCHEDULED: "SIP instalment",
  LINKED: "Payment linked",
  MANUAL_BUY: "Bought",
  REDEEM: "Redeemed",
};

const STATUS_LABEL: Record<string, string> = {
  invested: "Invested",
  skipped: "Skipped",
  paused: "Paused",
  pending_nav: "Waiting for NAV",
  upcoming: "Upcoming",
};

/** One mutual fund: its value, its SIP month by month, and every purchase. */
export function FundPage() {
  const { id } = useParams();
  const { data, setData, failed, reload } = useLoad<FundDetail>(`/funds/holdings/${id}`);
  const [dialog, setDialog] = useState<Dialog>(null);
  const { busy, error, run } = useAction();
  const navigate = useNavigate();

  const back = (
    <Link to="/investments?tab=funds" className="btn-link">
      <Icon name="ic-chevron-left" /> Funds
    </Link>
  );
  if (!data) {
    return (
      <section className="screen inv-screen">
        <div className="screen-header">{back}</div>
        <Loading failed={failed} onRetry={reload} />
      </section>
    );
  }

  const h = data;
  const close = () => setDialog(null);
  /** Every change answers with the whole fund, worked out again. */
  const apply = async (work: () => Promise<FundDetail>) => {
    const next = await run(work);
    if (next) {
      setData(next);
      close();
    }
  };
  const charge = h.purchaseCharge;
  const chargeLabel = charge
    ? charge.fixedMinor
      ? `${formatMoney(charge.fixedMinor)} a purchase`
      : `${charge.percent}% a purchase`
    : null;

  return (
    <section className="screen inv-screen">
      <div className="screen-header">
        {back}
        <h1 className="screen-title inv-fund-title">{shortSchemeName(h.schemeName)}</h1>
        <div className="screen-actions">
          <button className="btn" onClick={() => setDialog("manual")}>
            <Icon name="ic-plus" /> Purchase or redemption
          </button>
          <button className="btn" onClick={() => setDialog("link")}>
            <Icon name="ic-link" /> Link a payment
          </button>
        </div>
      </div>

      <div className="chip-row inv-tags">
        <span className={`badge ${h.isDirect ? "badge-good" : "badge-warn"}`}>{h.isDirect ? "Direct" : h.isRegular ? "Regular" : "Plan unknown"}</span>
        {h.isGrowth && <span className="badge badge-neutral">Growth</span>}
        <span className="badge badge-ac">{h.categoryLabel}</span>
        {h.fundHouse && <span className="badge badge-outline">{h.fundHouse}</span>}
        {h.folio && <span className="badge badge-outline">Folio {h.folio}</span>}
        {chargeLabel && <span className="badge badge-outline">Charges {chargeLabel}</span>}
        {h.flags.map((flag) => (
          <span key={flag} className="badge badge-warn">
            {flagLabel(flag)}
          </span>
        ))}
      </div>

      {h.navError && (
        <div className="callout callout-warn">
          <Icon name="ic-alert-triangle" />
          <div className="callout-body">The NAV couldn't be refreshed: {h.navError}</div>
        </div>
      )}

      <div className="inv-two">
        <div className="stack inv-grow">
          <div className="stat-tiles">
            <div className="stat-tile">
              <p className="label">Value today</p>
              <div className="value num">{formatMoneyShort(h.valueMinor)}</div>
              <div className="foot">
                Today <Gain minor={h.dayChangeMinor} percent={h.dayChangePercent} />
              </div>
            </div>
            <div className="stat-tile">
              <p className="label">Invested</p>
              <div className="value num">{formatMoneyShort(h.investedMinor)}</div>
              <div className="foot">{h.units.toFixed(3)} units{h.firstOn ? ` · since ${formatIsoDay(h.firstOn)}` : ""}</div>
            </div>
            <div className="stat-tile">
              <p className="label">Gain</p>
              <div className="value">
                <Gain minor={h.gainMinor} percent={h.gainPercent} />
              </div>
              <div className="foot">{h.realisedGainMinor ? <>Realised <Gain minor={h.realisedGainMinor} /></> : `Held ${heldFor(h.heldDays)}`}</div>
            </div>
            <div className="stat-tile">
              <p className="label">XIRR (a year)</p>
              <div className="value num">{signedPercent(h.xirrPercent)}</div>
              <div className="foot">
                Fund: 1y {signedPercent(h.returns.oneYearPercent)} · 3y {signedPercent(h.returns.threeYearPercent)}
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <h2>NAV</h2>
              <span className="meta">
                {h.nav ? `₹${h.nav.nav.toFixed(4)} on ${formatIsoDay(h.nav.day)}` : "Not known yet"}
              </span>
            </div>
            <Sparkline values={data.sparkline.map((point) => point.nav)} height={72} />
          </div>

          {data.sipPlan.length > 0 && (
            <div className="card card-flush">
              <div className="card-head inv-card-head">
                <h2>SIP month by month</h2>
              </div>
              <div className="inv-table-wrap">
                <table className="inv-table">
                  <thead>
                    <tr>
                      <th>Month</th>
                      <th>Due</th>
                      <th>Status</th>
                      <th className="r">Planned</th>
                      <th className="r">Paid</th>
                      <th className="r">Units</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...data.sipPlan].reverse().map((m) => (
                      <tr key={m.month}>
                        <td className="inv-nowrap">{formatMonthShort(m.month)}</td>
                        <td className="inv-nowrap">{m.due ? formatIsoDay(m.due) : "—"}</td>
                        <td>
                          <span className={`badge ${m.status === "invested" ? "badge-good" : m.status === "upcoming" ? "badge-neutral" : "badge-warn"}`}>
                            {m.covered ? "In the opening balance" : STATUS_LABEL[m.status] ?? m.status}
                          </span>
                        </td>
                        <td className="r num">{formatMoneyShort(m.plannedMinor)}</td>
                        <td className="r num">{m.actualMinor === null ? "—" : formatMoneyShort(m.actualMinor)}</td>
                        <td className="r num">{m.units === null ? "—" : m.units.toFixed(3)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="card card-flush">
            <div className="card-head inv-card-head">
              <h2>Purchases and redemptions</h2>
              <span className="meta">{data.txns.length}</span>
            </div>
            <div className="inv-rows">
              {data.txns.length === 0 && <p className="inv-empty">Nothing yet. A SIP adds an instalment on its day each month.</p>}
              {data.txns.map((entry, index) => (
                <LedgerRow
                  key={`${entry.kind}-${entry.on}-${entry.txnId ?? entry.transactionId ?? index}`}
                  entry={entry}
                  busy={busy}
                  onUnlink={
                    entry.via === "link" && entry.transactionId
                      ? () => apply(() => api.delete<FundDetail>(`/funds/holdings/${h.id}/link/${entry.transactionId}`))
                      : undefined
                  }
                  onDelete={
                    entry.txnId && (entry.kind === "MANUAL_BUY" || entry.kind === "REDEEM")
                      ? () => apply(() => api.delete<FundDetail>(`/funds/holdings/${h.id}/txns/${entry.txnId}`))
                      : undefined
                  }
                />
              ))}
            </div>
          </div>
        </div>

        <div className="stack inv-side">
          <SipCard detail={h} onOpen={setDialog} busy={busy} apply={apply} />

          <div className="card">
            <div className="card-head">
              <h2>About this fund</h2>
              <span className="spacer" />
              <button className="btn btn-sm" onClick={() => setDialog("settings")}>
                <Icon name="ic-pencil" /> Edit
              </button>
            </div>
            <dl className="inv-facts">
              <dt>Folio</dt>
              <dd>{h.folio ?? "—"}</dd>
              <dt>Charges on each purchase</dt>
              <dd>{chargeLabel ?? "None"}</dd>
              <dt>Units already held</dt>
              <dd>
                {h.opening ? `${h.opening.units} units for ${formatMoneyShort(h.opening.investedMinor)}, as of ${formatIsoDay(h.opening.asOf)}` : "None"}
                <button className="btn-link inv-inline" onClick={() => setDialog("opening")}>
                  {h.opening ? "Change" : "Add"}
                </button>
              </dd>
              <dt>SIP fixed cost</dt>
              <dd>
                {h.commitmentId ? "Connected — its payments count as instalments" : "Not connected"}
                {h.commitmentId && (
                  <button
                    className="btn-link inv-inline"
                    disabled={busy}
                    onClick={() => apply(() => api.patch<FundDetail>(`/funds/holdings/${h.id}`, { commitmentId: null }))}
                  >
                    Disconnect
                  </button>
                )}
              </dd>
            </dl>
            <button className="btn btn-danger-text btn-sm" onClick={() => setDialog("delete")}>
              <Icon name="ic-trash" /> Remove this fund
            </button>
          </div>
        </div>
      </div>

      {error && !dialog && <p className="modal-error">{error}</p>}

      {dialog === "sip" && <SipModal detail={h} onClose={close} apply={apply} busy={busy} error={error} />}
      {dialog === "change" && <ChangeModal detail={h} onClose={close} apply={apply} busy={busy} error={error} />}
      {dialog === "skip" && <SkipModal detail={h} onClose={close} apply={apply} busy={busy} error={error} />}
      {dialog === "pause" && <PauseModal detail={h} onClose={close} apply={apply} busy={busy} error={error} />}
      {dialog === "settings" && <SettingsModal detail={h} onClose={close} apply={apply} busy={busy} error={error} />}
      {dialog === "opening" && <OpeningModal detail={h} onClose={close} apply={apply} busy={busy} error={error} />}
      {dialog === "manual" && <ManualModal detail={h} onClose={close} apply={apply} busy={busy} error={error} />}
      {dialog === "link" && <LinkModal detail={h} onClose={close} apply={apply} busy={busy} error={error} />}
      {dialog === "delete" && (
        <Modal
          title="Remove this fund?"
          icon="ic-trash"
          onClose={close}
          error={error}
          sub="It comes off your portfolio and any goals, with its SIP and the purchases added by hand. The payments that were linked to it stay, still counted as spending."
          actions={
            <>
              <button className="btn btn-ghost" onClick={close}>
                Keep it
              </button>
              <button
                className="btn btn-danger"
                disabled={busy}
                onClick={async () => {
                  const done = await run(() => api.delete(`/funds/holdings/${h.id}`));
                  if (done !== null) navigate("/investments?tab=funds");
                }}
              >
                Remove
              </button>
            </>
          }
        >
          {null}
        </Modal>
      )}
    </section>
  );
}

type Apply = (work: () => Promise<FundDetail>) => Promise<void>;
interface DialogProps {
  detail: FundDetail;
  onClose: () => void;
  apply: Apply;
  busy: boolean;
  error: string | null;
}

function LedgerRow({
  entry,
  busy,
  onUnlink,
  onDelete,
}: {
  entry: FundLedgerEntry;
  busy: boolean;
  onUnlink?: () => void;
  onDelete?: () => void;
}) {
  const detail = [
    formatIsoDay(entry.on),
    !entry.pending && entry.nav !== null && entry.units > 0 ? `${entry.units.toFixed(3)} units at ₹${entry.nav.toFixed(4)}` : null,
    entry.chargeMinor > 0 ? `${formatMoney(entry.amountMinor + entry.chargeMinor)} less ${formatMoney(entry.chargeMinor)} charges` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className={`inv-row is-static${entry.counted || entry.pending ? "" : " is-faint"}`}>
      <span className="inv-row-main">
        <span className="inv-row-title">
          {KIND_LABEL[entry.kind] ?? entry.kind}
          {entry.via === "commitment" && " (SIP fixed cost)"}
          {entry.pending && <span className="badge badge-warn inv-inline">Waiting for NAV</span>}
        </span>
        <span className="inv-row-sub">{detail}</span>
        {entry.note && <span className="inv-row-sub">{entry.note}</span>}
      </span>
      <span className="num inv-row-value">
        {entry.kind === "REDEEM" ? "−" : ""}
        {formatMoney(entry.amountMinor)}
      </span>
      {onUnlink && (
        <button className="btn btn-sm btn-ghost" disabled={busy} onClick={onUnlink} title="Unlink this payment">
          Unlink
        </button>
      )}
      {onDelete && (
        <button className="btn btn-sm btn-ghost" disabled={busy} onClick={onDelete} aria-label="Delete">
          <Icon name="ic-trash" />
        </button>
      )}
    </div>
  );
}

/** The SIP as it stands, and what can be done to it. */
function SipCard({ detail, onOpen, busy, apply }: { detail: FundDetail; onOpen: (dialog: Dialog) => void; busy: boolean; apply: Apply }) {
  const sip = detail.sip;
  const thisMonth = istToday().slice(0, 7);
  if (!sip) {
    return (
      <div className="card">
        <div className="card-head">
          <h2>SIP</h2>
        </div>
        <p className="field-hint">No SIP on this fund. Add one and an instalment is counted on its day each month.</p>
        <button className="btn btn-primary btn-sm" onClick={() => onOpen("sip")}>
          <Icon name="ic-plus" /> Add a SIP
        </button>
      </div>
    );
  }
  const status = detail.sipPaused ? "Paused" : sip.active && (!sip.endOn || sip.endOn >= istToday()) ? "Running" : "Stopped";
  return (
    <div className="card">
      <div className="card-head">
        <h2>SIP</h2>
        <span className={`badge ${status === "Running" ? "badge-good" : "badge-warn"}`}>{status}</span>
        <span className="spacer" />
        <button className="btn btn-sm" onClick={() => onOpen("sip")}>
          <Icon name="ic-pencil" /> Edit
        </button>
      </div>
      <div className="inv-sip-amount num">
        {formatMoneyShort(sip.currentAmountMinor)} <span>on day {sip.currentDayOfMonth}</span>
      </div>
      <p className="field-hint">
        Since {formatIsoDay(sip.startOn)}
        {sip.endOn ? `, until ${formatIsoDay(sip.endOn)}` : ""}
        {sip.steps.length > 1 &&
          ` · ${sip.steps.map((s) => `${formatMoneyShort(s.amountMinor)} from ${formatMonthShort(s.fromOn.slice(0, 7))}`).join(", ")}`}
      </p>
      {sip.skips.length > 0 && (
        <div className="chip-row inv-skips">
          {sip.skips.map((month) => (
            <span key={month} className="chip inv-skip">
              Skipped {formatMonthShort(month)}
              <button
                aria-label={`Take back the skip of ${formatMonthShort(month)}`}
                disabled={busy}
                onClick={() => apply(() => api.delete<FundDetail>(`/funds/holdings/${detail.id}/sip/skip/${month}`))}
              >
                <Icon name="ic-x" />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="chip-row">
        <button className="btn btn-sm" onClick={() => onOpen("change")}>
          Change amount
        </button>
        <button className="btn btn-sm" onClick={() => onOpen("skip")}>
          Skip a month
        </button>
        {detail.sipPaused ? (
          <button
            className="btn btn-sm"
            disabled={busy}
            onClick={() => apply(() => api.post<FundDetail>(`/funds/holdings/${detail.id}/sip/resume`, { fromOn: `${thisMonth}-01` }))}
          >
            Resume
          </button>
        ) : (
          <button className="btn btn-sm" onClick={() => onOpen("pause")}>
            Pause
          </button>
        )}
      </div>
    </div>
  );
}

function SipModal({ detail, onClose, apply, busy, error }: DialogProps) {
  const sip = detail.sip;
  const [amount, setAmount] = useState(rupeesText(sip?.amountMinor));
  const [day, setDay] = useState(sip ? String(sip.dayOfMonth) : "");
  const [startOn, setStartOn] = useState(sip?.startOn ?? istToday());
  const [endOn, setEndOn] = useState(sip?.endOn ?? "");
  const [active, setActive] = useState(sip?.active ?? true);
  const body = () => ({
    sip: {
      amountMinor: toMinor(amount),
      dayOfMonth: Number.parseInt(day, 10),
      startOn,
      endOn: endOn || null,
      active,
      // Steps, skips and pauses left out: the server keeps the ones stored,
      // so a SIP edited here keeps its history.
    },
  });
  return (
    <Modal
      title={sip ? "Edit SIP" : "Add a SIP"}
      icon="ic-repeat"
      onClose={onClose}
      error={error}
      sub={sip ? "For a change from a given month, use Change amount instead: this rewrites what the SIP started at." : "An amount each month on the same day."}
      actions={
        <>
          {sip && (
            <button className="btn btn-danger-text" disabled={busy} onClick={() => apply(() => api.patch<FundDetail>(`/funds/holdings/${detail.id}`, { sip: null }))}>
              Remove SIP
            </button>
          )}
          <span className="spacer" />
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy} onClick={() => apply(() => api.patch<FundDetail>(`/funds/holdings/${detail.id}`, body()))}>
            Save
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label className="field">
          <span>Amount (₹)</span>
          <input autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
        </label>
        <label className="field">
          <span>Day of the month</span>
          <input value={day} onChange={(e) => setDay(e.target.value)} inputMode="numeric" />
        </label>
        <label className="field">
          <span>Started on</span>
          <input type="date" value={startOn} onChange={(e) => setStartOn(e.target.value)} />
        </label>
        <label className="field">
          <span>Ends on (optional)</span>
          <input type="date" value={endOn} onChange={(e) => setEndOn(e.target.value)} />
        </label>
        {sip && (
          <label className="field field-wide inv-check">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            <span>Still running — turn off to stop it while keeping what went in</span>
          </label>
        )}
      </div>
    </Modal>
  );
}

function ChangeModal({ detail, onClose, apply, busy, error }: DialogProps) {
  const [month, setMonth] = useState(istToday().slice(0, 7));
  const [amount, setAmount] = useState(rupeesText(detail.sip?.currentAmountMinor));
  const [day, setDay] = useState("");
  return (
    <Modal
      title="Change the SIP amount"
      icon="ic-repeat"
      onClose={onClose}
      error={error}
      sub="A step-up or a step-down from a month on, until the next change already there. The months before keep what they were."
      actions={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={busy}
            onClick={() =>
              apply(() =>
                api.post<FundDetail>(`/funds/holdings/${detail.id}/sip/change`, {
                  fromOn: `${month}-01`,
                  amountMinor: toMinor(amount),
                  dayOfMonth: day ? Number.parseInt(day, 10) : null,
                })
              )
            }
          >
            Save
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label className="field">
          <span>From</span>
          <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
        </label>
        <label className="field">
          <span>New amount (₹)</span>
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
        </label>
        <label className="field">
          <span>New day (optional)</span>
          <input value={day} onChange={(e) => setDay(e.target.value)} inputMode="numeric" placeholder={String(detail.sip?.currentDayOfMonth ?? "")} />
        </label>
      </div>
    </Modal>
  );
}

function SkipModal({ detail, onClose, apply, busy, error }: DialogProps) {
  const [month, setMonth] = useState(istToday().slice(0, 7));
  return (
    <Modal
      title="Skip a month"
      icon="ic-calendar"
      onClose={onClose}
      error={error}
      sub="That month's instalment is left out. A payment made in it anyway still counts."
      actions={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy} onClick={() => apply(() => api.post<FundDetail>(`/funds/holdings/${detail.id}/sip/skip`, { month }))}>
            Skip it
          </button>
        </>
      }
    >
      <label className="field">
        <span>Month</span>
        <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
      </label>
    </Modal>
  );
}

function PauseModal({ detail, onClose, apply, busy, error }: DialogProps) {
  const [from, setFrom] = useState(istToday().slice(0, 7));
  const [to, setTo] = useState("");
  return (
    <Modal
      title="Pause the SIP"
      icon="ic-calendar"
      onClose={onClose}
      error={error}
      sub="Nothing goes in from a month, until a month or until you resume it."
      actions={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={busy}
            onClick={() => apply(() => api.post<FundDetail>(`/funds/holdings/${detail.id}/sip/pause`, { fromOn: `${from}-01`, toOn: to ? `${to}-01` : null }))}
          >
            Pause
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label className="field">
          <span>From</span>
          <input type="month" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="field">
          <span>Until (optional)</span>
          <input type="month" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>
    </Modal>
  );
}

/** Folio and the charge each purchase loses before it buys units. */
function SettingsModal({ detail, onClose, apply, busy, error }: DialogProps) {
  const charge = detail.purchaseCharge;
  const [folio, setFolio] = useState(detail.folio ?? "");
  const [percent, setPercent] = useState(Boolean(charge?.percent));
  const [value, setValue] = useState(charge?.fixedMinor ? rupeesText(charge.fixedMinor) : charge?.percent ? String(charge.percent) : "");
  const [local, setLocal] = useState<string | null>(null);

  function save() {
    const text = value.trim();
    let purchaseCharge: { fixedMinor?: number; percent?: number } | null = null;
    if (text) {
      const number = Number.parseFloat(text);
      if (!(number > 0)) return setLocal("Type the charge as a number, or leave it empty.");
      if (percent && number > 5) return setLocal("A charge of more than 5% of each purchase looks like a typo.");
      purchaseCharge = percent ? { percent: number } : { fixedMinor: Math.round(number * 100) };
    }
    setLocal(null);
    apply(() => api.patch<FundDetail>(`/funds/holdings/${detail.id}`, { folio: folio.trim() || null, purchaseCharge }));
  }

  return (
    <Modal
      title="About this fund"
      icon="ic-sliders"
      onClose={onClose}
      error={local ?? error}
      actions={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy} onClick={save}>
            Save
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label className="field field-wide">
          <span>Folio number (optional)</span>
          <input value={folio} onChange={(e) => setFolio(e.target.value)} />
        </label>
        <label className="field">
          <span>Charges on each purchase (optional)</span>
          <input value={value} onChange={(e) => setValue(e.target.value)} inputMode="decimal" placeholder={percent ? "0.005" : "0.50"} />
        </label>
        <div className="field">
          <span>As</span>
          <div className="seg seg-sm">
            <button aria-pressed={!percent} onClick={() => setPercent(false)}>
              ₹ a purchase
            </button>
            <button aria-pressed={percent} onClick={() => setPercent(true)}>
              % of it
            </button>
          </div>
        </div>
        <p className="field-hint field-wide">
          Taken off every SIP instalment, linked payment and one-off buy before it buys units — a ₹2,000 SIP with ₹0.50 charges
          invests ₹1,999.50. Stamp duty alone is 0.005%.
        </p>
      </div>
    </Modal>
  );
}

function OpeningModal({ detail, onClose, apply, busy, error }: DialogProps) {
  const opening = detail.opening;
  const [units, setUnits] = useState(opening ? String(opening.units) : "");
  const [invested, setInvested] = useState(rupeesText(opening?.investedMinor));
  const [asOf, setAsOf] = useState(opening?.asOf ?? istToday());
  const [firstOn, setFirstOn] = useState(opening?.firstOn ?? "");
  const body = () => ({
    opening: { units: Number.parseFloat(units), investedMinor: toMinor(invested), asOf, firstOn: firstOn || null },
  });
  return (
    <Modal
      title="Units already held"
      icon="ic-banknote"
      onClose={onClose}
      error={error}
      sub="From a statement, as of a day. Instalments and payments up to that day are inside it and aren't counted again."
      actions={
        <>
          {opening && (
            <button className="btn btn-danger-text" disabled={busy} onClick={() => apply(() => api.patch<FundDetail>(`/funds/holdings/${detail.id}`, { opening: null }))}>
              Remove
            </button>
          )}
          <span className="spacer" />
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy} onClick={() => apply(() => api.patch<FundDetail>(`/funds/holdings/${detail.id}`, body()))}>
            Save
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label className="field">
          <span>Units</span>
          <input autoFocus value={units} onChange={(e) => setUnits(e.target.value)} inputMode="decimal" />
        </label>
        <label className="field">
          <span>What they cost (₹)</span>
          <input value={invested} onChange={(e) => setInvested(e.target.value)} inputMode="decimal" />
        </label>
        <label className="field">
          <span>As of</span>
          <input type="date" value={asOf} max={istToday()} onChange={(e) => setAsOf(e.target.value)} />
        </label>
        <label className="field">
          <span>First invested on (optional)</span>
          <input type="date" value={firstOn} max={asOf} onChange={(e) => setFirstOn(e.target.value)} />
          <span className="field-hint">Places the money in time, for a fair XIRR.</span>
        </label>
      </div>
    </Modal>
  );
}

/** A one-off purchase SpendLog never saw, or a redemption. */
function ManualModal({ detail, onClose, apply, busy, error }: DialogProps) {
  const [kind, setKind] = useState<"MANUAL_BUY" | "REDEEM">("MANUAL_BUY");
  const [on, setOn] = useState(istToday());
  const [amount, setAmount] = useState("");
  const [units, setUnits] = useState("");
  return (
    <Modal
      title="Add a purchase or redemption"
      icon="ic-plus"
      onClose={onClose}
      error={error}
      sub="Give the amount or the units, and the other is worked out from that day's NAV. A payment SpendLog already has is better linked."
      actions={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={busy || (!amount && !units)}
            onClick={() =>
              apply(() =>
                api.post<FundDetail>(`/funds/holdings/${detail.id}/txns`, {
                  kind,
                  on,
                  amountMinor: toMinor(amount) ?? undefined,
                  units: units ? Number.parseFloat(units) : null,
                })
              )
            }
          >
            Add
          </button>
        </>
      }
    >
      <div className="form-grid">
        <div className="field field-wide">
          <span>What happened</span>
          <div className="seg">
            <button aria-pressed={kind === "MANUAL_BUY"} onClick={() => setKind("MANUAL_BUY")}>
              Bought
            </button>
            <button aria-pressed={kind === "REDEEM"} onClick={() => setKind("REDEEM")}>
              Redeemed
            </button>
          </div>
        </div>
        <label className="field">
          <span>On</span>
          <input type="date" value={on} max={istToday()} onChange={(e) => setOn(e.target.value)} />
        </label>
        <label className="field">
          <span>Amount (₹)</span>
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
        </label>
        <label className="field">
          <span>Or units</span>
          <input value={units} onChange={(e) => setUnits(e.target.value)} inputMode="decimal" />
        </label>
      </div>
    </Modal>
  );
}

/** Payments that look like this fund's, to link one. */
function LinkModal({ detail, onClose, apply, busy, error }: DialogProps) {
  const { data } = useLoad<LinkSuggestions>("/funds/link-suggestions");
  const mine = data?.suggestions.filter((s) => s.holdingId === detail.id) ?? null;
  return (
    <Modal
      title="Link a payment"
      icon="ic-link"
      wide
      onClose={onClose}
      error={error}
      sub="A linked payment buys units at that day's NAV, standing in for the month's scheduled instalment. Any payment can also be marked from its own editor: Investment, then Mutual fund."
      actions={
        <button className="btn btn-ghost" onClick={onClose}>
          Done
        </button>
      }
    >
      {mine === null ? (
        <div className="inv-loading">Looking for payments…</div>
      ) : mine.length === 0 ? (
        <p className="field-hint">No unlinked payment looks like this fund's. Open the payment from Transactions and mark it there.</p>
      ) : (
        <div className="inv-rows">
          {mine.map((s) => (
            <div key={s.transactionId} className="inv-row is-static">
              <span className="inv-row-main">
                <span className="inv-row-title">
                  {formatMoney(s.amountMinor)} · {formatShortDate(s.occurredAt)}
                </span>
                <span className="inv-row-sub">{s.merchant ?? "Payment"}</span>
              </span>
              <button
                className="btn btn-sm btn-primary"
                disabled={busy}
                onClick={() => apply(() => api.post<FundDetail>(`/funds/holdings/${detail.id}/link`, { transactionId: s.transactionId }))}
              >
                Link
              </button>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
