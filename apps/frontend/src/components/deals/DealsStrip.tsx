import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { DealStripCard, StripKind, useDeals } from "../../lib/deals";
import { Icon } from "../Icon";
import "../../styles/deals.css";

/** The badge each kind of card wears, as on the phone. */
const TONE: Record<StripKind, string> = {
  EXPIRING: "badge-warn",
  BENEFIT: "badge-good",
  FOUND: "badge-neutral",
  FOR_YOU: "badge-ac",
  CARD: "badge-ac",
};

/**
 * "Deals for you": a few cards across the top of Home and Deals, soonest to
 * matter first - a coupon about to run out, something saved for a shop paid
 * often, a lounge visit that will be lost, an offer found online.
 *
 * It stays away until the feed has answered and has something to show. The
 * row scrolls inside itself; the page never does.
 */
export function DealsStrip({ seeAllTo }: { /** Where "See all" goes. Left out on Deals itself. */ seeAllTo?: string }) {
  const { deals } = useDeals();
  const strip = deals?.strip ?? [];
  const row = useRef<HTMLUListElement | null>(null);
  const [scrolls, setScrolls] = useState(false);

  // Whether the cards run past the edge, so the row is a tab stop only then.
  useEffect(() => {
    const element = row.current;
    if (!element) return;
    const measure = () => setScrolls(element.scrollWidth > element.clientWidth + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [strip.length]);

  if (strip.length === 0) return null;

  return (
    <section className="deals-strip" aria-labelledby="deals-strip-title">
      <div className="deals-head">
        <h2 id="deals-strip-title" className="t-title-section">
          Deals for you
        </h2>
        {seeAllTo && (
          <Link className="btn-link deals-head-action" to={seeAllTo} aria-label="See all deals">
            See all <Icon name="ic-chevron-right" />
          </Link>
        )}
      </div>
      {/* With no links inside, a row that scrolls takes focus itself, so the arrow keys can move it. */}
      <ul ref={row} className="deals-strip-row" tabIndex={!seeAllTo && scrolls ? 0 : undefined} aria-label="Deals for you">
        {strip.map((card, index) => (
          <li key={card.ref ?? `${card.kind}-${index}`}>
            {seeAllTo ? (
              <Link className="deals-strip-card" to={seeAllTo}>
                <StripCardBody card={card} />
              </Link>
            ) : (
              <div className="deals-strip-card">
                <StripCardBody card={card} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function StripCardBody({ card }: { card: DealStripCard }) {
  return (
    <>
      <span className={`badge ${TONE[card.kind] ?? "badge-ac"} deals-strip-tag`}>{card.tag}</span>
      <span className="deals-strip-title">{card.title}</span>
      <span className="deals-strip-detail">{card.detail}</span>
    </>
  );
}
