import { Icon } from "../components/Icon";
import { StateBlock } from "../components/States";
import { formatMoneyShort } from "../lib/format";
import { Loading, formatIsoDay, useLoad } from "./investments/kit";
import "../styles/play.css";

/** A game as GET /savings-games sends it (gameView in the server's savingsGames.service.ts): what this page reads of it. */
interface SavingsGame {
  id: string;
  kind: string;
  name: string;
  /** A board of tiles for one calendar year; otherwise an amount game, running until left. */
  isTile: boolean;
  year: number | null;
  startedOn: string;
  accountLabel: string | null;
  status: "UPCOMING" | "RUNNING" | "OVER" | "LEFT";
  isComplete: boolean;
  /** Tile games: the board. Zero for an amount game. */
  tiles: number;
  totalMinor: number;
  leftMinor: number;
  /** Tiles paid, or for an amount game the transfers it holds. */
  paidCount: number;
  savedMinor: number;
  /** The server's own one-line standing, e.g. "₹12,400 of ₹66,795 · 61 of 365 tiles". */
  summary: string | null;
}

interface SavingsGames {
  kinds: { kind: string; name: string; blurb: string; isTile: boolean }[];
  games: SavingsGame[];
}

const STATUS: Record<SavingsGame["status"], { label: string; badge: string }> = {
  UPCOMING: { label: "Not started yet", badge: "badge-neutral" },
  RUNNING: { label: "Running", badge: "badge-good" },
  OVER: { label: "Finished", badge: "badge-neutral" },
  LEFT: { label: "Left", badge: "badge-neutral" },
};

/**
 * Play: the savings games, and what they are worth so far.
 *
 * Read-only here. A game is joined and played from the phone app, where a
 * transfer into savings is matched to its tiles the moment the bank's
 * message arrives; this page shows where each one stands.
 */
