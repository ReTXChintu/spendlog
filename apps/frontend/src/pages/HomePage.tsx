import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Icon } from "../components/Icon";
import { useAuth } from "../lib/auth";
import { AnalyticsTab } from "./AnalyticsPage";
import { DashboardTab } from "./DashboardPage";
import "../styles/home.css";

/** "Tuesday, 29 December", in IST whatever the browser's own timezone is. */
function todayLabel(): string {
  return new Date().toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "Asia/Kolkata",
  });
}

/** The first name to greet by, from the name or, failing that, the email. */
function firstName(user: { name?: string | null; email?: string } | null): string | null {
  const source = user?.name?.trim() || user?.email?.split("@")[0] || "";
  const first = source.split(/[\s._-]+/).filter(Boolean)[0];
  return first ? first[0].toUpperCase() + first.slice(1) : null;
}

/**
 * Home: what to know today. It greets you by name with the date, then the
 * "Safe to spend today" hero, what needs you, the wallet and the month.
 *
 * What happened, month by month, is Insights, a page of its own. It used
 * to be Home's second tab, so /?tab=analytics still lands there.
 */
export function HomePage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();

  if (searchParams.get("tab") === "analytics") {
    return <Navigate to={{ pathname: "/insights", hash: location.hash }} replace />;
  }

  const name = firstName(user);

  return (
    <section className="screen home">
      <div className="screen-header home-header">
        <div className="screen-heading">
          <h1 className="screen-title">{name ? `Hey ${name}` : "Hey there"}</h1>
          <p className="screen-sub">{todayLabel()}. Here is your money today.</p>
        </div>
        <div className="screen-actions">
          <button className="btn" onClick={() => navigate("/ask")}>
            <Icon name="ic-sparkles" /> Ask about my money
          </button>
          <button className="btn btn-primary" onClick={() => navigate("/perks")}>
            <Icon name="ic-tag" /> What do I have here?
          </button>
        </div>
      </div>

      <DashboardTab />
    </section>
  );
}

/** Insights: what happened, month by month. */
export function InsightsPage() {
  return (
    <section className="screen home">
      <div className="screen-header home-header">
        <div className="screen-heading">
          <h1 className="screen-title">Insights</h1>
          <p className="screen-sub">Where the money went, month by month.</p>
        </div>
      </div>

      <AnalyticsTab />
    </section>
  );
}
