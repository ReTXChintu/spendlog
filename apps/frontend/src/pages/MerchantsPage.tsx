import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Icon } from "../components/Icon";
import { StateBlock } from "../components/States";
import { formatMoney, formatMoneyShort, formatShortDate } from "../lib/format";
import { Loading, formatIsoDay, formatMonthShort, useLoad } from "./investments/kit";
import { MerchantSpend, Transaction } from "../types";
import "../styles/investments.css";

const RANGES = [
  ["month", "This month"],
  ["3m", "3 months"],
  ["6m", "6 months"],
  ["12m", "12 months"],
  ["all", "All time"],
] as const;
type Range = (typeof RANGES)[number][0];

interface MerchantDetail {
  merchant: string;
  label: string;
  totalMinor: number;
  count: number;
  averageMinor: number;
  firstOn: string | null;
  lastOn: string | null;
  byMonth: { key: string; label: string; amountMinor: number; count: number }[];
  byCategory: { categoryId: string | null; name: string; amountMinor: number; count: number }[];
  transactions: Transaction[];
}

/**
 * Who the money went to: every merchant over a range, biggest first, and
 * one merchant up close - month by month, by category, every payment.
 */
export function MerchantsPage() {
  const [params, setParams] = useSearchParams();
  const range = (RANGES.some(([key]) => key === params.get("range")) ? params.get("range") : "month") as Range;
  const month = params.get("month");
  const selected = params.get("name");
  const [search, setSearch] = useState("");

  const base = new URLSearchParams({ range, limit: "500" });
  if (month) base.set("month", month);
  const { data, failed, reload } = useLoad<MerchantSpend[]>(`/analytics/merchants?${base.toString()}`);

  const set = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    setParams(next);
  };

  const shown = useMemo(() => {
    const words = search.trim().toLowerCase();
    return (data ?? []).filter((row) => !words || row.merchant.toLowerCase().includes(words));
  }, [data, search]);
  const total = (data ?? []).reduce((sum, row) => sum + row.amountMinor, 0);

  return (
    <section className="screen inv-screen">
      <div className="screen-header">
        <h1 className="screen-title">Merchants</h1>
        <div className="screen-actions">
          <div className="seg seg-sm">
            {RANGES.map(([key, label]) => (
              <button key={key} aria-pressed={range === key} onClick={() => set({ range: key === "month" ? null : key })}>
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {!data ? (
        <Loading failed={failed} onRetry={reload} />
      ) : data.length === 0 ? (
        <StateBlock icon="ic-bag" title="No merchants in this range" body="Payments with a merchant's name on them show here." />
      ) : (
        <div className="inv-two inv-two-even">
          <div className="card card-flush">
            <div className="card-head inv-card-head">
              <h2>
                {data.length} merchants · {formatMoneyShort(total)}
              </h2>
            </div>
            {data.length > 8 && (
              <div className="inv-search">
                <Icon name="ic-search" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a merchant" aria-label="Find a merchant" />
              </div>
            )}
            <div className="inv-rows">
              {shown.map((row) => (
                <button
                  key={row.merchant}
                  className={`inv-row${selected === row.merchant ? " is-on" : ""}`}
                  onClick={() => set({ name: row.merchant })}
                >
                  <span className="inv-row-main">
                    <span className="inv-row-title">{row.merchant}</span>
                    <span className="inv-row-sub">
                      {row.count} {row.count === 1 ? "payment" : "payments"} · {total > 0 ? Math.round((row.amountMinor / total) * 100) : 0}% of it
                    </span>
                  </span>
                  <span className="num inv-row-value">{formatMoneyShort(row.amountMinor)}</span>
                  <Icon name="ic-chevron-right" />
                </button>
              ))}
              {shown.length === 0 && <p className="inv-empty">No merchant by that name here.</p>}
            </div>
          </div>
          <div className="inv-side-sticky">
            {selected ? (
              <Detail name={selected} range={range} month={month} />
            ) : (
              <div className="card card-dashed">
                <p className="field-hint">Pick a merchant to see what went to them, month by month.</p>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function Detail({ name, range, month }: { name: string; range: Range; month: string | null }) {
  const query = new URLSearchParams({ name, range });
  if (month) query.set("month", month);
  const { data, failed, reload } = useLoad<MerchantDetail>(`/analytics/merchant?${query.toString()}`);
  if (!data) return <Loading failed={failed} onRetry={reload} />;
  const peak = Math.max(1, ...data.byMonth.map((m) => m.amountMinor));
  const activeMonths = data.byMonth.filter((m) => m.amountMinor > 0).length;
  return (
    <div className="stack">
      <div className="card">
        <div className="card-head">
          <h2>{data.merchant}</h2>
          <span className="meta">{data.label}</span>
        </div>
        <div className="stat-tiles inv-mini-tiles">
          <div className="stat-tile">
            <p className="label">Spent</p>
            <div className="value num">{formatMoneyShort(data.totalMinor)}</div>
          </div>
          <div className="stat-tile">
            <p className="label">Payments</p>
            <div className="value num">{data.count}</div>
          </div>
          <div className="stat-tile">
            <p className="label">Average payment</p>
            <div className="value num">{formatMoneyShort(data.averageMinor)}</div>
          </div>
          {activeMonths > 1 && (
            <div className="stat-tile">
              <p className="label">A month it's paid</p>
              <div className="value num">{formatMoneyShort(Math.round(data.totalMinor / activeMonths))}</div>
            </div>
          )}
        </div>
        {data.firstOn && (
          <p className="field-hint">
            First {formatIsoDay(data.firstOn.slice(0, 10))} · last {formatIsoDay((data.lastOn ?? data.firstOn).slice(0, 10))}
          </p>
        )}
      </div>

      {data.byMonth.length > 1 && (
        <div className="card">
          <div className="card-head">
            <h3>Month by month</h3>
          </div>
          <div className="inv-bars" role="img" aria-label={`Spent at ${data.merchant} each month`}>
            {data.byMonth.map((m) => (
              <div key={m.key} className="inv-bar" title={`${m.label}: ${formatMoney(m.amountMinor)}`}>
                <span style={{ height: `${(m.amountMinor / peak) * 100}%` }} />
                <em>{formatMonthShort(m.key).split(" ")[0]}</em>
              </div>
            ))}
          </div>
        </div>
      )}

      {data.byCategory.length > 0 && (
        <div className="card">
          <div className="card-head">
            <h3>By category</h3>
          </div>
          {data.byCategory.map((c) => (
            <div key={c.categoryId ?? "none"} className="inv-alloc">
              <div className="inv-alloc-head">
                <span>{c.name}</span>
                <span className="num">{formatMoneyShort(c.amountMinor)} · {c.count}</span>
              </div>
              <div className="inv-meter">
                <span style={{ width: `${data.totalMinor > 0 ? (c.amountMinor / data.totalMinor) * 100 : 0}%`, background: "var(--c1)" }} />
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="card card-flush">
        <div className="card-head inv-card-head">
          <h3>Payments</h3>
        </div>
        <div className="inv-rows">
          {data.transactions.map((t) => (
            <div key={t.id} className="inv-row is-static">
              <span className="inv-row-main">
                <span className="inv-row-title">{t.merchant ?? data.merchant}</span>
                <span className="inv-row-sub">
                  {formatShortDate(t.occurredAt)}
                  {t.category && ` · ${t.category.name}`}
                  {t.note && ` · ${t.note}`}
                </span>
              </span>
              <span className="num inv-row-value">{formatMoney(t.amountMinor)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
