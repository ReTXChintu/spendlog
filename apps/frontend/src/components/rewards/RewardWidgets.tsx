import { Link, useNavigate } from "react-router-dom";
import { DayState, Rewards, checkIn, coinsText, coinsWord, currentStreak, useRewards } from "../../lib/rewards";
import { say } from "../../lib/say";
import { Icon } from "../Icon";
import "../../styles/rewards.css";

/**
 * The pieces rewards are shown with, shared by the shell, Home, Play and
 * the Rewards page: the coin pill, the streak card, the level hero, today's
 * quests and the family league. They mirror the phone's
 * (apps/mobile-app/lib/widgets/rewards/reward_widgets.dart), wording
 * included.
 */

/** Where the sorter lives; the quest, Home and Spends all send you here. */
export const SORTER_PATH = "/sorter";

/** Checks in for today and says what it earned, wherever it was pressed. */
export async function checkInAndSay(): Promise<void> {
  const earned = await checkIn();
  if (earned === null) return say("Couldn't reach the server. Try again.");
  if (earned === 0) return say("Already checked in today.");
  // Read after the check-in, so the day count is the new one.
  say(`+${coinsWord(earned)} · day ${currentStreak()} is yours`);
}

/** The coin balance as a pill, for the shell. It opens Rewards. */
export function CoinsPill({ className = "" }: { className?: string }) {
  const { rewards } = useRewards();
  // Nothing to show until the server has answered once.
  if (!rewards) return null;
  return (
    <Link
      to="/rewards"
      className={`reward-pill ${className}`.trim()}
      aria-label={`${coinsWord(rewards.coins)}. Open rewards.`}
      title="Your coins and rewards"
    >
      <Icon name="ic-coin" />
      <span className="num" aria-hidden="true">
        {coinsText(rewards.coins)}
      </span>
    </Link>
  );
}

/** The streak as a pill beside the coins. It opens Play. */
export function StreakPill({ className = "" }: { className?: string }) {
  const { rewards } = useRewards();
  if (!rewards) return null;
  const days = rewards.streak.days;
  return (
    <Link
      to="/play"
      className={`reward-pill ${className}`.trim()}
      aria-label={`${days}-day streak${rewards.streak.checkedInToday ? "" : ", not checked in today"}. Open Play.`}
      title="Your streak"
    >
      <Icon name="ic-flame" />
      <span className="num" aria-hidden="true">
        {days} {days === 1 ? "day" : "days"}
      </span>
    </Link>
  );
}

const DAY_SAID: Record<DayState, string> = {
  done: "checked in",
  frozen: "covered by a freeze",
  today: "today",
  missed: "missed",
  ahead: "still to come",
};

/**
 * The streak: how many days in a row, this week at a glance, and today's
 * check-in while it is still to do.
 */
export function StreakCard() {
  const { rewards, busy } = useRewards();
  if (!rewards) return null;
  const streak = rewards.streak;
  const note = streak.checkedInToday
    ? "Checked in. Come back tomorrow."
    : streak.atRisk
      ? "Check in today to keep it going."
      : "Check in to start a streak.";

  return (
    <section className="card streak-card" aria-labelledby="streak-title">
      <div className="streak-head">
        <span className="reward-disc" aria-hidden="true">
          <Icon name="ic-flame" />
        </span>
        <div className="streak-titles">
          <h2 className="streak-title" id="streak-title">
            {streak.days === 1 ? "1-day streak" : `${streak.days}-day streak`}
          </h2>
          <p className="streak-note">{note}</p>
        </div>
        {streak.freezes > 0 && (
          <span className="badge badge-ac">
            {streak.freezes} {streak.freezes === 1 ? "freeze" : "freezes"}
          </span>
        )}
      </div>

      {streak.week.length > 0 && (
        <ol className="streak-week" aria-label="This week">
          {streak.week.map((day) => (
            <li key={day.day} className={`streak-day is-${day.state}`} aria-label={`${weekdayName(day.day)}, ${DAY_SAID[day.state]}`}>
              <span aria-hidden="true">{day.label}</span>
            </li>
          ))}
        </ol>
      )}

      {!streak.checkedInToday && (
        <button type="button" className="btn btn-primary btn-block" disabled={busy} onClick={checkInAndSay}>
          Check in for today · +10 coins
        </button>
      )}
    </section>
  );
}

/** "Monday" for a YYYY-MM-DD day. The strip's letters alone say M, T, W, T… */
function weekdayName(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", timeZone: "UTC" });
}

/**
 * The level, on the hero colour: where you are, your coins, and how far
 * the next level is. `linked` adds the button to the Rewards page; it is
 * left out on that page itself.
 */
