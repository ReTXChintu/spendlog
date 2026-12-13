import { useState } from "react";
import { Icon } from "../../components/Icon";
import { api } from "../../lib/api";
import { formatMoneyShort, istToday } from "../../lib/format";
import { Modal, formatIsoDay, formatMonthShort, rupeesText, toMinor } from "./kit";
import { FundSip } from "./types";

/**
 * A SIP's card and the dialogs that change it, the same for a mutual fund
 * and for gold or silver: both servers keep a SIP the same way and answer
 * every change with the whole holding, worked out again.
 */

export type SipDialog = "sip" | "change" | "skip" | "pause";

/** Where a holding's SIP lives on the server, and what it is now. */
export interface SipTarget {
  sip: FundSip | null;
  sipPaused: boolean;
  /// The holding, e.g. /funds/holdings/<id>: its SIP calls go under /sip.
  path: string;
  /// Where an edit of the SIP itself is sent; the holding by default.
  patchPath?: string;
  /// What an empty card says: a fund's or gold's.
  emptyHint: string;
}

export type SipApply<T> = (work: () => Promise<T>) => Promise<void>;

interface DialogProps<T> {
  target: SipTarget;
  onClose: () => void;
  apply: SipApply<T>;
  busy: boolean;
  error: string | null;
}

/** The SIP as it stands, and what can be done to it. */
export function SipCard<T>({
  target,
  onOpen,
  busy,
  apply,
}: {
  target: SipTarget;
  onOpen: (dialog: SipDialog) => void;
  busy: boolean;
  apply: SipApply<T>;
}) {
  const sip = target.sip;
  const thisMonth = istToday().slice(0, 7);
  if (!sip) {
    return (
      <div className="card">
        <div className="card-head">
          <h2>SIP</h2>
        </div>
        <p className="field-hint">{target.emptyHint}</p>
        <button className="btn btn-primary btn-sm" onClick={() => onOpen("sip")}>
          <Icon name="ic-plus" /> Add a SIP
        </button>
      </div>
    );
  }
  const status = target.sipPaused ? "Paused" : sip.active && (!sip.endOn || sip.endOn >= istToday()) ? "Running" : "Stopped";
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
                onClick={() => apply(() => api.delete<T>(`${target.path}/sip/skip/${month}`))}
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
        {target.sipPaused ? (
          <button
            className="btn btn-sm"
            disabled={busy}
            onClick={() => apply(() => api.post<T>(`${target.path}/sip/resume`, { fromOn: `${thisMonth}-01` }))}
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

/** Whichever SIP dialog is open, or nothing. */
export function SipDialogs<T>({ dialog, ...props }: DialogProps<T> & { dialog: string | null }) {
  if (dialog === "sip") return <SipModal {...props} />;
  if (dialog === "change") return <ChangeModal {...props} />;
  if (dialog === "skip") return <SkipModal {...props} />;
  if (dialog === "pause") return <PauseModal {...props} />;
  return null;
}

function SipModal<T>({ target, onClose, apply, busy, error }: DialogProps<T>) {
  const sip = target.sip;
  const patchPath = target.patchPath ?? target.path;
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
            <button className="btn btn-danger-text" disabled={busy} onClick={() => apply(() => api.patch<T>(patchPath, { sip: null }))}>
              Remove SIP
            </button>
          )}
          <span className="spacer" />
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy} onClick={() => apply(() => api.patch<T>(patchPath, body()))}>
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

function ChangeModal<T>({ target, onClose, apply, busy, error }: DialogProps<T>) {
  const [month, setMonth] = useState(istToday().slice(0, 7));
  const [amount, setAmount] = useState(rupeesText(target.sip?.currentAmountMinor));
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
                api.post<T>(`${target.path}/sip/change`, {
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
          <input value={day} onChange={(e) => setDay(e.target.value)} inputMode="numeric" placeholder={String(target.sip?.currentDayOfMonth ?? "")} />
        </label>
      </div>
    </Modal>
  );
}

function SkipModal<T>({ target, onClose, apply, busy, error }: DialogProps<T>) {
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
          <button className="btn btn-primary" disabled={busy} onClick={() => apply(() => api.post<T>(`${target.path}/sip/skip`, { month }))}>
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

function PauseModal<T>({ target, onClose, apply, busy, error }: DialogProps<T>) {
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
            onClick={() => apply(() => api.post<T>(`${target.path}/sip/pause`, { fromOn: `${from}-01`, toOn: to ? `${to}-01` : null }))}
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
