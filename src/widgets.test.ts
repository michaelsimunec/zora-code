import { describe, expect, it } from "vitest";
import type { Backend } from "./backend.js";
import { MockBackend } from "./mock/backend.js";
import { WidgetReader, localMidnight } from "./widgets.js";

describe("WidgetReader", () => {
  it("reads only its fixed calls: today's snapshot, and two days of calendar from local midnight", async () => {
    const mock = new MockBackend();
    const asked: [string, number][] = [];
    const calendar = mock.calendar.bind(mock);
    mock.calendar = (from, days) => (asked.push([from, days]), calendar(from, days));
    const r = new WidgetReader(mock);
    const t = await r.read("today");
    expect(t.ok).toBe(true);
    expect(t.data).toEqual(await mock.today());
    const now = new Date(2026, 8, 22, 13, 0);
    const c = await r.read("calendar", now);
    expect(c.ok).toBe(true);
    expect(asked).toEqual([[localMidnight(now), 2]]);
  });

  it("keeps the last good answer when the backend stops answering", async () => {
    let up = true;
    const backend = {
      today: async () => {
        if (!up) throw Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } });
        return { goals: [] };
      },
    } as unknown as Backend;
    const r = new WidgetReader(backend);
    await r.read("today");
    up = false;
    const down = await r.read("today");
    expect(down.ok).toBe(false);
    expect(down.error).toBe("the backend refused the connection");
    expect(down.data).toEqual({ goals: [] });
    expect(down.last_ok_at).not.toBeNull();
  });
});

describe("localMidnight", () => {
  it("is the start of the local day", () => {
    const d = new Date(localMidnight(new Date(2026, 8, 22, 23, 59)));
    expect([d.getHours(), d.getMinutes(), d.getDate()]).toEqual([0, 0, 22]);
  });
});
