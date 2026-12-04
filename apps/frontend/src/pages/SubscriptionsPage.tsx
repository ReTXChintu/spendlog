import { useState } from "react";
import { Icon } from "../components/Icon";
import { StateBlock } from "../components/States";
import { api } from "../lib/api";
import { formatMoney, formatMoneyShort, formatShortDate, istToday, shiftMonth } from "../lib/format";
import { Loading, Modal, formatIsoDay, formatMonthShort, rupeesText, toMinor, useAction, useLoad } from "./investments/kit";
import { Account, Category, Contact, Transaction } from "../types";
import "../styles/investments.css";

type Unit = "day" | "week" | "month" | "year";
type Status = "active" | "trial" | "paused" | "cancelled";

interface Renewal {
  dueOn: string;
  status: "paid" | "skipped" | "due" | string;
  transactionId?: string | null;
  amountMinor?: number | null;
  paidOn?: string | null;
}

type Alert =
  | { kind: "missed" | "overdue"; dueOn: string; amountMinor: number }
  | { kind: "price"; fromMinor: number; toMinor: number; on: string }
  | { kind: "trial_ending"; on: string; amountMinor: number };

interface Subscription {
  id: string;
  name: string;
  amountMinor: number;
  every: number;
  unit: Unit;
  frequencyLabel: string;
  monthlyMinor: number;
  yearlyMinor: number;
  nextRenewalOn: string;
  daysToRenewal: number;
  startedOn: string | null;
  trialEndsOn: string | null;
  payMethod: string | null;
  accountId: string | null;
  account: { id: string; bankName: string; nickname: string | null; last4?: string | null } | null;
  categoryId: string | null;
  categoryName: string | null;
  notes: string | null;
  status: Status;
  pausedOn: string | null;
  cancelledOn: string | null;
  sharedWith: { contactId: string; amountMinor: number }[];
  myShareMinor: number;
  remindDaysBefore: number;
  renewals: Renewal[];
  lastPaid: { on: string; amountMinor: number } | null;
  alerts: Alert[];
}

interface Suggestion {
  key: string;
  merchant: string;
  amountMinor: number;
  every: number;
  unit: Unit;
  label: string;
  monthlyMinor: number;
  count: number;
  firstOn: string;
  lastOn: string;
  nextOn: string;
  accountId: string | null;
  categoryId: string | null;
}

interface SubscriptionList {
  items: Subscription[];
  totals: {
    activeCount: number;
    monthlyMinor: number;
    yearlyMinor: number;
    month: { label: string };
    dueThisMonthMinor: number;
    dueThisMonthCount: number;
    paidThisMonthMinor: number;
    upcomingThisMonthMinor: number;
    alertCount: number;
  };
  suggestions: Suggestion[];
}

interface CalendarMonth {
  month: string;
  renewals: { on: string; status: string; amountMinor: number; subscriptionId: string; name: string }[];
}

const STATUS_BADGE: Record<Status, string> = { active: "badge-good", trial: "badge-ac", paused: "badge-warn", cancelled: "badge-neutral" };
const STATUS_LABEL: Record<Status, string> = { active: "Active", trial: "Trial", paused: "Paused", cancelled: "Cancelled" };

function alertLine(alert: Alert): string {
  switch (alert.kind) {
    case "missed":
      return `The renewal due ${formatIsoDay(alert.dueOn)} was never paid`;
    case "overdue":
      return `Due ${formatIsoDay(alert.dueOn)}, no payment seen yet`;
    case "price":
      return `Charged ${formatMoney(alert.toMinor)}, not ${formatMoney(alert.fromMinor)}, on ${formatIsoDay(alert.on)}`;
    case "trial_ending":
      return `Trial ends ${formatIsoDay(alert.on)} — then ${formatMoney(alert.amountMinor)}`;
  }
}

function dueLine(sub: Subscription): string {
  if (sub.status === "cancelled") return sub.cancelledOn ? `Cancelled ${formatIsoDay(sub.cancelledOn)}` : "Cancelled";
  if (sub.status === "paused") return sub.pausedOn ? `Paused since ${formatIsoDay(sub.pausedOn)}` : "Paused";
  const days = sub.daysToRenewal;
  if (days < 0) return `Due ${formatIsoDay(sub.nextRenewalOn)}, ${-days} days ago`;
  if (days === 0) return "Renews today";
  if (days === 1) return "Renews tomorrow";
  return `Renews ${formatIsoDay(sub.nextRenewalOn)}, in ${days} days`;
}

