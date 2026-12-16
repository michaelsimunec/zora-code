import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claudeArgs, SessionError, SessionManager, type StartSpec } from "./sessions.js";
import { openStore, type Store } from "./store.js";
import { FakePty, FakeSink } from "./test-helpers.js";

const MIN = 60_000;

function setup(opts: { firstPrompt?: (dir: string, id: string) => string | null; softCap?: number; hardCap?: number; scrollbackMax?: number } = {}) {
  const store: Store = openStore(":memory:");
  const ptys: FakePty[] = [];
  const manager = new SessionManager({
    store,
    detachMs: 30 * MIN,
    softCap: opts.softCap ?? 4,
    hardCap: opts.hardCap ?? 8,
    scrollbackMax: opts.scrollbackMax ?? 256 * 1024,
    spawn: (file, args, o) => {
      const p = new FakePty(file, args, o.cwd);
      ptys.push(p);
      return p;
    },
    launch: (spec) => (spec.kind === "shell" ? { file: "/bin/zsh", args: ["-l"], env: {}, claudeSessionId: null } : { file: "/bin/claude", ...claudeArgs(spec, () => "11111111-2222-4333-8444-555555555555"), env: {} }),
    ...(opts.firstPrompt ? { firstPrompt: opts.firstPrompt } : {}),
  });
  return { store, manager, ptys };
}

const spec = (over: Partial<StartSpec> = {}): StartSpec => ({ kind: "claude", directory: "/home/u/notes", cols: 120, rows: 32, ...over });

