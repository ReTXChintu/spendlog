import { useState } from "react";
import { Icon } from "../../components/Icon";
import { StateBlock } from "../../components/States";
import { api } from "../../lib/api";
import { formatMoneyShort, istToday } from "../../lib/format";
import { Loading, Modal, formatIsoDay, rupeesText, toMinor, useAction, useLoad } from "./kit";
import { FundGoal, FundPortfolio, shortSchemeName } from "./types";

interface GoalList {
  goals: FundGoal[];
  assumptions: { id: string; fromMonths: number; toMonths: number | null; annualReturnPercent: number; category: string; why: string }[];
  peersAvailable: boolean;
}

const STATUS: Record<string, { label: string; badge: string }> = {
  on_track: { label: "On track", badge: "badge-good" },
  behind: { label: "Behind", badge: "badge-warn" },
  done: { label: "Reached", badge: "badge-good" },
};

/**
 * What the funds are being saved towards: a target by a date, the funds
 * working for it, and what it takes a month to get there - with the return
 * assumed for a goal that far off.
 */
export function GoalsSection() {
  const { data, failed, reload } = useLoad<GoalList>("/goals");
  const portfolio = useLoad<FundPortfolio>("/funds/portfolio");
  const [editing, setEditing] = useState<FundGoal | "new" | null>(null);
  if (!data) return <Loading failed={failed} onRetry={reload} />;

  const add = (
    <button className="btn btn-primary" onClick={() => setEditing("new")}>
      <Icon name="ic-plus" /> Add a goal
    </button>
  );

  return (
    <div className="stack">
      {data.goals.length === 0 ? (
        <StateBlock
          icon="ic-target"
          title="Save towards something"
          body="A house, a car, retirement: say how much by when, and which funds are for it. This works out what it takes a month — at a return that fits how far off it is — and says when you fall behind."
          actions={add}
        />
      ) : (
        <>
          <div className="inv-toolbar">
            <span className="spacer" />
            {add}
          </div>
          <div className="inv-grid">
            {data.goals.map((goal) => (
              <GoalCard key={goal.id} goal={goal} portfolio={portfolio.data} onEdit={() => setEditing(goal)} />
            ))}
          </div>
        </>
      )}

      <div className="card card-dashed">
        <div className="card-head">
          <h3>Returns assumed</h3>
        </div>
        <div className="inv-rows">
          {data.assumptions.map((a) => (
            <div key={a.id} className="inv-row is-static">
              <span className="inv-row-main">
                <span className="inv-row-title">
                  {a.toMonths === null ? `${Math.round(a.fromMonths / 12)}+ years off` : `${Math.round(a.fromMonths / 12)}–${Math.round(a.toMonths / 12)} years off`} ·{" "}
                  {a.category}
                </span>
                <span className="inv-row-sub">{a.why}</span>
              </span>
              <span className="num inv-row-value">{a.annualReturnPercent}% a year</span>
            </div>
          ))}
        </div>
      </div>

      {editing && (
        <GoalModal
          goal={editing === "new" ? null : editing}
          portfolio={portfolio.data}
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

function GoalCard({ goal, portfolio, onEdit }: { goal: FundGoal; portfolio: FundPortfolio | null; onEdit: () => void }) {
  const status = STATUS[goal.status] ?? { label: goal.status, badge: "badge-neutral" };
  const funds = goal.holdingIds
    .map((id) => portfolio?.holdings.find((h) => h.id === id))
    .filter(Boolean)
    .map((h) => shortSchemeName(h!.schemeName));
  const percent = Math.max(0, Math.min(100, goal.progress.percent));
  return (
    <div className="card inv-goal">
      <div className="card-head">
        <h3>{goal.name}</h3>
        <span className={`badge ${status.badge}`}>{status.label}</span>
        <span className="spacer" />
        <button className="btn btn-sm btn-ghost" onClick={onEdit} aria-label={`Edit ${goal.name}`}>
          <Icon name="ic-pencil" />
        </button>
      </div>
      <div className="inv-goal-figure num">
        {formatMoneyShort(goal.progress.currentMinor)} <span>of {formatMoneyShort(goal.targetMinor)}</span>
      </div>
      <div className="inv-meter">
        <span style={{ width: `${percent}%`, background: goal.status === "behind" ? "var(--warn-fill)" : "var(--good)" }} />
      </div>
      <dl className="inv-facts inv-facts-tight">
        <dt>By</dt>
        <dd>
          {formatIsoDay(goal.targetOn)} · {goal.monthsLeft} months left
        </dd>
        <dt>Needs a month</dt>
        <dd className="num">{formatMoneyShort(goal.requiredMonthlyMinor)}</dd>
        <dt>Going in a month</dt>
        <dd className="num">{formatMoneyShort(goal.actualMonthlyMinor)}</dd>
        <dt>Heading for</dt>
        <dd className="num">{formatMoneyShort(goal.projectedMinor)} at {goal.assumption.annualReturnPercent}% a year</dd>
        <dt>Funds</dt>
        <dd>{funds.length > 0 ? funds.join(", ") : "None picked"}{goal.savedMinor > 0 && ` · ${formatMoneyShort(goal.savedMinor)} saved elsewhere`}</dd>
      </dl>
      {goal.warning && (
        <div className="callout callout-warn">
          <Icon name="ic-alert-triangle" />
          <div className="callout-body">{goal.warning}</div>
        </div>
      )}
      {goal.exampleFunds.length > 0 && (
        <p className="field-hint">
          For a goal this far off, {goal.assumption.category} funds — e.g. {goal.exampleFunds.map((f) => shortSchemeName(f.name)).join(", ")}.
        </p>
      )}
    </div>
  );
}

function GoalModal({
  goal,
  portfolio,
  onClose,
  onSaved,
}: {
  goal: FundGoal | null;
  portfolio: FundPortfolio | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(goal?.name ?? "");
  const [target, setTarget] = useState(rupeesText(goal?.targetMinor ?? null));
  const [targetOn, setTargetOn] = useState(goal?.targetOn ?? "");
  const [saved, setSaved] = useState(rupeesText(goal?.savedMinor || null));
  const [holdingIds, setHoldingIds] = useState<string[]>(goal?.holdingIds ?? []);
  const { busy, error, run } = useAction();
  const toggle = (id: string) => setHoldingIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  async function save() {
    const body = { name: name.trim(), targetMinor: toMinor(target), targetOn, savedMinor: toMinor(saved) ?? 0, holdingIds };
    const done = await run(() => (goal ? api.patch(`/goals/${goal.id}`, body) : api.post("/goals", body)));
    if (done !== null) onSaved();
  }

  return (
    <Modal
      title={goal ? "Edit goal" : "Add a goal"}
      icon="ic-target"
      onClose={onClose}
      error={error}
      actions={
        <>
          {goal && (
            <button
              className="btn btn-danger-text"
              disabled={busy}
              onClick={async () => {
                if (!window.confirm(`Remove ${goal.name}? Its funds stay.`)) return;
                const done = await run(() => api.delete(`/goals/${goal.id}`));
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
          <button className="btn btn-primary" disabled={busy || !name.trim() || !target || !targetOn} onClick={save}>
            Save
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label className="field field-wide">
          <span>What for</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="House down payment" />
        </label>
        <label className="field">
          <span>How much (₹)</span>
          <input value={target} onChange={(e) => setTarget(e.target.value)} inputMode="decimal" />
        </label>
        <label className="field">
          <span>By</span>
          <input type="date" value={targetOn} min={istToday()} onChange={(e) => setTargetOn(e.target.value)} />
        </label>
        <label className="field">
          <span>Saved elsewhere already (₹, optional)</span>
          <input value={saved} onChange={(e) => setSaved(e.target.value)} inputMode="decimal" />
        </label>
        <div className="field field-wide">
          <span>Funds working for it</span>
          {portfolio && portfolio.holdings.length > 0 ? (
            <div className="chip-row">
              {portfolio.holdings.map((h) => (
                <button key={h.id} className="chip" aria-pressed={holdingIds.includes(h.id)} onClick={() => toggle(h.id)}>
                  {shortSchemeName(h.schemeName)}
                </button>
              ))}
            </div>
          ) : (
            <span className="field-hint">No funds yet. A goal can still be tracked with what's saved elsewhere.</span>
          )}
        </div>
      </div>
    </Modal>
  );
}
