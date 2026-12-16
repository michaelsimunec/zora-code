import { describe, expect, it } from "vitest";
import { statusOf, type StatusInput } from "./status";

const base: StatusInput = { kind: "claude", link: "live", activity: "idle", task: null, attention: false, asking: false };

describe("session status", () => {
  it("gives each state its own words and colour", () => {
    expect(statusOf({ ...base, activity: "working", task: "Fixing the header" })).toMatchObject({ key: "working", tone: "accent", text: "Working · Fixing the header" });
    expect(statusOf({ ...base, asking: true })).toMatchObject({ key: "asking", tone: "warn" });
    expect(statusOf({ ...base, attention: true })).toMatchObject({ key: "done", tone: "up" });
    expect(statusOf(base)).toMatchObject({ key: "ready", tone: "muted", text: "Waiting for you" });
    expect(statusOf({ ...base, kind: "shell" }).key).toBe("shell");
    expect(statusOf({ ...base, link: "ended", detail: "exit 0" })).toMatchObject({ key: "ended", text: "Ended · exit 0" });
    expect(statusOf({ ...base, link: "reconnecting" }).tone).toBe("warn");
  });

  it("puts a question on screen above a finished turn, and working above both", () => {
    expect(statusOf({ ...base, asking: true, attention: true }).key).toBe("asking");
    expect(statusOf({ ...base, activity: "working", asking: true, attention: true }).key).toBe("working");
  });
});
