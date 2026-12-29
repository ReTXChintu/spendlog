/**
 * The three looks (docs/redesign-2026-12): Pop, the default, Night and Clean.
 *
 * A look is a palette and a display face, set by stamping the root element
 * with `data-look`; the tokens for each live in index.css. The values here
 * mirror `DsColors` in apps/mobile-app/lib/theme.dart, and are only what
 * the look picker needs to draw each look's swatch in its own colours.
 */
export type Look = "pop" | "night" | "clean";

export interface LookInfo {
  id: Look;
  label: string;
  blurb: string;
  /** The swatch: the hero card, the highlight and the page, with its hairline. */
  hero: string;
  hi: string;
  bg: string;
  ln: string;
}

/** In the order Settings offers them. */
export const LOOKS: LookInfo[] = [
  { id: "pop", label: "Pop", blurb: "Bold and playful", hero: "#FF7A1A", hi: "#FFD43B", bg: "#FFF8F2", ln: "#F2DCCB" },
  { id: "night", label: "Night", blurb: "Dark and calm", hero: "#1B2634", hi: "#FFB59E", bg: "#0F1318", ln: "#303A47" },
  { id: "clean", label: "Clean", blurb: "Light and social", hero: "#D92B45", hi: "#FFE1E6", bg: "#FFFFFF", ln: "#E3E3E9" },
];

const STORAGE_KEY = "spendlog-look";
/** Before the redesign: "light" | "dark" | "system". */
const OLD_STORAGE_KEY = "spendlog-theme";

function isLook(value: string | null): value is Look {
  return value === "pop" || value === "night" || value === "clean";
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * The look this browser remembers. The first time after the redesign, the
 * old light/dark/system choice is carried over: someone who had pinned dark
 * gets Night, everyone else gets Pop.
 */
export function storedLook(): Look {
  const value = read(STORAGE_KEY);
  if (isLook(value)) return value;

  const look: Look = read(OLD_STORAGE_KEY) === "dark" ? "night" : "pop";
  try {
    localStorage.setItem(STORAGE_KEY, look);
    localStorage.removeItem(OLD_STORAGE_KEY);
  } catch {
    // Private mode: the look still applies for this visit.
  }
  return look;
}

/** Stamps the root element, and tints the browser's own chrome to match. */
export function applyLook(look: Look): void {
  const root = document.documentElement;
  root.setAttribute("data-look", look);
  root.removeAttribute("data-theme");

  const info = LOOKS.find((candidate) => candidate.id === look) ?? LOOKS[0];
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "theme-color";
    document.head.appendChild(meta);
  }
  meta.content = info.bg;
}

const CHANGE_EVENT = "spendlog-look-change";

export function setStoredLook(look: Look): void {
  try {
    localStorage.setItem(STORAGE_KEY, look);
  } catch {
    // Private mode: applied for this visit only.
  }
  applyLook(look);
  // More than one picker can be on screen (the menu and Settings); tell
  // whichever one didn't make the choice.
  window.dispatchEvent(new CustomEvent<Look>(CHANGE_EVENT, { detail: look }));
}

/** Calls back whenever the look changes; returns the unsubscribe. */
export function onLookChange(listener: (look: Look) => void): () => void {
  const handler = (event: Event) => listener((event as CustomEvent<Look>).detail);
  window.addEventListener(CHANGE_EVENT, handler);
  return () => window.removeEventListener(CHANGE_EVENT, handler);
}