describe("session manager", () => {
  let m: ReturnType<typeof setup>;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-11T12:00:00Z"));
    m = setup();
  });
  afterEach(() => {
    m.manager.dispose();
    vi.useRealTimers();
  });

  it("runs two Claude Code sessions and a shell at once, each a row", () => {
    const a = m.manager.start(spec());
    const b = m.manager.start(spec({ model: "opus", permission_mode: "plan" }));
    const c = m.manager.start(spec({ kind: "shell", directory: "/tmp" }));
    expect(m.manager.list().map((s) => s.kind)).toEqual(["claude", "claude", "shell"]);
    expect(m.ptys[0]?.args).toEqual(["--session-id", "11111111-2222-4333-8444-555555555555"]);
    expect(m.ptys[1]?.args).toEqual(["--model", "opus", "--permission-mode", "plan", "--session-id", "11111111-2222-4333-8444-555555555555"]);
    expect(m.ptys[2]?.file).toBe("/bin/zsh");
    expect(m.ptys[2]?.cwd).toBe("/tmp");
    expect(a.title).toBe("notes");
    const rows = m.store.list(10);
    expect(rows.map((r) => r.id).sort()).toEqual([a.id, b.id, c.id].sort());
    expect(rows.find((r) => r.id === c.id)?.kind).toBe("shell");
    expect(rows.find((r) => r.id === a.id)?.claude_session_id).toBe("11111111-2222-4333-8444-555555555555");
  });

  it("relays output and input and replays the scrollback on attach", () => {
    const s = m.manager.start(spec());
    m.ptys[0]?.emit("hello ");
    const sink = new FakeSink();
    expect(m.manager.attach(s.id, sink, { takeover: true })).toBe("ok");
    expect(sink.sent[0]?.["t"]).toBe("state");
    expect(sink.of("out")[0]).toEqual({ t: "out", d: "hello ", replay: true });
    m.ptys[0]?.emit("world");
    expect(sink.of("out")[1]).toEqual({ t: "out", d: "world" });
    m.manager.input(s.id, "ls\r");
    expect(m.ptys[0]?.written).toEqual(["ls\r"]);
    m.manager.resize(s.id, 90, 30);
    expect(m.ptys[0]?.size).toEqual([90, 30]);
    expect(m.manager.view(s.id)?.state).toBe("running");
  });

  it("keeps the scrollback under its cap", () => {
    m.manager.dispose();
    m = setup({ scrollbackMax: 10 });
    const s = m.manager.start(spec());
    for (const d of ["aaaa", "bbbb", "cccc", "dddd"]) m.ptys[0]?.emit(d);
    const sink = new FakeSink();
    m.manager.attach(s.id, sink, { takeover: true });
    expect(sink.of("out")[0]?.["d"]).toBe("ccccdddd");
  });

  it("detaches for 30 minutes, reattaches within the window, and ends after it", () => {
    const s = m.manager.start(spec());
    const first = new FakeSink();
    m.manager.attach(s.id, first, { takeover: true });
    m.manager.release(s.id, first);
    const v = m.manager.view(s.id);
    expect(v?.state).toBe("detached");
    expect(v?.detach_until).toBe("2026-09-11T12:30:00.000Z");

    vi.advanceTimersByTime(29 * MIN);
    expect(m.manager.has(s.id)).toBe(true);
    const again = new FakeSink();
    m.manager.attach(s.id, again, { takeover: true });
    expect(m.manager.view(s.id)?.detach_until).toBeNull();

    m.manager.release(s.id, again);
    vi.advanceTimersByTime(30 * MIN + 10_000);
    expect(m.manager.has(s.id)).toBe(false);
    expect(m.ptys[0]?.killed).toBe(true);
    expect(m.store.list(1)[0]?.end_reason).toBe("closed tab timed out");
  });

  it("counts the time a sleeping machine slept (wall clock, not timers)", () => {
    const s = m.manager.start(spec());
    const sink = new FakeSink();
    m.manager.attach(s.id, sink, { takeover: true });
    m.manager.release(s.id, sink);
    m.manager.sweep(Date.now() + 31 * MIN);
    expect(m.manager.has(s.id)).toBe(false);
  });

  it("hands a session to a second socket, or refuses it as busy without takeover", () => {
    const s = m.manager.start(spec());
    const a = new FakeSink();
    const b = new FakeSink();
    m.manager.attach(s.id, a, { takeover: false });
    expect(m.manager.attach(s.id, b, { takeover: false })).toBe("busy");
    expect(m.manager.attach(s.id, b, { takeover: true })).toBe("ok");
    expect(a.of("taken")).toHaveLength(1);
    expect(a.closed?.[0]).toBe(4005);
    // The old socket closing afterwards must not detach the new one.
    m.manager.release(s.id, a);
    expect(m.manager.view(s.id)?.state).toBe("running");
  });

  it("asks before a fifth session and stops at the hard cap", () => {
    for (let i = 0; i < 4; i++) m.manager.start(spec());
    expect(() => m.manager.start(spec())).toThrow(SessionError);
    try {
      m.manager.start(spec());
    } catch (err) {
      expect((err as SessionError).code).toBe("cap");
      expect((err as SessionError).extra).toMatchObject({ soft_cap: 4, open: 4 });
    }
    for (let i = 0; i < 4; i++) m.manager.start(spec(), { overCap: true });
    expect(() => m.manager.start(spec(), { overCap: true })).toThrow(/close one first/);
  });

  it("renames, ends, and records a process exit", () => {
    const s = m.manager.start(spec());
    const sink = new FakeSink();
    m.manager.attach(s.id, sink, { takeover: true });
    expect(m.manager.rename(s.id, "  Step one   engine ").title).toBe("Step one engine");
    expect(sink.of("title")[0]).toEqual({ t: "title", title: "Step one engine" });
    expect(() => m.manager.rename(s.id, "   ")).toThrow(/empty/);
    expect(m.store.list(1)[0]?.title).toBe("Step one engine");

    expect(m.manager.end(s.id, "ended by the user")).toBe(true);
    expect(m.ptys[0]?.killed).toBe(true);
    expect(sink.of("exit")[0]).toEqual({ t: "exit", reason: "ended by the user" });
    expect(m.store.list(1)[0]?.end_reason).toBe("ended by the user");
    expect(m.manager.end(s.id, "again")).toBe(false);

    const t = m.manager.start(spec({ kind: "shell" }));
    m.ptys[1]?.exit(0);
    expect(m.manager.has(t.id)).toBe(false);
    expect(m.ptys[1]?.killed).toBe(false);
    expect(m.store.list(1)[0]?.end_reason).toBe("process exited (0)");
  });

  it("titles a tab from the first prompt once the transcript has it", () => {
    m.manager.dispose();
    let calls = 0;
    m = setup({ firstPrompt: () => (++calls < 2 ? null : "Build the session manager for the app with tests") });
    const s = m.manager.start(spec());
    const sink = new FakeSink();
    m.manager.attach(s.id, sink, { takeover: true });
    m.manager.input(s.id, "B");
    vi.advanceTimersByTime(60_000);
    expect(calls).toBe(0);
    m.manager.input(s.id, "\r");
    vi.advanceTimersByTime(1500);
    expect(m.manager.view(s.id)?.title).toBe("notes");
    vi.advanceTimersByTime(5000);
    expect(m.manager.view(s.id)?.title).toBe("notes: Build the session manager for the");
    expect(sink.of("title")).toHaveLength(1);
  });

  it("keeps a hand-given title", () => {
    m.manager.dispose();
    m = setup({ firstPrompt: () => "anything" });
    const s = m.manager.start(spec({ title: "Deploy" }));
    m.manager.input(s.id, "\r");
    vi.advanceTimersByTime(60_000);
    expect(m.manager.view(s.id)?.title).toBe("Deploy");
  });

  it("titles a resumed conversation from its first prompt at once", () => {
    const s = m.manager.start(spec({ resume_id: "23e48241-d81b-4d3b-93e8-f2aaa4f1a664", promptHint: "Continue the notes build" }));
    expect(s.title).toBe("notes: Continue the notes build");
    expect(s.claude_session_id).toBe("23e48241-d81b-4d3b-93e8-f2aaa4f1a664");
  });
});

