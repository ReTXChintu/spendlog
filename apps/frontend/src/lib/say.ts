import { useSyncExternalStore } from "react";

/**
 * One short line said at the bottom of the screen and then gone: what a
 * check-in earned, that a freeze was bought. The web's snackbar. Only the
 * latest line shows; the shell draws it (components/SayToast.tsx).
 */

interface Line {
  id: number;
  text: string;
}

let line: Line | null = null;
let timer: number | undefined;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

/** Says a line for a few seconds. A new line replaces the one showing. */
export function say(text: string, forMs = 4500): void {
  window.clearTimeout(timer);
  line = { id: (line?.id ?? 0) + 1, text };
  emit();
  timer = window.setTimeout(hush, forMs);
}

/** Takes the line away now. */
export function hush(): void {
  window.clearTimeout(timer);
  if (line === null) return;
  line = null;
  emit();
}

export function useSaid(): Line | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => line
  );
}
