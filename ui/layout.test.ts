import { describe, expect, it } from "vitest";
import { DEFAULT_LAYOUT, addBack, move, normalize, nudge, patch, reorder } from "./layout";

const ids = (l: { id: string; hidden?: boolean }[], shownOnly = false) =>
  l.filter((x) => !shownOnly || !x.hidden).map((x) => x.id);

describe("normalize", () => {
  it("starts from the default when nothing is saved", () => {
    expect(ids(normalize(null))).toEqual(ids(DEFAULT_LAYOUT));
    expect(ids(normalize([]))).toEqual(ids(DEFAULT_LAYOUT));
  });
  it("keeps the saved order, drops unknown and repeated ids, and adds new widgets hidden", () => {
    const l = normalize([
      { id: "history", folded: true },
      { id: "gone" },
      { id: "tasks" },
      { id: "history" },
    ]);
    expect(ids(l).slice(0, 2)).toEqual(["history", "tasks"]);
    expect(l.length).toBe(DEFAULT_LAYOUT.length);
    expect(l.find((x) => x.id === "today")?.hidden).toBe(true);
    expect(l.find((x) => x.id === "history")?.folded).toBe(true);
  });
});

describe("move and nudge", () => {
  const l = normalize([
    { id: "tasks" },
    { id: "today" },
    { id: "calendar" },
    { id: "history", hidden: true },
    { id: "ask" },
  ]);
  it("moves before a widget or to the end", () => {
    expect(ids(move(l, "ask", "tasks")).slice(0, 5)).toEqual([
      "ask",
      "tasks",
      "today",
      "calendar",
      "history",
    ]);
    expect(ids(move(l, "tasks", null)).at(-1)).toBe("tasks");
  });
  it("nudges among the shown widgets, skipping hidden ones", () => {
    expect(ids(nudge(l, "ask", -1), true).slice(0, 4)).toEqual([
      "tasks",
      "today",
      "ask",
      "calendar",
    ]);
    expect(ids(nudge(l, "calendar", 1), true).slice(0, 4)).toEqual([
      "tasks",
      "today",
      "ask",
      "calendar",
    ]);
    expect(nudge(l, "tasks", -1)).toBe(l);
  });
  it("folds and hides", () => {
    expect(patch(l, "today", { folded: true }).find((x) => x.id === "today")?.folded).toBe(true);
  });
});

describe("the default order", () => {
  it("puts the day first and Waiting on you last among the shown widgets", () => {
    const shown = ids(DEFAULT_LAYOUT, true);
    expect(shown[0]).toBe("today");
    expect(shown.at(-1)).toBe("waiting");
  });
  it("reorders an old panel once, keeping its folds and what is off", () => {
    const old = normalize([
      { id: "tasks" },
      { id: "waiting", folded: true },
      { id: "today" },
      { id: "history" },
      { id: "calendar", hidden: true },
    ]);
    const l = reorder(old);
    expect(ids(l, true)).toEqual(["today", "tasks", "history", "waiting"]);
    expect(l.find((x) => x.id === "waiting")?.folded).toBe(true);
    expect(l.find((x) => x.id === "calendar")?.hidden).toBe(true);
  });
  it("puts a widget added back above Waiting on you", () => {
    const l = addBack(normalize(DEFAULT_LAYOUT), "history");
    expect(ids(l, true).slice(-2)).toEqual(["history", "waiting"]);
    expect(l.find((x) => x.id === "history")?.folded).toBe(false);
  });
});
