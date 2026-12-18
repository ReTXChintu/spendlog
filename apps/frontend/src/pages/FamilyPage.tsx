import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FamilyMemberModal } from "../components/FamilyMemberModal";
import { Icon } from "../components/Icon";
import { initialOf } from "../components/PeoplePicker";
import { StateBlock } from "../components/States";
import { formatMoney, formatMoneyShort, shiftMonth } from "../lib/format";
import { FamilyMember, FamilyMemberSpend, FamilySpend } from "../types";
import { Loading, useLoad } from "./investments/kit";
import "../styles/investments.css";
import "../styles/transactions.css";
import "../styles/family.css";

/**
 * The people in the user's family, and what went on each of them in a
 * month: a payment from any editor can be marked as for one or several of
 * them, split by amount. Nobody owes anything - it is still the user's own
 * spending, this only says where it went.
 */
export function FamilyPage() {
  // null is the month today is in; the server says which that is.
  const [monthKey, setMonthKey] = useState<string | null>(null);
  const { data, failed, reload } = useLoad<FamilySpend>(`/family-members${monthKey ? `?month=${monthKey}` : ""}`);
  // The month today is in, learnt from the first answer, so "next" stops there.
  const [currentKey, setCurrentKey] = useState<string | null>(null);
  useEffect(() => {
    if (data && monthKey === null) setCurrentKey((prev) => (prev && prev > data.month.key ? prev : data.month.key));
  }, [data, monthKey]);
  const [editing, setEditing] = useState<FamilyMember | "new" | null>(null);

  const shownKey = data?.month.key ?? monthKey;
  const isCurrent = !monthKey || monthKey === currentKey;
  const members = [...(data?.members ?? [])].sort((a, b) => b.amountMinor - a.amountMinor || a.name.localeCompare(b.name));
  const top = Math.max(1, ...members.map((member) => member.amountMinor));

  function step(delta: number) {
    if (!shownKey) return;
    const next = shiftMonth(shownKey, delta);
    setMonthKey(currentKey && next >= currentKey ? null : next);
  }

  const add = (
    <button className="btn btn-primary" onClick={() => setEditing("new")}>
      <Icon name="ic-plus" /> Add family member
    </button>
  );

  return (
    <section className="screen inv-screen family-screen">
      <div className="screen-header">
        <h1 className="screen-title">Family</h1>
        {data && data.members.length > 0 && (
          <>
            <div className="txn-period" role="group" aria-label="Month">
              <button className="icon-btn" onClick={() => step(-1)} aria-label="Previous month">
                <Icon name="ic-chevron-left" />
              </button>
              <span className="txn-period-label num">
                {shortDay(data.month.from)} – {shortDay(data.month.to)}
              </span>
              <button className="icon-btn" onClick={() => step(1)} disabled={isCurrent} aria-label="Next month">
                <Icon name="ic-chevron-right" />
              </button>
            </div>
            {!isCurrent && (
              <button className="btn btn-sm btn-ghost" onClick={() => setMonthKey(null)}>
                This month
              </button>
            )}
          </>
        )}
        <div className="screen-actions">{add}</div>
      </div>

      {!data ? (
        <Loading failed={failed} onRetry={reload} />
      ) : data.members.length === 0 ? (
        <StateBlock
          icon="ic-users"
          title="Keep track of what goes on family"
          body="Add the people in your family — Mother, a brother, your kids. Then mark any payment as for one or more of them, from its editor. Nobody owes anything; it's still your spending, and this page shows where it went each month."
          actions={add}
        />
      ) : (
        <div className="stack">
          <div className="stat-tiles">
            <div className="stat-tile">
              <p className="label">For family {isCurrent ? "this month" : "that month"}</p>
              <div className="value num">{formatMoneyShort(data.totalMinor)}</div>
              <div className="foot">Still your spending — nobody owes anything.</div>
            </div>
            <div className="stat-tile">
              <p className="label">Family members</p>
              <div className="value num">{data.members.length}</div>
              <div className="foot">
                {members.filter((member) => member.amountMinor > 0).length} with payments marked for them
              </div>
            </div>
          </div>

          <div className="card card-flush">
            <div className="inv-rows" role="list" aria-label="Family members">
              {members.map((member) => (
                <MemberRow
                  key={member.id}
                  member={member}
                  share={member.amountMinor / top}
                  monthKey={data.month.key}
                  onEdit={() => setEditing(member)}
                />
              ))}
            </div>
          </div>

          <p className="field-hint family-howto">
            To mark a payment, open it on Transactions and tick who it was for under <b>For family</b>. One payment can be
            split between several people.
          </p>
        </div>
      )}

      {editing && (
        <FamilyMemberModal
          member={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
          onDeleted={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </section>
  );
}

function MemberRow({
  member,
  share,
  monthKey,
  onEdit,
}: {
  member: FamilyMemberSpend;
  /** Of the biggest member's amount, 0 to 1, for the bar. */
  share: number;
  monthKey: string;
  onEdit: () => void;
}) {
  return (
    <div className="inv-row is-static family-row" role="listitem">
      <Link
        className="family-row-link"
        to={`/transactions?familyMemberId=${member.id}&month=${monthKey}`}
        aria-label={`${member.name}, ${member.relation}: ${formatMoney(member.amountMinor)} across ${member.count} ${
          member.count === 1 ? "payment" : "payments"
        }. See the payments.`}
      >
        <span className="avatar" aria-hidden="true">
          {initialOf(member.name)}
        </span>
        <span className="inv-row-main">
          <span className="inv-row-title">
            {member.name}
            <span className="badge badge-neutral">{member.relation}</span>
          </span>
          <span className="meter family-meter" aria-hidden="true">
            <span className="meter-fill" style={{ width: `${Math.round(share * 100)}%` }} />
          </span>
          {member.phone && <span className="inv-row-sub">{member.phone}</span>}
        </span>
        <span className="inv-row-end">
          <span className="inv-row-value num">{formatMoney(member.amountMinor)}</span>
          <span className="inv-row-sub">
            {member.count === 0 ? "No payments" : `${member.count} ${member.count === 1 ? "payment" : "payments"}`}
          </span>
        </span>
        <Icon name="ic-chevron-right" />
      </Link>
      <button className="icon-btn" onClick={onEdit} aria-label={`Edit ${member.name}`} title="Edit">
        <Icon name="ic-pencil" />
      </button>
    </div>
  );
}

/** "15 Sep" from a YYYY-MM-DD day. */
function shortDay(day: string): string {
  return new Date(`${day}T12:00:00+05:30`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "Asia/Kolkata",
  });
}
