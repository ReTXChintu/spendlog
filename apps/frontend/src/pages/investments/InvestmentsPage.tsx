import { useSearchParams } from "react-router-dom";
import { Icon } from "../../components/Icon";
import { StateBlock } from "../../components/States";
import { formatMoneyShort } from "../../lib/format";
import { AdviceSection } from "./AdviceSection";
import { DepositsSection } from "./DepositsSection";
import { FundsSection } from "./FundsSection";
import { GoalsSection } from "./GoalsSection";
import { GoldSection } from "./GoldSection";
import { IposSection } from "./IposSection";
import { Gain, Loading, useLoad } from "./kit";
import { InvestmentsOverview } from "./types";
import "../../styles/investments.css";

const SECTIONS = [
  { key: "mine", label: "Mine", icon: "ic-wallet" },
  { key: "funds", label: "Funds", icon: "ic-trending-up" },
  { key: "gold", label: "Gold", icon: "ic-trophy" },
  { key: "ipos", label: "IPOs", icon: "ic-bolt" },
  { key: "deposits", label: "Deposits", icon: "ic-piggy-bank" },
  { key: "goals", label: "Goals", icon: "ic-target" },
  { key: "advice", label: "Advice", icon: "ic-sparkles" },
] as const;

export type InvestSection = (typeof SECTIONS)[number]["key"];

/**
 * Everything invested, by kind, as the app's Investments screen has it:
 * what it all adds up to, then mutual funds, gold and silver, the IPO
 * calendar, RDs and FDs, goals funds are saved towards, and advice.
 */
export function InvestmentsPage() {
  const [params, setParams] = useSearchParams();
  const asked = params.get("tab");
  const section: InvestSection = SECTIONS.some((s) => s.key === asked) ? (asked as InvestSection) : "mine";
  const open = (key: InvestSection) => setParams(key === "mine" ? {} : { tab: key }, { replace: false });

  return (
    <section className="screen inv-screen">
      <div className="screen-header">
        <div className="screen-heading">
          <h1 className="screen-title">Wealth</h1>
          <p className="screen-sub">Funds, gold, deposits, IPOs, goals and advice. Values at the latest NAV and IBJA rate.</p>
        </div>
      </div>

      <div className="tabs inv-tabs" role="tablist" aria-label="Investments">
        {SECTIONS.map((entry) => (
          <button
            key={entry.key}
            role="tab"
            className={`tab${section === entry.key ? " on" : ""}`}
            aria-selected={section === entry.key}
            onClick={() => open(entry.key)}
          >
            <Icon name={entry.icon} /> {entry.label}
          </button>
        ))}
      </div>

      {section === "mine" && <MineSection onOpen={open} />}
      {section === "funds" && <FundsSection />}
      {section === "gold" && <GoldSection />}
      {section === "ipos" && <IposSection />}
      {section === "deposits" && <DepositsSection />}
      {section === "goals" && <GoalsSection />}
      {section === "advice" && <AdviceSection />}
    </section>
  );
}

const PART_SECTION: Record<InvestmentsOverview["parts"][number]["kind"], InvestSection> = {
  FUNDS: "funds",
  DEPOSITS: "deposits",
  GOLD: "gold",
  SILVER: "gold",
};

/** Everything held, in one total, and each kind's share of it. */
function MineSection({ onOpen }: { onOpen: (key: InvestSection) => void }) {
  const { data, failed, reload } = useLoad<InvestmentsOverview>("/investments/overview");
  if (!data) return <Loading failed={failed} onRetry={reload} />;

  if (data.parts.length === 0) {
    return (
      <StateBlock
        icon="ic-trending-up"
        title="Nothing invested here yet"
        body="Add a mutual fund, the gold or silver you hold, or an RD or FD, and this adds them up — what they're worth today against what went in."
        actions={
          <>
            <button className="btn btn-primary" onClick={() => onOpen("funds")}>
              Add a fund
            </button>
            <button className="btn" onClick={() => onOpen("gold")}>
              Add gold
            </button>
            <button className="btn" onClick={() => onOpen("deposits")}>
              Add an RD or FD
            </button>
          </>
        }
      />
    );
  }

  const total = data.valueMinor || 1;
  return (
    <div className="stack">
      <div className="stat-tiles">
        <div className="stat-tile">
          <p className="label">Worth today</p>
          <div className="value num">{formatMoneyShort(data.valueMinor)}</div>
          <div className="foot">across {data.parts.length} {data.parts.length === 1 ? "kind" : "kinds"}</div>
        </div>
        <div className="stat-tile">
          <p className="label">Went in</p>
          <div className="value num">{formatMoneyShort(data.investedMinor)}</div>
          <div className="foot">{data.partial ? "Where the cost is known" : "All of it"}</div>
        </div>
        <div className="stat-tile">
          <p className="label">Gain</p>
          <div className="value">
            <Gain minor={data.gainMinor} percent={data.gainPercent} />
          </div>
          <div className="foot">{data.partial ? "Some holdings have no cost to measure against" : "On what went in"}</div>
        </div>
      </div>

      <div className="card card-flush">
        <div className="card-head inv-card-head">
          <h2>By kind</h2>
        </div>
        <div className="inv-share-bar" aria-hidden="true">
          {data.parts.map((part, index) => (
            <span
              key={part.kind}
              style={{ width: `${(part.valueMinor / total) * 100}%`, background: `var(--c${(index % 5) + 1})` }}
            />
          ))}
        </div>
        <div className="inv-rows">
          {data.parts.map((part, index) => (
            <button key={part.kind} className="inv-row" onClick={() => onOpen(PART_SECTION[part.kind])}>
              <span className="inv-dot" style={{ background: `var(--c${(index % 5) + 1})` }} />
              <span className="inv-row-main">
                <span className="inv-row-title">{part.label}</span>
                <span className="inv-row-sub">
                  {part.count} {part.count === 1 ? "holding" : "holdings"} · {Math.round((part.valueMinor / total) * 100)}% of it all
                </span>
              </span>
              <span className="inv-row-end">
                <span className="num inv-row-value">{formatMoneyShort(part.valueMinor)}</span>
                {part.investedMinor !== null && (
                  <span className="inv-row-sub">
                    <Gain minor={part.valueMinor - part.investedMinor} />
                  </span>
                )}
              </span>
              <Icon name="ic-chevron-right" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
