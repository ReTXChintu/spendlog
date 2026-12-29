import { useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../../lib/api";
import { formatMoney, formatMoneyShort, formatShortDate } from "../../lib/format";
import { CategoryBudget, MonthPace, MonthlyBudgetStatus, SubscriptionTotals, TopPayment } from "../../types";
import { Icon } from "../Icon";
import "../../styles/budget.css";

/**
 * The month against its budget, on Home: the "Safe to spend today" hero.
 *
 * A solid card in the look's hero colour. It answers three questions in the
 * order they come: how much can go out today, how much is left, and can I
 * keep going like this. On a day there is something safe to spend, that is
 * the headline - it is the number to keep to at the till. Otherwise it is
 * what is free, or how far over the month is.
 *
 * Under the figure, the pace bar - spent in ink, the fixed costs still to
 * go out hatched as promised, the rest free, and a tick for where spending
 * would be today if the month went to plan - and a plain sentence about the
 * pace. The category limits, the biggest payments, the savings bucket and
 * what renews are in the card beside it (BudgetDetailsCard).
 */
export function MonthlyBudgetCard({
  budget,
  onEdit,
  onSaved,
}: {
  budget: MonthlyBudgetStatus;
  /** Opens the editor, starting from this total when there is none yet. */
  onEdit: (startFromMinor?: number | null) => void;
  onSaved: () => void;
}) {
  if (!budget.configured || budget.budgetMinor === null) {
    return <SetUp budget={budget} onEdit={onEdit} onSaved={onSaved} />;
  }

  const { pace, month } = budget;
  const total = budget.budgetMinor;
  const left = budget.leftMinor ?? total - budget.spentMinor;
  const over = budget.isOver || left < 0;
  const promised = pace && month.isCurrent ? Math.max(0, Math.min(pace.fixedStillDueMinor, Math.max(0, left))) : 0;
  // Free: what is left once the fixed costs still to go out are held back.
  const free = Math.max(0, left - promised);
  const spentShare = Math.min(100, (budget.spentMinor / Math.max(1, total)) * 100);
  const promisedShare = Math.min(100 - spentShare, (promised / Math.max(1, total)) * 100);
  const expectedShare = pace ? Math.min(100, (pace.expectedSpentMinor / Math.max(1, total)) * 100) : null;
  const eyebrow = [
    month.label,
    month.isCurrent && month.dayOfMonth !== null ? `day ${month.dayOfMonth} of ${month.daysInMonth}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const daily = month.isCurrent && pace !== null && pace.safeDailyMinor > 0 && !over;
  const headline = over ? "Over budget" : daily ? "Safe to spend today" : "Free to spend";
  const figure = over ? Math.abs(left) : daily && pace ? pace.safeDailyMinor : free;
  const sub = [
    daily ? `${formatMoneyShort(free)} free to spend` : null,
    month.isCurrent ? `${month.daysLeft} ${month.daysLeft === 1 ? "day" : "days"} left` : null,
    !month.isCurrent ? `${formatMoneyShort(budget.spentMinor)} spent` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <section className="hero-card on-hero" aria-labelledby="mbudget-title">
      <div className="hero-head">
        <span className="hero-eyebrow num">{eyebrow || "Monthly budget"}</span>
        <button type="button" className="hero-edit" onClick={() => onEdit()}>
          <Icon name="ic-pencil" /> Edit budget
        </button>
      </div>

      <div className="hero-main">
        <h2 className="hero-title" id="mbudget-title">
          {headline}
        </h2>
        {/* Not .num: a big figure in the display face keeps its own digits. */}
        <div className="hero-figure">{formatMoneyShort(figure)}</div>
        {sub && <p className="hero-sub num">{sub}</p>}
      </div>

      <dl className="hero-stats">
        <div>
          <dt>Budget</dt>
          <dd className="num">{formatMoneyShort(total)}</dd>
        </div>
        <div>
          <dt>{over ? "Over by" : "Left"}</dt>
          <dd className="num">{formatMoneyShort(Math.abs(left))}</dd>
        </div>
        <div>
          <dt>Spent</dt>
          <dd className="num">{formatMoneyShort(budget.spentMinor)}</dd>
        </div>
        {pace && month.isCurrent && (
          <div>
            <dt>Average so far</dt>
            <dd className="num">
              {formatMoneyShort(pace.dailyAverageMinor)}
              <small>/day</small>
            </dd>
          </div>
        )}
      </dl>

      <div className="pace hero-pace">
        <div
          className="pace-track"
          role="img"
          aria-label={`Spent ${formatMoney(budget.spentMinor)}${
            promised > 0 ? `, ${formatMoney(promised)} promised to fixed costs` : ""
          }, ${formatMoney(Math.max(0, free))} free, of a ${formatMoney(total)} budget${
            expectedShare !== null && month.isCurrent && pace
              ? `. On plan, about ${formatMoney(pace.expectedSpentMinor)} would be spent by today`
              : ""
          }`}
        >
          <span className={`seg-spent${spentShare >= 100 ? " is-full" : ""}`} style={{ width: `${spentShare}%` }} />
          {promisedShare > 0 && <span className="seg-promised" style={{ width: `${promisedShare}%` }} />}
          {/* Where spending would be today if the month were going to plan. */}
          {expectedShare !== null && month.isCurrent && pace && (
            <span className="pace-tick" style={{ left: `${expectedShare}%` }}>
              <span
                className={`pace-tick-label num${expectedShare < 16 ? " is-start" : expectedShare > 84 ? " is-end" : ""}`}
              >
                Today · {formatMoneyShort(pace.expectedSpentMinor)}
              </span>
            </span>
          )}
        </div>
        <div className="pace-legend">
          <span>
            <span className="swatch swatch-spent" /> Spent <b>{formatMoneyShort(budget.spentMinor)}</b>
          </span>
          {promised > 0 && (
            <span>
              <span className="swatch swatch-promised" /> Promised <b>{formatMoneyShort(promised)}</b>
              <span className="tx3">fixed costs still to go out</span>
            </span>
          )}
          <span>
            <span className="swatch swatch-free" /> Free <b>{formatMoneyShort(free)}</b>
          </span>
          {expectedShare !== null && month.isCurrent && (
            <span>
              <span className="swatch swatch-tick" /> Where you should be today
            </span>
          )}
        </div>
      </div>

      {pace && month.isCurrent && <PaceLine pace={pace} isOver={over} left={left} />}
    </section>
  );
}

/**
 * The pace, said as advice, on the hero's quiet strip. Calm when it's fine,
 * specific when it isn't: the figure a day can cost from here, and the day
 * the money runs out if nothing changes. A warning mark when the pace is
 * high or the budget is gone.
 */
function PaceLine({ pace, isOver, left }: { pace: MonthPace; isOver: boolean; left: number }) {
  const days = pace.daysLeft;
  const perDay = formatMoneyShort(pace.safeDailyMinor);
  const fixed =
    pace.fixedStillDueMinor > 0
      ? ` That already allows for ${formatMoneyShort(pace.fixedStillDueMinor)} of fixed costs still to go out.`
      : "";

  if (isOver || pace.status === "over") {
    return (
      <div className="hero-paceline" role="status">
        <Icon name="ic-alert-triangle" />
        <span className="hero-paceline-text">
          Over budget by {formatMoneyShort(Math.abs(left))}. Anything more this month comes out of savings — hold off
          on whatever can wait.
        </span>
      </div>
    );
  }

  if (pace.status === "high") {
    return (
      <div className="hero-paceline" role="status">
        <Icon name="ic-alert-triangle" />
        <span className="hero-paceline-text">
          Pace is high — slow down. Keep to {perDay}/day
          {pace.runOutOn
            ? ` or you’ll run out by ${formatShortDate(pace.runOutOn)}`
            : " to make it to the end of the month"}
          .{fixed}
        </span>
        <Link to="/ask" className="hero-paceline-link">
          Ask AI how
        </Link>
      </div>
    );
  }

  return (
    <div className="hero-paceline" role="status">
      <span className="hero-paceline-text">
        On track. {perDay}/day is safe for the next {days} {days === 1 ? "day" : "days"}.{fixed}
        {pace.runOutOn ? ` At your average so far it runs out on ${formatShortDate(pace.runOutOn)}, so go easy.` : ""}
      </span>
    </div>
  );
}

/**
 * What sits beside the hero, in an ordinary card: the category limits as
 * bars with the same today tick, the over ones flagged, with "everything
 * else" as the pool they leave; the month's biggest payments, each opening
 * in the editor; the savings bucket - every month's leftover, added up -
 * and what this month would add to it if it ended today; and what renews.
 */
export function BudgetDetailsCard({
  budget,
  subscriptions,
  onEdit,
  onOpenPayment,
}: {
  budget: MonthlyBudgetStatus;
  /** What renews; absent from an older server. */
  subscriptions?: SubscriptionTotals | null;
  onEdit: () => void;
  /** Opens one of the biggest payments, to check or correct it. */
  onOpenPayment?: (transactionId: string) => void;
}) {
  if (!budget.configured || budget.budgetMinor === null) return null;

  const { month } = budget;
  const limitsTotal = budget.categories.reduce((sum, category) => sum + category.limitMinor, 0);
  const payments = budget.topPayments ?? [];
  const hasSubs = Boolean(subscriptions && subscriptions.activeCount > 0);
  const renewals = subscriptions?.dueThisMonthCount ?? 0;
  const alerts = subscriptions?.alertCount ?? 0;

  return (
    <section className="card budget-details" aria-label="This month's budget in detail">
      <div className="budget-details-col hero-limits">
        <div className="hero-limits-head">
          <h3>Category limits</h3>
          <span className="spacer" />
          <button className="btn-link" onClick={onEdit}>
            Edit budget
          </button>
        </div>
        {budget.categories.length > 0 && (
          <p className="hero-limits-meta num">
            Limits add to {formatMoneyShort(limitsTotal)}
            {budget.unassigned ? ` · ${formatMoneyShort(budget.unassigned.amountMinor)} for everything else` : ""}
          </p>
        )}

        {budget.categories.length === 0 ? (
          <div className="empty-inline hero-limits-empty">
            <span>
              No category has a limit of its own. Give dining, groceries or transport a share of the budget and each
              gets its own bar here.
            </span>
            <button className="btn btn-sm" onClick={onEdit}>
              <Icon name="ic-plus" /> Add category limits
            </button>
          </div>
        ) : (
          <ul className="hero-limit-list">
            {budget.categories.map((category) => (
              <CategoryBar key={category.categoryId} category={category} showTick={month.isCurrent} />
            ))}
            {budget.unassigned && (
              <CategoryBar
                unplanned
                showTick={month.isCurrent}
                category={{
                  categoryId: "unassigned",
                  name: "Everything else",
                  icon: null,
                  color: null,
                  limitMinor: budget.unassigned.amountMinor,
                  spentMinor: budget.unassigned.spentMinor,
                  leftMinor: budget.unassigned.leftMinor,
                  isOver: budget.unassigned.isOver,
                  pace: budget.unassigned.pace,
                }}
                note={budget.unassigned.categories
                  .slice(0, 3)
                  .map((category) => category.name)
                  .join(", ")}
              />
            )}
          </ul>
        )}
      </div>

      {payments.length > 0 && (
        <div className="budget-details-col">
          <h3 className="budget-details-title">
            {budget.isOver ? "Biggest payments · why it went over" : "Biggest payments this month"}
          </h3>
          <ul className="top-payments">
            {payments.map((payment) => (
              <li key={payment.id}>
                <TopPaymentRow payment={payment} onOpen={onOpenPayment} />
              </li>
            ))}
          </ul>
        </div>
      )}

      {(budget.bucket.configured || hasSubs) && (
        <div className="budget-details-col budget-details-rows">
          {budget.bucket.configured && (
            <Link className="budget-row" to="/insights#ai">
              <span className="icon-tile tile-good sm" aria-hidden="true">
                <Icon name="ic-piggy-bank" />
              </span>
              <span className="budget-row-main">
                <span className="budget-row-title">Savings bucket</span>
                {month.isCurrent ? (
                  <span
                    className={`budget-row-sub num ${
                      budget.bucket.balanceIfMonthEndedNowMinor < budget.bucket.balanceMinor ? "is-crit" : "is-good"
                    }`}
                  >
                    {signed(budget.bucket.balanceIfMonthEndedNowMinor - budget.bucket.balanceMinor)} if the month ended
                    now
                  </span>
                ) : (
                  <span className="budget-row-sub">Every month's leftover, added up</span>
                )}
              </span>
              <b className="budget-row-figure num">{formatMoneyShort(budget.bucket.balanceMinor)}</b>
              <Icon name="ic-chevron-right" />
            </Link>
          )}
          {hasSubs && subscriptions && (
            <Link className="budget-row" to="/subscriptions">
              <span className="icon-tile tile-neutral sm" aria-hidden="true">
                <Icon name="ic-repeat" />
              </span>
              <span className="budget-row-main">
                <span className="budget-row-title">Subscriptions</span>
                <span className={`budget-row-sub num${alerts > 0 ? " is-warn" : ""}`}>
                  {renewals === 0
                    ? "Nothing renews this month"
                    : `${renewals} ${renewals === 1 ? "renewal" : "renewals"} this month${
                        subscriptions.upcomingThisMonthMinor > 0
                          ? ` · ${formatMoneyShort(subscriptions.upcomingThisMonthMinor)} still to come`
                          : ""
                      }${alerts > 0 ? ` · ${alerts} need${alerts === 1 ? "s" : ""} a look` : ""}`}
                </span>
              </span>
              <b className="budget-row-figure num">{formatMoneyShort(subscriptions.monthlyMinor)}/mo</b>
              <Icon name="ic-chevron-right" />
            </Link>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * One of the month's biggest payments: what, its category and day, and
 * what it counts - with what actually left the account beside it when a
 * split or refund made that different.
 */
function TopPaymentRow({ payment, onOpen }: { payment: TopPayment; onOpen?: (transactionId: string) => void }) {
  const sub = [
    payment.categoryName ?? "Uncategorized",
    payment.occurredAt ? formatShortDate(payment.occurredAt) : null,
    payment.amountMinor !== payment.countedAmountMinor ? `your part of ${formatMoneyShort(payment.amountMinor)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const body = (
    <>
      <span className="budget-row-main">
        <span className="budget-row-title">{payment.merchant?.trim() || "Payment"}</span>
        <span className="budget-row-sub num">{sub}</span>
      </span>
      <b className="budget-row-figure num">{formatMoneyShort(payment.countedAmountMinor)}</b>
      {onOpen && <Icon name="ic-chevron-right" />}
    </>
  );
  return onOpen ? (
    <button type="button" className="budget-row" onClick={() => onOpen(payment.id)}>
      {body}
    </button>
  ) : (
    <div className="budget-row">{body}</div>
  );
}

function CategoryBar({
  category,
  unplanned = false,
  showTick,
  note,
}: {
  category: CategoryBudget;
  unplanned?: boolean;
  showTick: boolean;
  note?: string;
}) {
  const share = Math.min(100, Math.round((category.spentMinor / Math.max(1, category.limitMinor)) * 100));
  const exactShare = Math.round((category.spentMinor / Math.max(1, category.limitMinor)) * 100);
  const state = category.isOver ? "over" : category.pace?.status === "high" ? "high" : "ok";
  const tick =
    showTick && category.pace
      ? Math.min(100, (category.pace.expectedSpentMinor / Math.max(1, category.limitMinor)) * 100)
      : null;
  const days = category.pace?.daysLeft;

  return (
    <li className={`hero-limit is-${state}${unplanned ? " is-unplanned" : ""}`}>
      <div className="hero-limit-top">
        <span className="hero-limit-name">{category.name}</span>
        <span className="hero-limit-figure num">
          <b>{formatMoneyShort(category.spentMinor)}</b> of {formatMoneyShort(category.limitMinor)}
        </span>
      </div>
      <div className="limit-bar" role="img" aria-label={`${exactShare}% of the ${category.name} limit used`}>
        <span className={`fill${state !== "ok" ? " is-over" : ""}`} style={{ width: `${share}%` }} />
        {tick !== null && <span className="pace-tick" style={{ left: `${tick}%` }} />}
      </div>
      <div className={`limit-status num${state !== "ok" ? " is-over" : ""}`}>
        {exactShare}% used ·{" "}
        {category.isOver
          ? `${formatMoneyShort(-category.leftMinor)} over`
          : state === "high" && days
            ? `${formatMoneyShort(category.leftMinor)} left for ${days} ${days === 1 ? "day" : "days"}`
            : `${formatMoneyShort(category.leftMinor)} left`}
        {category.pace && !category.isOver && category.pace.status === "high"
          ? ` · keep to ${formatMoneyShort(category.pace.safeDailyMinor)}/day`
          : ""}
        {note ? ` · ${note}` : ""}
      </div>
    </li>
  );
}

/**
 * No budget yet: a total to start from, saved straight away, or taken
 * into the editor to split by category first.
 */
function SetUp({
  budget,
  onEdit,
  onSaved,
}: {
  budget: MonthlyBudgetStatus;
  onEdit: (startFromMinor?: number | null) => void;
  onSaved: () => void;
}) {
  const [amount, setAmount] = useState(
    budget.suggestedMonthlyMinor ? String(Math.round(budget.suggestedMonthlyMinor / 100)) : ""
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rupees = Number.parseFloat(amount.replace(/,/g, ""));
  const amountMinor = Number.isFinite(rupees) && rupees > 0 ? Math.round(rupees * 100) : null;

  async function save() {
    if (!amountMinor) return;
    setSaving(true);
    setError(null);
    try {
      await api.put("/budget/monthly", { amountMinor, categoryLimits: [] });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save that.");
      setSaving(false);
    }
  }

  return (
    <section className="card card-hero hero-setup-card" aria-labelledby="mbudget-title">
      <div className="t-label">{budget.month.label}</div>
      <h2 className="hero-setup-title" id="mbudget-title">
        Set a monthly budget
      </h2>
      <p className="hero-explain">
        One amount for {budget.month.label}, with everything held against it — rent, EMIs, SIPs and the day to day.
        SpendLog keeps an eye on the pace, says when to slow down, and puts whatever is left into savings at the end of
        the month. <b className="num">{formatMoneyShort(budget.spentMinor)}</b> has gone out so far.
      </p>
      <form
        className="hero-setup"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <label className="field">
          <span>For the whole month</span>
          <div className="amount-input">
            <span className="prefix">₹</span>
            <input
              className="filter-input"
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              placeholder="20000"
            />
          </div>
        </label>
        <button className="btn btn-primary btn-lg" type="submit" disabled={!amountMinor || saving}>
          {saving ? "Saving…" : "Set budget"}
        </button>
        <button className="btn btn-ghost btn-lg" type="button" onClick={() => onEdit(amountMinor)}>
          Split it by category…
        </button>
      </form>
      {budget.suggestedMonthlyMinor && (
        <p className="field-hint">Filled in from your old daily budget over this month's days.</p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/** "+₹1,200" or "−₹300". */
function signed(minor: number): string {
  return `${minor < 0 ? "−" : "+"}${formatMoneyShort(Math.abs(minor))}`;
}
