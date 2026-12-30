import { useEffect, useRef, useState } from "react";
import {
  CardBenefit,
  DealFind,
  DealsFeed,
  dismissFind,
  endsWords,
  lookNow,
  saveFind,
  setFinder,
  tickBenefit,
  useDeals,
} from "../../lib/deals";
import { formatShortDate, formatTime, istDayOf, istToday } from "../../lib/format";
import { say } from "../../lib/say";
import { Icon } from "../Icon";
import "../../styles/deals.css";

/**
 * The sections of the Deals page that come from the feed: the offers found
 * online and what the cards themselves give. They mirror the phone's
 * (apps/mobile-app/lib/widgets/deals/deals_sections.dart), wording included.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** When the last look online was, in a few words. In IST, like every other time here. */
export function lookedWords(iso: string): string {
  const days = Math.round((Date.parse(`${istToday()}T00:00:00Z`) - Date.parse(`${istDayOf(iso)}T00:00:00Z`)) / DAY_MS);
  if (days <= 0) return `Looked today, ${formatTime(iso).toLowerCase()}`;
  if (days === 1) return "Looked yesterday";
  return `Looked ${formatShortDate(iso)}`;
}

/** "Found on myntra.com. Check it before you use it." */
export function foundWords(find: Pick<DealFind, "sourceName">): string {
  return find.sourceName ? `Found on ${find.sourceName}. Check it before you use it.` : "Found online. Check it before you use it.";
}

/**
 * The page a find was read on, if it is an ordinary web address. A model
 * wrote it down, so anything that is not http(s) is not offered as a link.
 */
