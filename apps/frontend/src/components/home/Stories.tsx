import { useCallback, useEffect, useRef, useState } from "react";
import { formatMoneyShort, formatShortDate, istToday } from "../../lib/format";
import { Rewards } from "../../lib/rewards";
import { DashboardData, MonthPace } from "../../types";
import { Icon } from "../Icon";
import "../../styles/rewards.css";

/**
 * The morning's stories on Home: a row of rings, each a thing worth
 * knowing today, said in a sentence, with one thing to do about it.
 *
 * The same stories, rules and wording as the phone's
 * (apps/mobile-app/lib/widgets/home/stories.dart). Nothing here is
 * fetched: a story only repeats, in plainer words, a figure that is on
 * the screen below it.
 */

export interface Story {
  /** Stable for the day, so a story that was opened stays marked as seen. */
  id: string;
  /** Under the ring on Home. */
  label: string;
  icon: string;
  kicker: string;
  title: string;
  body: string;
  /** The button's words; with no `onAction` it just closes the story. */
  action: string;
  onAction?: () => void;
}

/** Where a story's button goes. Every one is optional: a story whose place cannot be opened from here is still worth reading. */
export interface StoryActions {
  onBudget?: () => void;
  onCheckIn?: () => void;
  onBills?: () => void;
  onSort?: () => void;
  onPlay?: () => void;
  onDeals?: () => void;
  onInsights?: () => void;
}

/**
 * What the pace means for the rest of the month, in one sentence. Said as
 * an instruction rather than a statistic: "keep to ₹300 a day" is something
 * to do at the till. The daily figure already has the bills still due set
 * aside, so keeping to it is enough.
 */
export function paceMessage(pace: MonthPace): string {
  const days = pace.daysLeft;
  const span = days <= 1 ? "for today" : `for the next ${days} days`;
  const safe = formatMoneyShort(pace.safeDailyMinor);
  const runOut = pace.runOutOn ? formatShortDate(`${pace.runOutOn}T12:00:00+05:30`) : "";

  if (pace.status === "over") {
    const over = -pace.remainingMinor;
    return over > 0
      ? `Over budget by ${formatMoneyShort(over)}. Anything more comes out of savings, so hold off on whatever can wait.`
      : "The budget is used up. Anything more comes out of savings, so hold off on whatever can wait.";
  }
  if (pace.status === "high") {
    if (pace.safeDailyMinor <= 0) {
      return `Pace is high — slow down. What's left is spoken for by bills still due${
        runOut ? `, and at this rate it runs out by ${runOut}` : ""
      }.`;
    }
    return runOut
      ? `Pace is high — slow down. Keep to ${safe}/day or you'll run out by ${runOut}.`
      : `Pace is high — slow down. Keep to ${safe}/day ${span} to stay inside the budget.`;
  }
  return `On track · ${safe}/day is safe ${span}`;
}

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

