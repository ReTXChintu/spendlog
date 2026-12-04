import { useState } from "react";
import { Icon } from "../components/Icon";
import { StateBlock } from "../components/States";
import { api } from "../lib/api";
import { formatMoney, formatMoneyShort, formatShortDate, istToday } from "../lib/format";
import { Loading, Modal, formatIsoDay, rupeesText, toMinor, useAction, useLoad } from "./investments/kit";
import { Account } from "../types";
import "../styles/investments.css";

interface SavingsGoal {
  id: string;
  name: string;
  targetMinor: number;
  targetOn: string;
  accountId: string | null;
  accountLabel: string | null;
  isActive: boolean;
  savedMinor: number;
  leftMinor: number;
  monthsLeft: number;
  perMonthMinor: number;
  percent: number;
  isDone: boolean;
  addedThisMonthMinor: number;
}

interface GoalList {
  goals: SavingsGoal[];
  savedMinor: number;
  perMonthMinor: number;
}

interface GoalEntry {
  kind: "TRANSFER" | "BY_HAND";
  transactionId: string | null;
  label: string;
  on: string;
  amountMinor: number;
}

/**
 * Money put aside for something - a trip, a phone, a deposit on a flat:
 * what each goal has, what it still needs a month to get there by its
 * date, and what went into it. A transfer into savings is marked for a goal
 * from its editor; money can be added or taken out here by hand.
 */
export function SavingsGoalsPage() {
  const { data, failed, reload } = useLoad<GoalList>("/savings-goals");
  const accounts = useLoad<Account[]>("/accounts");
  const [editing, setEditing] = useState<SavingsGoal | "new" | null>(null);
  const [adjusting, setAdjusting] = useState<SavingsGoal | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const add = (
    <button className="btn btn-primary" onClick={() => setEditing("new")}>
      <Icon name="ic-plus" /> Add a goal
    </button>
  );

  return (
    <section className="screen inv-screen">
      <div className="screen-header">
        <h1 className="screen-title">Savings goals</h1>
        <div className="screen-actions">{add}</div>
      </div>

      {!data ? (
        <Loading failed={failed} onRetry={reload} />
      ) : data.goals.length === 0 ? (
        <StateBlock
          icon="ic-target"
          title="Put money aside for something"
          body="Name what you're saving for, how much and by when. Mark a transfer into savings as Investment, then Goals, and it counts towards it; or add money by hand. Each goal says what it still needs a month."
          actions={add}
        />
      ) : (
        <div className="stack">
          <div className="stat-tiles">
            <div className="stat-tile">
              <p className="label">Put aside</p>
              <div className="value num">{formatMoneyShort(data.savedMinor)}</div>
              <div className="foot">Across the open goals</div>
            </div>
            <div className="stat-tile">
              <p className="label">Needed a month</p>
              <div className="value num">{formatMoneyShort(data.perMonthMinor)}</div>
              <div className="foot">To reach each by its date</div>
            </div>
          </div>

          <div className="inv-grid">
            {data.goals.map((goal) => (
              <div key={goal.id} className={`card inv-goal${goal.isActive ? "" : " is-faint"}`}>
                <div className="card-head">
                  <h3>{goal.name}</h3>
                  {goal.isDone ? (
                    <span className="badge badge-good">Reached</span>
                  ) : !goal.isActive ? (
                    <span className="badge badge-neutral">Closed</span>
                  ) : null}
                  <span className="spacer" />
                  <button className="btn btn-sm btn-ghost" onClick={() => setEditing(goal)} aria-label={`Edit ${goal.name}`}>
                    <Icon name="ic-pencil" />
                  </button>
                </div>
                <div className="inv-goal-figure num">
                  {formatMoneyShort(goal.savedMinor)} <span>of {formatMoneyShort(goal.targetMinor)}</span>
                </div>
                <div className="inv-meter">
                  <span style={{ width: `${goal.percent}%`, background: goal.isDone ? "var(--good)" : "var(--ac)" }} />
                </div>
                <dl className="inv-facts inv-facts-tight">
                  <dt>By</dt>
                  <dd>
                    {formatIsoDay(goal.targetOn)}
                    {!goal.isDone && ` · ${goal.monthsLeft} ${goal.monthsLeft === 1 ? "month" : "months"} left`}
                  </dd>
                  {!goal.isDone && (
                    <>
                      <dt>Still needs</dt>
                      <dd className="num">
                        {formatMoneyShort(goal.leftMinor)} · {formatMoneyShort(goal.perMonthMinor)} a month
                      </dd>
                    </>
                  )}
                  <dt>This month</dt>
                  <dd className="num">{formatMoneyShort(goal.addedThisMonthMinor)}</dd>
                  {goal.accountLabel && (
                    <>
                      <dt>Kept in</dt>
                      <dd>{goal.accountLabel}</dd>
                    </>
                  )}
                </dl>
                <div className="chip-row">
                  <button className="btn btn-sm" onClick={() => setAdjusting(goal)}>
                    Add or take out
                  </button>
                  <button className="btn btn-sm btn-ghost" onClick={() => setOpen(open === goal.id ? null : goal.id)}>
                    {open === goal.id ? "Hide what went in" : "What went in"}
                  </button>
                </div>
                {open === goal.id && <Entries goalId={goal.id} />}
              </div>
            ))}
          </div>
        </div>
      )}

      {editing && (
        <GoalModal
          goal={editing === "new" ? null : editing}
          accounts={accounts.data ?? []}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
      {adjusting && (
        <AdjustModal
          goal={adjusting}
          onClose={() => setAdjusting(null)}
          onSaved={() => {
            setAdjusting(null);
            reload();
          }}
        />
      )}
    </section>
  );
}

function Entries({ goalId }: { goalId: string }) {
  const { data, failed, reload } = useLoad<{ entries: GoalEntry[]; openingMinor: number }>(`/savings-goals/${goalId}/entries`);
  if (!data) return <Loading failed={failed} onRetry={reload} />;
  return (
    <div className="inv-rows inv-goal-entries">
      {data.entries.map((entry, index) => (
        <div key={`${entry.on}-${index}`} className="inv-row is-static">
          <span className="inv-row-main">
            <span className="inv-row-title">{entry.label}</span>
            <span className="inv-row-sub">
              {formatShortDate(entry.on)} · {entry.kind === "TRANSFER" ? "A transfer marked for it" : "By hand"}
            </span>
          </span>
          <span className={`num inv-row-value${entry.amountMinor < 0 ? " inv-loss" : ""}`}>
            {entry.amountMinor < 0 ? "−" : "+"}
            {formatMoney(Math.abs(entry.amountMinor))}
          </span>
        </div>
      ))}
      {data.openingMinor > 0 && (
        <div className="inv-row is-static">
          <span className="inv-row-main">
            <span className="inv-row-title">Already put aside when it was added</span>
          </span>
          <span className="num inv-row-value">+{formatMoney(data.openingMinor)}</span>
        </div>
      )}
      {data.entries.length === 0 && data.openingMinor === 0 && <p className="inv-empty">Nothing in it yet.</p>}
    </div>
  );
}

function GoalModal({
  goal,
  accounts,
  onClose,
  onSaved,
}: {
  goal: SavingsGoal | null;
  accounts: Account[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(goal?.name ?? "");
  const [target, setTarget] = useState(rupeesText(goal?.targetMinor ?? null));
  const [targetOn, setTargetOn] = useState(goal?.targetOn ?? "");
  const [accountId, setAccountId] = useState(goal?.accountId ?? "");
  const [opening, setOpening] = useState("");
  const [active, setActive] = useState(goal?.isActive ?? true);
  const { busy, error, run } = useAction();

  async function save() {
    const common = { name: name.trim(), targetMinor: toMinor(target), targetOn, accountId: accountId || null };
    const done = await run(() =>
      goal
        ? api.patch(`/savings-goals/${goal.id}`, { ...common, isActive: active })
        : api.post("/savings-goals", { ...common, openingMinor: toMinor(opening) ?? 0 })
    );
    if (done !== null) onSaved();
  }

  return (
    <Modal
      title={goal ? "Edit goal" : "Add a savings goal"}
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
                if (!window.confirm(`Remove ${goal.name}? Transfers marked for it stay, no longer counted towards it.`)) return;
                const done = await run(() => api.delete(`/savings-goals/${goal.id}`));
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
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Goa trip" />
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
          <span>Kept in (optional)</span>
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">No particular account</option>
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.nickname || account.bankName}
                {account.last4 ? ` ·${account.last4}` : ""}
              </option>
            ))}
          </select>
        </label>
        {goal ? (
          <label className="field inv-check">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            <span>Still saving for it</span>
          </label>
        ) : (
          <label className="field">
            <span>Already put aside (₹, optional)</span>
            <input value={opening} onChange={(e) => setOpening(e.target.value)} inputMode="decimal" />
          </label>
        )}
      </div>
    </Modal>
  );
}

