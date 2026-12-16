// Zora Code's own settings, in settings.json in the data folder. Only what the user changes from the
// page lives here; everything else comes from the environment.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

export interface Settings {
  /** How long a closed tab's session keeps running, in minutes; 0 means until the user ends it. */
  detach_minutes: number;
  /**
   * Ship when a Claude Code session ends with changes in its folder: the checks, the commit, the
   * push, and the folder's own deploy. Off until the user turns it on, because a push and a deploy
   * leave this machine.
   */
  auto_ship: boolean;
  /**
   * The right panel's widgets, their order, and which are folded. Kept as the page sent
   * it; the page makes it whole again on reading, so an old or damaged value only resets the panel.
   */
  panel?: unknown;
  /** Which version of the default order the saved panel was last put in (1 when unset). */
  panel_order?: number;
}

/** What the page offers, in minutes; 0 is "until I end it". */
export const DETACH_CHOICES = [30, 60 * 24, 60 * 24 * 3, 0];

export function readSettings(file: string, fallback: Settings): Settings {
  try {
    if (!existsSync(file)) return fallback;
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<Settings>;
    const out: Settings = { detach_minutes: valid(raw.detach_minutes) ?? fallback.detach_minutes, auto_ship: raw.auto_ship === true };
    if (Array.isArray(raw.panel)) out.panel = raw.panel;
    if (typeof raw.panel_order === "number" && Number.isInteger(raw.panel_order))
      out.panel_order = raw.panel_order;
    return out;
  } catch {
    return fallback;
  }
}


export function writeSettings(file: string, s: Settings): void {
  writeFileSync(file, `${JSON.stringify(s, null, 2)}\n`, { mode: 0o600 });
}

/** Minutes the user may set: one of the offered ones, or anything up to a week. */
export function valid(v: unknown): number | null {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 60 * 24 * 7) return null;
  return Math.round(n);
}
