import { describe, expect, it } from "vitest";
import { activityOf, minutesLeft, relTime, taskOf } from "./claude";

describe("Claude Code's title", () => {
  // Titles as Claude Code 2.1.268 set them over OSC 0 in a captured session.
  it("reads working and waiting from the leading glyph", () => {
    expect(activityOf("✳ Claude Code")).toBe("idle");
    expect(activityOf("◐ Claude Code")).toBe("working");
    expect(activityOf("◑ Pong response")).toBe("working");
    expect(activityOf("⠋ Thinking")).toBe("working");
    expect(activityOf("✳ Pong response")).toBe("idle");
    expect(activityOf("zsh")).toBeNull();
    expect(activityOf("")).toBeNull();
  });

  it("keeps Claude's task name and drops the generic one", () => {
    expect(taskOf("◐ Pong response")).toBe("Pong response");
    expect(taskOf("✳ Claude Code")).toBeNull();
    expect(taskOf("vim README.md")).toBeNull();
  });
});

describe("times", () => {
  const now = Date.parse("2026-09-11T14:00:00Z");
  it("says how long ago in plain words", () => {
    expect(relTime("2026-09-11T13:59:50Z", now)).toBe("just now");
    expect(relTime("2026-09-11T13:40:00Z", now)).toBe("20 min ago");
    expect(relTime("2026-09-11T06:00:00Z", now)).toBe("8 h ago");
    expect(relTime("2026-09-10T12:00:00Z", now)).toBe("yesterday");
    expect(relTime("2026-09-07T12:00:00Z", now)).toBe("4 days ago");
  });
  it("counts the minutes left in a detach window, never below zero", () => {
    expect(minutesLeft("2026-09-11T14:29:30Z", now)).toBe(30);
    expect(minutesLeft("2026-09-11T13:00:00Z", now)).toBe(0);
    expect(minutesLeft(null, now)).toBe(0);
  });
});
