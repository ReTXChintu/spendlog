import { useState } from "react";
import { Icon } from "../../components/Icon";
import { StateBlock } from "../../components/States";
import { formatMoney, formatMoneyShort, formatDateTime } from "../../lib/format";
import { Loading, formatIsoDay, useLoad } from "./kit";
import { Ipo, IpoList, signedPercent } from "./types";

type Filter = "all" | "MAINBOARD" | "SME";

/**
 * IPOs open now, coming up, and closed but not yet listed - each with what a
 * lot costs and what today's grey market premium makes of it, and what was
 * applied from payments marked as that IPO.
 */
export function IposSection() {
  const { data, failed, reload } = useLoad<IpoList>("/ipos");
  const [filter, setFilter] = useState<Filter>("all");
  if (!data) return <Loading failed={failed} onRetry={reload} />;
  if (!data.available) {
    return <StateBlock icon="ic-bolt" title="IPOs aren't set up here" body="This server has no key for the IPO calendar, so there's nothing to show." />;
  }

  const keep = (ipo: Ipo) => filter === "all" || ipo.type === filter;
  const sections: [string, Ipo[]][] = [
    ["Open now", (data.open ?? []).filter(keep)],
    ["Upcoming", (data.upcoming ?? []).filter(keep)],
    ["Waiting to list", (data.closed ?? []).filter(keep)],
  ];
  const empty = sections.every(([, rows]) => rows.length === 0);

  return (
    <div className="stack">
      <div className="inv-toolbar">
        <div className="seg seg-sm">
          {(["all", "MAINBOARD", "SME"] as Filter[]).map((f) => (
            <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {f === "all" ? "All" : f === "SME" ? "SME" : "Mainboard"}
            </button>
          ))}
        </div>
        <span className="spacer" />
        <span className="inv-row-sub">
          {data.fetchedAt && `Data: ${data.source?.name ?? "IPO Guru"}, ${formatDateTime(data.fetchedAt)}`}
          {data.stale && " · could be out of date"}
        </span>
      </div>

      {data.error && (
        <div className="callout callout-warn">
          <Icon name="ic-alert-triangle" />
          <div className="callout-body">{data.error}</div>
        </div>
      )}

      {empty ? (
        <StateBlock icon="ic-bolt" title="Nothing open or coming up" body="When an IPO opens for bidding or is announced, it shows here." />
      ) : (
        sections.map(([title, rows]) =>
          rows.length === 0 ? null : (
            <div key={title} className="stack-12">
              <h2 className="section-title">
                {title} <span className="badge badge-neutral">{rows.length}</span>
              </h2>
              <div className="inv-grid">
                {rows.map((ipo) => (
                  <IpoCard key={ipo.slug} ipo={ipo} />
                ))}
              </div>
            </div>
          )
        )
      )}

      <p className="field-hint">
        The grey market premium (GMP) is unofficial, changes through the day, and is not a promise of the listing price. Mark a
        payment as an IPO application from its editor — Investment, then IPO — and what you applied shows on the IPO.
      </p>
    </div>
  );
}

function dateLine(ipo: Ipo): string {
  if (ipo.status === "OPEN") return ipo.closeDate ? `Open till ${formatIsoDay(ipo.closeDate)}` : "Open now";
  if (ipo.status === "CLOSED") return ipo.listingDate ? `Lists ${formatIsoDay(ipo.listingDate)}` : "Waiting to list";
  if (!ipo.openDate) return "Dates not announced yet";
  return `Opens ${formatIsoDay(ipo.openDate)}${ipo.closeDate ? ` – closes ${formatIsoDay(ipo.closeDate)}` : ""}`;
}

function IpoCard({ ipo }: { ipo: Ipo }) {
  const lotCost = ipo.perLot?.costMinor ?? (ipo.lotSize && ipo.priceMaxMinor ? ipo.lotSize * ipo.priceMaxMinor : null);
  const gain = ipo.perLot?.gainMinor ?? null;
  return (
    <div className="card card-tight inv-ipo">
      <div className="inv-ipo-head">
        <div>
          <div className="inv-row-title">{ipo.name}</div>
          <div className="inv-row-sub">{dateLine(ipo)}</div>
        </div>
        <span className="chip-row">
          <span className={`badge ${ipo.status === "OPEN" ? "badge-good" : ipo.status === "UPCOMING" ? "badge-ac" : "badge-neutral"}`}>
            {ipo.status === "OPEN" ? "Open" : ipo.status === "UPCOMING" ? "Upcoming" : "Closed"}
          </span>
          {ipo.type === "SME" && <span className="badge badge-warn">SME</span>}
          {(ipo.appliedMinor ?? 0) > 0 && <span className="badge badge-good">Applied {formatMoneyShort(ipo.appliedMinor!)}</span>}
        </span>
      </div>
      <dl className="inv-facts inv-facts-tight">
        <dt>One lot</dt>
        <dd className="num">
          {ipo.lotSize ? `${ipo.lotSize} shares` : "—"}
          {lotCost !== null && ` · ${formatMoney(lotCost)}`}
        </dd>
        <dt>GMP today</dt>
        <dd className="num">
          {ipo.gmp ? (
            <>
              {formatMoney(ipo.gmp.premiumMinor)} a share{ipo.gmp.percent !== null && ` (${signedPercent(ipo.gmp.percent)})`}
              {gain !== null && (
                <span className={gain > 0 ? "money-in" : gain < 0 ? "inv-loss" : "money-neutral"}>
                  {" "}
                  · {gain >= 0 ? "+" : "−"}
                  {formatMoney(Math.abs(gain))} a lot
                </span>
              )}
            </>
          ) : (
            "No GMP yet"
          )}
        </dd>
        <dt>Subscribed</dt>
        <dd className="num">{ipo.subscriptionTimes === null ? "—" : `${ipo.subscriptionTimes.toFixed(1)}×`}</dd>
        {ipo.priceBand && (
          <>
            <dt>Price band</dt>
            <dd>{ipo.priceBand}</dd>
          </>
        )}
      </dl>
      {ipo.webUrl && (
        <a className="btn-link" href={ipo.webUrl} target="_blank" rel="noreferrer">
          Details <Icon name="ic-arrow-up-right" />
        </a>
      )}
    </div>
  );
}
