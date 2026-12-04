import { ReactNode, useEffect, useState } from "react";
import { api } from "../../lib/api";
import { formatMoney, formatMoneyShort } from "../../lib/format";
import { PersonShare, Transaction, TransactionType } from "../../types";
import { Kind } from "./kinds";

/**
 * The marks that sit on top of a transaction's kind, as the app's editor
 * has them: which month's budget it counts against, the subscription it
 * renewed, what it was invested in, and - on money paid back - which
 * shared fixed cost it was for and what of it settled something kept in
 * Splitwise. One hook, so the editor only asks it for its part of the save.
 */

type Invest = "fund" | "gold" | "deposit" | "goal" | "ipo" | "other";
const INVEST_KINDS: [Invest, string][] = [
  ["fund", "Mutual fund"],
  ["gold", "Gold"],
  ["deposit", "Deposit"],
  ["goal", "Goals"],
  ["ipo", "IPO"],
  ["other", "Other"],
];

interface MonthRef {
  month: string;
  from: string;
  to: string;
  label: string;
}
interface Holding {
  id: string;
  name: string;
  sub: string;
}
interface SubscriptionRef {
  id: string;
  name: string;
  amountMinor: number;
  nextRenewalOn: string;
  status: string;
}
interface SharedCommitment {
  id: string;
  name: string;
  periodKey: string;
  shareStatus: { contactId: string; name: string; amountMinor: number; paidMinor: number }[];
}
interface TagRow {
  name: string;
  amount: string;
}

const rupees = (minor: number | null | undefined) => (minor ? (minor / 100).toFixed(minor % 100 === 0 ? 0 : 2) : "");
const toMinor = (text: string) => {
  const value = Number.parseFloat(text.replace(/[,₹\s]/g, ""));
  return Number.isFinite(value) && value > 0 ? Math.round(value * 100) : 0;
};
const sumOf = (parts: Record<string, string>) => Object.values(parts).reduce((sum, text) => sum + toMinor(text), 0);
const typed = (parts: Record<string, string>) =>
  Object.entries(parts)
    .filter(([, text]) => toMinor(text) > 0)
    .map(([id, text]) => [id, toMinor(text)] as const);

export interface ExtrasArgs {
  transaction: Transaction | null;
  type: TransactionType;
  kind: Kind;
  totalMinor: number;
  /** The day it happened, YYYY-MM-DD. */
  day: string;
  /** People on money paid back, as the settle panel has them. */
  settlePeople: PersonShare[];
  /** A pick names the payment: always, over a name typed before it. */
  rename: (merchant: string | null, categoryName: string | null) => void;
  chooseKind: (kind: Kind) => void;
}

