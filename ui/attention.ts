// Colour on the right panel: one set of four tones that say how much a widget needs the user, the
// same words the sidebar's session status already uses, so a hue means one thing across the app. The tone always travels with its words: a folded bar inks the
// phrase that earned it ("3 overdue"), and only the two tones that ask for action draw an edge.

/**
 * down: late, past its time (an overdue task, a deadline inside a week).
 * warn: waiting on the user (a question, the check-in), or the backend out of reach.
 * accent: happening now (the event on right now or starting within 15 minutes).
 * up: done or on track (a goal met this week, every habit ticked).
 */
export type Tone = "down" | "warn" | "accent" | "up";

/** One phrase of a folded widget's bar, inked when it carries a tone. */
export interface Seg {
  text: string;
  tone?: Tone | undefined;
}

const RANK: Record<Tone, number> = { down: 4, warn: 3, accent: 2, up: 1 };

/** The loudest tone on a bar, or null when the bar is all plain words. */
export function loudest(bar: Seg[]): Tone | null {
  let best: Tone | null = null;
  for (const s of bar)
    if (s.tone && (!best || RANK[s.tone] > RANK[best])) best = s.tone;
  return best;
}

/** Only late and waiting draw the 3 px edge; good news and "now" stay as inked words. */
export function edgeOf(bar: Seg[]): "down" | "warn" | null {
  const t = loudest(bar);
  return t === "down" || t === "warn" ? t : null;
}

/**
 * The bar in reading order: a phrase that asks for action (late or waiting) leads, so a narrow
 * panel truncates the plain facts after it rather than the one thing that needs the user.
 */
export function ordered(bar: Seg[]): Seg[] {
  const urgent = (s: Seg) => s.tone === "down" || s.tone === "warn";
  return [...bar.filter(urgent), ...bar.filter((s) => !urgent(s))];
}

/** The bar as plain text, for its tooltip and for tests. */
export function plain(bar: Seg[]): string {
  return bar
    .map((s) => s.text)
    .filter(Boolean)
    .join(" · ");
}

/** A bar from phrases, dropping the empty ones. */
export function bar(...segs: (Seg | string | false | null | undefined)[]): Seg[] {
  const out: Seg[] = [];
  for (const s of segs) {
    if (!s) continue;
    const seg = typeof s === "string" ? { text: s } : s;
    if (seg.text) out.push(seg);
  }
  return out;
}

/** The backend out of reach, as the last phrase of a bar. */
export const OFFLINE: Seg = { text: "offline", tone: "warn" };

/** Minutes until an event starts, negative once it has; "now" covers 15 minutes either side. */
export function soon(startIso: string, now = Date.now()): Tone | null {
  const min = (new Date(startIso).getTime() - now) / 60_000;
  return min <= 15 && min >= -15 ? "accent" : null;
}
