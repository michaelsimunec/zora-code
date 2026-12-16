import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendSessionLog, cleanParagraph, closingLines, draftHandoff, withSessionLine } from "./handoff.js";

describe("the handoff", () => {
  const log = "- 2026-09-11 16:40: Zora Code session.";
  it("adds the Session log once at the end and appends to it after that", () => {
    const doc = "# Handoff\n\n## Where things stand\n\nText.\n";
    const once = withSessionLine(doc, log);
    expect(once).toBe(`# Handoff\n\n## Where things stand\n\nText.\n\n## Session log\n\n${log}\n`);
    const twice = withSessionLine(once, "- 2026-09-11 18:00: Second.");
    expect(twice.endsWith(`## Session log\n\n${log}\n- 2026-09-11 18:00: Second.\n`)).toBe(true);
    expect(twice.match(/## Session log/g)).toHaveLength(1);
    // A section someone put after the log stays after it.
    const later = withSessionLine(`${once}\n## Later\n\nMore.\n`, "- third");
    expect(later).toContain(`${log}\n- third\n\n## Later`);
    expect(later.indexOf("Where things stand")).toBeLessThan(later.indexOf("## Session log"));
  });

  it("writes plain prose into HANDOFF.md, creating it when it is missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "zc-hand-"));
    const file = join(dir, "HANDOFF.md");
    const { line } = appendSessionLog(file, "Built the timeline \u2014 and the handoff.\nNext: the footer.", new Date(2026, 8, 11, 16, 40));
    expect(line).toBe("- 2026-09-11 16:40: Built the timeline, and the handoff. Next: the footer.");
    expect(readFileSync(file, "utf8")).toBe(`# Handoff\n\n## Session log\n\n${line}\n`);
    expect(() => appendSessionLog(file, "  ")).toThrow();
    expect(cleanParagraph("a \u2014 b")).toBe("a, b");
  });

  it("drafts a paragraph from the timeline, the diff, and the last reply", () => {
    const draft = draftHandoff({
      title: "Header fix",
      folder: "budget-cli",
      turns: [{ at: "2026-09-11T20:00:00.000Z", prompt: "Fix the header", kind: "prompt", tools: [{ id: "t", name: "Edit", target: "src/app/layout.tsx", at: "2026-09-11T20:05:00.000Z", error: false }], edits: ["src/app/layout.tsx"], commits: [{ hash: "1a2b3c4", subject: "Header fix" }] }],
      diff: "2 files changed, 10 insertions(+), 3 deletions(-)",
      reply: "Done.\n\n## Summary\n\nThe header is fixed. Tests pass. Next is the footer.",
    });
    expect(draft).toMatch(/^Zora Code session "Header fix" in budget-cli: 1 turn from \d\d:\d\d to \d\d:\d\d\. Edited app\/layout\.tsx\. Commit: 1a2b3c4 "Header fix"\. Not committed yet: 2 files changed, 10 insertions, 3 deletions\. Where it ended: Tests pass\. Next is the footer\.$/);
    expect(closingLines(null)).toBeNull();
  });
});