function pageOf(find: Pick<DealFind, "sourceUrl">): string | null {
  if (!find.sourceUrl) return null;
  try {
    const url = new URL(find.sourceUrl);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

/** A coupon code on a dashed strip, with a button that copies it. */
export function CodeStrip({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked (http, old browser): the code is selectable anyway.
      say("Couldn't copy. Select the code and copy it by hand.");
    }
  }

  return (
    <div className="deal-code">
      <span className="deal-code-text">{code}</span>
      <button type="button" className="deal-code-copy" onClick={copy} aria-label={`${copied ? "Copied" : "Copy"} code ${code}`}>
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

/**
 * Offers found online for the user's cards and usual shops.
 *
 * Kept apart from what they have saved: nobody has checked these, so each
 * says where it was read and asks to be checked before it is used.
 */
export function FoundOnlineSection({ feed, onSaved }: { feed: DealsFeed; /** After a find is saved, so the saved list can reload. */ onSaved?: () => void }) {
  const { looking } = useDeals();
  const finder = feed.finder;
  /** What the last "Look now" said. */
  const [said, setSaid] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);

  async function toggle() {
    setSwitching(true);
    const problem = await setFinder(!finder.enabled);
    setSwitching(false);
    if (problem) say(problem);
    else setSaid(null);
  }

  async function look() {
    setSaid(null);
    setSaid(await lookNow());
  }

  return (
    <section className="deals-section" aria-labelledby="found-online-title">
      <div className="deals-head">
        <h2 id="found-online-title" className="t-title-section">
          Found online
        </h2>
        {finder.available && finder.enabled && finder.lookedAt && <span className="deals-head-meta">{lookedWords(finder.lookedAt)}</span>}
      </div>

      {!finder.available ? (
        <div className="callout callout-neutral deals-callout">
          <Icon name="ic-sparkles" />
          <p className="callout-body">
            Add a Gemini API key in Settings and SpendLog will look for offers on your cards and usual shops each morning.
          </p>
        </div>
      ) : (
        <>
          <div className="card finder-card">
            <div className="finder-row">
              <div className="finder-words">
                <div className="finder-title" id="finder-switch-title">
                  Look for offers online
                </div>
                <p className="finder-sub" id="finder-switch-sub">
                  Each morning, for your cards and the shops you pay most. Uses your Gemini key.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                className="switch finder-switch"
                aria-checked={finder.enabled}
                aria-labelledby="finder-switch-title"
                aria-describedby="finder-switch-sub"
                aria-busy={switching || undefined}
                onClick={switching ? undefined : toggle}
              />
            </div>
            {finder.enabled && (
              <div className="finder-look">
                <button type="button" className="btn" onClick={look} disabled={looking}>
                  {looking ? <span className="spinner sm" aria-hidden="true" /> : <Icon name="ic-search" />}
                  {looking ? "Looking…" : "Look now"}
                </button>
                <p className="finder-said" role="status">
                  {said}
                </p>
              </div>
            )}
          </div>

          {finder.enabled && finder.problem && (
            <div className="callout callout-warn deals-callout">
              <Icon name="ic-alert-triangle" />
              <p className="callout-body">{finder.problem}</p>
            </div>
          )}

          {feed.found.length > 0 && (
            <ul className="find-grid">
              {feed.found.map((find) => (
                <li key={find.id}>
                  <FindCard find={find} onSaved={onSaved} />
                </li>
              ))}
            </ul>
          )}

          {finder.enabled && feed.found.length === 0 && !finder.problem && (
            <p className="deals-empty">
              {finder.lookedAt === null
                ? "The first look runs tomorrow morning. Use Look now to try it today."
                : "Nothing found on the last look."}
            </p>
          )}
        </>
      )}
    </section>
  );
}

function FindCard({ find, onSaved }: { find: DealFind; onSaved?: () => void }) {
  const [busy, setBusy] = useState<"save" | "dismiss" | null>(null);
  // The title usually names the shop already; it is not said twice.
  const named = find.merchant !== null && find.title.toLowerCase().includes(find.merchant.toLowerCase());
  const where = [find.merchant && !named ? find.merchant : null, find.cardName ? `With your ${find.cardName}` : null]
    .filter(Boolean)
    .join(" · ");
  const page = pageOf(find);

  async function save() {
    setBusy("save");
    const problem = await saveFind(find);
    setBusy(null);
    say(problem ?? "Saved to your perks.");
    if (!problem) onSaved?.();
  }

  async function dismiss() {
    setBusy("dismiss");
    const problem = await dismissFind(find);
    setBusy(null);
    if (problem) say(problem);
  }

  return (
    <article className="card find-card" aria-label={find.title}>
      <div className="find-top">
        <div className="find-main">
          <h3 className="find-title">{find.title}</h3>
          {where && <p className="find-where">{where}</p>}
        </div>
        {find.daysLeft !== null && (
          <span className={`badge ${find.daysLeft <= 2 ? "badge-warn" : "badge-neutral"}`}>{endsWords(find.daysLeft)}</span>
        )}
      </div>

      {find.code && <CodeStrip code={find.code} />}

      <p className="find-source">{foundWords(find)}</p>

      <div className="find-actions">
        <button type="button" className="btn btn-primary" onClick={save} disabled={busy !== null} aria-label={`Save ${find.title}`}>
          {busy === "save" ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          className="btn btn-ghost find-dismiss"
          onClick={dismiss}
          disabled={busy !== null}
          aria-label={`Not for me: ${find.title}`}
        >
          Not for me
        </button>
        {page && (
          <a href={page} target="_blank" rel="noopener noreferrer" className="btn-link find-link">
            Open the page
            <span className="sr-only">
              {" "}
              {find.sourceName ? `on ${find.sourceName}` : "it was found on"} (opens in a new tab)
            </span>
            <Icon name="ic-arrow-up-right" />
          </a>
        )}
      </div>
    </article>
  );
}

/**
 * What the cards themselves give: which one to reach for today, and the
 * counted benefits on each - lounge visits left, fuel waiver used.
 */
export function CardPerksSection({
  feed,
  hasCards,
  onManage,
}: {
  feed: DealsFeed;
  /** The user has at least one credit card to add benefits to. */
  hasCards: boolean;
  /** Opens the benefits editor, on a card when one is named. */
  onManage: (accountId?: string) => void;
}) {
  /** The benefit just ticked off, while its Undo is on offer. */
  const [ticked, setTicked] = useState<CardBenefit | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const toCheck = feed.benefits.filter((benefit) => benefit.needsReview);
  const card = feed.cardToday && feed.cardToday.floatDays !== null ? feed.cardToday : null;
  const hasRows = card !== null || feed.benefits.length > 0;

  // With no credit card there is nothing to say here at all.
  if (!hasCards && !hasRows) return null;

  async function use(benefit: CardBenefit) {
    setBusy(benefit.id);
    const problem = await tickBenefit(benefit);
    setBusy(null);
    if (problem) return say(problem);
    setTicked(benefit);
  }

  async function undo() {
    if (!ticked) return;
    const benefit = ticked;
    setBusy(benefit.id);
    const problem = await tickBenefit(benefit, true);
    setBusy(null);
    setTicked(null);
    say(problem ?? "Taken back.");
  }

  return (
    <section className="deals-section" aria-labelledby="card-perks-title">
      <div className="deals-head">
        <h2 id="card-perks-title" className="t-title-section">
          Card perks
        </h2>
        {hasCards && feed.benefits.length > 0 && (
          <button type="button" className="btn btn-ghost deals-head-action" onClick={() => onManage()} aria-label="Edit card benefits">
            Edit
          </button>
        )}
      </div>

      {toCheck.length > 0 && (
        <div className="callout callout-info deals-callout deals-tocheck">
          <Icon name="ic-sparkles" />
          <p className="callout-body">
            {toCheck.length} {toCheck.length === 1 ? "benefit was" : "benefits were"} filled in by AI from the card's name. Check{" "}
            {toCheck.length === 1 ? "it" : "them"} against your card.
          </p>
          <button type="button" className="btn" onClick={() => onManage(toCheck[0].accountId)}>
            Check them
          </button>
        </div>
      )}

      {hasRows && (
        <ul className="card perk-lines">
          {card && (
            <li className="perk-line">
              <div className="perk-line-main">
                <div className="perk-line-title">Which card today</div>
                <div className="perk-line-detail">
                  {card.name}, {card.floatDays} days to pay
                </div>
              </div>
              <span className="badge badge-good">Best</span>
            </li>
          )}
          {feed.benefits.map((benefit) => {
            const canUse = benefit.kind === "COUNT" && (benefit.left ?? 0) > 0;
            return (
              <li className="perk-line" key={benefit.id}>
                <div className="perk-line-main">
                  <div className="perk-line-title">
                    {benefit.title}
                    {benefit.needsReview && <span className="badge badge-warn">To check</span>}
                  </div>
                  <div className="perk-line-detail">
                    {benefit.cardName} · {benefit.detail}
                  </div>
                </div>
                <b className="perk-line-value num">{benefit.value}</b>
                {benefit.kind === "COUNT" && (
                  <button
                    type="button"
                    className="btn perk-line-use"
                    onClick={() => use(benefit)}
                    disabled={!canUse || busy === benefit.id}
                    aria-label={`Used one: ${benefit.title}, ${benefit.cardName}`}
                  >
                    <Icon name="ic-check" /> Used one
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* Always in the page, so a screen reader hears the line when it arrives. */}
      <div role="status" className="perk-ticked-dock">
        {ticked && (
          <div className="callout callout-good perk-ticked">
            <Icon name="ic-check" />
            <p className="callout-body">Marked one used.</p>
            <button type="button" className="btn" onClick={undo} disabled={busy === ticked.id} aria-label={`Undo: ${ticked.title} used`}>
              <Icon name="ic-undo" /> Undo
            </button>
            <button type="button" className="icon-btn perk-ticked-close" onClick={() => setTicked(null)} aria-label="Dismiss">
              <Icon name="ic-x" />
            </button>
          </div>
        )}
      </div>

      {hasCards && feed.benefits.length === 0 && (
        <div className="card card-dashed benefits-invite">
          <h3 className="benefits-invite-title">Lounge visits and fuel waiver</h3>
          <p className="benefits-invite-text">
            Add what each card gives and SpendLog counts what is left. AI can fill it in from the card's name.
          </p>
          <button type="button" className="btn" onClick={() => onManage()}>
            Add card benefits
          </button>
        </div>
      )}
    </section>
  );
}