export function LevelHero({ rewards, linked = false }: { rewards: Rewards; linked?: boolean }) {
  const level = rewards.level;
  const share = Math.max(3, Math.min(100, level.progress * 100));
  return (
    <section className="level-hero on-hero" aria-label={`Level ${level.number}, ${level.name}. ${coinsWord(rewards.coins)}.`}>
      <div className="level-head">
        <span className="level-eyebrow">
          Level {level.number} · {level.name}
        </span>
        {linked && (
          <Link className="hero-edit" to="/rewards">
            Rewards
          </Link>
        )}
      </div>
      <div className="level-coins">{coinsWord(rewards.coins)}</div>
      <div
        className="level-bar"
        role="img"
        aria-label={
          level.next === null ? "At the top level" : `${Math.round(level.progress * 100)}% of the way to level ${level.number + 1}`
        }
      >
        <span style={{ width: `${share}%` }} />
      </div>
      <p className="level-next num">
        {level.next === null ? "You are at the top level." : `${coinsWord(level.toNext)} to Level ${level.number + 1}`}
      </p>
    </section>
  );
}

/** Today's three quests. A quest that can be done from here is a button. */
export function QuestsCard({ rewards }: { rewards: Rewards }) {
  const navigate = useNavigate();
  const { busy } = useRewards();
  const left = rewards.quests.filter((quest) => !quest.done).length;

  return (
    <section className="card quests-card" aria-labelledby="quests-title">
      <div className="card-head">
        <h2 id="quests-title">Today's quests</h2>
        <span className="spacer" />
        <span className="meta">{left === 0 ? "All done" : `${left} to go`}</span>
      </div>
      <ul className="quest-list">
        {rewards.quests.map((quest) => {
          const act =
            quest.done
              ? null
              : quest.id === "checkin"
                ? () => {
                    if (!busy) void checkInAndSay();
                  }
                : quest.id === "sort"
                  ? () => navigate(SORTER_PATH)
                  : null;
          const body = (
            <>
              <span className={`quest-mark${quest.done ? " is-done" : ""}`} aria-hidden="true">
                {quest.done && <Icon name="ic-check" />}
              </span>
              <span className="quest-main">
                <span className="quest-title">{quest.title}</span>
                <span className="quest-note">{quest.note}</span>
              </span>
              <span className={`badge ${quest.done ? "badge-neutral" : "badge-ac"} num`}>+{quest.coins}</span>
              {act && <Icon name="ic-chevron-right" className="quest-go" />}
            </>
          );
          return (
            <li key={quest.id}>
              {act ? (
                <button
                  type="button"
                  className="quest-row"
                  onClick={act}
                  aria-label={`${quest.title}. ${quest.note} Worth ${coinsWord(quest.coins)}.`}
                >
                  {body}
                </button>
              ) : (
                <div className="quest-row">
                  {body}
                  {quest.done && <span className="sr-only">Done</span>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The family league: everyone with a login, by coins earned this week. */
export function LeagueCard({ league }: { league: Rewards["league"] }) {
  const top = league.reduce((most, row) => Math.max(most, row.coins), 0);
  return (
    <section className="card league-card" aria-labelledby="league-title">
      <div className="card-head">
        <h2 id="league-title">Family league</h2>
        <span className="spacer" />
        <span className="meta">Coins this week</span>
      </div>
      <ol className="league-list">
        {league.map((row, index) => (
          <li key={`${row.name}-${index}`} className={`league-row${row.me ? " is-me" : ""}`}>
            <div className="league-line">
              <span className="league-rank num">#{index + 1}</span>
              <span className="league-name">{row.name}</span>
              <span className="league-coins num">{coinsText(row.coins)}</span>
            </div>
            <span className="meter league-meter" aria-hidden="true">
              <span className="meter-fill" style={{ width: `${top === 0 ? 0 : (row.coins / top) * 100}%` }} />
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * The top of Play, and of anywhere else that wants all of it: the level and
 * coins, the streak, today's quests, and the family league when there is
 * one. While the first read is on its way it says so; if that read failed,
 * it says that instead.
 */
export function RewardsLoading({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  if (failed) {
    return (
      <div className="callout callout-warn" role="alert">
        <Icon name="ic-alert-triangle" />
        <span className="callout-body">Couldn't load your coins and quests.</span>
        <button className="link-button" onClick={onRetry}>
          Try again
        </button>
      </div>
    );
  }
  return (
    <div className="card" aria-busy="true">
      <p className="skel-caption">Counting your coins…</p>
      {[0, 1, 2].map((row) => (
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
  );
}
