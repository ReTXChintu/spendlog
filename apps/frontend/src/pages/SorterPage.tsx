import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Icon } from "../components/Icon";
import { StateBlock } from "../components/States";
import { api } from "../lib/api";
import { formatDateTime, formatMoney } from "../lib/format";
import { coinsWord, currentCoins, loadRewards, useRewards } from "../lib/rewards";
import { Category, DayGroup, Transaction, accountLabel, categoriesFor } from "../types";
import "../styles/rewards.css";

/**
 * "Name your spends": the payments that still have no category, one at a
 * time, each with a guess to press. A minute of clicking instead of
 * opening every row, and five coins for each one named.
 *
 * The phone's sorter (apps/mobile-app/lib/screens/sorter_screen.dart) on
 * a wider page: the payment on the left, the categories beside it.
 */
export function SorterPage() {
  const navigate = useNavigate();
  const { rewards } = useRewards();
  const [queue, setQueue] = useState<Transaction[] | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [at, setAt] = useState(0);
  const [named, setNamed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // The categories payments to the current merchant were filed under.
  const [guesses, setGuesses] = useState<string[]>([]);
  // The balance when the sorter opened, to say what this sitting earned.
  const coinsAtStart = useRef<number | null>(currentCoins());
  const heading = useRef<HTMLHeadingElement | null>(null);

  const load = useCallback(() => {
    setFailed(false);
    Promise.all([
      api.get<{ days: DayGroup[] }>("/transactions/by-day?days=30&categoryId=none"),
      api.get<Category[]>("/categories"),
    ])
      .then(([byDay, allCategories]) => {
        setQueue(
          (byDay.days ?? [])
            .flatMap((day) => day.transactions ?? [])
            // A transfer is not spending, and a row can come back already named.
            .filter((payment) => !payment.isTransfer && !payment.category)
        );
        setCategories(allCategories);
        setAt(0);
      })
      .catch(() => setFailed(true));
  }, []);

  useEffect(load, [load]);
  useEffect(() => {
    // The balance to measure this sitting against, if it had not loaded yet.
    void loadRewards().then(() => {
      coinsAtStart.current ??= currentCoins();
    });
  }, []);

  const current = queue && at < queue.length ? queue[at] : null;
  const currentId = current?.id ?? null;
  const merchant = current?.merchant?.trim() ?? "";

  // What payments to this merchant were filed under before. Quiet on
  // failure: the full list of categories is there either way.
  useEffect(() => {
    setGuesses([]);
    if (!currentId || merchant.length < 2) return;
    let live = true;
    api
      .get<{ categories: { categoryId?: string; id?: string }[] }>(
        `/transactions/categories-for?q=${encodeURIComponent(merchant)}`
      )
      .then((found) => {
        if (live) setGuesses((found.categories ?? []).map((row) => row.categoryId ?? row.id ?? "").filter(Boolean));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [currentId, merchant]);

  // Each payment starts at its heading, for a keyboard and a screen reader.
  useEffect(() => {
    if (currentId && at > 0) heading.current?.focus();
  }, [currentId, at]);

  function next() {
    setAt((value) => value + 1);
    setError(null);
  }

  async function pick(category: Category) {
    if (!current || saving) return;
    setSaving(true);
    setError(null);
    try {
      await api.patch(`/transactions/${current.id}`, { categoryId: category.id });
      setNamed((count) => count + 1);
      next();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "Couldn't save that. Try again.");
    } finally {
      setSaving(false);
    }
    // The coins for it are there by now.
    void loadRewards();
  }

  const header = (
    <div className="screen-header">
      <div className="screen-heading">
        <h1 className="screen-title">Name your spends</h1>
        <p className="screen-sub">A minute of clicking. 5 coins for each one, and 30 more for clearing a whole day.</p>
      </div>
      <div className="screen-actions">
        <button className="btn" onClick={() => navigate("/transactions?category=none")}>
          <Icon name="ic-list" /> See them in Spends
        </button>
      </div>
    </div>
  );

  if (!queue) {
    return (
      <section className="screen sorter">
        {header}
        {failed ? (
          <StateBlock
            icon="ic-wifioff"
            warn
            title="Couldn't load your payments"
            body="The connection failed. Check your internet and try again."
            actions={
              <button className="btn btn-primary" onClick={load}>
                Retry
              </button>
            }
          />
        ) : (
          <div className="card" aria-busy="true">
            <p className="skel-caption">Finding payments without a category…</p>
            {[0, 1, 2, 3].map((row) => (
              <div className="skel-row" key={row}>
                <span className="skel skel-circle" />
                <span>
                  <span className="skel skel-line" style={{ width: "60%", marginBottom: 6 }} />
                  <span className="skel skel-line sm" style={{ width: "38%" }} />
                </span>
                <span />
              </div>
            ))}
          </div>
        )}
      </section>
    );
  }

  if (!current) {
    const total = queue.length;
    const earned = rewards && coinsAtStart.current !== null ? rewards.coins - coinsAtStart.current : 0;
    return (
      <section className="screen sorter">
        {header}
        <div className="sorter-done" role="status">
          <span className="reward-disc lg" aria-hidden="true">
            <Icon name="ic-check" />
          </span>
          <h2 className="sorter-done-title">{total === 0 ? "Nothing to name" : "All sorted"}</h2>
          <p className="sorter-done-text">
            {total === 0
              ? "Every payment already has a category."
              : named === 0
                ? "You skipped them all. They will be here next time."
                : earned > 0
                  ? `You named ${named} ${named === 1 ? "payment" : "payments"} and earned ${coinsWord(earned)}.`
                  : `You named ${named} ${named === 1 ? "payment" : "payments"}.`}
          </p>
          <button className="btn btn-primary btn-lg" onClick={() => navigate(-1)}>
            Done
          </button>
        </div>
      </section>
    );
  }

  const isIn = current.type === "CREDIT";
  const fits = categoriesFor(categories, current.type);
  const guessed = guesses
    .map((id) => fits.find((category) => category.id === id))
    .filter((category): category is Category => Boolean(category));
  const rest = fits.filter((category) => !guessed.includes(category));
  const name = merchant || "Unknown";

  return (
    <section className="screen sorter">
      {header}

      <div className="sorter-progress">
        <span className="sorter-count num">
          Payment {at + 1} of {queue.length}
        </span>
        <span className="sorter-each">
          <Icon name="ic-coin" /> <span className="num">+5 each</span>
        </span>
      </div>
      <div
        className="meter sorter-meter"
        role="progressbar"
        aria-label="Payments gone through"
        aria-valuemin={0}
        aria-valuemax={queue.length}
        aria-valuenow={at}
      >
        <div className="meter-fill" style={{ width: `${queue.length === 0 ? 0 : (at / queue.length) * 100}%` }} />
      </div>

      <div className="sorter-layout">
        <div className="sorter-payment on-hero">
          <span className="sorter-when">{formatDateTime(current.occurredAt)}</span>
          <h2 className="sorter-merchant" ref={heading} tabIndex={-1}>
            {name}
          </h2>
          <div className="sorter-amount">
            {isIn ? "+" : ""}
            {formatMoney(current.amountMinor)}
          </div>
          {current.account && <span className="sorter-account">{accountLabel(current.account)}</span>}
          {current.note?.trim() && <span className="sorter-account">{current.note.trim()}</span>}
        </div>

        <div className="sorter-choices">
          {guessed.length > 0 && (
            <div className="sorter-group" role="group" aria-labelledby="sorter-guess-label">
              <h3 className="sorter-label" id="sorter-guess-label">
                Like last time
              </h3>
              <div className="sorter-chips">
                {guessed.map((category) => (
                  <button
                    key={category.id}
                    type="button"
                    className="sorter-chip is-guess"
                    disabled={saving}
                    onClick={() => pick(category)}
                  >
                    <Icon name={category.icon ?? "ic-dots"} />
                    {category.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="sorter-group" role="group" aria-labelledby="sorter-rest-label">
            <h3 className="sorter-label" id="sorter-rest-label">
              {guessed.length === 0 ? "What was it?" : "Or something else"}
            </h3>
            <div className="sorter-chips">
              {rest.map((category) => (
                <button key={category.id} type="button" className="sorter-chip" disabled={saving} onClick={() => pick(category)}>
                  <Icon name={category.icon ?? "ic-dots"} />
                  {category.name}
                </button>
              ))}
            </div>
          </div>

          {error && (
            <div className="callout callout-crit" role="alert">
              <Icon name="ic-alert-triangle" />
              <span className="callout-body">{error}</span>
            </div>
          )}

          <button type="button" className="btn sorter-skip" disabled={saving} onClick={next}>
            Skip this one
          </button>
        </div>
      </div>
    </section>
  );
}
