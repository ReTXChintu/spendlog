import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { formatShortDate } from "../lib/format";
import { BlockDialog, BlockRequest, BlockedItem } from "./BlockButton";
import { Icon } from "./Icon";
import "../styles/blocked.css";

const KIND_LABEL: Record<BlockedItem["kind"], string> = {
  ACCOUNT: "Account or card",
  STATEMENT: "Statement",
  ACCOUNT_STATEMENTS: "All statements for an account",
  TEXT: "Messages with these words",
};

function subtitle(item: BlockedItem): string {
  const removed = [
    item.removedTransactions > 0 &&
      `${item.removedTransactions} transaction${item.removedTransactions === 1 ? "" : "s"} removed`,
    item.removedStatements > 0 && `${item.removedStatements} statement${item.removedStatements === 1 ? "" : "s"} removed`,
  ].filter(Boolean);
  return [KIND_LABEL[item.kind] ?? item.kind, ...removed, item.createdAt && `since ${formatShortDate(item.createdAt)}`]
    .filter(Boolean)
    .join(" · ");
}

/**
 * Settings → Connections: what is read, less what the user never wants.
 * Accounts, statements and messages listed here never show up in the
 * app; unblocking one only stops new ones being dropped.
 */
export function BlockedCard() {
  const [items, setItems] = useState<BlockedItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [adding, setAdding] = useState<"ACCOUNT" | "TEXT" | null>(null);
  const [bank, setBank] = useState("");
  const [last4, setLast4] = useState("");
  const [text, setText] = useState("");
  const [request, setRequest] = useState<BlockRequest | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .get<BlockedItem[]>("/blocked")
      .then(setItems)
      .catch((err) => setError(err instanceof Error ? err.message : "Couldn't load the Blocked list."));
  }, []);

  useEffect(load, [load]);

  async function unblock(id: string) {
    setError(null);
    try {
      await api.delete(`/blocked/${id}`);
      setConfirming(null);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't unblock that.");
    }
  }

  function next() {
    setError(null);
    if (adding === "ACCOUNT") {
      if (!/^\d{4}$/.test(last4.trim())) return setError("Type the last 4 digits.");
      setRequest({ kind: "ACCOUNT", last4: last4.trim(), bankName: bank.trim() || null });
    } else if (adding === "TEXT") {
      if (text.trim().length < 6) return setError("At least 6 characters, so only those messages match.");
      setRequest({ kind: "TEXT", text: text.trim() });
    }
  }

  return (
    <div className="card set-card set-card-wide">
      <div className="set-card-head">
        <div className="set-card-icon">
          <Icon name="ic-shield" />
        </div>
        <div className="set-card-titles">
          <h4>Blocked</h4>
          <p className="set-card-sub">Accounts, statements and messages to ignore</p>
        </div>
      </div>
      <p className="desc">
        Anything blocked never shows up here. New SMS, emails and statements about it are dropped as they arrive.
        Block an account from its page under Accounts, or a statement from its row.
      </p>

      {items && items.length > 0 && (
        <ul className="blocked-list">
          {items.map((item) => (
            <li key={item.id} className="blocked-row">
              <div className="blocked-text">
                <span className="blocked-label">{item.label}</span>
                <span className="field-hint">{subtitle(item)}</span>
              </div>
              {confirming === item.id ? (
                <span className="blocked-confirm">
                  <span className="field-hint">New ones are kept again; removed ones don't come back.</span>
                  <button className="btn btn-sm btn-primary" onClick={() => unblock(item.id)}>
                    Unblock
                  </button>
                  <button className="btn btn-sm btn-ghost" onClick={() => setConfirming(null)}>
                    Keep blocked
                  </button>
                </span>
              ) : (
                <button className="btn btn-sm" onClick={() => setConfirming(item.id)}>
                  Unblock
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {items && items.length === 0 && <p className="field-hint">Nothing is blocked.</p>}

      {adding === "ACCOUNT" && (
        <div className="blocked-form">
          <label className="field">
            <span className="field-label">Bank</span>
            <input value={bank} placeholder="Leave empty for any bank" onChange={(e) => setBank(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Last 4 digits</span>
            <input
              className="num"
              inputMode="numeric"
              maxLength={4}
              value={last4}
              onChange={(e) => setLast4(e.target.value.replace(/\D/g, ""))}
            />
          </label>
        </div>
      )}
      {adding === "TEXT" && (
        <div className="blocked-form">
          <label className="field field-wide">
            <span className="field-label">Messages containing</span>
            <input value={text} placeholder="via UPI Circle" onChange={(e) => setText(e.target.value)} />
          </label>
        </div>
      )}

      {error && <p className="form-error">{error}</p>}
      {note && <p className="field-hint">{note}</p>}

      <div className="set-card-actions">
        {adding ? (
          <>
            <button className="btn btn-primary" onClick={next}>
              Next
            </button>
            <button className="btn btn-ghost" onClick={() => setAdding(null)}>
              Cancel
            </button>
          </>
        ) : (
          <>
            <button className="btn" onClick={() => setAdding("ACCOUNT")}>
              <Icon name="ic-bank" /> Block an account or card
            </button>
            <button className="btn" onClick={() => setAdding("TEXT")}>
              <Icon name="ic-message" /> Block messages with some words
            </button>
          </>
        )}
      </div>

      {request && (
        <BlockDialog
          request={request}
          onClose={() => setRequest(null)}
          onBlocked={(removed) => {
            setRequest(null);
            setAdding(null);
            setBank("");
            setLast4("");
            setText("");
            setNote(
              removed.transactions === 0
                ? "Blocked."
                : `Blocked. ${removed.transactions} transaction${removed.transactions === 1 ? "" : "s"} removed.`
            );
            load();
          }}
        />
      )}
    </div>
  );
}
