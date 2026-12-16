// The session manager: every running terminal, Claude Code or a plain shell, keyed by its
// history row id. A session owns one PTY, a 256 KB scrollback replayed on attach, and at most
// one socket (a sink). A session with no sink is detached and ends when its window runs out,
// checked against the wall clock so a sleeping machine counts the time it slept.
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { basename } from "node:path";
import type { Store } from "./store.js";
import { isClaudeTheme } from "./claude-themes.js";
import { isSessionId } from "./transcripts.js";

export interface PtyLike {
  readonly pid: number;
  write(d: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
  onData(cb: (d: string) => void): unknown;
  onExit(cb: (e: { exitCode: number; signal?: number }) => void): unknown;
}

export interface SpawnOptions {
  cols: number;
  rows: number;
  cwd: string;
  env: Record<string, string>;
}

export type Spawner = (file: string, args: string[], opts: SpawnOptions) => PtyLike;

/** Where a session's output goes: one WebSocket, or a fake in the tests. */
export interface Sink {
  send(o: Record<string, unknown>): void;
  close(code: number, reason: string): void;
}

export type Kind = "claude" | "shell";

export interface StartSpec {
  kind: Kind;
  directory: string;
  title?: string | undefined;
  model?: string | undefined;
  permission_mode?: string | undefined;
  continue?: boolean | undefined;
  resume_id?: string | undefined;
  /** Claude Code's theme for this session (the page sends the palette that matches the app). */
  theme?: string | undefined;
  cols: number;
  rows: number;
  /** A resumed conversation's first prompt, so its tab is titled at once. */
  promptHint?: string | null | undefined;
  /** A shell tab that runs this script first (the quick actions); never from the page. */
  command?: string | undefined;
  /** What an ended session left on screen, put back above the new one when it is reopened. */
  replay?: string | undefined;
}

export interface Launch {
  file: string;
  args: string[];
  env: Record<string, string>;
  claudeSessionId: string | null;
}

export type Launcher = (spec: StartSpec) => Launch;

export const MODELS = ["default", "sonnet", "opus", "fable", "haiku"] as const;
/** `claude --help` 2.1.268: acceptEdits, auto, bypassPermissions, manual, dontAsk, plan. */
export const PERMISSION_MODES = ["default", "acceptEdits", "auto", "bypassPermissions", "manual", "dontAsk", "plan"] as const;

export class SessionError extends Error {
  constructor(
    readonly code: "cap" | "bad_request" | "not_found" | "not_allowed" | "spawn_failed",
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/** Claude Code's flags for a start request; a new session gets an id of our choosing. */
export function claudeArgs(spec: Pick<StartSpec, "model" | "permission_mode" | "continue" | "resume_id" | "theme">, newId: () => string = randomUUID): { args: string[]; claudeSessionId: string | null } {
  const args: string[] = [];
  const model = spec.model?.trim();
  if (model && model !== "default") {
    if (!/^(sonnet|opus|fable|haiku|claude-[a-z0-9.-]+)(\[1m\])?$/.test(model)) throw new SessionError("bad_request", `unknown model ${model}`);
    args.push("--model", model);
  }
  const pm = spec.permission_mode?.trim();
  if (pm && pm !== "default") {
    if (!(PERMISSION_MODES as readonly string[]).includes(pm)) throw new SessionError("bad_request", `unknown permission mode ${pm}`);
    args.push("--permission-mode", pm);
  }
  // Claude Code's own default is its dark theme (and "auto" follows macOS, not the terminal), so
  // each session gets the palette that reads on the terminal; its global config is untouched.
  if (spec.theme) {
    if (!isClaudeTheme(spec.theme)) throw new SessionError("bad_request", `unknown theme ${spec.theme}`);
    args.push("--settings", JSON.stringify({ theme: spec.theme }));
  }
  if (spec.resume_id && spec.continue) throw new SessionError("bad_request", "continue and resume are two different starts");
  if (spec.resume_id) {
    if (!isSessionId(spec.resume_id)) throw new SessionError("bad_request", "resume_id is not a Claude Code session id");
    args.push("--resume", spec.resume_id);
    return { args, claudeSessionId: spec.resume_id };
  }
  if (spec.continue) {
    args.push("--continue");
    return { args, claudeSessionId: null };
  }
  const id = newId();
  args.push("--session-id", id);
  return { args, claudeSessionId: id };
}

/** "my-app: build the composer and" from a folder and a prompt. */
export function autoTitle(directory: string, prompt: string | null): string {
  const folder = basename(directory) || directory;
  // Claude Code's own markers for an attached image or a collapsed paste are not words, and nor are
  // the tags around a pasted block (<pasted_content id="…">).
  const clean = prompt
    ?.replace(/\[(?:Image|Pasted text) #\d+[^\]]*\]/g, " ")
    .replace(/<\/?[A-Za-z][\w-]*(?:\s[^>]*)?>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return folder;
  let words = clean.split(" ").slice(0, 6).join(" ");
  // A long run is cut at a word, not inside one.
  if (words.length > 48) words = `${words.slice(0, 48).replace(/\s+\S*$/, "") || words.slice(0, 47)}…`;
  return `${folder}: ${words}`;
}

interface Session {
  id: number;
  kind: Kind;
  directory: string;
  title: string;
  titleAuto: boolean;
  args: string[];
  term: PtyLike;
  pid: number;
  started_at: string;
  cols: number;
  rows: number;
  scrollback: string[];
  scrollbackBytes: number;
  sink: Sink | null;
  detachUntil: number | null;
  claudeSessionId: string | null;
  lastOutputAt: number;
  promptLookups: number;
  /** Bytes of an earlier session's screen replayed at the top (a reopened session). */
  replayed: number;
}

export interface SessionView {
  id: number;
  kind: Kind;
  directory: string;
  folder: string;
  title: string;
  state: "running" | "detached";
  started_at: string;
  detach_until: string | null;
  pid: number;
  cols: number;
  rows: number;
  args: string[];
  claude_session_id: string | null;
  last_output_at: string;
  /** Bytes of an earlier session's screen put back at the top when this one was reopened. */
  replayed: number;
}

export interface ManagerOptions {
  spawn: Spawner;
  launch: Launcher;
  store: Store;
  /** How long a closed tab's session lives on; 0 keeps it until the user ends it. Changed at runtime. */
  detachMs: number;
  softCap: number;
  hardCap: number;
  scrollbackMax: number;
  /** The first prompt of a Claude session once its transcript has one (tab titles). */
  firstPrompt?: (directory: string, claudeSessionId: string) => string | null;
  log?: (o: Record<string, unknown>, msg: string) => void;
}

const clampCols = (n: number) => Math.max(20, Math.min(400, Math.round(n) || 120));
const clampRows = (n: number) => Math.max(5, Math.min(200, Math.round(n) || 32));

export class SessionManager extends EventEmitter {
  private readonly sessions = new Map<number, Session>();
  private readonly sweeper: ReturnType<typeof setInterval>;

  constructor(private readonly o: ManagerOptions) {
    super();
    this.sweeper = setInterval(() => this.sweep(), 10_000);
    this.sweeper.unref?.();
  }

  private log(o: Record<string, unknown>, msg: string): void {
    this.o.log?.(o, msg);
  }

  get count(): number {
    return this.sessions.size;
  }

  start(spec: StartSpec, opts: { overCap?: boolean } = {}): SessionView {
    const open = this.sessions.size;
    if (open >= this.o.hardCap || (open >= this.o.softCap && !opts.overCap)) {
      throw new SessionError("cap", `${open} sessions are open; close one first`, { soft_cap: this.o.softCap, hard_cap: this.o.hardCap, open });
    }
    const launch = this.o.launch(spec);
    const cols = clampCols(spec.cols);
    const rows = clampRows(spec.rows);
    let term: PtyLike;
    try {
      term = this.o.spawn(launch.file, launch.args, { cols, rows, cwd: spec.directory, env: launch.env });
    } catch (err) {
      throw new SessionError("spawn_failed", `could not start: ${err instanceof Error ? err.message : String(err)}`);
    }
    const title = spec.title?.trim() || autoTitle(spec.directory, spec.promptHint ?? null);
    const row = this.o.store.start({ directory: spec.directory, kind: spec.kind, title, args: launch.args, claude_session_id: launch.claudeSessionId });
    const s: Session = {
      id: row.id,
      kind: spec.kind,
      directory: spec.directory,
      title,
      titleAuto: !spec.title?.trim(),
      args: launch.args,
      term,
      pid: term.pid,
      started_at: row.started_at,
      cols,
      rows,
      scrollback: spec.replay ? [spec.replay] : [],
      scrollbackBytes: spec.replay?.length ?? 0,
      sink: null,
      // A session nobody has attached to yet is detached from the start, so a start request
      // whose page never connects does not leave a process behind forever.
      detachUntil: this.o.detachMs ? Date.now() + this.o.detachMs : null,
      claudeSessionId: launch.claudeSessionId,
      lastOutputAt: Date.now(),
      promptLookups: spec.promptHint ? 1 : 0,
      replayed: spec.replay ? spec.replay.length : 0,
    };
    this.sessions.set(s.id, s);
    this.wire(s, term);
    this.log({ session: s.id, kind: s.kind, directory: s.directory, pid: s.pid, args: s.args }, "session started");
    this.emit("change");
    return this.view(s.id) as SessionView;
  }

  private output(s: Session, d: string): void {
    s.lastOutputAt = Date.now();
    s.scrollback.push(d);
    s.scrollbackBytes += d.length;
    while (s.scrollbackBytes > this.o.scrollbackMax && s.scrollback.length > 1) s.scrollbackBytes -= (s.scrollback.shift() as string).length;
    s.sink?.send({ t: "out", d });
    this.emit("output", s.id, d);
  }

  private wire(s: Session, term: PtyLike): void {
    term.onData((d) => {
      if (s.term === term) this.output(s, d);
    });
    term.onExit(({ exitCode }) => {
      if (this.sessions.get(s.id) !== s) return;
      this.finish(s, `process exited (${exitCode})`, false);
    });
  }

  private toView(s: Session): SessionView {
    return {
      id: s.id,
      kind: s.kind,
      directory: s.directory,
      folder: basename(s.directory) || s.directory,
      title: s.title,
      state: s.sink ? "running" : "detached",
      started_at: s.started_at,
      detach_until: s.sink || s.detachUntil === null ? null : new Date(s.detachUntil).toISOString(),
      pid: s.pid,
      cols: s.cols,
      rows: s.rows,
      args: s.args,
      claude_session_id: s.claudeSessionId,
      last_output_at: new Date(s.lastOutputAt).toISOString(),
      replayed: s.replayed,
    };
  }

  view(id: number): SessionView | null {
    const s = this.sessions.get(id);
    return s ? this.toView(s) : null;
  }

  list(): SessionView[] {
    return [...this.sessions.values()].sort((a, b) => a.id - b.id).map((s) => this.toView(s));
  }

  /** Everything still in a session's scrollback, as the program wrote it. */
  scrollbackText(id: number): string {
    return this.sessions.get(id)?.scrollback.join("") ?? "";
  }

  has(id: number): boolean {
    return this.sessions.has(id);
  }

  attached(id: number): boolean {
    return Boolean(this.sessions.get(id)?.sink);
  }

  /**
   * Connects a socket and replays the scrollback. With `takeover` a second socket replaces the
   * first (a page reopened elsewhere); without it a second socket is refused as busy.
   */
  attach(id: number, sink: Sink, opts: { takeover: boolean; hello?: Record<string, unknown> }): "ok" | "busy" | "gone" {
    const s = this.sessions.get(id);
    if (!s) return "gone";
    if (s.sink && s.sink !== sink) {
      if (!opts.takeover) return "busy";
      const old = s.sink;
      s.sink = null;
      old.send({ t: "taken" });
      old.close(4005, "opened in another tab");
    }
    s.sink = sink;
    s.detachUntil = null;
    sink.send({ t: "state", ...(opts.hello ?? {}), session: this.toView(s) });
    if (s.scrollback.length) sink.send({ t: "out", d: s.scrollback.join(""), replay: true });
    this.emit("change");
    return "ok";
  }

  /** The socket went away: the session stays for the detach window. */
  release(id: number, sink: Sink): void {
    const s = this.sessions.get(id);
    if (!s || s.sink !== sink) return;
    s.sink = null;
    s.detachUntil = this.o.detachMs ? Date.now() + this.o.detachMs : null;
    this.log({ session: s.id, until: s.detachUntil === null ? "no limit" : new Date(s.detachUntil).toISOString() }, "session detached");
    this.emit("change");
  }

  input(id: number, d: string): void {
    const s = this.sessions.get(id);
    if (!s) return;
    s.term.write(d);
    if (s.kind === "claude" && s.titleAuto && s.claudeSessionId && d.includes("\r") && s.promptLookups === 0) this.lookUpTitle(s);
  }

  /** After the first Enter, read the first prompt from the transcript a few times until it lands. */
  private lookUpTitle(s: Session): void {
    const lookup = this.o.firstPrompt;
    if (!lookup || !s.claudeSessionId) return;
    const delays = [1500, 5000, 15000, 45000];
    const tryAt = (i: number) => {
      const t = setTimeout(() => {
        if (this.sessions.get(s.id) !== s || !s.titleAuto || !s.claudeSessionId) return;
        let prompt: string | null;
        try {
          prompt = lookup(s.directory, s.claudeSessionId);
        } catch {
          prompt = null;
        }
        if (prompt) this.setTitle(s, autoTitle(s.directory, prompt), true);
        else if (i + 1 < delays.length) tryAt(i + 1);
        else s.promptLookups = 0; // try again on the next Enter
      }, delays[i]);
      t.unref?.();
    };
    s.promptLookups = 1;
    tryAt(0);
  }

  private setTitle(s: Session, title: string, auto: boolean): void {
    s.title = title;
    if (!auto) s.titleAuto = false;
    this.o.store.update(s.id, { title });
    s.sink?.send({ t: "title", title });
    this.emit("change");
  }

  resize(id: number, cols: number, rows: number): void {
    const s = this.sessions.get(id);
    if (!s) return;
    s.cols = clampCols(cols);
    s.rows = clampRows(rows);
    try {
      s.term.resize(s.cols, s.rows);
    } catch {
      /* the process is on its way out */
    }
  }

  /**
   * Makes a full-screen program redraw after a reattach: a resize to the same size sends no
   * SIGWINCH, so the height dips by one row and comes back.
   */
  repaint(id: number): void {
    const s = this.sessions.get(id);
    if (!s || s.kind !== "claude") return;
    try {
      s.term.resize(s.cols, Math.max(5, s.rows - 1));
    } catch {
      return;
    }
    // s.cols and s.rows still hold the real size (or a newer one from a resize in between).
    const t = setTimeout(() => {
      if (this.sessions.get(id) === s) this.resize(id, s.cols, s.rows);
    }, 60);
    t.unref?.();
  }

  rename(id: number, title: string): SessionView {
    const s = this.sessions.get(id);
    if (!s) throw new SessionError("not_found", "no such session");
    const t = title.replace(/\s+/g, " ").trim().slice(0, 80);
    if (!t) throw new SessionError("bad_request", "the title is empty");
    this.setTitle(s, t, false);
    return this.toView(s);
  }

  /** Records the Claude session id a `--continue` start picked up, once it is known. */
  setClaudeSessionId(id: number, claudeSessionId: string): void {
    const s = this.sessions.get(id);
    if (!s || s.claudeSessionId) return;
    s.claudeSessionId = claudeSessionId;
    this.o.store.update(id, { claude_session_id: claudeSessionId });
  }

  end(id: number, reason: string): boolean {
    const s = this.sessions.get(id);
    if (!s) return false;
    this.finish(s, reason, true);
    return true;
  }

  endAll(reason: string): void {
    for (const s of [...this.sessions.values()]) this.finish(s, reason, true);
  }

  private finish(s: Session, reason: string, kill: boolean): void {
    const view = this.toView(s);
    const screen = s.scrollback.join("");
    this.sessions.delete(s.id);
    if (kill) {
      try {
        s.term.kill();
      } catch {
        /* already gone */
      }
    }
    try {
      this.o.store.end(s.id, reason);
    } catch (err) {
      this.log({ err: String(err) }, "session row not closed");
    }
    if (s.sink) {
      s.sink.send({ t: "exit", reason });
      s.sink.close(1000, reason.slice(0, 100));
      s.sink = null;
    }
    this.log({ session: s.id, directory: s.directory, reason }, "session ended");
    // The service saves the screen and writes the handoff from this.
    this.emit("ended", view, reason, screen);
    this.emit("change");
  }

  /** Ends detached sessions whose window has passed (wall clock, so sleep counts). */
  sweep(now = Date.now()): void {
    for (const s of [...this.sessions.values()]) {
      if (!s.sink && s.detachUntil !== null && now >= s.detachUntil) this.finish(s, "closed tab timed out", true);
    }
  }

  /** How long a closed tab's session lives on, in ms; 0 means it lives until the user ends it. */
  get detachMs(): number {
    return this.o.detachMs;
  }

  setDetachMs(ms: number): void {
    const was = this.o.detachMs;
    this.o.detachMs = Math.max(0, ms);
    for (const s of this.sessions.values()) {
      if (s.sink) continue;
      // Move the windows of the sessions already closed, so the new setting takes effect at once.
      if (this.o.detachMs === 0) s.detachUntil = null;
      else if (s.detachUntil === null) s.detachUntil = Date.now() + this.o.detachMs;
      else s.detachUntil += this.o.detachMs - (was || this.o.detachMs);
    }
    this.emit("change");
  }

  dispose(): void {
    clearInterval(this.sweeper);
  }
}