describe("tab titles", () => {
  it("leave out Claude Code's image and paste markers", async () => {
    const { autoTitle } = await import("./sessions.js");
    expect(autoTitle("/x/notes", "[Image #1]First paragraph: this is a test")).toBe("notes: First paragraph: this is a test");
    expect(autoTitle("/x/notes", "[Pasted text #2 +4 lines]")).toBe("notes");
    expect(autoTitle("/x/notes", '<pasted_content id="632c">\nYou\'re picking up the notes app</pasted_content>')).toBe("notes: You're picking up the notes app");
    expect(autoTitle("/x/notes", "Automated reconciliation of quarterly household expenditures spreadsheets")).toBe("notes: Automated reconciliation of quarterly household…");
  });
});

describe("claude flags", () => {
  const id = () => "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  it("maps the start options to Claude Code's flags", () => {
    expect(claudeArgs({}, id)).toEqual({ args: ["--session-id", id()], claudeSessionId: id() });
    expect(claudeArgs({ model: "default", permission_mode: "default" }, id).args).toEqual(["--session-id", id()]);
    expect(claudeArgs({ model: "sonnet", permission_mode: "acceptEdits", continue: true }, id)).toEqual({ args: ["--model", "sonnet", "--permission-mode", "acceptEdits", "--continue"], claudeSessionId: null });
    expect(claudeArgs({ model: "claude-opus-5[1m]", permission_mode: "bypassPermissions", resume_id: id() }, id).args).toEqual(["--model", "claude-opus-5[1m]", "--permission-mode", "bypassPermissions", "--resume", id()]);
  });
  it("starts Claude Code in the palette that matches the terminal", () => {
    expect(claudeArgs({ theme: "light" }, id).args).toEqual(["--settings", '{"theme":"light"}', "--session-id", id()]);
    expect(claudeArgs({ theme: "dark", continue: true }, id).args).toEqual(["--settings", '{"theme":"dark"}', "--continue"]);
    expect(claudeArgs({ theme: "custom:zora-light" }, id).args.slice(0, 2)).toEqual(["--settings", '{"theme":"custom:zora-light"}']);
    expect(() => claudeArgs({ theme: 'x", "hooks": {' })).toThrow(/unknown theme/);
  });
  it("refuses what claude would not take", () => {
    expect(() => claudeArgs({ model: "gpt-5; rm -rf /" })).toThrow(/unknown model/);
    expect(() => claudeArgs({ permission_mode: "yolo" })).toThrow(/unknown permission mode/);
    expect(() => claudeArgs({ resume_id: "../../etc" })).toThrow(/session id/);
    expect(() => claudeArgs({ resume_id: id(), continue: true })).toThrow(/two different starts/);
  });
});