/** Today's stories, most useful first, from what the dashboard and the rewards already know. */
export function storiesFor(data: DashboardData, rewards: Rewards | null, go: StoryActions): Story[] {
  const stories: Story[] = [];
  const budget = data.budget;
  const pace = budget?.pace ?? null;

  if (budget && budget.configured && pace && budget.month.isCurrent) {
    const over = pace.status === "over";
    stories.push({
      id: "budget",
      label: "Today",
      icon: "ic-target",
      kicker: "Your budget",
      title: over
        ? "The budget is used up"
        : pace.safeDailyMinor > 0
          ? `${formatMoneyShort(pace.safeDailyMinor)} is safe today`
          : "Nothing spare today",
      body: paceMessage(pace),
      action: "See my budget",
      onAction: go.onBudget,
    });
  }

  if (rewards) {
    const streak = rewards.streak;
    stories.push({
      id: "streak",
      label: "Streak",
      icon: "ic-flame",
      kicker: "Streak",
      title: streak.days === 0 ? "Start a streak today" : `${streak.days} ${plural(streak.days, "day", "days")} in a row`,
      body: streak.checkedInToday
        ? `Checked in for today. Your best so far is ${streak.best} ${plural(streak.best, "day", "days")}.`
        : streak.days === 0
          ? "One tap a day. It earns 10 coins, and the days add up."
          : "One tap keeps it going, and earns 10 coins.",
      action: streak.checkedInToday ? "Nice" : "Check in",
      onAction: streak.checkedInToday ? undefined : go.onCheckIn,
    });
  }

  if (data.bills.length > 0) {
    const bill = data.bills[0];
    const days = bill.daysUntilDue;
    const when =
      days === null
        ? "It is waiting to be paid."
        : days < 0
          ? `It was due ${-days} ${plural(-days, "day", "days")} ago.`
          : days === 0
            ? "It is due today."
            : `It is due in ${days} ${plural(days, "day", "days")}.`;
    stories.push({
      id: `bill-${bill.statementId}`,
      label: "Bills",
      icon: "ic-credit-card",
      kicker: "Heads up",
      title: `${bill.cardName} bill ${formatMoneyShort(bill.totalDueMinor)}`,
      body: `${when} Paid on time, the bank earns nothing extra from you.`,
      action: "See payments",
      onAction: go.onBills,
    });
  }

  if (data.needsCategory.yesterday > 0) {
    const count = data.needsCategory.yesterday;
    stories.push({
      id: "sort",
      label: "To name",
      icon: "ic-tag",
      kicker: "Yesterday",
      title: `${count} ${plural(count, "spend wants", "spends want")} a name`,
      body: "A minute of clicking. 5 coins for each, and 30 more for clearing the day.",
      action: "Name them",
      onAction: go.onSort,
    });
  }

  if (rewards && rewards.league.length > 1) {
    const [first, second] = rewards.league;
    const gap = first.coins - second.coins;
    stories.push({
      id: "league",
      label: "Family",
      icon: "ic-users",
      kicker: "Family league",
      title: gap === 0 ? "It is neck and neck" : first.me ? `You lead by ${gap}` : `${first.name} leads by ${gap}`,
      body: first.me
        ? `Coins earned this week. ${second.name} is right behind you.`
        : "Coins earned this week. A check-in and a few named spends would close it.",
      action: "Open Play",
      onAction: go.onPlay,
    });
  }

  if (data.expiringPerks.length > 0) {
    const count = data.expiringPerks.length;
    stories.push({
      id: "deals",
      label: "Deals",
      icon: "ic-tag",
      kicker: "Ending soon",
      title: `${count} ${plural(count, "perk is", "perks are")} about to expire`,
      body: data.expiringPerks[0].title ?? "",
      action: "See deals",
      onAction: go.onDeals,
    });
  }

  const month = data.monthSoFar;
  if (month.spentMinor > 0) {
    const change = month.changeMinor;
    stories.push({
      id: "month",
      label: "Month",
      icon: "ic-bar-chart",
      kicker: "This month",
      title: `${formatMoneyShort(month.spentMinor)} spent so far`,
      body:
        change === 0 || month.previousMinor === 0
          ? `Day ${month.dayOfMonth} of the month.`
          : `${formatMoneyShort(Math.abs(change))} ${change < 0 ? "less" : "more"} than this point last month.`,
      action: "See insights",
      onAction: go.onInsights,
    });
  }

  return stories;
}

/** Kept as today's date and what was opened; yesterday's is dropped. */
const SEEN_KEY = "spendlog-stories-seen";

function readSeen(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "null") as { day?: string; ids?: string[] } | null;
    return saved && saved.day === istToday() && Array.isArray(saved.ids) ? saved.ids : [];
  } catch {
    return [];
  }
}

