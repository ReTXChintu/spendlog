import { useState } from "react";
import { Link } from "react-router-dom";
import { EditTransactionModal } from "../components/EditTransactionModal";
import { Icon } from "../components/Icon";
import { StateBlock } from "../components/States";
import { api } from "../lib/api";
import { formatMoney, formatShortDate } from "../lib/format";
import { Loading, useAction, useLoad } from "./investments/kit";
import { Account, Category, Transaction } from "../types";
import "../styles/investments.css";

type Flagged = Transaction & { aiFlag?: { kind: string; reason: string } | null };

const KIND_LABEL: Record<string, string> = {
  NOT_A_TRANSACTION: "Not a payment",
  WRONG_AMOUNT: "Amount looks wrong",
  WRONG_DIRECTION: "In and out swapped",
  DUPLICATE: "Recorded twice",
};

/**
 * What an AI check of the ledger doubts: an advert read as a payment, an
 * amount or direction misread, the same payment twice. Each can be
 * deleted, fixed in the editor, or left as it is.
 */
export function FlaggedPage() {
  const { data, failed, reload } = useLoad<Flagged[]>("/transactions/flagged");
  const categories = useLoad<Category[]>("/categories");
  const accounts = useLoad<Account[]>("/accounts");
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [checkNote, setCheckNote] = useState<string | null>(null);
  const { busy, error, run } = useAction();

  async function check() {
    const result = await run(() => api.post<{ checked: number; flagged: number }>("/transactions/check"));
    if (result) {
      setCheckNote(`Checked ${result.checked} entries; ${result.flagged === 0 ? "nothing looks wrong" : `${result.flagged} look wrong`}.`);
      reload();
    }
  }

  return (
    <section className="screen inv-screen">
      <div className="screen-header">
        <h1 className="screen-title">Entries to check</h1>
        <div className="screen-actions">
          <button className="btn btn-primary" disabled={busy} onClick={check}>
            <Icon name="ic-sparkles" /> {busy ? "Checking…" : "Check my entries"}
          </button>
        </div>
      </div>
      {checkNote && <p className="field-hint">{checkNote}</p>}
      {error && (
        <p className="modal-error">
          {error} {error.includes("Gemini") && <Link to="/settings">Open Settings</Link>}
        </p>
      )}

      {!data ? (
        <Loading failed={failed} onRetry={reload} />
      ) : data.length === 0 ? (
        <StateBlock
          icon="ic-check"
          title="Nothing flagged"
          body="Check your entries and an AI reads recent ones for adverts recorded as payments, misread amounts or directions, and duplicates — with your own Gemini key."
        />
      ) : (
        <div className="card card-flush">
          <div className="inv-rows">
            {data.map((t) => {
              const kind = t.aiFlag?.kind ?? "";
              const deleteFirst = kind === "NOT_A_TRANSACTION" || kind === "DUPLICATE";
              return (
                <div key={t.id} className="inv-row is-static inv-top">
                  <span className="inv-row-main">
                    <span className="inv-row-title">
                      {t.merchant ?? "Entry"} <span className="badge badge-warn">{KIND_LABEL[kind] ?? "Looks wrong"}</span>
                    </span>
                    <span className="inv-row-sub">
                      {formatShortDate(t.occurredAt)} · {t.type === "DEBIT" ? "Out" : "In"} {formatMoney(t.amountMinor)}
                      {t.account && ` · ${t.account.nickname || t.account.bankName}`}
                    </span>
                    {t.aiFlag?.reason && <span className="inv-row-sub">{t.aiFlag.reason}</span>}
                    <span className="chip-row inv-flag-actions">
                      {deleteFirst ? (
                        <button
                          className="btn btn-sm btn-danger-text"
                          disabled={busy}
                          onClick={() =>
                            window.confirm("Delete this entry?") && run(() => api.delete(`/transactions/${t.id}`)).then((done) => done !== null && reload())
                          }
                        >
                          Delete
                        </button>
                      ) : (
                        <button className="btn btn-sm btn-primary" onClick={() => setEditing(t)}>
                          Fix it
                        </button>
                      )}
                      {deleteFirst && (
                        <button className="btn btn-sm" onClick={() => setEditing(t)}>
                          Edit
                        </button>
                      )}
                      <button
                        className="btn btn-sm btn-ghost"
                        disabled={busy}
                        onClick={() => run(() => api.post(`/transactions/${t.id}/flag/dismiss`)).then((done) => done !== null && reload())}
                      >
                        It's right
                      </button>
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {editing && (
        <EditTransactionModal
          transaction={editing}
          categories={categories.data ?? []}
          accounts={accounts.data ?? []}
          onSaved={() => reload()}
          onDeleted={() => reload()}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}
