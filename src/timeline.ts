// The timeline: a Claude Code session's transcript read as turns. A turn starts at each
// real prompt (or slash command) and holds the tool calls that followed with their targets, the
// files edited, and the commits made (read from git's own "[branch hash] subject" line in the
// result). The file is tailed: each read parses only the bytes added since the last one.
// Subagents' records (isSidechain) are left out, as they are in Claude Code's own view.
import { closeSync, openSync, readSync, statSync } from "node:fs";
import { commandOrPrompt, promptText } from "./transcripts.js";

export interface TimelineTool {
  id: string;
  name: string;
  target: string;
  at: string;
  error: boolean;
}

export interface TimelineTurn {
  at: string;
  prompt: string;
  kind: "prompt" | "command" | "start";
  tools: TimelineTool[];
  edits: string[];
  commits: { hash: string; subject: string }[];
}

interface State {
  size: number;
  rest: string;
  turns: TimelineTurn[];
  /** tool_use id to its turn and, for a git commit, a flag to read the result. */
  pending: Map<string, { turn: TimelineTurn; tool: TimelineTool; commit: boolean }>;
}

const EDIT_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const cache = new Map<string, State>();

function rel(p: string, cwd: string): string {
  return cwd && p.startsWith(`${cwd}/`) ? p.slice(cwd.length + 1) : p;
}

function oneLine(s: string, max = 140): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** What a tool call acted on, in a few words: a file, a command, a pattern, an address. */
export function toolTarget(name: string, input: Record<string, unknown>, cwd: string): string {
  const s = (k: string) => (typeof input[k] === "string" ? (input[k] as string) : "");
  if (s("file_path")) return rel(s("file_path"), cwd);
  if (s("notebook_path")) return rel(s("notebook_path"), cwd);
  if (name === "Bash") return oneLine(s("command").split("\n")[0] ?? "");
  if (name === "Grep") return oneLine(`${s("pattern")}${s("path") ? ` in ${rel(s("path"), cwd)}` : ""}`);
  if (name === "Glob") return oneLine(s("pattern"));
  if (name === "WebFetch") return oneLine(s("url"));
  if (name === "WebSearch") return oneLine(s("query"));
  if (name === "Task" || name === "Agent") return oneLine(s("description") || s("subagent_type"));
  if (name === "Skill") return oneLine(s("skill") || s("command"));
  if (name === "TodoWrite" && Array.isArray(input["todos"])) return `${(input["todos"] as unknown[]).length} items`;
  const first = Object.values(input).find((v) => typeof v === "string");
  return typeof first === "string" ? oneLine(first, 100) : "";
}

/** git's "[main 1f1f067] Subject" line in a commit's output. */
export function commitOf(output: string): { hash: string; subject: string } | null {
  const m = /^\[[^\]\s]+(?: \([^)]*\))? ([0-9a-f]{7,40})\] (.+)$/m.exec(output);
  return m ? { hash: m[1] as string, subject: oneLine(m[2] as string, 200) } : null;
}

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return (content as { type?: string; text?: string }[]).map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("\n");
  return "";
}

function apply(st: State, o: Record<string, unknown>, cwd: string): void {
  if (o["isSidechain"]) return;
  const at = typeof o["timestamp"] === "string" ? o["timestamp"] : "";
  const p = promptText(o);
  if (p) {
    const c = commandOrPrompt(p);
    if (c.kind !== "noise") st.turns.push({ at, prompt: oneLine(c.text, 240), kind: c.kind, tools: [], edits: [], commits: [] });
    return;
  }
  const content = (o["message"] as { content?: unknown } | undefined)?.content;
  if (!Array.isArray(content)) return;
  if (o["type"] === "assistant") {
    for (const b of content as { type?: string; id?: string; name?: string; input?: Record<string, unknown> }[]) {
      if (b.type !== "tool_use" || !b.name) continue;
      let turn = st.turns[st.turns.length - 1];
      if (!turn) {
        turn = { at, prompt: "Before the first prompt", kind: "start", tools: [], edits: [], commits: [] };
        st.turns.push(turn);
      }
      const input = b.input ?? {};
      const tool: TimelineTool = { id: b.id ?? "", name: b.name, target: toolTarget(b.name, input, cwd), at, error: false };
      turn.tools.push(tool);
      if (EDIT_TOOLS.has(b.name) && tool.target && !turn.edits.includes(tool.target)) turn.edits.push(tool.target);
      const commit = b.name === "Bash" && /\bgit\b[^\n]*\bcommit\b/.test(String(input["command"] ?? ""));
      if (b.id) st.pending.set(b.id, { turn, tool, commit });
    }
  } else if (o["type"] === "user") {
    for (const b of content as { type?: string; tool_use_id?: string; is_error?: boolean; content?: unknown }[]) {
      if (b.type !== "tool_result" || !b.tool_use_id) continue;
      const hit = st.pending.get(b.tool_use_id);
      if (!hit) continue;
      st.pending.delete(b.tool_use_id);
      hit.tool.error = b.is_error === true;
      if (hit.commit && !hit.tool.error) {
        const c = commitOf(resultText(b.content));
        if (c) hit.turn.commits.push(c);
      }
    }
  }
}

function readFrom(file: string, start: number, end: number): string {
  const fd = openSync(file, "r");
  try {
    const buf = Buffer.alloc(end - start);
    const n = readSync(fd, buf, 0, end - start, start);
    return buf.subarray(0, n).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

/** The session's turns so far, the newest last, reading only what was added since the last call. */
export function timeline(file: string, cwd: string, limit = 40): { turns: TimelineTurn[]; bytes: number } {
  const size = statSync(file).size;
  let st = cache.get(file);
  if (!st || size < st.size) {
    st = { size: 0, rest: "", turns: [], pending: new Map() };
    cache.set(file, st);
  }
  if (size > st.size) {
    const text = st.rest + readFrom(file, st.size, size);
    const lines = text.split("\n");
    st.rest = lines.pop() ?? "";
    for (const l of lines) {
      if (!l.startsWith("{")) continue;
      try {
        apply(st, JSON.parse(l) as Record<string, unknown>, cwd);
      } catch {
        /* a record cut short is completed by the next read */
      }
    }
    st.size = size;
    if (st.pending.size > 2000) st.pending.clear();
  }
  return { turns: st.turns.slice(-limit), bytes: size };
}