export function useExtras(args: ExtrasArgs) {
  const { transaction: t, type, kind, totalMinor, day } = args;
  const isDebit = type === "DEBIT";

  /* ---- Counts next month ---- */
  const [around, setAround] = useState<{ month: MonthRef; next: MonthRef } | null>(null);
  const [countInMonth, setCountInMonth] = useState<string | null>(t?.countInMonth ?? null);
  useEffect(() => {
    if (!day) return;
    api
      .get<{ month: MonthRef; next: MonthRef }>(`/budget/months-around?on=${day}`)
      .then(setAround)
      .catch(() => setAround(null));
  }, [day]);

  /* ---- Subscription ---- */
  const [subscriptions, setSubscriptions] = useState<SubscriptionRef[]>([]);
  const [subscriptionOn, setSubscriptionOn] = useState(Boolean(t?.subscriptionId));
  const [subscriptionId, setSubscriptionId] = useState(t?.subscriptionId ?? "");
  const subscriptionAllowed = isDebit && kind !== "transfer" && kind !== "cardBill" && kind !== "settle";

  /* ---- Investment ---- */
  const startKind: Invest | null =
    t && t.type === "DEBIT"
      ? (t.depositParts?.length ?? 0) > 0
        ? "deposit"
        : (t.metalBuys?.length ?? 0) > 0
          ? "gold"
          : (t.investmentTags?.length ?? 0) > 0
            ? t.investmentTags![0].kind === "IPO"
              ? "ipo"
              : "other"
            : (t.goalParts?.length ?? 0) > 0
              ? "goal"
              : null
      : null;
  const [investing, setInvesting] = useState(startKind !== null);
  const [invest, setInvest] = useState<Invest | null>(startKind);
  const [touched, setTouched] = useState(false);
  const [deposits, setDeposits] = useState<Holding[]>([]);
  const [goals, setGoals] = useState<Holding[]>([]);
  const [metals, setMetals] = useState<Holding[]>([]);
  const [funds, setFunds] = useState<Holding[]>([]);
  const [ipoNames, setIpoNames] = useState<string[]>([]);
  const [depositParts, setDepositParts] = useState<Record<string, string>>(
    Object.fromEntries((t?.depositParts ?? []).map((p) => [p.depositId, rupees(p.amountMinor)]))
  );
  const [goalParts, setGoalParts] = useState<Record<string, string>>(
    Object.fromEntries((t?.goalParts ?? []).map((p) => [p.goalId, rupees(p.amountMinor)]))
  );
  const [metalParts, setMetalParts] = useState<Record<string, string>>(
    Object.fromEntries((t?.metalBuys ?? []).map((b) => [b.holdingId, rupees(b.amountMinor ?? t!.amountMinor)]))
  );
  const [metalGrams, setMetalGrams] = useState<Record<string, string>>(
    Object.fromEntries((t?.metalBuys ?? []).filter((b) => b.gramsTyped).map((b) => [b.holdingId, String(b.grams)]))
  );
  const [fundParts, setFundParts] = useState<Record<string, string>>({});
  const [tags, setTags] = useState<TagRow[]>((t?.investmentTags ?? []).map((tag) => ({ name: tag.name, amount: rupees(tag.amountMinor) })));
  const [forGoals, setForGoals] = useState(Boolean(t && t.type === "CREDIT" && (t.goalParts?.length ?? 0) > 0));
  const investAllowed = isDebit && kind !== "cardBill" && kind !== "loan" && kind !== "settle";

  /* ---- Money paid back: what for, and Splitwise ---- */
  const [shared, setShared] = useState<SharedCommitment[]>([]);
  const [towards, setTowards] = useState<Record<string, string>>(
    Object.fromEntries((t?.towards ?? []).map((e) => [`${e.commitmentId}:${e.contactId}`, rupees(e.amountMinor)]))
  );
  const [towardsPeriods] = useState<Record<string, string>>(
    Object.fromEntries((t?.towards ?? []).map((e) => [`${e.commitmentId}:${e.contactId}`, e.periodKey]))
  );
  const [elsewhere, setElsewhere] = useState<Record<string, string>>(
    Object.fromEntries((t?.people ?? []).filter((p) => (p.elsewhereMinor ?? 0) > 0).map((p) => [p.contactId, rupees(p.elsewhereMinor)]))
  );
  const [showElsewhere, setShowElsewhere] = useState<Record<string, boolean>>(
    Object.fromEntries((t?.people ?? []).filter((p) => (p.elsewhereMinor ?? 0) > 0).map((p) => [p.contactId, true]))
  );

  // What every mark picks from. Failures leave a mark with nothing to pick.
  useEffect(() => {
    const quiet = <T,>(path: string, then: (body: T) => void) => api.get<T>(path).then(then).catch(() => undefined);
    quiet<{ items: SubscriptionRef[] }>("/subscriptions", (body) =>
      setSubscriptions(body.items.filter((s) => s.status !== "cancelled" || s.id === t?.subscriptionId))
    );
    quiet<{ deposits: { id: string; name: string; kind: string; institution: string | null; isActive: boolean }[] }>("/deposits", (body) =>
      setDeposits(
        body.deposits
          .filter((d) => d.isActive || depositParts[d.id])
          .map((d) => ({ id: d.id, name: d.name, sub: [d.kind, d.institution].filter(Boolean).join(" · ") }))
      )
    );
    quiet<{ goals: { id: string; name: string; isActive: boolean; savedMinor: number; targetMinor: number }[] }>("/savings-goals", (body) =>
      setGoals(
        body.goals
          .filter((g) => g.isActive || goalParts[g.id])
          .map((g) => ({ id: g.id, name: g.name, sub: `${formatMoneyShort(g.savedMinor)} of ${formatMoneyShort(g.targetMinor)}` }))
      )
    );
    quiet<{ id: string; name: string; purity: string; isActive: boolean }[]>("/metals/holdings", (rows) =>
      setMetals(rows.filter((h) => h.isActive || metalParts[h.id]).map((h) => ({ id: h.id, name: h.name, sub: h.purity === "SILVER" ? "Silver" : `${h.purity} gold` })))
    );
    quiet<{ holdings: { id: string; schemeName: string; categoryLabel: string }[] }>("/funds/portfolio", (body) =>
      setFunds(body.holdings.map((h) => ({ id: h.id, name: h.schemeName, sub: h.categoryLabel })))
    );
    quiet<SharedCommitment[]>("/budget/commitments", (rows) => setShared(rows.filter((c) => (c.shareStatus ?? []).length > 0)));
    // The funds a saved payment bought are kept on the funds' side.
    if (t && t.type === "DEBIT") {
      quiet<{ holdingId: string; amountMinor: number }[]>(`/funds/links?transactionId=${t.id}`, (rows) => {
        if (rows.length === 0) return;
        setFundParts(Object.fromEntries(rows.map((r) => [r.holdingId, rupees(r.amountMinor)])));
        setInvesting((on) => {
          if (!on) setInvest("fund");
          return true;
        });
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (invest !== "ipo" || ipoNames.length > 0) return;
    api
      .get<{ available: boolean; open?: { name: string }[]; closed?: { name: string }[]; upcoming?: { name: string }[] }>("/ipos")
      .then((body) => body.available && setIpoNames([...(body.open ?? []), ...(body.closed ?? []), ...(body.upcoming ?? [])].map((i) => i.name)))
      .catch(() => undefined);
  }, [invest, ipoNames.length]);

  // Goals need the transfer; any other kind lets go of them.
  useEffect(() => {
    if (invest === "goal" && kind !== "transfer") {
      setInvest(null);
      setTouched(true);
    }
  }, [kind, invest]);

  /** The name and category an investment writes for itself. */
  function namesFor(next: Invest | null, parts = { depositParts, metalParts, fundParts, goalParts, tags }): [string | null, string | null] {
    const one = (list: Holding[], chosen: Record<string, string>, several: string) => {
      const names = list.filter((h) => toMinor(chosen[h.id] ?? "") > 0).map((h) => h.name);
      return names.length === 1 ? names[0] : several;
    };
    switch (next) {
      case "fund":
        return [one(funds, parts.fundParts, "Mutual funds"), "Investments"];
      case "gold":
        return [one(metals, parts.metalParts, "Gold"), "Investments"];
      case "deposit":
        return [one(deposits, parts.depositParts, "RD/FD"), "Investments"];
      case "goal": {
        const named = one(goals, parts.goalParts, "");
        return [named ? `Savings for ${named}` : "Savings for goals", "Transfers"];
      }
      case "ipo": {
        const names = parts.tags.map((row) => row.name.trim()).filter(Boolean);
        if (names.length === 1) return [/ipo$/i.test(names[0]) ? names[0] : `${names[0]} IPO`, "Investments"];
        return [names.length === 0 ? "IPO" : "IPOs", "Investments"];
      }
      case "other": {
        const names = parts.tags.map((row) => row.name.trim()).filter(Boolean);
        return [names.length === 0 ? null : names.join(" + "), "Investments"];
      }
      default:
        return [null, null];
    }
  }

  function pickInvest(next: Invest) {
    if (next === "goal" && kind !== "transfer") args.chooseKind("transfer");
    setInvest(next);
    setTouched(true);
    const whole = rupees(totalMinor);
    const fill = (list: Holding[], parts: Record<string, string>, set: (p: Record<string, string>) => void) => {
      if (list.length === 1 && sumOf(parts) === 0) {
        const nextParts = { [list[0].id]: whole };
        set(nextParts);
        return nextParts;
      }
      return parts;
    };
    const p = { depositParts, metalParts, fundParts, goalParts, tags };
    if (next === "deposit") p.depositParts = fill(deposits, depositParts, setDepositParts);
    if (next === "gold") p.metalParts = fill(metals, metalParts, setMetalParts);
    if (next === "fund") p.fundParts = fill(funds, fundParts, setFundParts);
    if (next === "goal") p.goalParts = fill(goals, goalParts, setGoalParts);
    if ((next === "ipo" || next === "other") && tags.length === 0) {
      p.tags = [{ name: "", amount: whole }];
      setTags(p.tags);
    }
    const [merchant, category] = namesFor(next, p);
    args.rename(merchant, category);
  }

  /* ---- The save ---- */

  function investProblem(): string | null {
    if (!investing || !investAllowed) return null;
    if (!invest) return "Pick what kind of investment it was, or turn Investment off.";
    const check = (parts: Record<string, string>, one: string, many: string) => {
      const sum = sumOf(parts);
      if (sum === 0) return `Type how much went into which ${one}, or turn Investment off.`;
      if (sum > totalMinor) return `That's ${formatMoney(sum)} into ${many}, more than the payment.`;
      return null;
    };
    if (invest === "deposit") return check(depositParts, "RD or FD", "deposits");
    if (invest === "goal") return check(goalParts, "goal", "goals");
    if (invest === "fund") return check(fundParts, "fund", "funds");
    if (invest === "gold") return check(metalParts, "gold or silver", "gold and silver");
    const rows = tags.filter((row) => toMinor(row.amount) > 0);
    if (rows.length === 0) return invest === "ipo" ? "Type how much went into which IPO, or turn Investment off." : "Name the investment and how much went in.";
    if (rows.some((row) => !row.name.trim())) return invest === "ipo" ? "Name the IPO each amount went into." : "Name what each amount went into.";
    const sum = rows.reduce((s, row) => s + toMinor(row.amount), 0);
    if (sum > totalMinor) return `That's ${formatMoney(sum)} into investments, more than the payment.`;
    return null;
  }

  function problem(): string | null {
    if (subscriptionAllowed && subscriptionOn && !subscriptionId) return "Pick which subscription this renewed, or turn Subscription off.";
    for (const person of args.settlePeople) {
      if (showElsewhere[person.contactId] && toMinor(elsewhere[person.contactId] ?? "") > person.amountMinor) {
        return "More of someone's part is put down to Splitwise than their part comes to.";
      }
    }
    return investProblem();
  }

  /** Rent money's period: the month it counts in when sent on to one. */
  function periodFor(key: string, current: string): string {
    if (countInMonth && around) {
      if (around.next.month === countInMonth) return around.next.from;
      if (around.month.month === countInMonth) return around.month.from;
    }
    if (!countInMonth && t?.countInMonth && around) return around.month.from;
    return towardsPeriods[key] ?? current;
  }

  function fields(): Record<string, unknown> {
    const clear = !t || touched;
    const out: Record<string, unknown> = { countInMonth };
    out.subscriptionId = subscriptionAllowed && subscriptionOn ? subscriptionId || null : null;
    const on = (k: Invest) => investAllowed && investing && invest === k;
    const put = (k: Invest, key: string, value: () => unknown[]) => {
      if (on(k)) out[key] = value();
      else if (clear) out[key] = [];
    };
    put("deposit", "depositParts", () => typed(depositParts).map(([depositId, amountMinor]) => ({ depositId, amountMinor })));
    put("gold", "metalBuys", () =>
      typed(metalParts).map(([holdingId, amountMinor]) => ({
        holdingId,
        amountMinor,
        grams: Number.parseFloat(metalGrams[holdingId] ?? "") || null,
      }))
    );
    put("fund", "fundParts", () => typed(fundParts).map(([holdingId, amountMinor]) => ({ holdingId, amountMinor })));
    if (on("ipo") || on("other")) {
      out.investmentTags = tags
        .filter((row) => toMinor(row.amount) > 0)
        .map((row) => ({ kind: invest === "ipo" ? "IPO" : "OTHER", name: row.name.trim(), amountMinor: toMinor(row.amount) }));
    } else if (clear) out.investmentTags = [];
    if (isDebit) put("goal", "goalParts", () => typed(goalParts).map(([goalId, amountMinor]) => ({ goalId, amountMinor })));
    else out.goalParts = forGoals ? typed(goalParts).map(([goalId, amountMinor]) => ({ goalId, amountMinor })) : [];

    // Money paid back: what each person's was towards.
    if (!isDebit && kind === "settle") {
      out.towards = shared.flatMap((c) =>
        c.shareStatus
          .filter((s) => args.settlePeople.some((p) => p.contactId === s.contactId))
          .flatMap((s) => {
            const key = `${c.id}:${s.contactId}`;
            const amountMinor = toMinor(towards[key] ?? "");
            return amountMinor > 0 ? [{ commitmentId: c.id, contactId: s.contactId, periodKey: periodFor(key, c.periodKey), amountMinor }] : [];
          })
      );
    } else out.towards = [];
    return out;
  }

  /** A settling-up person's part with its Splitwise share, for the save. */
  function withElsewhere(person: PersonShare): PersonShare {
    const minor = showElsewhere[person.contactId] ? toMinor(elsewhere[person.contactId] ?? "") : 0;
    return minor > 0 ? { ...person, elsewhereMinor: minor } : { contactId: person.contactId, amountMinor: person.amountMinor };
  }

  /* ---- What it shows ---- */

  const nextMonth = around?.next ?? null;

  const toggles: ReactNode = (
    <>
      {nextMonth && (
        <label className="tx-toggle" title={`Counted against ${nextMonth.label} instead of the month it happened in`}>
          <input
            type="checkbox"
            checked={countInMonth !== null}
            onChange={(e) => setCountInMonth(e.target.checked ? nextMonth.month : null)}
          />
          <span>Counts next month</span>
        </label>
      )}
      {subscriptionAllowed && (subscriptions.length > 0 || subscriptionOn) && (
        <label className="tx-toggle">
          <input
            type="checkbox"
            checked={subscriptionOn}
            onChange={(e) => {
              setSubscriptionOn(e.target.checked);
              if (e.target.checked && !subscriptionId && subscriptions.length === 1) setSubscriptionId(subscriptions[0].id);
            }}
          />
          <span>Subscription</span>
        </label>
      )}
      {investAllowed && (
        <label className="tx-toggle">
          <input
            type="checkbox"
            checked={investing}
            onChange={(e) => {
              setInvesting(e.target.checked);
              setTouched(true);
              if (!e.target.checked) args.rename(null, null);
            }}
          />
          <span>Investment</span>
        </label>
      )}
      {!isDebit && goals.length > 0 && (
        <label className="tx-toggle">
          <input type="checkbox" checked={forGoals} onChange={(e) => setForGoals(e.target.checked)} />
          <span>For a goal</span>
        </label>
      )}
    </>
  );

  const partList = (
    list: Holding[],
    parts: Record<string, string>,
    set: (next: Record<string, string>) => void,
    empty: string,
    extra?: (id: string) => ReactNode
  ) =>
    list.length === 0 ? (
      <span className="field-hint">{empty}</span>
    ) : (
      <div className="tx-parts">
        {list.map((h) => (
          <div key={h.id} className="tx-part">
            <span className="tx-part-name">
              {h.name}
              <span className="field-hint">{h.sub}</span>
            </span>
            <input
              className="tx-part-amount"
              inputMode="decimal"
              placeholder="₹"
              aria-label={`Into ${h.name}`}
              value={parts[h.id] ?? ""}
              onChange={(e) => {
                const next = { ...parts, [h.id]: e.target.value };
                set(next);
                const [merchant, category] = namesFor(invest, {
                  depositParts: set === setDepositParts ? next : depositParts,
                  metalParts: set === setMetalParts ? next : metalParts,
                  fundParts: set === setFundParts ? next : fundParts,
                  goalParts: set === setGoalParts ? next : goalParts,
                  tags,
                });
                args.rename(merchant, category);
              }}
            />
            {extra?.(h.id)}
          </div>
        ))}
        <span className="field-hint">
          {formatMoney(sumOf(parts))} of {formatMoney(totalMinor)}
          {sumOf(parts) > totalMinor && " — more than the payment"}
        </span>
      </div>
    );

  const tagRows = (ipo: boolean) => (
    <div className="tx-parts">
      {ipo && ipoNames.length > 0 && (
        <div className="chip-row">
          {ipoNames
            .filter((name) => !tags.some((row) => row.name.trim().toLowerCase() === name.toLowerCase()))
            .slice(0, 8)
            .map((name) => (
              <button
                key={name}
                type="button"
                className="chip"
                onClick={() => {
                  const empty = tags.findIndex((row) => !row.name.trim());
                  const next = empty >= 0 ? tags.map((row, i) => (i === empty ? { ...row, name } : row)) : [...tags, { name, amount: "" }];
                  setTags(next);
                  const [merchant, category] = namesFor(invest, { depositParts, metalParts, fundParts, goalParts, tags: next });
                  args.rename(merchant, category);
                }}
              >
                {name}
              </button>
            ))}
        </div>
      )}
      {tags.map((row, index) => (
        <div key={index} className="tx-part">
          <input
            className="tx-part-name-input"
            placeholder={ipo ? "IPO name" : "PPF, stocks, NPS…"}
            value={row.name}
            onChange={(e) => {
              const next = tags.map((r, i) => (i === index ? { ...r, name: e.target.value } : r));
              setTags(next);
              args.rename(...namesFor(invest, { depositParts, metalParts, fundParts, goalParts, tags: next }));
            }}
          />
          <input
            className="tx-part-amount"
            inputMode="decimal"
            placeholder="₹"
            value={row.amount}
            onChange={(e) => setTags(tags.map((r, i) => (i === index ? { ...r, amount: e.target.value } : r)))}
          />
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setTags(tags.filter((_, i) => i !== index))}>
            ✕
          </button>
        </div>
      ))}
      <button type="button" className="btn-link" onClick={() => setTags([...tags, { name: "", amount: "" }])}>
        + {ipo ? "Another IPO" : "Another one"}
      </button>
    </div>
  );

  const investPanel = investAllowed && investing && (
    <div className="form-row tx-extra">
      <span className="field-label">What kind of investment?</span>
      <div className="chip-row">
        {INVEST_KINDS.map(([k, label]) => (
          <button key={k} type="button" className="chip" aria-pressed={invest === k} onClick={() => pickInvest(k)}>
            {label}
          </button>
        ))}
      </div>
      {invest === "deposit" && partList(deposits, depositParts, setDepositParts, "No RDs or FDs yet — add one in Investments.")}
      {invest === "gold" &&
        partList(metals, metalParts, setMetalParts, "No gold or silver yet — add what you hold in Investments.", (id) =>
          toMinor(metalParts[id] ?? "") > 0 ? (
            <input
              className="tx-part-amount"
              inputMode="decimal"
              placeholder="grams"
              aria-label="Grams, if known"
              value={metalGrams[id] ?? ""}
              onChange={(e) => setMetalGrams({ ...metalGrams, [id]: e.target.value })}
            />
          ) : null
        )}
      {invest === "fund" && partList(funds, fundParts, setFundParts, "No mutual funds yet — add one in Investments.")}
      {invest === "goal" && (
        <>
          <span className="field-hint">Marked as moved to your own account — money put towards a goal isn't spending.</span>
          {partList(goals, goalParts, setGoalParts, "No savings goals yet — add one in Savings goals.")}
        </>
      )}
      {(invest === "ipo" || invest === "other") && tagRows(invest === "ipo")}
      <span className="field-hint">
        {invest === "gold"
          ? "Left blank, the grams are each amount at that day's IBJA rate with 3% GST. Still counts as spending."
          : invest === "fund"
            ? "Bought at the fund's NAV that day, standing in for that month's SIP instalment. Still counts as spending."
            : invest === "goal"
              ? ""
              : "Still counts as spending."}
      </span>
    </div>
  );

  const subscriptionPanel = subscriptionAllowed && subscriptionOn && (
    <div className="form-row tx-extra">
      <label htmlFor="e-subscription">Which subscription?</label>
      <select id="e-subscription" className="filter-select" value={subscriptionId} onChange={(e) => setSubscriptionId(e.target.value)}>
        <option value="">Choose one</option>
        {subscriptions.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name} · {formatMoney(s.amountMinor)}
          </option>
        ))}
      </select>
      <span className="field-hint">It settles the open renewal nearest this payment's date.</span>
    </div>
  );

  const monthNote = countInMonth && around && (
    <span className="field-hint tx-extra">
      Counted against {around.next.month === countInMonth ? around.next.label : countInMonth} instead of {around.month.label}. The date
      stays as it happened.
    </span>
  );

  const goalsOnIncome = !isDebit && forGoals && (
    <div className="form-row tx-extra">
      <span className="field-label">For which goal</span>
      {partList(goals, goalParts, setGoalParts, "No savings goals yet.")}
    </div>
  );

  /** "What was it for?" and the Splitwise part, under each person paying back. */
  const settleExtras = kind === "settle" && args.settlePeople.length > 0 && (
    <div className="form-row tx-extra">
      {!isDebit && shared.some((c) => c.shareStatus.some((s) => args.settlePeople.some((p) => p.contactId === s.contactId))) && (
        <>
          <span className="field-label">What was it for?</span>
          {shared.flatMap((c) =>
            c.shareStatus
              .filter((s) => args.settlePeople.some((p) => p.contactId === s.contactId))
              .map((s) => {
                const key = `${c.id}:${s.contactId}`;
                return (
                  <div key={key} className="tx-part">
                    <span className="tx-part-name">
                      {c.name} · {s.name}
                      <span className="field-hint">
                        Their part {formatMoney(s.amountMinor)}
                        {s.paidMinor > 0 && ` · ${formatMoney(s.paidMinor)} in so far`}
                      </span>
                    </span>
                    <input
                      className="tx-part-amount"
                      inputMode="decimal"
                      placeholder="₹"
                      value={towards[key] ?? ""}
                      onChange={(e) => setTowards({ ...towards, [key]: e.target.value })}
                    />
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => setTowards({ ...towards, [key]: rupees(Math.max(0, s.amountMinor - s.paidMinor) || s.amountMinor) })}
                    >
                      All
                    </button>
                  </div>
                );
              })
          )}
        </>
      )}
      {args.settlePeople.map((person) => {
        const name =
          shared.flatMap((c) => c.shareStatus).find((s) => s.contactId === person.contactId)?.name ?? "them";
        return showElsewhere[person.contactId] ? (
          <div key={person.contactId} className="tx-part">
            <span className="tx-part-name">
              Settled in Splitwise
              <span className="field-hint">Of {name}'s — kept in Splitwise, so it squares nothing here.</span>
            </span>
            <input
              className="tx-part-amount"
              inputMode="decimal"
              placeholder="₹"
              value={elsewhere[person.contactId] ?? ""}
              onChange={(e) => setElsewhere({ ...elsewhere, [person.contactId]: e.target.value })}
            />
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => {
                setShowElsewhere({ ...showElsewhere, [person.contactId]: false });
                setElsewhere({ ...elsewhere, [person.contactId]: "" });
              }}
            >
              ✕
            </button>
          </div>
        ) : (
          <button
            key={person.contactId}
            type="button"
            className="btn-link"
            onClick={() => setShowElsewhere({ ...showElsewhere, [person.contactId]: true })}
          >
            Part of {name === "them" ? "it" : `${name}'s`} was Splitwise
          </button>
        );
      })}
    </div>
  );

  const panels = (
    <>
      {monthNote}
      {subscriptionPanel}
      {investPanel}
      {goalsOnIncome}
    </>
  );

  const anyToggle = Boolean(nextMonth) || (subscriptionAllowed && subscriptions.length > 0) || investAllowed || (!isDebit && goals.length > 0);

  return { toggles, panels, settleExtras, anyToggle, problem, fields, withElsewhere };
}
