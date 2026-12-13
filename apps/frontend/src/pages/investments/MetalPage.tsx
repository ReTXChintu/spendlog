import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Icon } from "../../components/Icon";
import { api } from "../../lib/api";
import { formatMoney, formatMoneyShort } from "../../lib/format";
import { Gain, Loading, Modal, formatIsoDay, formatMonthShort, useAction, useLoad } from "./kit";
import { SipCard, SipDialog, SipDialogs, SipTarget } from "./SipControls";
import { MetalCommitment, MetalDetail, MetalEntry } from "./types";
import "../../styles/investments.css";

const grams = (value: number) => `${value.toLocaleString("en-IN", { maximumFractionDigits: 4 })} g`;

const STATUS_LABEL: Record<string, string> = {
  invested: "Bought",
  skipped: "Skipped",
  paused: "Paused",
  pending_nav: "No rate that day",
  upcoming: "Upcoming",
};

function entryTitle(entry: MetalEntry) {
  if (entry.kind === "OPENING") return "Held at the start";
  if (entry.kind === "SIP_SCHEDULED") return "SIP instalment";
  if (entry.via === "commitment") return "SIP debit, from Budget";
  return entry.merchant ?? "Payment";
}

type Dialog = SipDialog | "connect" | null;

/**
 * One gold or silver holding: its value, its SIP month by month - each
 * instalment in grams at that day's IBJA rate with GST - and every line
 * of its history.
 */
