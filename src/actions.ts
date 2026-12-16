// Quick actions for a folder: tests, typecheck and lint, build, pull, push, and its own deploy
// (the buttons come from workspace.ts). Each runs in a shell tab of its own that opens when asked:
// the tab shows the command, runs it, reports its exit code to the service with a private OSC sequence (xterm ignores OSC
// numbers it does not know), then stays an ordinary shell. The service keeps the last run of each
// action (its exit code and the tail of its output) for the sidebar's log pane.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { SessionError, type SessionManager, type SessionView } from "./sessions.js";

export interface ActionDef {
  id: string;
  label: string;
  command: string;
  /** Actions that reach past this machine ask first; the dialog names what they touch. */
  confirm: { title: string; body: string } | null;
}

export interface ActionRun {
  action: string;
  label: string;
  /** The folder this ran in; the buttons and the log follow the folder in the active tab. */
  dir: string;
  session_id: number;
  started_at: string;
  ended_at: string | null;
  exit: number | null;
  /** True when the tab was closed before the command finished. */
  stopped: boolean;
  tail: string[];
}

const MARK = "\x1b]7707;exit=";

/** A string quoted for the shell. */
export function sq(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** The zsh script a quick action's tab runs: the command shown, run, its exit code reported, then a shell. */
export function actionScript(command: string): string {
  return [
    `printf '\\033[1m$ %s\\033[0m\\n\\n' ${sq(command)}`,
    command,
    "zc_exit=$?",
    `printf '\\033]7707;exit=%d\\007' $zc_exit`,
    `if [ $zc_exit -eq 0 ]; then printf '\\n\\033[32mDone, exit 0.\\033[0m\\n'; else printf '\\n\\033[31mExit %d.\\033[0m\\n' $zc_exit; fi`,
    "exec /bin/zsh -l",
  ].join("\n");
}

/**
 * Terminal output as the lines it leaves on screen: a small line emulator for what command-line
 * tools use to redraw (carriage return, cursor up and down, column moves, erase in line and below),
 * so a progress display that rewrites itself (pnpm's, vitest's) reads as its final state. Other
 * escape sequences are dropped.
 */
export function plainLines(raw: string): string[] {
  const lines: string[] = [""];
  let row = 0;
  let col = 0;
  const put = (ch: string) => {
    const l = lines[row] ?? "";
    lines[row] = (l.length < col ? l.padEnd(col) : l.slice(0, col)) + ch + l.slice(col + 1);
    col += 1;
  };
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i] as string;
    if (c === "\x1b") {
      const next = raw[i + 1];
      if (next === "[") {
        let j = i + 2;
        while (j < raw.length && !/[@-~]/.test(raw[j] as string)) j++;
        const params = raw.slice(i + 2, j);
        const n = Math.max(1, Number.parseInt(params, 10) || 1);
        const final = raw[j];
        if (final === "A") row = Math.max(0, row - n);
        else if (final === "B" || final === "E") {
          row += n;
          while (lines.length <= row) lines.push("");
          if (final === "E") col = 0;
        } else if (final === "F") {
          row = Math.max(0, row - n);
          col = 0;
        } else if (final === "G") col = n - 1;
        else if (final === "C") col += n;
        else if (final === "D") col = Math.max(0, col - n);
        else if (final === "K") {
          const l = lines[row] ?? "";
          lines[row] = params === "2" ? "" : params === "1" ? " ".repeat(Math.min(col, l.length)) + l.slice(col) : l.slice(0, col);
        } else if (final === "J" && (params === "" || params === "0")) {
          lines[row] = (lines[row] ?? "").slice(0, col);
          lines.length = row + 1;
        }
        i = j;
      } else if (next === "]") {
        let j = i + 2;
        while (j < raw.length && raw[j] !== "\x07" && !(raw[j] === "\x1b" && raw[j + 1] === "\\")) j++;
        i = raw[j] === "\x07" ? j : j + 1;
      } else i += 1;
    } else if (c === "\n") {
      row += 1;
      col = 0;
      while (lines.length <= row) lines.push("");
    } else if (c === "\r") col = 0;
    else if (c === "\b") col = Math.max(0, col - 1);
    else if (c === "\t") col = (Math.floor(col / 8) + 1) * 8;
    else if (c >= " " && c !== "\x7f") put(c);
  }
  return lines.map((l) => l.trimEnd());
}

/** The last lines a command printed before its exit mark, blank ends trimmed. */
export function tailBeforeMark(raw: string, max = 20): string[] {
  const at = raw.lastIndexOf(MARK);
  const lines = plainLines(at >= 0 ? raw.slice(0, at) : raw);
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines.slice(-max).map((l) => (l.length > 240 ? `${l.slice(0, 239)}…` : l));
}

