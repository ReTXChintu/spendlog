import { hush, useSaid } from "../lib/say";
import { Icon } from "./Icon";

/** The line being said just now (lib/say.ts), as a toast in the shell. */
export function SayToast() {
  const line = useSaid();
  return (
    // Always in the page, so a screen reader hears a line when one arrives.
    <div className="say-dock" role="status" aria-live="polite">
      {line && (
        <div className="toast say-toast" key={line.id}>
          <span className="toast-text">{line.text}</span>
          <button className="toast-action say-close" onClick={hush} aria-label="Dismiss">
            <Icon name="ic-x" />
          </button>
        </div>
      )}
    </div>
  );
}
