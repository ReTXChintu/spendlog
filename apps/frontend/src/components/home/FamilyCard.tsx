import { Link } from "react-router-dom";
import { formatMoneyShort } from "../../lib/format";
import { FamilySpend } from "../../types";
import { Icon } from "../Icon";
import "../../styles/family.css";

/** How many members the card names before "and N more". */
const SHOWN = 4;

/**
 * What went on family this month: the total and who it was for, biggest
 * first. Still the user's own spending; nobody owes anything.
 */
export function FamilyCard({ family }: { family: FamilySpend }) {
  const withSpend = family.members
    .filter((member) => member.amountMinor > 0)
    .sort((a, b) => b.amountMinor - a.amountMinor);
  const top = Math.max(1, ...withSpend.map((member) => member.amountMinor));
  const shown = withSpend.slice(0, SHOWN);

  return (
    <section className="card family-card" aria-labelledby="family-title">
      <div className="card-head">
        <h2 id="family-title">Family this month</h2>
        <span className="spacer" />
        <Link className="btn-link" to="/circle?tab=family">
          See all <Icon name="ic-chevron-right" />
        </Link>
      </div>
      <div className="family-card-figure num">{formatMoneyShort(family.totalMinor)}</div>
      {withSpend.length === 0 ? (
        <p className="home-meta">
          Nothing marked for family yet this month. Open a payment and tick who it was for under For family.
        </p>
      ) : (
        <>
          <p className="home-meta">Still your spending — this is only who it went on.</p>
          <ul className="family-card-list">
            {shown.map((member) => (
              <li key={member.id} className="family-card-row">
                <span className="family-card-top">
                  <span className="family-card-name">
                    {member.name} <small>{member.relation}</small>
                  </span>
                  <span className="family-card-amount num">{formatMoneyShort(member.amountMinor)}</span>
                </span>
                <span className="meter" aria-hidden="true">
                  <span className="meter-fill" style={{ width: `${Math.round((member.amountMinor / top) * 100)}%` }} />
                </span>
              </li>
            ))}
          </ul>
          {withSpend.length > SHOWN && (
            <p className="family-card-more">and {withSpend.length - SHOWN} more</p>
          )}
        </>
      )}
    </section>
  );
}
