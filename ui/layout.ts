// The right panel's layout: which widgets show, in what order, and which are folded to their one
// line summary. Kept by the service in settings.json, so every window shares it. A widget id the
// page no longer knows is dropped; a new one joins, hidden.

export type WidgetId =
  | "tasks"
  | "today"
  | "calendar"
  | "waiting"
  | "ask"
  | "session"
  | "timeline"
  | "history";

export interface WidgetPlace {
  id: WidgetId;
  /** Folded to its header, which carries the one line summary. */
  folded: boolean;
  /** Off the panel; listed under "Add to the panel". */
  hidden: boolean;
}

export const WIDGETS: Record<WidgetId, { title: string; about: string }> = {
  tasks: {
    title: "Tasks",
    about: "Today and this week, or the project in focus; tick to complete",
  },
  today: { title: "Today", about: "Your goals this week, the check-in, and habits due" },
  calendar: { title: "Calendar", about: "What is on today and tomorrow" },
  waiting: {
    title: "Waiting on you",
    about: "Open questions and proposal cards, counted",
  },
  ask: { title: "Ask", about: "A question to the assistant, answered here" },
  session: {
    title: "This session",
    about: "Model, permissions, and the handoff button for the active tab",
  },
  timeline: { title: "Timeline", about: "What Claude Code did in the active tab" },
  history: { title: "History", about: "Sessions that ended, to reopen" },
};

/**
 * A fresh panel, in the order the widgets earn their place on an ordinary day: the day's goals and
 * one thing, the tasks, what is on the calendar, then what follows the tab in front (its timeline and
 * its facts), Ask, and last Waiting on you, which only matters on the days the backend has a question.
 * The rest are one tap away under "Add".
 */
export const DEFAULT_LAYOUT: WidgetPlace[] = [
  { id: "today", folded: false, hidden: false },
  { id: "tasks", folded: false, hidden: false },
  { id: "calendar", folded: false, hidden: false },
  { id: "timeline", folded: true, hidden: false },
  { id: "session", folded: true, hidden: false },
  { id: "ask", folded: false, hidden: false },
  { id: "history", folded: true, hidden: true },
  { id: "waiting", folded: true, hidden: false },
];

/**
 * The version of the default order. A panel saved under an older one is put in the new order once
 * (its folds and what is off the panel kept), then left to the user's own dragging.
 */
export const LAYOUT_ORDER = 2;

/** The saved panel in the default order, keeping what is folded and what is off. */
export function reorder(layout: WidgetPlace[]): WidgetPlace[] {
  const rank = new Map(DEFAULT_LAYOUT.map((w, i) => [w.id, i]));
  return [...layout].sort((a, b) => (rank.get(a.id) ?? 99) - (rank.get(b.id) ?? 99));
}

/** Where a widget put back on the panel goes: at the end, but above Waiting on you when it shows. */
export function addBack(layout: WidgetPlace[], id: WidgetId): WidgetPlace[] {
  const shown = layout.filter((x) => !x.hidden && x.id !== id);
  const last = shown.at(-1);
  const before = last?.id === "waiting" ? "waiting" : null;
  return patch(move(layout, id, before), id, { hidden: false, folded: false });
}

/** A saved layout made whole: unknown ids dropped, duplicates removed, missing ones added hidden. */
export function normalize(saved: unknown): WidgetPlace[] {
  const out: WidgetPlace[] = [];
  const seen = new Set<string>();
  if (Array.isArray(saved)) {
    for (const x of saved) {
      const id = (x as { id?: unknown })?.id;
      if (typeof id !== "string" || !(id in WIDGETS) || seen.has(id)) continue;
      seen.add(id);
      out.push({
        id: id as WidgetId,
        folded: (x as { folded?: unknown }).folded === true,
        hidden: (x as { hidden?: unknown }).hidden === true,
      });
    }
  }
  if (!out.length) return DEFAULT_LAYOUT.map((w) => ({ ...w }));
  for (const w of DEFAULT_LAYOUT) if (!seen.has(w.id)) out.push({ ...w, hidden: true });
  return out;
}

/** Move a widget to sit before another (or to the end when `before` is null). */
export function move(layout: WidgetPlace[], id: WidgetId, before: WidgetId | null): WidgetPlace[] {
  const w = layout.find((x) => x.id === id);
  if (!w || id === before) return layout;
  const rest = layout.filter((x) => x.id !== id);
  const i = before === null ? rest.length : rest.findIndex((x) => x.id === before);
  rest.splice(i < 0 ? rest.length : i, 0, w);
  return rest;
}

/** One step up or down among the widgets that show (the keyboard's way to reorder). */
export function nudge(layout: WidgetPlace[], id: WidgetId, dir: -1 | 1): WidgetPlace[] {
  const shown = layout.filter((x) => !x.hidden);
  const i = shown.findIndex((x) => x.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= shown.length) return layout;
  const target = shown[j] as WidgetPlace;
  if (dir === -1) return move(layout, id, target.id);
  const after = shown[j + 1];
  return move(layout, id, after ? after.id : null);
}

export function patch(
  layout: WidgetPlace[],
  id: WidgetId,
  change: Partial<Omit<WidgetPlace, "id">>,
): WidgetPlace[] {
  return layout.map((x) => (x.id === id ? { ...x, ...change } : x));
}
