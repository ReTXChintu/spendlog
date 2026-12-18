import { useEffect, useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { ErrorBoundary } from "./ErrorBoundary";
import { useAuth } from "../lib/auth";
import { Icon, IconSprite, LogoMark } from "./Icon";
import { PerkImportWatcher } from "./PerkImportWatcher";
import { ThemeToggle } from "./ThemeToggle";
import { Modal } from "../pages/investments/kit";

type NavEntry = {
  to: string;
  label: string;
  icon: string;
  /** Whether the current location is this entry's. */
  match: (path: string, tab: string | null) => boolean;
};

/**
 * The places reached most, as the phone app's bottom bar has them: at the
 * top of the sidebar on a wide screen, along the bottom on a phone or a
 * tablet, where the rest of the sidebar moves behind ☰.
 */
const TABS: NavEntry[] = [
  { to: "/", label: "Home", icon: "ic-home", match: (p) => p === "/" },
  { to: "/transactions", label: "Transactions", icon: "ic-list", match: (p) => p === "/transactions" },
  { to: "/investments", label: "Invest", icon: "ic-trending-up", match: (p) => p === "/investments" || p.startsWith("/investments/") },
  { to: "/groups", label: "Groups", icon: "ic-briefcase", match: (p) => p === "/groups" || p === "/trips" },
  { to: "/perks", label: "Perks", icon: "ic-tag", match: (p) => p === "/perks" },
];

/** The menu behind ☰, in the phone app's order: money first, then the rest. */
const MONEY: NavEntry[] = [
  { to: "/accounts", label: "Accounts & cards", icon: "ic-credit-card", match: (p) => p === "/accounts" || p.endsWith("/passbook") },
  { to: "/budget", label: "Budget", icon: "ic-target", match: (p) => p === "/budget" },
  { to: "/subscriptions", label: "Subscriptions", icon: "ic-repeat", match: (p) => p === "/subscriptions" },
  { to: "/loans", label: "Loans & EMIs", icon: "ic-banknote", match: (p) => p === "/loans" },
  { to: "/people", label: "People", icon: "ic-users", match: (p) => p === "/people" },
  { to: "/family", label: "Family", icon: "ic-shield", match: (p) => p === "/family" },
  { to: "/savings-goals", label: "Savings goals", icon: "ic-piggy-bank", match: (p) => p === "/savings-goals" },
];

/** What the web has beyond the phone's menu: reading the ledger in other ways. */
const INSIGHTS: NavEntry[] = [
  { to: "/?tab=analytics", label: "Analytics", icon: "ic-bar-chart", match: () => false },
  { to: "/merchants", label: "Merchants", icon: "ic-bag", match: (p) => p === "/merchants" },
  { to: "/flagged", label: "Entries to check", icon: "ic-alert-triangle", match: (p) => p === "/flagged" },
];

const REST: NavEntry[] = [
  { to: "/settings", label: "Settings", icon: "ic-sliders", match: (p) => p === "/settings" },
  { to: "/about", label: "About", icon: "ic-info", match: (p) => p === "/about" },
];

/** Two initials for the avatar, from a name or, failing that, the email. */
function initials(user: { name?: string | null; email?: string } | null): string {
  const source = user?.name?.trim() || user?.email?.split("@")[0] || "";
  const parts = source.split(/[\s._-]+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export function Layout() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const tab = new URLSearchParams(location.search).get("tab");
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmingLogout, setConfirmingLogout] = useState(false);

  // A place picked from the menu closes it.
  useEffect(() => setMenuOpen(false), [location.pathname, location.search]);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setMenuOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  const link = (item: NavEntry, className: string) => {
    const active = item.match(location.pathname, tab);
    return (
      <Link key={item.to} to={item.to} className={`${className}${active ? " active" : ""}`} aria-current={active ? "page" : undefined}>
        <Icon name={item.icon} />
        <span>{item.label}</span>
      </Link>
    );
  };

  return (
    <>
      <IconSprite />
      {/* Here, not on the perks page, so "done reading" reaches you anywhere. */}
      <PerkImportWatcher />
      <div id="app-shell">
        {/* A wide screen: everything in the sidebar, in the menu's order. */}
        <aside className="sidebar">
          <Link to="/" className="brand-mark" aria-label="SpendLog home">
            <LogoMark />
            <span className="brand-word">SpendLog</span>
          </Link>

          <Link to="/ask" className="side-search">
            <Icon name="ic-search" />
            <span>Search or ask…</span>
          </Link>

          <nav className="nav" aria-label="Main">
            {TABS.map((item) => link(item, "nav-item"))}
            <div className="nav-group">Money</div>
            {MONEY.map((item) => link(item, "nav-item"))}
            <div className="nav-group">Insights</div>
            {INSIGHTS.map((item) => link(item, "nav-item"))}
          </nav>

          <div className="nav-foot">
            {REST.map((item) => link(item, "nav-item"))}
            <ThemeToggle />
            <Link to="/profile" className={`nav-user${location.pathname === "/profile" ? " active" : ""}`}>
              <span className="nav-avatar" aria-hidden="true">
                {initials(user)}
              </span>
              <span className="nav-user-meta">
                <span className="nav-user-name">{user?.name ?? "Your profile"}</span>
                <span className="nav-user-email">{user?.email ?? ""}</span>
              </span>
            </Link>
            <button className="nav-item nav-logout" onClick={() => setConfirmingLogout(true)}>
              <Icon name="ic-log-out" />
              <span>Log out</span>
            </button>
          </div>
        </aside>

        <div className="shell-main">
          {/* A phone or a tablet: ☰ and the logo up top, as the app has them. */}
          <header className="topbar">
            <button
              className="topbar-menu"
              aria-label="Open the menu"
              aria-expanded={menuOpen}
              aria-controls="app-menu"
              onClick={() => setMenuOpen(true)}
            >
              <Icon name="ic-menu" />
            </button>
            <Link to="/" className="brand-mark" aria-label="SpendLog home">
              <LogoMark />
              <span className="brand-word">SpendLog</span>
            </Link>
            <div className="topbar-end">
              <Link to="/ask" className={`topbar-ask${location.pathname === "/ask" ? " active" : ""}`}>
                <Icon name="ic-sparkles" />
                <span>Ask AI</span>
              </Link>
              <ThemeToggle />
            </div>
          </header>

          <main className="content">
            {/* Keyed on the path, so a screen that threw does not keep its
                error over the next one, which would have rendered fine. */}
            <ErrorBoundary key={location.pathname}>
              <Outlet />
            </ErrorBoundary>
          </main>
        </div>

        {/* A phone or a tablet: the five places along the bottom. */}
        <nav className="tabbar" aria-label="Main">
          {TABS.map((item) => link(item, "tabbar-item"))}
        </nav>
      </div>

      <div className={`drawer-scrim${menuOpen ? " open" : ""}`} onClick={() => setMenuOpen(false)} aria-hidden="true" />
      <aside id="app-menu" className={`drawer${menuOpen ? " open" : ""}`} aria-label="Menu" aria-hidden={!menuOpen}>
        <div className="drawer-head">
          <Link to="/profile" className="drawer-profile">
            <span className="nav-avatar drawer-avatar" aria-hidden="true">
              {initials(user)}
            </span>
            <span className="drawer-who">
              <span className="drawer-name">{user?.name ?? "Your profile"}</span>
              <span className="drawer-email">{user?.email ?? ""}</span>
            </span>
            <Icon name="ic-chevron-right" />
          </Link>
          <button className="drawer-close" aria-label="Close the menu" onClick={() => setMenuOpen(false)}>
            <Icon name="ic-x" />
          </button>
        </div>
        <nav className="drawer-nav">
          <div className="nav-group">Money</div>
          {MONEY.map((item) => link(item, "nav-item"))}
          <div className="nav-group">Insights</div>
          {INSIGHTS.map((item) => link(item, "nav-item"))}
          <div className="drawer-rule" />
          {REST.map((item) => link(item, "nav-item"))}
          <button className="nav-item nav-logout" onClick={() => setConfirmingLogout(true)}>
            <Icon name="ic-log-out" />
            <span>Log out</span>
          </button>
        </nav>
        <p className="drawer-foot">SpendLog {__APP_VERSION__}</p>
      </aside>

      {confirmingLogout && (
        <Modal
          title="Log out?"
          icon="ic-log-out"
          onClose={() => setConfirmingLogout(false)}
          sub="Your transactions stay on the server. Sign back in any time with the same account as Trippin and InFrame."
          actions={
            <>
              <button className="btn btn-ghost" onClick={() => setConfirmingLogout(false)}>
                Stay
              </button>
              <button className="btn btn-danger" onClick={logout}>
                Log out
              </button>
            </>
          }
        >
          {null}
        </Modal>
      )}
    </>
  );
}
