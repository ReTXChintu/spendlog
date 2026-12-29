import { CSSProperties, KeyboardEvent, useEffect, useRef, useState } from "react";
import { LOOKS, Look, onLookChange, setStoredLook, storedLook } from "../lib/theme";

/**
 * The three looks side by side, each drawn in its own colours: the hero
 * card, the highlight and the page. Picking one switches the whole app at
 * once and remembers it in this browser. The same picker as the phone's
 * (apps/mobile-app/lib/widgets/look_picker.dart).
 *
 * `compact` is the one in the menu: the swatches and names only.
 */
export function LookPicker({ compact = false }: { compact?: boolean }) {
  const [look, setLook] = useState<Look>(storedLook);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  // Follow a picker elsewhere on the page.
  useEffect(() => onLookChange(setLook), []);

  function pick(next: Look) {
    setStoredLook(next);
    setLook(next);
  }

  // Arrow keys move between the three, as a radio group expects.
  function onKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = (index + step + LOOKS.length) % LOOKS.length;
    pick(LOOKS[next].id);
    refs.current[next]?.focus();
  }

  return (
    <div className={`look-picker${compact ? " is-compact" : ""}`} role="radiogroup" aria-label="Look">
      {LOOKS.map((option, index) => {
        const selected = look === option.id;
        const swatch = { "--look-hero": option.hero, "--look-hi": option.hi, "--look-bg": option.bg, "--look-ln": option.ln } as CSSProperties;
        return (
          <button
            key={option.id}
            ref={(element) => {
              refs.current[index] = element;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={`${option.label}, ${option.blurb}`}
            tabIndex={selected ? 0 : -1}
            className={`look-tile${selected ? " on" : ""}`}
            onClick={() => pick(option.id)}
            onKeyDown={(event) => onKey(event, index)}
          >
            <span className="look-swatch" style={swatch} aria-hidden="true">
              <i className="look-swatch-hero" />
              <i className="look-swatch-hi" />
              <i className="look-swatch-bg" />
            </span>
            <span className="look-name">{option.label}</span>
            {!compact && <span className="look-blurb">{option.blurb}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** The old name, for anything that still imports it. */
export const ThemeToggle = LookPicker;
