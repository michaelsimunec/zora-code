import { describe, expect, it } from "vitest";
import { bar, edgeOf, loudest, ordered, plain, soon } from "./attention";
import { widgetSummary } from "./widgets";
import type { WidgetRead } from "./api";

const read = (data: unknown, ok = true): WidgetRead =>
  ({ ok, at: "", last_ok_at: null, error: ok ? null : "timeout", data }) as WidgetRead;

describe("panel attention", () => {
  it("ranks late over waiting over now over good", () => {
    expect(loudest(bar({ text: "a", tone: "up" }, { text: "b", tone: "down" }, { text: "c", tone: "warn" }))).toBe("down");
    expect(loudest(bar({ text: "a", tone: "up" }, { text: "b", tone: "accent" }))).toBe("accent");
    expect(loudest(bar("plain"))).toBeNull();
  });

  it("draws an edge only for late and waiting", () => {
    expect(edgeOf(bar({ text: "2 overdue", tone: "down" }))).toBe("down");
    expect(edgeOf(bar({ text: "check-in waiting", tone: "warn" }))).toBe("warn");
    expect(edgeOf(bar({ text: "Live", tone: "accent" }))).toBeNull();
    expect(edgeOf(bar({ text: "5/5", tone: "up" }))).toBeNull();
  });

  it("drops empty phrases and keeps words beside every tone", () => {
    const b = bar("16", false, null, { text: "3 overdue", tone: "down" }, "");
    expect(plain(b)).toBe("16 · 3 overdue");
    for (const s of b) expect(s.text.length).toBeGreaterThan(0);
  });

  it("leads with the phrase that needs the user", () => {
    const b = bar("0/5", { text: "5/5", tone: "up" }, { text: "check-in waiting", tone: "warn" });
    expect(plain(ordered(b))).toBe("check-in waiting · 0/5 · 5/5");
  });

  it("calls an event now within 15 minutes of its start", () => {
    const t = Date.parse("2026-09-28T15:00:00Z");
    expect(soon("2026-09-28T15:10:00Z", t)).toBe("accent");
    expect(soon("2026-09-28T14:50:00Z", t)).toBe("accent");
    expect(soon("2026-09-28T15:30:00Z", t)).toBeNull();
  });

  it("marks the check-in waiting and leaves a goal that is behind plain", () => {
    const b = widgetSummary(
      "today",
      read({
        goals: [
          { number: 1, title: "a", week: { actual: 5, target: 5, status: "on_track" } },
          { number: 2, title: "b", week: { actual: 1, target: 5, status: "behind" } },
        ],
        morning: null,
        waiting_on: "the evening check-in",
        habits: [{ name: "gym", done_today: false, this_week: 0, target: 3 }],
      }),
    );
    expect(plain(b)).toBe("5/5 · 1/5 · check-in waiting · 1 habits left");
    expect(b[0]?.tone).toBe("up");
    expect(b[1]?.tone).toBeUndefined();
    expect(edgeOf(b)).toBe("warn");
  });

  it("counts today's events, names the one on now, and marks an offline read as waiting", () => {
    const now = new Date();
    const at = (min: number) => new Date(now.getTime() + min * 60_000).toISOString();
    const b = widgetSummary("calendar", read([{ id: 1, title: "Standup", start: at(5) }], false));
    expect(plain(b)).toBe("1 today · now: Standup · offline");
    expect(edgeOf(b)).toBe("warn");
    expect(plain(widgetSummary("calendar", read([])))).toBe("Nothing today");
  });

  it("says Unreachable when the backend never answered", () => {
    expect(plain(widgetSummary("today", read(null, false)))).toBe("Unreachable");
  });
});
