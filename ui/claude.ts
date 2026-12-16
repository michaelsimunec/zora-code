// What Claude Code says about itself through the terminal. Claude Code 2.1.268 sets the window
// title with OSC 0: "✳ <title>" while it waits for input, a spinner glyph ("◐ <title>", "◑ ...")
// while it works, where <title> is "Claude Code" or its own name for the task.

export type Activity = "working" | "idle";

const SPINNER = /^[⠀-⣿◐-◓◴-◷·✢✶✻✽*]$/u;

export function activityOf(title: string): Activity | null {
  const first = [...title.trim()][0];
  if (!first) return null;
  if (first === "✳") return "idle";
  return SPINNER.test(first) ? "working" : null;
}

/** The task name Claude Code gives the session, without the glyph; null for the generic one. */
export function taskOf(title: string): string | null {
  const t = [...title.trim()];
  if (!t.length || !activityOf(title)) return null;
  const rest = t.slice(1).join("").trim();
  return rest && rest !== "Claude Code" ? rest : null;
}

export function relTime(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const days = Math.round(s / 86400);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function minutesLeft(iso: string | null, now = Date.now()): number {
  return iso ? Math.max(0, Math.ceil((Date.parse(iso) - now) / 60_000)) : 0;
}

/** How long a closed session has left, short: "12 m", "5 h", "2 d", or "no limit" while there is none. */
export function leftLabel(iso: string | null, now = Date.now()): string {
  if (!iso) return "no limit";
  const m = minutesLeft(iso, now);
  if (m < 90) return `${m} m`;
  if (m < 60 * 36) return `${Math.round(m / 60)} h`;
  return `${Math.round(m / 60 / 24)} d`;
}

/** The same choice in words, for the setting: 30 minutes, a day, three days, or no limit. */
export function detachLabel(minutes: number): string {
  if (!minutes) return "No limit";
  if (minutes < 60) return `${minutes} minutes`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} hours`;
  const d = Math.round(minutes / 60 / 24);
  return d === 1 ? "1 day" : `${d} days`;
}