export function MetalPage() {
  const { id } = useParams();
  const path = `/metals/holdings/${id}`;
  const { data, setData, failed, reload } = useLoad<MetalDetail>(path);
  const [dialog, setDialog] = useState<Dialog>(null);
  const { busy, error, run } = useAction();

  const back = (
    <Link to="/investments?tab=gold" className="btn-link">
      <Icon name="ic-chevron-left" /> Gold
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
  /** Every change answers with the whole holding, worked out again. */
  const apply = async (work: () => Promise<MetalDetail>) => {
    const next = await run(work);
    if (next) {
      setData(next);
      close();
    }
  };
  const sipTarget: SipTarget = {
    sip: h.sip ?? null,
    sipPaused: Boolean(h.sipPaused),
    path,
    patchPath: `${path}?detail=1`,
    emptyHint: `No SIP on this holding. Add one and each month's instalment buys ${h.purity === "SILVER" ? "silver" : "gold"} at that day's rate.`,
  };

  return (
    <section className="screen inv-screen">
      <div className="screen-header">
        {back}
        <h1 className="screen-title inv-fund-title">{h.name}</h1>
      </div>

      <div className="inv-two">
        <div className="stack inv-grow">
          <div className="stat-tiles">
            <div className="stat-tile">
              <p className="label">Value today</p>
              <div className="value num">{h.valueMinor === null ? "—" : formatMoneyShort(h.valueMinor)}</div>
              <div className="foot">At today's IBJA rate, before GST</div>
            </div>
            <div className="stat-tile">
              <p className="label">Held</p>
              <div className="value num">{grams(h.grams)}</div>
              <div className="foot">{h.boughtThisMonthGrams > 0 ? `${grams(h.boughtThisMonthGrams)} this month` : `${h.purchases} purchases`}</div>
            </div>
            <div className="stat-tile">
              <p className="label">Put in</p>
              <div className="value num">{h.investedMinor === null ? "—" : formatMoneyShort(h.investedMinor)}</div>
              <div className="foot">{h.investedMinor === null ? "The grams at the start have no cost given" : "Everything that bought it"}</div>
            </div>
            <div className="stat-tile">
              <p className="label">Gain</p>
              <div className="value">
                <Gain minor={h.gainMinor} />
              </div>
              <div className="foot">{h.monthlySipMinor ? `SIP ${formatMoneyShort(h.monthlySipMinor)} a month` : "No SIP running"}</div>
            </div>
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
                      <th className="r">Grams</th>
                      <th className="r">Rate /g</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...data.sipPlan].reverse().map((m) => (
                      <tr key={m.month}>
                        <td className="inv-nowrap">{formatMonthShort(m.month)}</td>
                        <td className="inv-nowrap">{m.due ? formatIsoDay(m.due) : "—"}</td>
                        <td>
                          <span className={`badge ${m.status === "invested" ? "badge-good" : m.status === "upcoming" ? "badge-neutral" : "badge-warn"}`}>
                            {m.covered ? "In the grams at the start" : STATUS_LABEL[m.status] ?? m.status}
                          </span>
                        </td>
                        <td className="r num">{formatMoneyShort(m.plannedMinor)}</td>
                        <td className="r num">{m.actualMinor === null ? "—" : formatMoneyShort(m.actualMinor)}</td>
                        <td className="r num">{m.units === null ? "—" : grams(m.units)}</td>
                        <td className="r num">{m.nav === null ? "—" : formatMoney(Math.round(m.nav * 100))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="card card-flush">
            <div className="card-head inv-card-head">
              <h2>History</h2>
              <span className="meta">{data.entries.length}</span>
            </div>
            <div className="inv-rows">
              {data.entries.length === 0 && (
                <p className="inv-empty">Nothing yet. A SIP adds an instalment each month; a payment marked as buying it adds its grams.</p>
              )}
              {data.entries.map((entry, index) => (
                <div
                  key={`${entry.kind}-${entry.on}-${entry.transactionId ?? index}`}
                  className={`inv-row is-static${entry.counted || entry.pending ? "" : " is-faint"}`}
                >
                  <span className="inv-row-main">
                    <span className="inv-row-title">
                      {entryTitle(entry)}
                      {entry.pending && <span className="badge badge-warn inv-inline">No rate that day</span>}
                    </span>
                    <span className="inv-row-sub">
                      {[
                        formatIsoDay(entry.on),
                        entry.grams > 0 ? grams(entry.grams) : null,
                        entry.rateMinor !== null && entry.grams > 0 ? `at ${formatMoney(entry.rateMinor)}/g with GST` : null,
                        entry.gramsTyped ? "grams typed" : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    {entry.note && !entry.pending && <span className="inv-row-sub">{entry.note}</span>}
                  </span>
                  <span className="num inv-row-value">
                    {entry.kind === "OPENING" && entry.amountMinor === 0 ? grams(entry.grams) : formatMoney(entry.amountMinor)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="stack inv-side">
          <SipCard target={sipTarget} onOpen={setDialog} busy={busy} apply={apply} />

          <div className="card">
            <div className="card-head">
              <h2>How it's tracked</h2>
            </div>
            <dl className="inv-facts">
              <dt>Held at the start</dt>
              <dd>
                {grams(h.openingGrams)}
                {h.openingInvestedMinor != null && ` for ${formatMoneyShort(h.openingInvestedMinor)}`}
                {h.openingOn && `, on ${formatIsoDay(h.openingOn)}`}
              </dd>
              <dt>Bought from</dt>
              <dd>{h.payee ?? "Not set — edit the holding on the Gold tab to set it"}</dd>
              <dt>SIP in Budget</dt>
              <dd>
                {h.commitmentId ? "Connected — its payments count as purchases" : "Not connected"}
                {h.commitmentId ? (
                  <button className="btn-link inv-inline" disabled={busy} onClick={() => apply(() => api.patch<MetalDetail>(`${path}?detail=1`, { commitmentId: null }))}>
                    Disconnect
                  </button>
                ) : (
                  <button className="btn-link inv-inline" onClick={() => setDialog("connect")}>
                    Connect
                  </button>
                )}
              </dd>
            </dl>
          </div>

          <div className="card card-dashed">
            <div className="card-head">
              <h3>How a SIP is worked out</h3>
            </div>
            <p className="field-hint">
              Each month's instalment buys grams at that day's IBJA rate with 3% GST. A payment to the seller, or one matched to
              the SIP in Budget, takes the place of the instalment nearest it, at what was really paid. Grams held at the start
              already hold the instalments before them.
            </p>
          </div>
        </div>
      </div>

      {error && !dialog && <p className="modal-error">{error}</p>}

      <SipDialogs dialog={dialog} target={sipTarget} onClose={close} apply={apply} busy={busy} error={error} />
      {dialog === "connect" && <ConnectModal holdingId={h.id} onClose={close} apply={apply} busy={busy} error={error} />}
    </section>
  );
}

/** SIPs from Budget, to have one's payments count as this holding's purchases. */
function ConnectModal({
  holdingId,
  onClose,
  apply,
  busy,
  error,
}: {
  holdingId: string;
  onClose: () => void;
  apply: (work: () => Promise<MetalDetail>) => Promise<void>;
  busy: boolean;
  error: string | null;
}) {
  const { data } = useLoad<{ commitments: MetalCommitment[] }>("/metals/holdings/commitments");
  const open = data?.commitments.filter((c) => c.connectedHoldingId === null || c.connectedHoldingId === holdingId) ?? null;
  return (
    <Modal
      title="Connect a SIP from Budget"
      icon="ic-link"
      onClose={onClose}
      error={error}
      sub="Every debit matched to it counts as a purchase here, in grams at its day's rate."
      actions={
        <button className="btn btn-ghost" onClick={onClose}>
          Cancel
        </button>
      }
    >
      {open === null ? (
        <div className="inv-loading">Looking for SIPs…</div>
      ) : open.length === 0 ? (
        <p className="field-hint">No SIPs to connect. Add one under Budget, as a fixed cost of the kind SIP.</p>
      ) : (
        <div className="inv-rows">
          {open.map((c) => (
            <div key={c.commitmentId} className="inv-row is-static">
              <span className="inv-row-main">
                <span className="inv-row-title">
                  {c.name}
                  {c.suggestedHoldingId === holdingId && <span className="badge badge-ac inv-inline">Likely</span>}
                </span>
                <span className="inv-row-sub">
                  {formatMoneyShort(c.amountMinor)} on day {c.dayOfMonth} · {c.matchedDebits} matched
                </span>
              </span>
              <button
                className="btn btn-sm btn-primary"
                disabled={busy}
                onClick={() => apply(() => api.patch<MetalDetail>(`/metals/holdings/${holdingId}?detail=1`, { commitmentId: c.commitmentId }))}
              >
                Connect
              </button>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
