import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Icon } from "../components/Icon";
import { ApiError, api } from "../lib/api";
import { formatDateTime, formatMoney, istToday } from "../lib/format";
import { Loading, Modal, useAction, useLoad } from "./investments/kit";
import "../styles/investments.css";

interface PassbookAccount {
  id: string;
  name: string;
  bankName: string;
  last4: string | null;
  accountType: string;
  canUndoFreshStart: boolean;
}

interface Row {
  seq: number;
  kind: "opening" | "txn" | "adjustment" | "checkpoint" | "missing_credit";
  on: string;
  transactionId: string | null;
  checkpointId: string | null;
  merchant: string | null;
  type: "DEBIT" | "CREDIT" | null;
  amountMinor: number | null;
  runningMinor: number;
  statedMinor: number | null;
  driftMinor: number | null;
  needsExplanation: boolean;
  accountUnknown: boolean;
  isTransfer: boolean;
  note: string | null;
  missingCreditId: string | null;
}

interface Passbook {
  account: PassbookAccount;
  openingMinor: number;
  openingAt: string;
  expectedNowMinor: number;
  provisionalMinor: number;
  lastStated: { minor: number; at: string; driftMinor: number } | null;
  firstDrift: { on: string; driftMinor: number } | null;
  rows: Row[];
  total: number;
  nextBefore: number | null;
}

interface Suspect {
  kind: string;
  transactionIds: string[];
  amountMinor: number;
  explanation: string;
  on: string | null;
  fix?: { method: "PATCH" | "POST"; path: string; body: Record<string, unknown>; label: string };
}

interface Reconcile {
  expectedMinor: number;
  lastStated: { minor: number; at: string } | null;
  differenceMinor: number | null;
  suspects: Suspect[];
}

interface MissingCredit {
  id: string;
  amountMinor: number;
  after: string;
  before: string;
  title: string;
  suggestions: { as: string; label: string; fromAccountId?: string; contactId?: string }[];
}

interface Alert {
  id: string;
  accountId: string;
  title: string;
  body: string;
}

const signed = (minor: number) => (minor < 0 ? `−${formatMoney(-minor)}` : formatMoney(minor));

/**
 * A bank or cash account's own ledger: every row that moved it, newest
 * first, with what SpendLog expected it to hold after each and what the
 * bank said it held - where the two part, a drift - and the tools to close
 * the gap: what explains it, a balance typed in, or starting fresh.
 */
