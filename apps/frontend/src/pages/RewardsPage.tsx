import { useEffect } from "react";
import { Icon } from "../components/Icon";
import { LevelHero, StreakCard } from "../components/rewards/RewardWidgets";
import { StateBlock } from "../components/States";
import { LookPicker } from "../components/ThemeToggle";
import { formatShortDate } from "../lib/format";
import { Rewards, buyFreeze, coinsText, coinsWord, loadRewards, useRewards } from "../lib/rewards";
import { say } from "../lib/say";
import "../styles/rewards.css";

/**
 * Rewards: your level and coins, streak freezes to buy with them, badges,
 * the look, and where the coins came from. The same as the phone's
 * (apps/mobile-app/lib/screens/rewards_screen.dart).
 */
export function RewardsPage() {
  const { rewards, failed } = useRewards();

  useEffect(() => {
    void loadRewards();
  }, []);

  return (
    <section className="screen rewards-screen">
      <div className="screen-header">
        <div className="screen-heading">
          <h1 className="screen-title">Rewards</h1>
          <p className="screen-sub">Coins, your streak and badges.</p>
        </div>
      </div>

      {!rewards ? (
        failed ? (
          <StateBlock
            icon="ic-wifioff"
            warn
            title="Couldn't load your rewards"
            body="The connection failed. Check your internet and try again."
            actions={
              <button className="btn btn-primary" onClick={() => void loadRewards()}>
                Retry
              </button>
            }
          />
        ) : (
          <div className="card" aria-busy="true">
            <p className="skel-caption">Counting your coins…</p>
            {[0, 1, 2, 3].map((row) => (
              <div className="skel-row" key={row}>
                <span className="skel skel-circle" />
                <span>
                  <span className="skel skel-line" style={{ width: "60%", marginBottom: 6 }} />
                  <span className="skel skel-line sm" style={{ width: "38%" }} />
                </span>
                <span />
              </div>
            ))}
          </div>
        )
      ) : (
        <div className="stack">
          <div className="rewards-grid">
            <div className="stack">
              <LevelHero rewards={rewards} />
              <StreakCard />
              <Freezes rewards={rewards} />
            </div>
            <div className="stack">
              <Badges rewards={rewards} />
              <section className="card" aria-labelledby="rewards-look-title">
                <div className="card-head">
                  <h2 id="rewards-look-title">Look</h2>
                </div>
                <LookPicker />
              </section>
            </div>
            {rewards.recent.length > 0 && (
              <div className="stack">
                <History rewards={rewards} />
              </div>
            )}
          </div>
          <p className="rewards-foot">
            Coins are points for keeping your money in order. They are not money and cannot be cashed out.
          </p>
        </div>
      )}
    </section>
  );
}

/** Streak freezes: what one does, how many are in hand, and the button to buy one. */
function Freezes({ rewards }: { rewards: Rewards }) {
  const { busy } = useRewards();
  const streak = rewards.streak;
  const full = streak.freezes >= rewards.maxFreezes;
  const short = rewards.coins < rewards.freezeCost;

  async function buy() {
    const problem = await buyFreeze();
    say(problem ?? "Freeze bought. It covers the next day you miss.");
  }

  return (
    <section className="card" aria-labelledby="freeze-title">
      <div className="card-head">
        <h2 id="freeze-title">Streak freeze</h2>
        <span className="spacer" />
        <span className="meta">{streak.freezes} in hand</span>
      </div>
      <p className="desc rewards-desc">
        A freeze covers one day you miss, so a {streak.days === 0 ? "" : `${streak.days}-day `}streak survives it. You
        can hold {rewards.maxFreezes} at most. Your best streak so far is {streak.best}{" "}
        {streak.best === 1 ? "day" : "days"}.
      </p>
      <button
        type="button"
        className="btn btn-primary btn-block"
        disabled={full || short || busy}
        onClick={buy}
        aria-describedby={!full && short ? "freeze-short" : undefined}
      >
        {full ? "You hold the most you can" : `Buy a freeze · ${coinsWord(rewards.freezeCost)}`}
      </button>
      {!full && short && (
        <p className="field-hint rewards-short" id="freeze-short">
          {coinsText(rewards.freezeCost - rewards.coins)} more coins to go.
        </p>
      )}
    </section>
  );
}

function Badges({ rewards }: { rewards: Rewards }) {
  const earned = rewards.badges.filter((badge) => badge.earned).length;
  return (
    <section className="card" aria-labelledby="badges-title">
      <div className="card-head">
        <h2 id="badges-title">Badges</h2>
        <span className="spacer" />
        <span className="meta">
          {earned} of {rewards.badges.length}
        </span>
      </div>
      <ul className="badge-list">
        {rewards.badges.map((badge) => (
          <li key={badge.id} className="badge-row">
            <span className={`reward-disc sm${badge.earned ? "" : " is-locked"}`} aria-hidden="true">
              <Icon name={badge.earned ? "ic-trophy" : "ic-lock"} />
            </span>
            <span className="badge-main">
              <span className="badge-name">{badge.name}</span>
              <span className="badge-how">{badge.how}</span>
            </span>
            {badge.earned ? <span className="badge badge-good">Earned</span> : <span className="sr-only">Not earned yet</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function History({ rewards }: { rewards: Rewards }) {
  return (
    <section className="card" aria-labelledby="lately-title">
      <div className="card-head">
        <h2 id="lately-title">Lately</h2>
        <span className="spacer" />
        <span className="meta">{coinsText(rewards.week.earned)} earned this week</span>
      </div>
      <ul className="lately-list">
        {rewards.recent.map((entry, index) => (
          <li key={`${entry.kind}-${entry.day}-${index}`} className="lately-row">
            <span className="lately-main">
              <span className="lately-label">{entry.label}</span>
              {entry.day && <span className="lately-day">{formatShortDate(`${entry.day}T12:00:00+05:30`)}</span>}
            </span>
            <span className={`lately-coins num${entry.coins > 0 ? " is-in" : ""}`}>
              {entry.coins > 0 ? "+" : ""}
              {coinsText(entry.coins)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