/** The row of rings on Home. A ring is bright until its story is opened today, then quiet. */
export function StoriesRow({ stories }: { stories: Story[] }) {
  const [seen, setSeen] = useState<string[]>(readSeen);
  const [openAt, setOpenAt] = useState<number | null>(null);
  const rings = useRef<(HTMLButtonElement | null)[]>([]);

  const markSeen = useCallback((id: string) => {
    setSeen((current) => {
      if (current.includes(id)) return current;
      const next = [...current, id];
      try {
        localStorage.setItem(SEEN_KEY, JSON.stringify({ day: istToday(), ids: next }));
      } catch {
        // Private mode: seen for this visit only.
      }
      return next;
    });
  }, []);

  if (stories.length === 0) return null;

  return (
    <section className="stories" aria-label="Today's stories">
      <ul className="stories-row">
        {stories.map((story, index) => {
          const wasSeen = seen.includes(story.id);
          return (
            <li key={story.id}>
              <button
                type="button"
                ref={(element) => {
                  rings.current[index] = element;
                }}
                className={`story-ring${wasSeen ? " is-seen" : ""}`}
                onClick={() => setOpenAt(index)}
                aria-label={`${story.label}: ${story.title}${wasSeen ? ", seen" : ""}`}
              >
                <span className="story-ring-disc" aria-hidden="true">
                  <span>
                    <Icon name={story.icon} />
                  </span>
                </span>
                <span className="story-ring-label" aria-hidden="true">
                  {story.label}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {openAt !== null && (
        <StoryViewer
          stories={stories}
          start={Math.min(openAt, stories.length - 1)}
          onSeen={markSeen}
          onClose={(at) => {
            setOpenAt(null);
            // Back to the ring of the story that was showing.
            rings.current[at]?.focus();
          }}
        />
      )}
    </section>
  );
}

/**
 * One story at a time, on the hero colour. Next (or the story's own
 * button) moves on; nothing advances by itself, so there is time to read.
 * A centred card on a wide screen, the whole screen on a phone.
 */
function StoryViewer({
  stories,
  start,
  onSeen,
  onClose,
}: {
  stories: Story[];
  start: number;
  onSeen: (id: string) => void;
  /** Told which story was showing, so focus can go back to its ring. */
  onClose: (at: number) => void;
}) {
  const [at, setAt] = useState(start);
  const mainButton = useRef<HTMLButtonElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  // The list can shrink under an open viewer (a check-in changes a story).
  const index = Math.min(at, stories.length - 1);
  const story = stories[index];
  const last = index === stories.length - 1;

  useEffect(() => onSeen(story.id), [story.id, onSeen]);
  useEffect(() => mainButton.current?.focus(), []);

  const go = useCallback(
    (to: number) => {
      if (to < 0) return;
      if (to >= stories.length) return onClose(index);
      setAt(to);
    },
    [stories.length, index, onClose]
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose(index);
      else if (event.key === "ArrowRight") go(index + 1);
      else if (event.key === "ArrowLeft") go(index - 1);
      else if (event.key === "Tab") {
        // Keep Tab inside the story while it is open.
        const items = panel.current?.querySelectorAll<HTMLElement>("button:not(:disabled)");
        if (!items || items.length === 0) return;
        const first = items[0];
        const final = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          final.focus();
        } else if (!event.shiftKey && document.activeElement === final) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [go, index, onClose]);

  return (
    <div
      className="overlay story-overlay"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose(index);
      }}
    >
      <div ref={panel} className="story on-hero" role="dialog" aria-modal="true" aria-label={`${story.kicker}: ${story.title}`}>
        <div className="story-segments" aria-hidden="true">
          {stories.map((item, i) => (
            <span key={item.id} className={i <= index ? "is-on" : ""} />
          ))}
        </div>
        <div className="story-top">
          <span className="story-kicker">
            SpendLog · {story.kicker}
            <span className="sr-only">
              , story {index + 1} of {stories.length}
            </span>
          </span>
          <button type="button" className="story-close" onClick={() => onClose(index)} aria-label="Close the story">
            <Icon name="ic-x" />
          </button>
        </div>

        <div className="story-body" aria-live="polite">
          <span className="story-icon" aria-hidden="true">
            <Icon name={story.icon} />
          </span>
          <h2 className="story-title">{story.title}</h2>
          <p className="story-text">{story.body}</p>
        </div>

        <button
          ref={mainButton}
          type="button"
          className="story-action"
          onClick={() => {
            const action = story.onAction;
            onClose(index);
            action?.();
          }}
        >
          {story.action}
        </button>
        <div className="story-steps">
          <button type="button" className="story-step" disabled={index === 0} onClick={() => go(index - 1)}>
            Back
          </button>
          <button type="button" className="story-step" onClick={() => go(index + 1)}>
            {last ? "Done" : "Next"}
          </button>
        </div>
      </div>
    </div>
  );
}
