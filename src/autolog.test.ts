import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { projectSlug, sessionEnded, type AutoLogDeps } from "./autolog.js";
import type { Backend } from "./backend.js";
import { Outbox } from "./outbox.js";
import type { SessionView } from "./sessions.js";

const dir = () => mkdtempSync(join(tmpdir(), "zc-autolog-"));
/** add() starts a send of its own, so the test waits for that one before asking for another. */
const settle = async (box: Outbox) => {
  await new Promise((r) => setTimeout(r, 20));
  await box.flush();
};

describe("the handoff written when a session ends", () => {
  let root: string;
  let sent: { kind: string; slug?: string; text: string }[];
  let deps: AutoLogDeps;
  const view = (over: Partial<SessionView> = {}): SessionView => ({
    id: 5,
    kind: "claude",
    directory: join(root, "code", "notes"),
    folder: "notes",
    title: "notes: Fix the header",
    state: "running",
    started_at: "2026-09-11T20:00:00.000Z",
    detach_until: null,
    pid: 1,
    cols: 80,
    rows: 24,
    args: [],
    claude_session_id: "11111111-2222-4333-8444-555555555555",
    last_output_at: "2026-09-11T20:10:00.000Z",
    replayed: 0,
    ...over,
  });

  beforeEach(() => {
    root = dir();
    sent = [];
    const backend = {
      addNote: (title: string, text: string) => Promise.resolve(sent.push({ kind: "note", text: `${title}: ${text}` }) && { id: 1 }),
      projectLog: (slug: string, text: string) => Promise.resolve(sent.push({ kind: "project_log", slug, text }) && { line: text }),
    } as unknown as Backend;
    deps = { home: root, projectsDir: join(root, "projects"), outbox: new Outbox(join(root, "outbox.json"), backend), covered: new Map(), log: () => undefined };
  });
  afterEach(() => deps.outbox.stop());

  /** A transcript with `turns` prompts, each with one edit, where Claude Code keeps them. */
  const transcript = (cwd: string, turns: number, at = "2026-09-11T20:05:00.000Z") => {
    const encoded = cwd.replace(/[^a-zA-Z0-9]/g, "-");
    const d = join(root, ".claude", "projects", encoded);
    mkdirSync(d, { recursive: true });
    const lines: string[] = [];
    for (let i = 0; i < turns; i++) {
      lines.push(JSON.stringify({ type: "user", timestamp: at, cwd, message: { role: "user", content: `Do thing ${i + 1}` } }));
      lines.push(JSON.stringify({ type: "assistant", timestamp: at, cwd, message: { role: "assistant", content: [{ type: "tool_use", id: `t${i}`, name: "Write", input: { file_path: `${cwd}/file${i}.ts` } }] } }));
      lines.push(JSON.stringify({ type: "assistant", timestamp: at, cwd, message: { role: "assistant", content: [{ type: "text", text: "Done. The header is fixed." }] } }));
    }
    writeFileSync(join(d, "11111111-2222-4333-8444-555555555555.jsonl"), `${lines.join("\n")}\n`);
  };

  it("sends a note to the backend for work in any folder", async () => {
    transcript(join(root, "code", "notes"), 2);
    const r = sessionEnded(view(), "closed tab timed out", deps);
    expect(r.wrote).toEqual(["note"]);
    expect(r.line).toContain('Zora Code session "Fix the header" in ~/code/notes: 2 turns');
    expect(r.line).toContain("The session ended: closed tab timed out.");
    await settle(deps.outbox);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.kind).toBe("note");
    expect(sent[0]?.text).toMatch(/^Session handoff, 20\d\d-\d\d-\d\d \d\d:\d\d: Zora Code session/);
  });

  it("logs to the project as well for work in a project folder, and nothing for a shell", async () => {
    const dirp = join(root, "projects", "recipe-box", "src");
    transcript(dirp, 1);
    expect(projectSlug(dirp, deps.projectsDir)).toBe("recipe-box");
    expect(projectSlug(join(root, "elsewhere"), deps.projectsDir)).toBeNull();
    const r = sessionEnded(view({ directory: dirp, folder: "src" }), "ended by the user", deps);
    expect(r.wrote).toEqual(["project", "note"]);
    expect(r.line).toContain("in the recipe-box project");
    await settle(deps.outbox);
    expect(sent.map((s) => s.kind)).toEqual(["project_log", "note"]);
    expect(sent[0]?.slug).toBe("recipe-box");
    expect(sessionEnded(view({ kind: "shell" }), "ended by the user", deps).skipped).toBe("not a Claude Code session");
  });

  it("says nothing when the session did nothing, or when the user wrote the handoff by hand", () => {
    transcript(join(root, "code", "notes"), 1);
    expect(sessionEnded(view({ started_at: "2026-09-11T23:00:00.000Z" }), "ended", deps).skipped).toBe("no turns in this session");
    deps.covered.set(5, 1);
    expect(sessionEnded(view(), "ended", deps).skipped).toBe("already in the handoff the user wrote");
    expect(sessionEnded(view({ claude_session_id: null }), "ended", deps).skipped).toBe("no conversation id");
  });
});

describe("the outbox", () => {
  it("keeps what the backend has not taken, and sends it when the backend is back", async () => {
    const file = join(dir(), "outbox.json");
    let up = false;
    const backend = { addNote: () => (up ? Promise.resolve({ id: 1 }) : Promise.reject(new Error("the backend refused the connection"))) } as unknown as Backend;
    const box = new Outbox(file, backend);
    box.add({ kind: "note", title: "Session handoff, 1", text: "One" });
    await settle(box);
    expect(box.pending()).toMatchObject({ count: 1, last_error: "the backend refused the connection" });
    box.add({ kind: "note", title: "Session handoff, 2", text: "Two" });
    await settle(box);
    expect(box.pending().count).toBe(2);
    // A new service reads what was left behind.
    const again = new Outbox(file, backend);
    expect(again.pending().count).toBe(2);
    up = true;
    expect(await again.flush()).toEqual({ sent: 2, left: 0 });
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual([]);
    again.stop();
    box.stop();
  });
});