export function PlayPage() {
  const { data, failed, reload } = useLoad<SavingsGames>("/savings-games");

  const games = data?.games ?? [];
  const live = games.filter((game) => game.status === "RUNNING" || game.status === "UPCOMING");
  const past = games.filter((game) => game.status === "OVER" || game.status === "LEFT");
  // An amount game is one game, running until left; a tile game is one a
  // year. Either way a kind with a live game is not offered again here.
  const liveKinds = new Set(live.map((game) => game.kind));
  const others = (data?.kinds ?? []).filter((kind) => !liveKinds.has(kind.kind));
  const savedMinor = games.reduce((sum, game) => sum + game.savedMinor, 0);

  return (
    <section className="screen play">
      <div className="screen-header">
        <div className="screen-heading">
          <h1 className="screen-title">Play</h1>
          <p className="screen-sub">Savings games that turn putting money away into a habit.</p>
        </div>
      </div>

      <div className="stack">
        <RewardsSlot />

        <p className="callout callout-info play-phone">
          <Icon name="ic-phone" />
          <span className="callout-body">
            Games are joined and played from the SpendLog phone app. This page shows where each one stands.
          </span>
        </p>

        {!data ? (
          <Loading failed={failed} onRetry={reload} />
        ) : (
          <>
            {games.length === 0 ? (
              <StateBlock
                icon="ic-trophy"
                title="No savings game yet"
                body="Start one from the Play tab of the phone app. Every transfer into your savings account then fills it in, and its progress shows here."
              />
            ) : (
              <>
                <div className="stat-tiles">
                  <div className="stat-tile">
                    <p className="label">
                      <Icon name="ic-piggy-bank" /> Saved through games
                    </p>
                    <div className="value num">{formatMoneyShort(savedMinor)}</div>
                    <div className="foot">Across every game, past ones included</div>
                  </div>
                  <div className="stat-tile">
                    <p className="label">
                      <Icon name="ic-trophy" /> Games running
                    </p>
                    <div className="value num">{live.length}</div>
                    <div className="foot">
                      {past.length === 0 ? "None finished or left yet" : `${past.length} finished or left`}
                    </div>
                  </div>
                </div>

                {live.length > 0 && (
                  <section aria-labelledby="play-live-title" className="play-section">
                    <h2 className="section-title" id="play-live-title">
                      Your games
                    </h2>
                    <div className="play-grid">
                      {live.map((game) => (
                        <GameCard key={game.id} game={game} />
                      ))}
                    </div>
                  </section>
                )}

                {past.length > 0 && (
                  <section aria-labelledby="play-past-title" className="play-section">
                    <h2 className="section-title" id="play-past-title">
                      Finished and left
                    </h2>
                    <div className="play-grid">
                      {past.map((game) => (
                        <GameCard key={game.id} game={game} />
                      ))}
                    </div>
                  </section>
                )}
              </>
            )}

            {others.length > 0 && (
              <section aria-labelledby="play-more-title" className="play-section">
                <h2 className="section-title" id="play-more-title">
                  Games you can start
                </h2>
                <div className="play-grid">
                  {others.map((kind) => (
                    <div className="card card-dashed play-kind" key={kind.kind}>
                      <span className="icon-tile tile-neutral" aria-hidden="true">
                        <Icon name={kind.isTile ? "ic-calendar" : "ic-piggy-bank"} />
                      </span>
                      <div className="play-kind-main">
                        <h3 className="play-kind-name">{kind.name}</h3>
                        <p className="play-kind-blurb">{kind.blurb}</p>
                        <p className="play-kind-how">Start it from the phone app.</p>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </section>
  );
}

/**
 * COINS, STREAK AND QUESTS GO HERE.
 *
 * This is the place kept for them at the top of Play. The server side
 * (coins and levels, the daily streak, daily quests) is being built
 * separately and has no endpoints to read yet, so nothing is fetched and
 * no figure is shown: three quiet tiles that say what is coming. When the
 * endpoints exist, load them here and replace each tile's body.
 */
function RewardsSlot() {
  const coming = [
    { icon: "ic-coin", title: "Coins", body: "Earned for keeping up with your money." },
    { icon: "ic-flame", title: "Streak", body: "The days in a row you checked in." },
    { icon: "ic-list-checks", title: "Quests", body: "A few small jobs each day." },
  ];
  return (
    <div className="play-rewards" role="group" aria-label="Coins, streak and quests: coming soon">
      {coming.map((item) => (
        <div className="play-reward" key={item.title}>
          <span className="play-reward-icon" aria-hidden="true">
            <Icon name={item.icon} />
          </span>
          <div className="play-reward-main">
            <div className="play-reward-title">
              {item.title} <span className="badge badge-hi">Coming soon</span>
            </div>
            <p className="play-reward-body">{item.body}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

/** One game: its name, where it stands, and how far along it is. */
function GameCard({ game }: { game: SavingsGame }) {
  const status = game.isComplete ? { label: "Complete", badge: "badge-good" } : STATUS[game.status];
  const share = game.isTile && game.totalMinor > 0 ? Math.min(100, (game.savedMinor / game.totalMinor) * 100) : null;
  const title = game.isTile && game.year ? `${game.name} ${game.year}` : game.name;

  return (
    <article className="card play-game" aria-label={`${title}: ${status.label}`}>
      <div className="play-game-head">
        <span className="icon-tile tile-ac" aria-hidden="true">
          <Icon name={game.isTile ? "ic-calendar" : "ic-piggy-bank"} />
        </span>
        <div className="play-game-titles">
          <h3 className="play-game-name">{title}</h3>
          <p className="play-game-sub">
            {game.status === "UPCOMING" ? "Starts" : "Started"} {formatIsoDay(game.startedOn)}
            {game.accountLabel ? ` · into ${game.accountLabel}` : ""}
          </p>
        </div>
        <span className={`badge ${status.badge}`}>{status.label}</span>
      </div>

      <div className="play-game-figure">
        <span className="play-game-saved">{formatMoneyShort(game.savedMinor)}</span>
        <span className="play-game-of num">
          {game.isTile ? `of ${formatMoneyShort(game.totalMinor)}` : "moved to savings"}
        </span>
      </div>

      {share !== null && (
        <div
          className="meter play-game-meter"
          role="img"
          aria-label={`${Math.round(share)}% saved: ${game.paidCount} of ${game.tiles} tiles paid`}
        >
          <div className="meter-fill" style={{ width: `${share}%` }} />
        </div>
      )}

      <p className="play-game-foot num">
        {game.isTile
          ? `${game.paidCount} of ${game.tiles} tiles paid · ${
              game.leftMinor > 0 ? `${formatMoneyShort(game.leftMinor)} to go` : "all of it saved"
            }`
          : game.paidCount === 0
            ? "No transfer counted yet"
            : `${game.paidCount} ${game.paidCount === 1 ? "transfer" : "transfers"} counted`}
      </p>
    </article>
  );
}
