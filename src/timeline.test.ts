import { appendFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { commitOf, timeline, toolTarget } from "./timeline.js";

const rec = (o: Record<string, unknown>) => JSON.stringify({ timestamp: "2026-09-11T20:00:00.000Z", cwd: "/home/u/app", ...o });
const prompt = (text: string) => rec({ type: "user", message: { role: "user", content: text } });
const use = (id: string, name: string, input: Record<string, unknown>) => rec({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } });
const result = (id: string, content: string, is_error = false) => rec({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content, is_error }] } });

describe("the timeline", () => {
  it("groups tool calls, edits, and commits by turn, reading only what was added", () => {
    const dir = mkdtempSync(join(tmpdir(), "zc-tl-"));
    const file = join(dir, "s.jsonl");
    writeFileSync(
      file,
      [
        prompt("Fix the header"),
        use("t1", "Read", { file_path: "/home/u/app/src/layout.tsx" }),
        result("t1", "..."),
        use("t2", "Edit", { file_path: "/home/u/app/src/layout.tsx", old_string: "a", new_string: "b" }),
        result("t2", "ok"),
        rec({ type: "assistant", isSidechain: true, message: { role: "assistant", content: [{ type: "tool_use", id: "s1", name: "Write", input: { file_path: "/tmp/x" } }] } }),
        use("t3", "Bash", { command: "git add -A && git commit -m 'Header fix'" }),
        result("t3", "[main 1a2b3c4] Header fix\n 1 file changed"),
        use("t4", "Bash", { command: "pnpm test" }),
        result("t4", "failed", true),
        "",
      ].join("\n"),
    );
    let t = timeline(file, "/home/u/app");
    expect(t.turns).toHaveLength(1);
    const turn = t.turns[0];
    expect(turn?.prompt).toBe("Fix the header");
    expect(turn?.tools.map((x) => `${x.name} ${x.target}${x.error ? " (error)" : ""}`)).toEqual(["Read src/layout.tsx", "Edit src/layout.tsx", "Bash git add -A && git commit -m 'Header fix'", "Bash pnpm test (error)"]);
    expect(turn?.edits).toEqual(["src/layout.tsx"]);
    expect(turn?.commits).toEqual([{ hash: "1a2b3c4", subject: "Header fix" }]);
    // A second turn arrives, the last record cut in half by the write.
    const next = [prompt("<command-name>/compact</command-name>"), use("t5", "Write", { file_path: "/home/u/app/notes.md", content: "x" })].join("\n");
    appendFileSync(file, `${next.slice(0, next.length - 20)}`);
    t = timeline(file, "/home/u/app");
    expect(t.turns).toHaveLength(2);
    expect(t.turns[1]).toMatchObject({ prompt: "/compact", kind: "command", tools: [] });
    appendFileSync(file, `${next.slice(next.length - 20)}\n`);
    t = timeline(file, "/home/u/app");
    expect(t.turns[1]?.edits).toEqual(["notes.md"]);
  });

  it("names targets and commits", () => {
    expect(toolTarget("Grep", { pattern: "TaskLink", path: "/home/u/app/src" }, "/home/u/app")).toBe("TaskLink in src");
    expect(toolTarget("WebFetch", { url: "https://code.claude.com/docs" }, "")).toBe("https://code.claude.com/docs");
    expect(toolTarget("TodoWrite", { todos: [1, 2, 3] }, "")).toBe("3 items");
    expect(commitOf("[main (root-commit) 0a1b2c3] Start")).toEqual({ hash: "0a1b2c3", subject: "Start" });
    expect(commitOf("nothing to commit, working tree clean")).toBeNull();
  });
});
