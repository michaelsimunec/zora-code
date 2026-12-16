import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { readScreen, saveScreen } from "./archive.js";
import { SessionManager } from "./sessions.js";
import { DETACH_CHOICES, readSettings, valid, writeSettings } from "./settings.js";
import { openStore } from "./store.js";
import { FakePty } from "./test-helpers.js";

const dir = () => mkdtempSync(join(tmpdir(), "zc-settings-"));

describe("the closed-tab setting", () => {
  it("takes minutes up to a week, or none at all", () => {
    expect(DETACH_CHOICES).toEqual([30, 1440, 4320, 0]);
    expect(valid(4320)).toBe(4320);
    expect(valid(0)).toBe(0);
    expect(valid(60 * 24 * 8)).toBeNull();
    expect(valid(-1)).toBeNull();
    expect(valid("soon")).toBeNull();
    const file = join(dir(), "settings.json");
    expect(readSettings(file, { detach_minutes: 30, auto_ship: false })).toEqual({ detach_minutes: 30, auto_ship: false });
    writeSettings(file, { detach_minutes: 4320, auto_ship: true });
    expect(readSettings(file, { detach_minutes: 30, auto_ship: false })).toEqual({ detach_minutes: 4320, auto_ship: true });
  });

  it("moves the windows of sessions already closed, and no limit keeps them", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-11T20:00:00Z"));
    const ptys: FakePty[] = [];
    const m = new SessionManager({
      store: openStore(":memory:"),
      detachMs: 30 * 60_000,
      softCap: 4,
      hardCap: 8,
      scrollbackMax: 1024,
      spawn: (file, args, o) => {
        const p = new FakePty(file, args, o.cwd);
        ptys.push(p);
        return p;
      },
      launch: () => ({ file: "/bin/zsh", args: ["-l"], env: {}, claudeSessionId: null }),
    });
    const v = m.start({ kind: "shell", directory: "/x", cols: 80, rows: 24 });
    expect(m.view(v.id)?.detach_until).toBe("2026-09-11T20:30:00.000Z");
    m.setDetachMs(3 * 24 * 60 * 60_000);
    expect(m.view(v.id)?.detach_until).toBe("2026-09-14T20:00:00.000Z");
    vi.advanceTimersByTime(40 * 60_000);
    m.sweep();
    expect(m.has(v.id)).toBe(true);
    m.setDetachMs(0);
    expect(m.view(v.id)?.detach_until).toBeNull();
    vi.advanceTimersByTime(10 * 24 * 60 * 60_000);
    m.sweep();
    expect(m.has(v.id)).toBe(true);
    m.dispose();
    vi.useRealTimers();
  });
});

describe("an ended session's screen", () => {
  it("is saved and read back, the oldest part dropped", () => {
    const d = dir();
    saveScreen(d, 7, "hello\r\nworld\r\n");
    expect(readScreen(d, 7)).toBe("hello\r\nworld\r\n");
    saveScreen(d, 8, `${"x".repeat(100)}tail`, 10);
    expect(readScreen(d, 8)).toBe("xxxxxxtail");
    saveScreen(d, 9, "   ");
    expect(readScreen(d, 9)).toBeNull();
  });
});
