import { Link } from "react-router-dom";
import { Icon } from "../../components/Icon";
import { StateBlock } from "../../components/States";
import { api } from "../../lib/api";
import { formatMoneyShort } from "../../lib/format";
import { Loading, formatIsoDay, useAction, useLoad } from "./kit";
import { FundAdvice, shortSchemeName } from "./types";

/**
 * What an AI makes of the portfolio and the goals, once a day, with the
 * user's own Gemini key. Made only when asked; the last one is kept.
 */
export function AdviceSection() {
  const { data, setData, failed, reload } = useLoad<FundAdvice>("/funds/advice");
  const { busy, error, run } = useAction();
  if (!data) return <Loading failed={failed} onRetry={reload} />;

  const make = (refresh: boolean) =>
    run(() => api.post<FundAdvice>(`/funds/advice${refresh ? "?refresh=1" : ""}`)).then((next) => next && setData(next));

  if (!data.hasKey && !data.advice) {
    return (
      <StateBlock
        icon="ic-sparkles"
        title="Advice needs a Gemini key"
        body="Add your own Gemini API key in Settings and this reads your funds and goals and says what it would do — which funds are lagging, where a SIP could go, and what each goal needs."
        actions={
          <Link className="btn btn-primary" to="/settings">
            Open Settings
          </Link>
        }
      />
    );
  }

  const advice = data.advice;
  return (
    <div className="stack">
      <div className="inv-toolbar">
        <span className="inv-row-sub">
          {data.day ? `Made ${formatIsoDay(data.day)}${data.model ? ` with ${data.model}` : ""}` : "Not made yet"}
        </span>
        <span className="spacer" />
        <button className="btn btn-primary" disabled={busy} onClick={() => make(Boolean(advice))}>
          <Icon name="ic-sparkles" /> {busy ? "Thinking…" : advice ? "Make it again" : "Get advice"}
        </button>
      </div>
      {error && <p className="modal-error">{error}</p>}

      {!advice ? (
        <StateBlock icon="ic-sparkles" title="No advice yet" body="Ask for it, and it reads your funds and goals as they are today." />
      ) : (
        <>
          <div className="card">
            <p className="inv-advice-summary">{advice.summary}</p>
          </div>
          <div className="inv-two">
            <div className="stack inv-grow">
              {advice.actions.length > 0 && (
                <div className="card">
                  <div className="card-head">
                    <h2>What to do</h2>
                    <span className="badge badge-ac">{advice.actions.length}</span>
                  </div>
                  <div className="inv-rows">
                    {advice.actions.map((action, index) => (
                      <div key={index} className="inv-row is-static inv-top">
                        <span className="inv-row-main">
                          <span className="inv-row-title">
                            {action.title}
                            {action.amountMinor !== null && <span className="badge badge-neutral inv-inline">{formatMoneyShort(action.amountMinor)}</span>}
                          </span>
                          <span className="inv-row-sub">{action.detail}</span>
                          {action.exampleFunds.length > 0 && (
                            <span className="inv-row-sub">e.g. {action.exampleFunds.map((f) => shortSchemeName(f.name)).join(", ")}</span>
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {advice.goals.length > 0 && (
                <div className="card">
                  <div className="card-head">
                    <h2>For your goals</h2>
                  </div>
                  <div className="inv-rows">
                    {advice.goals.map((goal) => (
                      <div key={goal.goalId} className="inv-row is-static inv-top">
                        <span className="inv-row-main">
                          <span className="inv-row-title">{goal.name}</span>
                          <span className="inv-row-sub">{goal.line}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            {advice.underperformers.length > 0 && (
              <div className="card inv-side">
                <div className="card-head">
                  <h2>Not performing well</h2>
                  <span className="badge badge-warn">{advice.underperformers.length}</span>
                </div>
                <div className="inv-rows">
                  {advice.underperformers.map((u) => (
                    <Link key={u.holdingId} to={`/investments/funds/${u.holdingId}`} className="inv-row inv-top">
                      <span className="inv-row-main">
                        <span className="inv-row-title">{shortSchemeName(u.schemeName)}</span>
                        <span className="inv-row-sub">{u.reason}</span>
                      </span>
                      <Icon name="ic-chevron-right" />
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </div>
          <p className="field-hint">{advice.disclaimer}</p>
        </>
      )}
    </div>
  );
}