export function PassbookPage() {
  const { id } = useParams();
  const [book, setBook] = useState<Passbook | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [dialog, setDialog] = useState<"reconcile" | "balance" | "fresh" | null>(null);
  const credits = useLoad<MissingCredit[]>(id ? `/accounts/missing-credits?accountId=${id}` : null);
  const alerts = useLoad<Alert[]>("/accounts/alerts");
  const { busy, error, run } = useAction();

  const load = useCallback(() => {
    setFailed(null);
    api
      .get<Passbook>(`/accounts/${id}/passbook`)
      .then(setBook)
      .catch((err: unknown) => setFailed(err instanceof Error ? err.message : "Couldn't load the passbook."));
  }, [id]);
  useEffect(load, [load]);

  async function older() {
    if (!book?.nextBefore) return;
    setLoadingMore(true);
    try {
      const next = await api.get<Passbook>(`/accounts/${id}/passbook?before=${book.nextBefore}`);
      setBook({ ...next, rows: [...book.rows, ...next.rows] });
    } finally {
      setLoadingMore(false);
    }
  }

  const refreshAll = () => {
    load();
    credits.reload();
    alerts.reload();
  };

  const back = (
    <Link to="/settings?tab=accounts" className="btn-link">
      <Icon name="ic-chevron-left" /> Accounts
    </Link>
  );
  if (!book) {
    return (
      <section className="screen inv-screen">
        <div className="screen-header">{back}</div>
        <Loading failed={failed} onRetry={load} />
      </section>
    );
  }

  const mine = (alerts.data ?? []).filter((a) => a.accountId === book.account.id);
  const open = credits.data ?? [];

  return (
    <section className="screen inv-screen">
      <div className="screen-header">
        {back}
        <h1 className="screen-title inv-fund-title">
          {book.account.name}
          {book.account.last4 ? ` ·${book.account.last4}` : ""}
        </h1>
        <div className="screen-actions">
          <button className="btn" onClick={() => setDialog("balance")}>
            <Icon name="ic-bank" /> Add the bank's balance
          </button>
          <button className="btn" onClick={() => setDialog("reconcile")}>
            <Icon name="ic-search" /> Why it's off
          </button>
          <button className="btn" onClick={() => setDialog("fresh")}>
            <Icon name="ic-refresh" /> Start fresh
          </button>
        </div>
      </div>

      <div className="stat-tiles inv-gap">
        <div className="stat-tile">
          <p className="label">SpendLog shows</p>
          <div className="value num">{signed(book.expectedNowMinor)}</div>
          <div className="foot">
            {book.provisionalMinor ? `Includes ${formatMoney(book.provisionalMinor)} nobody has explained yet` : `Since ${formatDateTime(book.openingAt)}`}
          </div>
        </div>
        <div className="stat-tile">
          <p className="label">The bank last said</p>
          <div className="value num">{book.lastStated ? signed(book.lastStated.minor) : "—"}</div>
          <div className="foot">{book.lastStated ? formatDateTime(book.lastStated.at) : "No balance seen yet"}</div>
        </div>
        <div className="stat-tile">
          <p className="label">Off by</p>
          <div className={`value num${book.firstDrift ? " is-crit" : " is-good"}`}>
            {book.firstDrift ? signed(book.firstDrift.driftMinor) : "Nothing"}
          </div>
          <div className="foot">{book.firstDrift ? `Since ${formatDateTime(book.firstDrift.on)}` : "Matches the bank"}</div>
        </div>
      </div>

      {(mine.length > 0 || open.length > 0) && (
        <div className="stack-12 inv-gap">
          {mine.map((a) => (
            <div key={a.id} className="callout callout-warn">
              <Icon name="ic-alert-triangle" />
              <div className="callout-body">
                <strong>{a.title}</strong> {a.body}
              </div>
              <button className="btn btn-sm" disabled={busy} onClick={() => run(() => api.post(`/accounts/alerts/${a.id}/seen`)).then(alerts.reload)}>
                Seen
              </button>
            </div>
          ))}
          {open.map((c) => (
            <MissingCreditCard key={c.id} credit={c} onDone={refreshAll} />
          ))}
        </div>
      )}
      {error && <p className="modal-error">{error}</p>}

      <div className="card card-flush">
        <div className="inv-table-wrap">
          <table className="inv-table">
            <thead>
              <tr>
                <th>When</th>
                <th>What</th>
                <th className="r">Amount</th>
                <th className="r">Balance after</th>
                <th className="r">Bank said</th>
              </tr>
            </thead>
            <tbody>
              {book.rows.map((row) => (
                <tr key={row.seq} className={row.kind === "missing_credit" ? "inv-amber" : row.driftMinor ? "inv-drift" : undefined}>
                  <td className="inv-nowrap">{formatDateTime(row.on)}</td>
                  <td>
                    <div className="inv-fund-name">
                      {row.kind === "opening"
                        ? "Starting balance"
                        : row.kind === "checkpoint"
                          ? "Balance typed in"
                          : row.kind === "missing_credit"
                            ? "Money in nobody has explained"
                            : row.merchant ?? (row.type === "CREDIT" ? "Money in" : "Payment")}
                    </div>
                    <div className="inv-row-sub">
                      {[
                        row.isTransfer ? "Transfer" : null,
                        row.needsExplanation ? "Needs explaining" : null,
                        row.accountUnknown ? "Account not certain" : null,
                        row.note,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </td>
                  <td className={`r num${row.type === "CREDIT" ? " money-in" : ""}`}>
                    {row.amountMinor === null ? "" : `${row.type === "CREDIT" ? "+" : "−"}${formatMoney(row.amountMinor)}`}
                  </td>
                  <td className="r num">{signed(row.runningMinor)}</td>
                  <td className="r num">
                    {row.statedMinor === null ? "" : signed(row.statedMinor)}
                    {row.driftMinor ? <div className="inv-loss inv-row-sub">off by {signed(row.driftMinor)}</div> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {book.nextBefore && (
          <div className="inv-more">
            <button className="btn btn-sm" disabled={loadingMore} onClick={older}>
              {loadingMore ? "Loading…" : `Older (${book.total - book.rows.length} more)`}
            </button>
          </div>
        )}
      </div>

      {dialog === "reconcile" && <ReconcileModal accountId={book.account.id} onClose={() => setDialog(null)} onChanged={refreshAll} />}
      {dialog === "balance" && <BalanceModal accountId={book.account.id} onClose={() => setDialog(null)} onSaved={refreshAll} />}
      {dialog === "fresh" && <FreshModal account={book.account} onClose={() => setDialog(null)} onSaved={refreshAll} />}
    </section>
  );
}

/** Money that came in with no message saying so, and what it could be. */
function MissingCreditCard({ credit, onDone }: { credit: MissingCredit; onDone: () => void }) {
  const { busy, error, run } = useAction();
  return (
    <div className="callout callout-info">
      <Icon name="ic-question" />
      <div className="callout-body">
        <strong>{credit.title}</strong>
        <div className="chip-row inv-flag-actions">
          {credit.suggestions.map((s, index) => (
            <button
              key={index}
              className="btn btn-sm"
              disabled={busy}
              onClick={() =>
                run(() =>
                  api.post(`/accounts/missing-credits/${credit.id}/resolve`, { as: s.as, fromAccountId: s.fromAccountId, contactId: s.contactId })
                ).then((done) => done !== null && onDone())
              }
            >
              {s.label}
            </button>
          ))}
          <button
            className="btn btn-sm"
            disabled={busy}
            onClick={() => run(() => api.post(`/accounts/missing-credits/${credit.id}/resolve`, { as: "income" })).then((done) => done !== null && onDone())}
          >
            Income
          </button>
          <button
            className="btn btn-sm btn-ghost"
            disabled={busy}
            onClick={() => run(() => api.post(`/accounts/missing-credits/${credit.id}/dismiss`, {})).then((done) => done !== null && onDone())}
          >
            Not money in
          </button>
        </div>
        {error && <p className="modal-error">{error}</p>}
      </div>
    </div>
  );
}

/** How far the account is from the bank, and what could explain it. */
function ReconcileModal({ accountId, onClose, onChanged }: { accountId: string; onClose: () => void; onChanged: () => void }) {
  const { data, failed, reload } = useLoad<Reconcile>(`/accounts/${accountId}/reconcile`);
  const [balance, setBalance] = useState("");
  const [note, setNote] = useState("");
  const { busy, error, run } = useAction();

  const fix = async (s: Suspect) => {
    if (!s.fix) return;
    const { method, path, body } = s.fix;
    const done = await run(() => (method === "PATCH" ? api.patch(path, body) : api.post(path, body)));
    if (done !== null) {
      reload();
      onChanged();
    }
  };

  return (
    <Modal
      title="Why the balance is off"
      icon="ic-search"
      wide
      onClose={onClose}
      error={error}
      actions={
        <button className="btn btn-ghost" onClick={onClose}>
          Done
        </button>
      }
    >
      {!data ? (
        <Loading failed={failed} onRetry={reload} />
      ) : (
        <div className="stack-12">
          <dl className="inv-facts">
            <dt>SpendLog shows</dt>
            <dd className="num">{signed(data.expectedMinor)}</dd>
            <dt>The bank last said</dt>
            <dd className="num">{data.lastStated ? `${signed(data.lastStated.minor)} on ${formatDateTime(data.lastStated.at)}` : "—"}</dd>
            {data.differenceMinor !== null && (
              <>
                <dt>Difference</dt>
                <dd className="num">{signed(data.differenceMinor)}</dd>
              </>
            )}
          </dl>
          {data.suspects.length > 0 ? (
            <>
              <h3 className="section-title">What could explain it, likeliest first</h3>
              <div className="inv-rows">
                {data.suspects.map((s, index) => (
                  <div key={index} className="inv-row is-static inv-top">
                    <span className="inv-row-main">
                      <span className="inv-row-title">{formatMoney(s.amountMinor)}</span>
                      <span className="inv-row-sub">{s.explanation}</span>
                    </span>
                    {s.fix && (
                      <button className="btn btn-sm" disabled={busy} onClick={() => fix(s)}>
                        {s.fix.label}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="field-hint">Nothing in the ledger explains it.</p>
          )}
          <h3 className="section-title">Or write the gap in</h3>
          <p className="field-hint">
            The last resort: a row for the difference, so the balance is right from here on. It counts as spending or income and sits in
            your to-dos until you say what it was.
          </p>
          <div className="form-grid">
            <label className="field">
              <span>What the bank shows now (₹)</span>
              <input value={balance} onChange={(e) => setBalance(e.target.value)} inputMode="decimal" />
            </label>
            <label className="field">
              <span>Note (optional)</span>
              <input value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
          </div>
          <button
            className="btn btn-primary"
            disabled={busy || !balance}
            onClick={() =>
              run(() => api.post(`/accounts/${accountId}/reconcile/adjust`, { balanceMinor: toSignedMinor(balance), note: note.trim() || null })).then(
                (done) => {
                  if (done !== null) {
                    onChanged();
                    onClose();
                  }
                }
              )
            }
          >
            Write the difference in
          </button>
        </div>
      )}
    </Modal>
  );
}

/** "-1,200.50" to paise, sign kept: an overdraft is a balance too. */
function toSignedMinor(text: string): number {
  const value = Number.parseFloat(text.replace(/[,₹\s]/g, ""));
  return Number.isFinite(value) ? Math.round(value * 100) : 0;
}

/** "My bank app shows this, on this day" - set against SpendLog's figure. */
function BalanceModal({ accountId, onClose, onSaved }: { accountId: string; onClose: () => void; onSaved: () => void }) {
  const [balance, setBalance] = useState("");
  const [on, setOn] = useState(istToday());
  const [note, setNote] = useState("");
  const { busy, error, run } = useAction();
  return (
    <Modal
      title="Add the bank's balance"
      icon="ic-bank"
      onClose={onClose}
      error={error}
      sub="Read as the passbook reads a balance in an SMS: SpendLog's figure at that moment is set against it."
      actions={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={busy || !balance}
            onClick={() =>
              run(() =>
                api.post(`/accounts/${accountId}/checkpoints`, { balanceMinor: toSignedMinor(balance), on: `${on}T23:59:00+05:30`, note: note.trim() || null })
              ).then((done) => {
                if (done !== null) {
                  onSaved();
                  onClose();
                }
              })
            }
          >
            Save
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label className="field">
          <span>Balance (₹)</span>
          <input autoFocus value={balance} onChange={(e) => setBalance(e.target.value)} inputMode="decimal" />
        </label>
        <label className="field">
          <span>At the end of</span>
          <input type="date" value={on} max={istToday()} onChange={(e) => setOn(e.target.value)} />
        </label>
        <label className="field field-wide">
          <span>Note (optional)</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>
    </Modal>
  );
}

/**
 * Start the account again from what the bank shows: everything before is
 * kept, but the balance is counted from here.
 */
function FreshModal({ account, onClose, onSaved }: { account: PassbookAccount; onClose: () => void; onSaved: () => void }) {
  const [balance, setBalance] = useState("");
  const { busy, error, run } = useAction();
  const done = (result: unknown) => {
    if (result !== null) {
      onSaved();
      onClose();
    }
  };
  return (
    <Modal
      title="Start fresh"
      icon="ic-refresh"
      onClose={onClose}
      error={error}
      sub="Counts this account's balance again from what the bank shows now. Nothing is deleted, and it can be undone."
      actions={
        <>
          {account.canUndoFreshStart && (
            <button className="btn btn-danger-text" disabled={busy} onClick={() => run(() => api.post(`/accounts/${account.id}/start-fresh/undo`, {})).then(done)}>
              Undo the last fresh start
            </button>
          )}
          <span className="spacer" />
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={busy || !balance}
            onClick={() =>
              run(async () => {
                try {
                  return await api.post(`/accounts/${account.id}/start-fresh`, { balanceMinor: toSignedMinor(balance) });
                } catch (err) {
                  throw err instanceof ApiError ? err : new Error("Couldn't start fresh.");
                }
              }).then(done)
            }
          >
            Start from this
          </button>
        </>
      }
    >
      <label className="field">
        <span>What the bank shows now (₹)</span>
        <input autoFocus value={balance} onChange={(e) => setBalance(e.target.value)} inputMode="decimal" />
      </label>
    </Modal>
  );
}