export class ActionError extends Error {
  constructor(
    readonly code: "unknown" | "confirm" | "running" | "large",
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/**
 * The step a Ship (or any action that announces its steps with "== name") was in when it ended: the
 * last announced step in its output. Null when it announced none.
 */
export function lastStep(raw: string): string | null {
  const at = raw.lastIndexOf(MARK);
  const lines = plainLines(at >= 0 ? raw.slice(0, at) : raw);
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /^== (.+)$/.exec((lines[i] ?? "").trim());
    if (m) return (m[1] ?? "").trim();
  }
  return null;
}

export class ActionRunner {
  private readonly runs = new Map<string, ActionRun>();
  private readonly pending = new Map<number, string>();
  /** Called once when a run's exit mark is seen, with its whole scrollback (Ship's end goes in the log). */
  onEnd: ((run: ActionRun, scrollback: string) => void) | null = null;

  constructor(
    private readonly manager: SessionManager,
    private readonly file: string | null,
  ) {
    if (file && existsSync(file)) {
      try {
        for (const r of JSON.parse(readFileSync(file, "utf8")) as ActionRun[]) if (r.dir) this.runs.set(`${r.dir}::${r.action}`, r);
      } catch {
        /* a damaged file only loses the last runs */
      }
    }
    manager.on("output", (id: number, d: string) => this.onOutput(id, d));
  }

  private save(): void {
    if (this.file) writeFileSync(this.file, JSON.stringify([...this.runs.values()], null, 2), { mode: 0o600 });
  }

  private runFor(sessionId: number): ActionRun | undefined {
    for (const r of this.runs.values()) if (r.session_id === sessionId && r.exit === null && !r.stopped) return r;
    return undefined;
  }

  private static key(dir: string, id: string): string {
    return `${dir}::${id}`;
  }

  private onOutput(id: number, d: string): void {
    const run = this.runFor(id);
    if (!run) return;
    const b = (this.pending.get(id) ?? "") + d;
    // eslint-disable-next-line no-control-regex -- the exit mark is an OSC sequence
    const m = /\x1b\]7707;exit=(\d+)\x07/.exec(b);
    if (!m) {
      this.pending.set(id, b.slice(-32));
      return;
    }
    this.pending.delete(id);
    run.exit = Number(m[1]);
    run.ended_at = new Date().toISOString();
    // The mark itself may still be in this chunk only, so the tail is cut from scrollback plus it.
    const raw = this.manager.scrollbackText(id);
    run.tail = tailBeforeMark(raw.includes(MARK) ? raw : raw + d);
    this.save();
    try {
      this.onEnd?.(run, raw.includes(MARK) ? raw : raw + d);
    } catch {
      /* the log line is a nicety; a run's end is still recorded */
    }
    this.manager.emit("change");
  }

  /** The runs of one folder, by action id; every run is kept, so a folder's log survives a switch. */
  list(dir: string): Record<string, ActionRun> {
    for (const r of this.runs.values()) {
      if (r.exit === null && !r.stopped && !this.manager.has(r.session_id)) {
        r.stopped = true;
        r.ended_at = new Date().toISOString();
        this.save();
      }
    }
    const out: Record<string, ActionRun> = {};
    for (const r of this.runs.values()) if (r.dir === dir) out[r.action] = r;
    return out;
  }

  /** Runs one of a folder's actions, or a command built for this moment (Ship). */
  runCustom(def: ActionDef, dir: string, o: { cols: number; rows: number }): { session: SessionView; run: ActionRun } {
    const key = ActionRunner.key(dir, def.id);
    const prev = this.runs.get(key);
    if (prev && prev.exit === null && !prev.stopped && this.manager.has(prev.session_id)) {
      throw new ActionError("running", `${def.label} is still running`, { session_id: prev.session_id });
    }
    // The previous run's tab is only a log by now; the new run takes its place.
    if (prev && this.manager.has(prev.session_id)) this.manager.end(prev.session_id, "action run again");
    let view: SessionView;
    try {
      view = this.manager.start({ kind: "shell", directory: dir, title: def.label, cols: o.cols, rows: o.rows, command: actionScript(def.command) }, { overCap: true });
    } catch (err) {
      if (err instanceof SessionError) throw err;
      throw new SessionError("spawn_failed", err instanceof Error ? err.message : String(err));
    }
    const run: ActionRun = { action: def.id, label: def.label, dir, session_id: view.id, started_at: new Date().toISOString(), ended_at: null, exit: null, stopped: false, tail: [] };
    this.runs.set(key, run);
    this.save();
    return { session: view, run };
  }
}
