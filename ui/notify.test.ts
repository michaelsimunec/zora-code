import { describe, expect, it } from "vitest";
import { waitKind, waitText } from "./notify";

describe("what a waiting tab is waiting for", () => {
  it("tells a permission prompt from a question and from a finished turn", () => {
    const perm = " Create file\n notes.txt\n\n Do you want to create notes.txt?\n ❯ 1. Yes\n   2. No, and tell Claude what to do differently (esc)";
    expect(waitKind(perm)).toBe("permission");
    expect(waitText("permission", perm)).toBe("Claude Code asks: Do you want to create notes.txt?");
    expect(waitKind(" Which colour?\n ❯ 1. Blue\n   2. Green\n Enter to select · ↑/↓ to navigate · Esc to cancel")).toBe("question");
    expect(waitKind(" Is this a project you trust?")).toBe("question");
    expect(waitKind("> \n  ? for shortcuts")).toBeNull();
    expect(waitText("finished", "")).toBe("Claude Code finished and is waiting for you");
  });
});
