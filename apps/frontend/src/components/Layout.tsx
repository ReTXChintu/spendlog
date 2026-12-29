import { useEffect, useRef, useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { ErrorBoundary } from "./ErrorBoundary";
import { useAuth } from "../lib/auth";
import { Icon, IconSprite, LogoMark } from "./Icon";
import { PerkImportWatcher } from "./PerkImportWatcher";
import { CoinsPill, SORTER_PATH, StreakPill } from "./rewards/RewardWidgets";
import { SayToast } from "./SayToast";
import { LookPicker } from "./ThemeToggle";
import { loadRewards } from "../lib/rewards";
import { Modal } from "../pages/investments/kit";

type NavEntry = {
  to: string;
  label: string;
  icon: string;
  /** Whether the current location is this entry's. */
  match: (path: string) => boolean;
};

const under = (root: string) => (path: string) => path === root || path.startsWith(`${root}/`);

/**
 * The five places reached most, as the phone app's bottom bar has them: at
 * the top of the sidebar on a wide screen, along the bottom on a phone or a
 * tablet, where everything else moves behind the avatar.
 */
const TABS: NavEntry[] = [
  { to: "/", label: "Home", icon: "ic-home", match: (p) => p === "/" },
  // The sorter ("Name your spends") is a way of going through Spends.
  { to: "/transactions", label: "Spends", icon: "ic-list", match: (p) => p === "/transactions" || p === SORTER_PATH },
  { to: "/play", label: "Play", icon: "ic-trophy", match: under("/play") },
  { to: "/circle", label: "Circle", icon: "ic-users", match: under("/circle") },
  { to: "/perks", label: "Deals", icon: "ic-tag", match: (p) => p === "/perks" },
];

const MONEY: NavEntry[] = [
  { to: "/investments", label: "Wealth", icon: "ic-trending-up", match: under("/investments") },
  { to: "/accounts", label: "Accounts & cards", icon: "ic-credit-card", match: under("/accounts") },
  { to: "/budget", label: "Budget", icon: "ic-target", match: (p) => p === "/budget" },
  { to: "/subscriptions", label: "Subscriptions", icon: "ic-repeat", match: (p) => p === "/subscriptions" },
  { to: "/loans", label: "Loans & EMIs", icon: "ic-banknote", match: (p) => p === "/loans" },
  { to: "/savings-goals", label: "Savings goals", icon: "ic-piggy-bank", match: (p) => p === "/savings-goals" },
];

/** Reading the ledger in other ways. */
const INSIGHTS: NavEntry[] = [
  { to: "/insights", label: "Insights", icon: "ic-bar-chart", match: (p) => p === "/insights" },
  { to: "/merchants", label: "Merchants", icon: "ic-bag", match: (p) => p === "/merchants" },
  { to: "/flagged", label: "Entries to check", icon: "ic-alert-triangle", match: (p) => p === "/flagged" },
];

const YOU: NavEntry[] = [
  { to: "/ask", label: "Ask AI", icon: "ic-sparkles", match: (p) => p === "/ask" },
  { to: "/rewards", label: "Rewards", icon: "ic-coin", match: (p) => p === "/rewards" },
  { to: "/settings", label: "Settings", icon: "ic-sliders", match: (p) => p === "/settings" },
  { to: "/about", label: "About", icon: "ic-info", match: (p) => p === "/about" },
];

/** Everything that is not on the bottom bar, as the tiles of the menu. */
const EVERYTHING: NavEntry[] = [...MONEY, ...INSIGHTS, ...YOU];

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
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmingLogout, setConfirmingLogout] = useState(false);
  const menuButton = useRef<HTMLButtonElement | null>(null);
  const menuClose = useRef<HTMLButtonElement | null>(null);

  // Coins and the streak, for the pills here and for every page that shows
  // them: read once when the shell opens, and again by whatever earns some.
  useEffect(() => {
    void loadRewards();
  }, []);

  // A place picked from the menu closes it.
  useEffect(() => setMenuOpen(false), [location.pathname, location.search]);
  useEffect(() => {
    if (!menuOpen) return;
    menuClose.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setMenuOpen(false);
      menuButton.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  const path = location.pathname;

  const link = (item: NavEntry, className: string) => {
    const active = item.match(path);
    return (
      <Link key={item.to} to={item.to} className={`${className}${active ? " active" : ""}`} aria-current={active ? "page" : undefined}>
        <Icon name={item.icon} />
        <span>{item.label}</span>
      </Link>
    );
  };

  /** Play is the brand's own place: filled, where the others are tinted. */
  const tabLink = (item: NavEntry, className: string) => {
    const active = item.match(path);
    const play = item.to === "/play";
    return (
      <Link
        key={item.to}
        to={item.to}
        className={`${className}${play ? " is-play" : ""}${active ? " active" : ""}`}
        aria-current={active ? "page" : undefined}
      >
        <span className="nav-glyph" aria-hidden="true">
          <Icon name={item.icon} />
        </span>
        <span>{item.label}</span>
      </Link>
    );
  };

  const name = user?.name?.trim() || "Your profile";

  return (
    <>
      <IconSprite />
      {/* Here, not on the Deals page, so "done reading" reaches you anywhere. */}
      <PerkImportWatcher />
      <div id="app-shell">
        {/* A wide screen: everything in the sidebar. */}
        <aside className="sidebar">
          <Link to="/" className="brand-mark" aria-label="SpendLog home">
            <LogoMark size={40} />
            <span className="brand-word">SpendLog</span>
          </Link>

          {/* The streak and the coin balance, always in reach: one opens
              Play, the other Rewards. */}
          <div className="side-rewards">
            <StreakPill />
            <CoinsPill />
          </div>

          <Link to="/ask" className="side-search">
            <Icon name="ic-search" />
            <span>Search or ask…</span>
          </Link>

          <nav className="nav" aria-label="Main">
            {TABS.map((item) => tabLink(item, "nav-item"))}
            <div className="nav-group">Money</div>
            {MONEY.map((item) => link(item, "nav-item"))}
            <div className="nav-group">Insights</div>
            {INSIGHTS.map((item) => link(item, "nav-item"))}
            <div className="nav-group">You</div>
            {YOU.map((item) => link(item, "nav-item"))}
          </nav>

          <div className="nav-foot">
            <LookPicker compact />
            <div className="nav-foot-row">
              <Link to="/profile" className={`nav-user${path === "/profile" ? " active" : ""}`}>
                <span className="nav-avatar" aria-hidden="true">
                  {initials(user)}
                </span>
                <span className="nav-user-meta">
                  <span className="nav-user-name">{name}</span>
                  <span className="nav-user-email">{user?.email ?? ""}</span>
                </span>
              </Link>
              <button className="nav-logout" onClick={() => setConfirmingLogout(true)} aria-label="Log out" title="Log out">
                <Icon name="ic-log-out" />
              </button>
            </div>
          </div>
        </aside>

        <div className="shell-main">
          {/* A phone or a tablet: the logo, Ask AI, and the avatar that opens
              Everything, as the app has them. */}
          <header className="topbar">
            <Link to="/" className="brand-mark" aria-label="SpendLog home">
              <LogoMark size={32} />
              <span className="brand-word">SpendLog</span>
            </Link>
            <div className="topbar-end">
              <CoinsPill className="topbar-coins" />
              <Link to="/ask" className={`topbar-ask${path === "/ask" ? " active" : ""}`} aria-label="Ask AI">
                <Icon name="ic-sparkles" />
                <span>Ask AI</span>
              </Link>
              <button
                ref={menuButton}
                className="topbar-menu"
                aria-label="Open the menu: everything else"
                aria-expanded={menuOpen}
                aria-controls="app-menu"
                onClick={() => setMenuOpen(true)}
              >
                <span className="nav-avatar" aria-hidden="true">
                  {initials(user)}
                </span>
              </button>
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
          {TABS.map((item) => tabLink(item, "tabbar-item"))}
        </nav>
      </div>

      <SayToast />

      <div className={`drawer-scrim${menuOpen ? " open" : ""}`} onClick={() => setMenuOpen(false)} aria-hidden="true" />
      {/* "Everything": the places that are not on the bar, as tiles. */}
      <aside
        id="app-menu"
        className={`drawer${menuOpen ? " open" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label="Everything"
        aria-hidden={!menuOpen}
      >
        <div className="drawer-head">
          <h2 className="drawer-title">Everything</h2>
          <button ref={menuClose} className="drawer-close" aria-label="Close the menu" onClick={() => setMenuOpen(false)}>
            <Icon name="ic-x" />
          </button>
        </div>
        <div className="drawer-body">
          <Link to="/profile" className="drawer-profile">
            <span className="drawer-avatar" aria-hidden="true">
              {initials(user)}
            </span>
            <span className="drawer-who">
              <span className="drawer-name">{name}</span>
              <span className="drawer-email">{user?.email || "View profile"}</span>
            </span>
            <Icon name="ic-chevron-right" />
          </Link>

          <nav className="drawer-tiles" aria-label="Everything else">
            {EVERYTHING.map((item) => {
              const active = item.match(path);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`drawer-tile${active ? " active" : ""}`}
                  aria-current={active ? "page" : undefined}
                >
                  <span className="drawer-tile-icon" aria-hidden="true">
                    <Icon name={item.icon} />
                  </span>
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <div className="drawer-look">
            <p className="t-label">Look</p>
            <LookPicker compact />
          </div>

          <button className="btn btn-block drawer-logout" onClick={() => setConfirmingLogout(true)}>
            <Icon name="ic-log-out" /> Log out
          </button>
        </div>
        <p className="drawer-foot">
          <LogoMark size={24} /> SpendLog {__APP_VERSION__}
        </p>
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