/**
 * Everything that renews: what it costs a month and a year, what is due
 * this month, every renewal paid, skipped or missed, and the repeating
 * charges that look like subscriptions nobody is tracking yet.
 */
export function SubscriptionsPage() {
  const { data, failed, reload } = useLoad<SubscriptionList>("/subscriptions");
  const accounts = useLoad<Account[]>("/accounts");
  const categories = useLoad<Category[]>("/categories");
  const contacts = useLoad<{ contacts: Contact[] }>("/contacts");
  const [view, setView] = useState<"list" | "calendar">("list");
  const [editing, setEditing] = useState<Subscription | Suggestion | "new" | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const { busy, run } = useAction();

  const refs = { accounts: accounts.data ?? [], categories: categories.data ?? [], contacts: contacts.data?.contacts ?? [] };
  const add = (
    <button className="btn btn-primary" onClick={() => setEditing("new")}>
      <Icon name="ic-plus" /> Add a subscription
    </button>
  );

  return (
    <section className="screen inv-screen">
      <div className="screen-header">
        <h1 className="screen-title">Subscriptions</h1>
        <div className="screen-actions">
          <div className="seg seg-sm">
            <button aria-pressed={view === "list"} onClick={() => setView("list")}>
              <Icon name="ic-list" /> List
            </button>
            <button aria-pressed={view === "calendar"} onClick={() => setView("calendar")}>
              <Icon name="ic-calendar" /> Calendar
            </button>
          </div>
          {add}
        </div>
      </div>

      {!data ? (
        <Loading failed={failed} onRetry={reload} />
      ) : (
        <div className="stack">
          <div className="stat-tiles">
            <div className="stat-tile">
              <p className="label">A month</p>
              <div className="value num">{formatMoneyShort(data.totals.monthlyMinor)}</div>
              <div className="foot">{data.totals.activeCount} running</div>
            </div>
            <div className="stat-tile">
              <p className="label">A year</p>
              <div className="value num">{formatMoneyShort(data.totals.yearlyMinor)}</div>
              <div className="foot">At today's prices</div>
            </div>
            <div className="stat-tile">
              <p className="label">Due {data.totals.month.label}</p>
              <div className="value num">{formatMoneyShort(data.totals.dueThisMonthMinor)}</div>
              <div className="foot">
                {formatMoneyShort(data.totals.paidThisMonthMinor)} paid · {formatMoneyShort(data.totals.upcomingThisMonthMinor)} to come
              </div>
            </div>
            <div className="stat-tile">
              <p className="label">Needs a look</p>
              <div className={`value num${data.totals.alertCount > 0 ? " is-crit" : ""}`}>{data.totals.alertCount}</div>
              <div className="foot">Missed, overdue, price changes, trials ending</div>
            </div>
          </div>

          {view === "calendar" ? (
            <CalendarView onOpen={setOpenId} />
          ) : (
            <div className="inv-two">
              <div className="card card-flush inv-grow">
                <div className="card-head inv-card-head">
                  <h2>Yours</h2>
                </div>
                {data.items.length === 0 ? (
                  <p className="inv-empty">None yet. Add one, or start from a suggestion — charges that come back on a schedule.</p>
                ) : (
                  <div className="inv-rows">
                    {data.items.map((sub) => (
                      <button key={sub.id} className={`inv-row${sub.status === "cancelled" ? " is-faint" : ""}`} onClick={() => setOpenId(sub.id)}>
                        <span className="inv-row-main">
                          <span className="inv-row-title">
                            {sub.name}
                            <span className={`badge ${STATUS_BADGE[sub.status]}`}>{STATUS_LABEL[sub.status]}</span>
                            {sub.alerts.length > 0 && <span className="badge badge-crit">{sub.alerts.length}</span>}
                          </span>
                          <span className="inv-row-sub">
                            {sub.frequencyLabel} · {dueLine(sub)}
                            {sub.categoryName && ` · ${sub.categoryName}`}
                          </span>
                          {sub.alerts.slice(0, 1).map((alert, index) => (
                            <span key={index} className="inv-row-sub inv-loss">
                              {alertLine(alert)}
                            </span>
                          ))}
                        </span>
                        <span className="inv-row-end">
                          <span className="num inv-row-value">{formatMoney(sub.amountMinor)}</span>
                          <span className="inv-row-sub">{formatMoneyShort(sub.monthlyMinor)} a month</span>
                        </span>
                        <Icon name="ic-chevron-right" />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {data.suggestions.length > 0 && (
                <div className="card inv-side">
                  <div className="card-head">
                    <h2>Looks like a subscription</h2>
                    <span className="badge badge-ac">{data.suggestions.length}</span>
                  </div>
                  <p className="field-hint">Charges that come back on a schedule and nobody is tracking.</p>
                  <div className="inv-rows">
                    {data.suggestions.map((s) => (
                      <div key={s.key} className="inv-row is-static inv-top">
                        <span className="inv-row-main">
                          <span className="inv-row-title">{s.merchant}</span>
                          <span className="inv-row-sub">
                            {formatMoney(s.amountMinor)} {s.label.toLowerCase()} · {s.count} times since {formatIsoDay(s.firstOn)} · next{" "}
                            {formatIsoDay(s.nextOn)}
                          </span>
                          <span className="chip-row">
                            <button className="btn btn-sm" onClick={() => setEditing(s)}>
                              Track it
                            </button>
                            <button
                              className="btn btn-sm btn-ghost"
                              disabled={busy}
                              onClick={() => run(() => api.post(`/subscriptions/suggestions/${encodeURIComponent(s.key)}/dismiss`)).then(reload)}
                            >
                              Not a subscription
                            </button>
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {data.items.length === 0 && data.suggestions.length === 0 && view === "list" && (
            <StateBlock
              icon="ic-repeat"
              title="Nothing renewing yet"
              body="Add Netflix, a phone plan, a gym — anything that charges again on a schedule — and see what it costs a year, when it renews, and when a renewal is missed or the price changes."
              actions={add}
            />
          )}
        </div>
      )}

      {openId && (
        <SubscriptionModal
          id={openId}
          refs={refs}
          onClose={() => setOpenId(null)}
          onEdit={(sub) => {
            setOpenId(null);
            setEditing(sub);
          }}
          onChanged={reload}
        />
      )}
      {editing && (
        <EditModal
          start={editing}
          refs={refs}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </section>
  );
}

/** A month of renewals, day by day. */
function CalendarView({ onOpen }: { onOpen: (id: string) => void }) {
  const [month, setMonth] = useState(istToday().slice(0, 7));
  const { data, failed, reload } = useLoad<CalendarMonth>(`/subscriptions/calendar?month=${month}`);
  return (
    <div className="card">
      <div className="card-head">
        <button className="btn btn-sm btn-ghost" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Month before">
          <Icon name="ic-chevron-left" />
        </button>
        <h2>{formatMonthShort(month)}</h2>
        <button className="btn btn-sm btn-ghost" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Month after">
          <Icon name="ic-chevron-right" />
        </button>
        <span className="spacer" />
        {data && (
          <span className="meta">
            {data.renewals.length} renewals · {formatMoneyShort(data.renewals.reduce((sum, r) => sum + r.amountMinor, 0))}
          </span>
        )}
      </div>
      {!data ? (
        <Loading failed={failed} onRetry={reload} />
      ) : data.renewals.length === 0 ? (
        <p className="field-hint">Nothing renews this month.</p>
      ) : (
        <div className="inv-rows">
          {data.renewals.map((r, index) => (
            <button key={`${r.subscriptionId}-${r.on}-${index}`} className="inv-row" onClick={() => onOpen(r.subscriptionId)}>
              <span className="inv-cal-day num">{Number(r.on.slice(8))}</span>
              <span className="inv-row-main">
                <span className="inv-row-title">{r.name}</span>
                <span className="inv-row-sub">{formatIsoDay(r.on)}</span>
              </span>
              <span className={`badge ${r.status === "paid" ? "badge-good" : r.status === "skipped" ? "badge-neutral" : "badge-warn"}`}>
                {r.status === "paid" ? "Paid" : r.status === "skipped" ? "Skipped" : r.on < istToday() ? "Not seen" : "Due"}
              </span>
              <span className="num inv-row-value">{formatMoney(r.amountMinor)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

type Refs = { accounts: Account[]; categories: Category[]; contacts: Contact[] };

/** One subscription: its renewals, paid or not, and what can be done to it. */
function SubscriptionModal({
  id,
  refs,
  onClose,
  onEdit,
  onChanged,
}: {
  id: string;
  refs: Refs;
  onClose: () => void;
  onEdit: (sub: Subscription) => void;
  onChanged: () => void;
}) {
  const { data, setData, failed, reload } = useLoad<Subscription>(`/subscriptions/${id}`);
  const [paying, setPaying] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const act = (work: () => Promise<Subscription>) =>
    run(work).then((next) => {
      if (next) {
        setData(next);
        onChanged();
      }
    });

  if (!data) {
    return (
      <Modal title="Subscription" icon="ic-repeat" onClose={onClose} actions={null}>
        <Loading failed={failed} onRetry={reload} />
      </Modal>
    );
  }
  const sub = data;
  const today = istToday();
  const renewals = [...sub.renewals].sort((a, b) => b.dueOn.localeCompare(a.dueOn));
  const names = new Map(refs.contacts.map((c) => [c.id, c.name]));

  return (
    <Modal
      title={sub.name}
      icon="ic-repeat"
      wide
      onClose={onClose}
      error={error}
      sub={`${formatMoney(sub.amountMinor)} ${sub.frequencyLabel.toLowerCase()} · ${dueLine(sub)}`}
      actions={
        <>
          <button
            className="btn btn-danger-text"
            disabled={busy}
            onClick={async () => {
              if (!window.confirm(`Delete ${sub.name}? Its payments stay, no longer linked to it.`)) return;
              const done = await run(() => api.delete(`/subscriptions/${sub.id}`));
              if (done !== null) {
                onChanged();
                onClose();
              }
            }}
          >
            Delete
          </button>
          <span className="spacer" />
          {sub.status === "paused" || sub.status === "cancelled" ? (
            <button className="btn" disabled={busy} onClick={() => act(() => api.post<Subscription>(`/subscriptions/${sub.id}/resume`, {}))}>
              Resume
            </button>
          ) : (
            <>
              <button className="btn" disabled={busy} onClick={() => act(() => api.post<Subscription>(`/subscriptions/${sub.id}/pause`, {}))}>
                Pause
              </button>
              <button className="btn" disabled={busy} onClick={() => act(() => api.post<Subscription>(`/subscriptions/${sub.id}/cancel`, {}))}>
                Cancel it
              </button>
            </>
          )}
          <button className="btn btn-primary" onClick={() => onEdit(sub)}>
            Edit
          </button>
        </>
      }
    >
      {sub.alerts.length > 0 && (
        <div className="stack-12">
          {sub.alerts.map((alert, index) => (
            <div key={index} className="callout callout-warn">
              <Icon name="ic-alert-triangle" />
              <div className="callout-body">{alertLine(alert)}</div>
            </div>
          ))}
        </div>
      )}

      <dl className="inv-facts">
        <dt>A month · a year</dt>
        <dd className="num">
          {formatMoneyShort(sub.monthlyMinor)} · {formatMoneyShort(sub.yearlyMinor)}
        </dd>
        {sub.sharedWith.length > 0 && (
          <>
            <dt>Shared with</dt>
            <dd>
              {sub.sharedWith.map((s) => `${names.get(s.contactId) ?? "Someone"} ${formatMoneyShort(s.amountMinor)}`).join(", ")} · your share{" "}
              {formatMoneyShort(sub.myShareMinor)}
            </dd>
          </>
        )}
        <dt>Paid from</dt>
        <dd>
          {sub.account ? `${sub.account.nickname || sub.account.bankName}` : "—"}
          {sub.payMethod && ` · ${sub.payMethod.toUpperCase()}`}
        </dd>
        {sub.startedOn && (
          <>
            <dt>Since</dt>
            <dd>{formatIsoDay(sub.startedOn)}</dd>
          </>
        )}
        {sub.trialEndsOn && (
          <>
            <dt>Trial ends</dt>
            <dd>{formatIsoDay(sub.trialEndsOn)}</dd>
          </>
        )}
        <dt>Reminder</dt>
        <dd>{sub.remindDaysBefore === 0 ? "On the day" : `${sub.remindDaysBefore} days before`}</dd>
        {sub.notes && (
          <>
            <dt>Notes</dt>
            <dd>{sub.notes}</dd>
          </>
        )}
      </dl>

      <h3 className="section-title">Renewals</h3>
      <div className="inv-rows">
        {renewals.length === 0 && <p className="inv-empty">None recorded yet.</p>}
        {renewals.map((r) => (
          <div key={r.dueOn} className="inv-row is-static">
            <span className="inv-row-main">
              <span className="inv-row-title">
                {formatIsoDay(r.dueOn)}
                <span className={`badge ${r.status === "paid" ? "badge-good" : r.status === "skipped" ? "badge-neutral" : r.dueOn < today ? "badge-crit" : "badge-warn"}`}>
                  {r.status === "paid" ? "Paid" : r.status === "skipped" ? "Skipped" : r.dueOn < today ? "Missed" : "Due"}
                </span>
              </span>
              <span className="inv-row-sub">
                {r.status === "paid"
                  ? `${formatMoney(r.amountMinor ?? sub.amountMinor)}${r.paidOn ? ` on ${formatIsoDay(r.paidOn)}` : ""}${r.transactionId ? "" : " · no payment linked"}`
                  : ""}
              </span>
            </span>
            {r.status === "paid" || r.status === "skipped" ? (
              <button
                className="btn btn-sm btn-ghost"
                disabled={busy}
                onClick={() => act(() => api.delete<Subscription>(`/subscriptions/${sub.id}/renewals/${r.dueOn}`))}
              >
                Undo
              </button>
            ) : (
              <>
                <button className="btn btn-sm" disabled={busy} onClick={() => setPaying(r.dueOn)}>
                  Paid
                </button>
                <button
                  className="btn btn-sm btn-ghost"
                  disabled={busy}
                  onClick={() => act(() => api.post<Subscription>(`/subscriptions/${sub.id}/renewals/${r.dueOn}/skip`, {}))}
                >
                  Skip
                </button>
              </>
            )}
          </div>
        ))}
      </div>

      {paying && (
        <PaidPicker
          sub={sub}
          dueOn={paying}
          busy={busy}
          onPick={(transactionId) => {
            setPaying(null);
            act(() => api.post<Subscription>(`/subscriptions/${sub.id}/renewals/${paying}/paid`, { transactionId }));
          }}
          onCancel={() => setPaying(null)}
        />
      )}
    </Modal>
  );
}

/** Which payment renewed it - or none, for cash or a payment SpendLog never saw. */
function PaidPicker({
  sub,
  dueOn,
  busy,
  onPick,
  onCancel,
}: {
  sub: Subscription;
  dueOn: string;
  busy: boolean;
  onPick: (transactionId: string | null) => void;
  onCancel: () => void;
}) {
  const { data } = useLoad<Transaction[]>(`/subscriptions/${sub.id}/candidates?on=${dueOn}`);
  return (
    <div className="card card-tight inv-paid-picker">
      <div className="card-head">
        <h3>Which payment renewed it on {formatIsoDay(dueOn)}?</h3>
        <span className="spacer" />
        <button className="btn btn-sm btn-ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {!data ? (
        <div className="inv-loading">Looking…</div>
      ) : (
        <div className="inv-rows">
          {data.slice(0, 8).map((t) => (
            <button key={t.id} className="inv-row" disabled={busy} onClick={() => onPick(t.id)}>
              <span className="inv-row-main">
                <span className="inv-row-title">{t.merchant ?? "Payment"}</span>
                <span className="inv-row-sub">{formatShortDate(t.occurredAt)}</span>
              </span>
              <span className="num inv-row-value">{formatMoney(t.amountMinor)}</span>
            </button>
          ))}
          <button className="inv-row" disabled={busy} onClick={() => onPick(null)}>
            <span className="inv-row-main">
              <span className="inv-row-title">Paid another way</span>
              <span className="inv-row-sub">Cash, or a payment SpendLog never saw</span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
}

/** Add one, start one from a suggestion, or change one. */
function EditModal({
  start,
  refs,
  onClose,
  onSaved,
}: {
  start: Subscription | Suggestion | "new";
  refs: Refs;
  onClose: () => void;
  onSaved: () => void;
}) {
  const existing = start !== "new" && "id" in start ? start : null;
  const suggestion = start !== "new" && "key" in start ? start : null;
  const [name, setName] = useState(existing?.name ?? suggestion?.merchant ?? "");
  const [amount, setAmount] = useState(rupeesText(existing?.amountMinor ?? suggestion?.amountMinor ?? null));
  const [every, setEvery] = useState(String(existing?.every ?? suggestion?.every ?? 1));
  const [unit, setUnit] = useState<Unit>(existing?.unit ?? suggestion?.unit ?? "month");
  const [next, setNext] = useState(existing?.nextRenewalOn ?? suggestion?.nextOn ?? istToday());
  const [trial, setTrial] = useState(existing?.trialEndsOn ?? "");
  const [payMethod, setPayMethod] = useState(existing?.payMethod ?? "");
  const [accountId, setAccountId] = useState(existing?.accountId ?? suggestion?.accountId ?? "");
  const [categoryId, setCategoryId] = useState(existing?.categoryId ?? suggestion?.categoryId ?? "");
  const [remind, setRemind] = useState(String(existing?.remindDaysBefore ?? 1));
  const [notes, setNotes] = useState(existing?.notes ?? "");
  const [shares, setShares] = useState<{ contactId: string; amount: string }[]>(
    existing?.sharedWith.map((s) => ({ contactId: s.contactId, amount: rupeesText(s.amountMinor) })) ?? []
  );
  const { busy, error, run } = useAction();

  async function save() {
    const body = {
      name: name.trim(),
      amountMinor: toMinor(amount) ?? 0,
      every: Number.parseInt(every, 10) || 1,
      unit,
      nextRenewalOn: next,
      trialEndsOn: trial || null,
      payMethod: payMethod || null,
      accountId: accountId || null,
      categoryId: categoryId || null,
      remindDaysBefore: Number.parseInt(remind, 10) || 0,
      notes: notes.trim() || null,
      sharedWith: shares.filter((s) => s.contactId && toMinor(s.amount)).map((s) => ({ contactId: s.contactId, amountMinor: toMinor(s.amount)! })),
      ...(suggestion ? { merchantKeys: [suggestion.key], startedOn: suggestion.firstOn } : {}),
    };
    const done = await run(() => (existing ? api.patch(`/subscriptions/${existing.id}`, body) : api.post("/subscriptions", body)));
    if (done !== null) onSaved();
  }

  return (
    <Modal
      title={existing ? `Edit ${existing.name}` : suggestion ? `Track ${suggestion.merchant}` : "Add a subscription"}
      icon="ic-repeat"
      wide
      onClose={onClose}
      error={error}
      sub={suggestion ? `Its ${suggestion.count} charges so far are taken in as its history.` : undefined}
      actions={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy || !name.trim()} onClick={save}>
            Save
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label className="field">
          <span>Name</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Netflix" />
        </label>
        <label className="field">
          <span>Amount (₹)</span>
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
        </label>
        <div className="field">
          <span>Every</span>
          <div className="inv-every">
            <input value={every} onChange={(e) => setEvery(e.target.value)} inputMode="numeric" />
            <select value={unit} onChange={(e) => setUnit(e.target.value as Unit)}>
              <option value="day">day(s)</option>
              <option value="week">week(s)</option>
              <option value="month">month(s)</option>
              <option value="year">year(s)</option>
            </select>
          </div>
        </div>
        <label className="field">
          <span>Next renewal</span>
          <input type="date" value={next} onChange={(e) => setNext(e.target.value)} />
        </label>
        <label className="field">
          <span>Trial ends (optional)</span>
          <input type="date" value={trial} onChange={(e) => setTrial(e.target.value)} />
        </label>
        <label className="field">
          <span>Remind me (days before)</span>
          <input value={remind} onChange={(e) => setRemind(e.target.value)} inputMode="numeric" />
        </label>
        <label className="field">
          <span>Paid from</span>
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">—</option>
            {refs.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.nickname || a.bankName}
                {a.last4 ? ` ·${a.last4}` : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Paid by</span>
          <select value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
            <option value="">—</option>
            <option value="card">Card</option>
            <option value="upi">UPI</option>
            <option value="bank">Bank</option>
            <option value="wallet">Wallet</option>
            <option value="cash">Cash</option>
          </select>
        </label>
        <label className="field">
          <span>Category</span>
          <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">—</option>
            {refs.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Notes</span>
          <input value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <div className="field field-wide">
          <span>Shared with</span>
          {shares.map((share, index) => (
            <div key={index} className="inv-every">
              <select
                value={share.contactId}
                onChange={(e) => setShares(shares.map((s, i) => (i === index ? { ...s, contactId: e.target.value } : s)))}
              >
                <option value="">Who?</option>
                {refs.contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                value={share.amount}
                placeholder="Their part (₹)"
                inputMode="decimal"
                onChange={(e) => setShares(shares.map((s, i) => (i === index ? { ...s, amount: e.target.value } : s)))}
              />
              <button className="btn btn-sm btn-ghost" onClick={() => setShares(shares.filter((_, i) => i !== index))} aria-label="Take off">
                <Icon name="ic-x" />
              </button>
            </div>
          ))}
          <button className="btn-link" onClick={() => setShares([...shares, { contactId: "", amount: "" }])}>
            <Icon name="ic-plus" /> Someone shares it
          </button>
        </div>
      </div>
    </Modal>
  );
}