function AdjustModal({ goal, onClose, onSaved }: { goal: SavingsGoal; onClose: () => void; onSaved: () => void }) {
  const [taking, setTaking] = useState(false);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [on, setOn] = useState(istToday());
  const { busy, error, setError, run } = useAction();

  async function save() {
    const minor = toMinor(amount);
    if (!minor || minor <= 0) return setError("Type an amount.");
    const done = await run(() =>
      api.post(`/savings-goals/${goal.id}/adjustments`, {
        amountMinor: taking ? -minor : minor,
        note: note.trim() || null,
        on: `${on}T12:00:00+05:30`,
      })
    );
    if (done !== null) onSaved();
  }

  return (
    <Modal
      title={goal.name}
      icon="ic-piggy-bank"
      onClose={onClose}
      error={error}
      sub="Money put aside, or taken back out, that no transfer in SpendLog shows."
      actions={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy} onClick={save}>
            {taking ? "Take out" : "Add"}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <div className="field field-wide">
          <div className="seg">
            <button aria-pressed={!taking} onClick={() => setTaking(false)}>
              Add to it
            </button>
            <button aria-pressed={taking} onClick={() => setTaking(true)}>
              Take out
            </button>
          </div>
        </div>
        <label className="field">
          <span>Amount (₹)</span>
          <input autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
        </label>
        <label className="field">
          <span>On</span>
          <input type="date" value={on} max={istToday()} onChange={(e) => setOn(e.target.value)} />
        </label>
        <label className="field field-wide">
          <span>Note (optional)</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Cash from the bonus" />
        </label>
      </div>
    </Modal>
  );
}
