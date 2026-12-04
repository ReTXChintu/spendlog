import { ReactNode, useCallback, useEffect, useState } from "react";
import { Icon } from "../../components/Icon";
import { StateBlock } from "../../components/States";
import { api } from "../../lib/api";
import { formatMoneyShort } from "../../lib/format";
import { signedPercent } from "./types";

/** GET a path, with loading and failure, and a reload. */
export function useLoad<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const load = useCallback(() => {
    if (!path) return;
    setFailed(null);
    api
      .get<T>(path)
      .then(setData)
      .catch((error: unknown) => setFailed(error instanceof Error ? error.message : "Couldn't load this."));
  }, [path]);
  useEffect(load, [load]);
  return { data, setData, failed, reload: load };
}

/** What a section shows while it loads or after it failed. */
export function Loading({ failed, onRetry }: { failed: string | null; onRetry: () => void }) {
  if (!failed) return <div className="inv-loading" aria-busy="true">Loading…</div>;
  return (
    <StateBlock
      icon="ic-wifioff"
      title="Couldn't load this"
      body={failed}
      warn
      actions={
        <button className="btn btn-primary" onClick={onRetry}>
          Try again
        </button>
      }
    />
  );
}

/** A dialog with the app's frame: Escape and the scrim close it. */
export function Modal({
  title,
  icon,
  sub,
  wide = false,
  onClose,
  children,
  actions,
  error,
}: {
  title: string;
  icon: string;
  sub?: ReactNode;
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
  actions: ReactNode;
  error?: string | null;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="overlay" onClick={(event) => event.target === event.currentTarget && onClose()}>
      <div className={`modal${wide ? " inv-modal-wide" : ""}`} role="dialog" aria-label={title}>
        <button className="modal-close" onClick={onClose} aria-label="Close">
          <Icon name="ic-x" />
        </button>
        <div className="dialog-head">
          <div className="icon-tile">
            <Icon name={icon} />
          </div>
          <h3>{title}</h3>
        </div>
        {sub && <div className="modal-sub">{sub}</div>}
        {children}
        {error && <p className="modal-error">{error}</p>}
        <div className="modal-actions">{actions}</div>
      </div>
    </div>
  );
}

/** Runs a save, keeping its busy state and its error in words. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <T,>(work: () => Promise<T>): Promise<T | null> => {
    setBusy(true);
    setError(null);
    try {
      return await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't work just now.");
      return null;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, setError, run };
}

/** "+₹1,240 (+3.2%)" coloured by sign. */
export function Gain({ minor, percent, short = true }: { minor: number | null; percent?: number | null; short?: boolean }) {
  if (minor === null) return <span className="money-neutral">—</span>;
  const tone = minor > 0 ? "money-in" : minor < 0 ? "inv-loss" : "money-neutral";
  const money = formatMoneyShort(Math.abs(minor));
  return (
    <span className={`num ${tone}`}>
      {minor > 0 ? "+" : minor < 0 ? "−" : ""}
      {short ? money : money}
      {percent !== undefined && percent !== null && ` (${signedPercent(percent)})`}
    </span>
  );
}

/** A thin line over a series, rising or falling in the gain colours. */
export function Sparkline({ values, height = 48 }: { values: number[]; height?: number }) {
  if (values.length < 2) return null;
  const width = 240;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * width;
      const y = height - 4 - ((value - min) / span) * (height - 8);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const rising = values[values.length - 1] >= values[0];
  return (
    <svg className="inv-spark" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      <polyline points={points} fill="none" stroke={rising ? "var(--good)" : "var(--crit)"} strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Rupees as typed - "1,999.50" - to paise, or null. */
export function toMinor(text: string): number | null {
  const value = Number.parseFloat(text.replace(/[,₹\s]/g, ""));
  return Number.isFinite(value) ? Math.round(value * 100) : null;
}

/** Paise as a box's starting text. */
export function rupeesText(minor: number | null | undefined): string {
  return minor === null || minor === undefined ? "" : (minor / 100).toFixed(minor % 100 === 0 ? 0 : 2);
}

/** "5 Nov 2026". */
export function formatIsoDay(day: string | null | undefined): string {
  if (!day) return "—";
  return new Date(`${day}T12:00:00+05:30`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

/** "Nov 2026" for "2026-11". */
export function formatMonthShort(month: string): string {
  const [year, mon] = month.split("-").map(Number);
  return new Date(Date.UTC(year, mon - 1, 1)).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
}

/** "3 years 2 months", roughly, for how long something has been held. */
export function heldFor(days: number): string {
  if (days < 45) return `${days} days`;
  const months = Math.round(days / 30.44);
  if (months < 12) return `${months} months`;
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return `${years} year${years === 1 ? "" : "s"}${rest ? ` ${rest} month${rest === 1 ? "" : "s"}` : ""}`;
}

/** "Lagging its category" and the like, for a fund's flags. */
export function flagLabel(flag: string): string {
  return (
    {
      lagging_category: "Lagging its category",
      low_xirr: "Low return",
      regular_plan: "Regular plan — the Direct version costs less",
    }[flag] ?? flag
  );
}
