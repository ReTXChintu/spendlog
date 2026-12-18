import { ReactNode, useEffect, useState } from "react";
import { api } from "../lib/api";
import { formatMoneyShort, formatShortDate } from "../lib/format";
import { Modal, useAction } from "../pages/investments/kit";

/**
 * Blocking: an account, a statement or words in a message, so they never
 * show up in SpendLog again. Always two steps - what it would take away
 * (asked of the server), then the user's yes.
 */

export type BlockRequest =
  | { kind: "ACCOUNT"; accountId?: string; bankName?: string | null; last4?: string | null }
  | { kind: "STATEMENT"; statementId: string }
  | { kind: "ACCOUNT_STATEMENTS"; accountId?: string; statementId?: string }
  | { kind: "TEXT"; text: string };

export interface BlockPreview {
  kind: BlockRequest["kind"];
  label: string;
  accounts: { id: string; name: string }[];
  transactions: { count: number; totalMinor: number; from: string | null; to: string | null };
  statements: number;
}

export interface BlockedItem {
  id: string;
  kind: BlockRequest["kind"];
  label: string;
  removedTransactions: number;
  removedStatements: number;
  createdAt: string;
}

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** What will happen, in a sentence or two. */
export function blockSentence(preview: BlockPreview): string {
  const { count, totalMinor, from, to } = preview.transactions;
  const money = formatMoneyShort(totalMinor);
  const span =
    from && to
      ? formatShortDate(from) === formatShortDate(to)
        ? `${money}, ${formatShortDate(from)}`
        : `${money}, ${formatShortDate(from)} – ${formatShortDate(to)}`
      : money;
  const rows = plural(count, "transaction");
  const statements = plural(preview.statements, "statement");

  switch (preview.kind) {
    case "STATEMENT":
      return count === 0
        ? "This statement will be removed. It added nothing to your transactions. The mailbox sync won't read it again."
        : `This statement and the ${rows} it added (${span}) will be removed. The mailbox sync won't read it again.`;
    case "ACCOUNT_STATEMENTS": {
      const what =
        preview.statements === 0
          ? "No statements are on file for it yet."
          : `Its ${statements}${count === 0 ? "" : ` and the ${rows} they added (${span})`} will be removed.`;
      return `${what} Future statements for it will be skipped. Its payments from SMS and email stay.`;
    }
    case "TEXT":
      return count === 0
        ? "Nothing in SpendLog says this yet. New messages containing these words will be ignored."
        : `${rows} from messages containing these words (${span}) will be removed. New messages containing them will be ignored.`;
    default: {
      const what =
        count === 0
          ? "Nothing is filed under it yet."
          : `Its ${rows} (${span})${preview.statements === 0 ? "" : ` and ${statements}`} will be removed.`;
      const account = preview.accounts.length > 0 ? " The account comes off your list." : "";
      return `${what}${account} New messages about it will be ignored.`;
    }
  }
}

/**
 * The confirm dialog. Asks the server what [request] would take away and
 * blocks on a yes. With [choices], the user can switch between them -
 * "just this statement" or "every statement for its account".
 */
export function BlockDialog({
  request,
  choices,
  onClose,
  onBlocked,
}: {
  request: BlockRequest;
  choices?: { label: string; request: BlockRequest }[];
  onClose: () => void;
  onBlocked: (removed: { transactions: number; statements: number }) => void;
}) {
  const [chosen, setChosen] = useState<BlockRequest>(request);
  const [preview, setPreview] = useState<BlockPreview | null>(null);
  const { busy, error, setError, run } = useAction();

  useEffect(() => {
    let live = true;
    setPreview(null);
    setError(null);
    api
      .post<BlockPreview>("/blocked/preview", chosen)
      .then((found) => live && setPreview(found))
      .catch((err) => live && setError(err instanceof Error ? err.message : "Couldn't check that."));
    return () => {
      live = false;
    };
  }, [chosen, setError]);

  async function block() {
    const done = await run(() =>
      api.post<{ removed: { transactions: number; statements: number } }>("/blocked", chosen)
    );
    if (done) onBlocked(done.removed);
  }

  return (
    <Modal
      title={preview ? `Block ${preview.label}?` : "Block"}
      icon="ic-shield"
      onClose={onClose}
      error={error}
      actions={
        <>
          <span className="spacer" />
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-danger" disabled={busy || !preview} onClick={block}>
            {busy ? "Blocking…" : "Block"}
          </button>
        </>
      }
    >
      {choices && choices.length > 1 && (
        <div className="seg seg-sm" role="radiogroup" aria-label="What to block">
          {choices.map((choice) => (
            <button
              key={choice.label}
              type="button"
              aria-pressed={choice.request.kind === chosen.kind}
              onClick={() => setChosen(choice.request)}
            >
              {choice.label}
            </button>
          ))}
        </div>
      )}
      {preview ? (
        <>
          <p className="desc">{blockSentence(preview)}</p>
          <p className="field-hint">Unblocking later won't bring removed transactions back.</p>
        </>
      ) : (
        !error && <p className="desc">Checking what it would remove…</p>
      )}
    </Modal>
  );
}

/** A button that opens the dialog. */
export function BlockButton({
  request,
  choices,
  className = "btn btn-md btn-danger-text",
  title,
  onBlocked,
  children,
}: {
  request: BlockRequest;
  choices?: { label: string; request: BlockRequest }[];
  className?: string;
  title?: string;
  onBlocked: (removed: { transactions: number; statements: number }) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className={className} title={title} aria-label={title} onClick={() => setOpen(true)}>
        {children}
      </button>
      {open && (
        <BlockDialog
          request={request}
          choices={choices}
          onClose={() => setOpen(false)}
          onBlocked={(removed) => {
            setOpen(false);
            onBlocked(removed);
          }}
        />
      )}
    </>
  );
}
