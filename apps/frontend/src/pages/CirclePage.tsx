import { KeyboardEvent, useRef } from "react";
import { Navigate, useLocation, useSearchParams } from "react-router-dom";
import { Icon } from "../components/Icon";
import { FamilyPage } from "./FamilyPage";
import { GroupsPage } from "./GroupsPage";
import { PeoplePage } from "./PeoplePage";
import "../styles/circle.css";

const TABS = [
  { id: "family", label: "Family", icon: "ic-shield" },
  { id: "groups", label: "Groups", icon: "ic-briefcase" },
  { id: "people", label: "People", icon: "ic-users" },
] as const;

export type CircleTab = (typeof TABS)[number]["id"];

/**
 * Circle: everyone your money touches, in one place, as on the phone.
 * Family (what went on each of them), Groups (a trip, a flat, anything
 * spent together) and People (who owes whom) are its three tabs.
 *
 * Each tab is the page it always was, shown under Circle's header: its own
 * title is dropped and its controls sit as a row above its content.
 *
 * The tab lives in the query string, so a link can point straight at one;
 * /family, /groups and /people still work and land on theirs.
 */
export function CirclePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get("tab");
  // A link to one group or its old /trips form is a link to Groups.
  const fallback: CircleTab = searchParams.get("group") || searchParams.get("trip") ? "groups" : "family";
  const tab: CircleTab = TABS.some((candidate) => candidate.id === requested) ? (requested as CircleTab) : fallback;
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  function select(next: CircleTab) {
    // Replace rather than push: flipping between tabs shouldn't fill the
    // back button. A tab's own parameters don't follow you to the next one.
    setSearchParams({ tab: next }, { replace: true });
  }

  // Arrow keys move between tabs, as the tabs pattern expects.
  function onKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const next = (index + (event.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length;
    select(TABS[next].id);
    tabRefs.current[next]?.focus();
  }

  return (
    <section className="screen circle">
      <div className="screen-header circle-header">
        <div className="screen-heading">
          <h1 className="screen-title">Circle</h1>
          <p className="screen-sub">Family, groups, and the people you owe or are owed by.</p>
        </div>
        <div className="tabs circle-tabs" role="tablist" aria-label="Circle">
          {TABS.map((candidate, index) => (
            <button
              key={candidate.id}
              ref={(element) => {
                tabRefs.current[index] = element;
              }}
              id={`circle-tab-${candidate.id}`}
              role="tab"
              aria-selected={tab === candidate.id}
              aria-controls="circle-panel"
              tabIndex={tab === candidate.id ? 0 : -1}
              className={`tab${tab === candidate.id ? " on" : ""}`}
              onClick={() => select(candidate.id)}
              onKeyDown={(event) => onKey(event, index)}
            >
              <Icon name={candidate.icon} />
              {candidate.label}
            </button>
          ))}
        </div>
      </div>

      <div id="circle-panel" className="circle-body" role="tabpanel" aria-labelledby={`circle-tab-${tab}`}>
        {tab === "family" && <FamilyPage />}
        {tab === "groups" && <GroupsPage />}
        {tab === "people" && <PeoplePage />}
      </div>
    </section>
  );
}

/** An old path of one of Circle's tabs: lands on the tab, with whatever it was asked for. */
export function CircleRedirect({ tab }: { tab: CircleTab }) {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  params.set("tab", tab);
  return <Navigate to={{ pathname: "/circle", search: `?${params.toString()}`, hash: location.hash }} replace />;
}
