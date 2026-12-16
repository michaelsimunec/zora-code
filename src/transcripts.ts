// Claude Code's own session list for a folder, for Resume: the transcripts it writes under
// ~/.claude/projects/<encoded cwd>/<session id>.jsonl. Each line is one JSON record; the ones used
// here are user prompts (type "user", not meta, text content), "ai-title" and "custom-title"
// records, and the cwd every message carries. Large transcripts are read only at the head (for
// the first prompt) and the tail (for the latest title).
import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { join } from "node:path";

export interface ResumeEntry {
  id: string;
  first_prompt: string | null;
  title: string | null;
  last_at: string;
  bytes: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isSessionId(s: string): boolean {
  return UUID.test(s);
}

/** Claude Code names a folder's transcript directory by its path with every non-alphanumeric as "-". */
export function encodeCwd(dir: string): string {
  return dir.replace(/[^a-zA-Z0-9]/g, "-");
}

function readRange(file: string, start: number, length: number): string {
  const fd = openSync(file, "r");
  try {
    const buf = Buffer.alloc(length);
    const n = readSync(fd, buf, 0, length, start);
    return buf.subarray(0, n).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

function lines(text: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const l of text.split("\n")) {
    if (!l.startsWith("{")) continue;
    try {
      out.push(JSON.parse(l) as Record<string, unknown>);
    } catch {
      /* a line cut by the read window */
    }
  }
  return out;
}

/** The text of a user prompt record, or null for meta, tool results, and sidechains. */
export function promptText(o: Record<string, unknown>): string | null {
  if (o["type"] !== "user" || o["isMeta"] || o["isSidechain"]) return null;
  const m = o["message"] as { role?: string; content?: unknown } | undefined;
  if (!m || m.role !== "user") return null;
  let text = "";
  if (typeof m.content === "string") text = m.content;
  else if (Array.isArray(m.content)) {
    for (const c of m.content as { type?: string; text?: string }[]) {
      if (c.type === "tool_result") return null;
      if (c.type === "text" && c.text) text += (text ? "\n" : "") + c.text;
    }
  }
  text = text.trim();
  return text || null;
}

/** A slash command record reads as "/name args"; local command output and caveats are skipped. */
export function commandOrPrompt(text: string): { kind: "prompt" | "command" | "noise"; text: string } {
  const cmd = /<command-name>([^<]*)<\/command-name>/.exec(text);
  if (cmd) {
    const args = /<command-args>([^<]*)<\/command-args>/.exec(text)?.[1]?.trim();
    return { kind: "command", text: `${cmd[1]?.trim() ?? ""}${args ? ` ${args}` : ""}` };
  }
  if (/^<(local-command-|command-message|bash-|system-reminder)/.test(text) || text.startsWith("Caveat:")) return { kind: "noise", text };
  return { kind: "prompt", text };
}

export interface TranscriptSummary {
  cwd: string | null;
  first_prompt: string | null;
  title: string | null;
}

const cache = new Map<string, { mtime: number; size: number; s: TranscriptSummary }>();

export function summarize(file: string): TranscriptSummary {
  const st = statSync(file);
  const hit = cache.get(file);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.s;
  const s = readSummary(file, st.size);
  if (cache.size > 500) cache.clear();
  cache.set(file, { mtime: st.mtimeMs, size: st.size, s });
  return s;
}

function readSummary(file: string, size: number): TranscriptSummary {
  const head = lines(readRange(file, 0, Math.min(size, 512 * 1024)));
  let cwd: string | null = null;
  let first: string | null = null;
  let firstCommand: string | null = null;
  for (const o of head) {
    if (!cwd && typeof o["cwd"] === "string") cwd = o["cwd"];
    const t = promptText(o);
    if (!t) continue;
    const c = commandOrPrompt(t);
    if (c.kind === "prompt") {
      first = c.text;
      break;
    }
    if (c.kind === "command" && !firstCommand) firstCommand = c.text;
  }
  const tailStart = Math.max(0, size - 96 * 1024);
  const tail = tailStart === 0 ? head : lines(readRange(file, tailStart, size - tailStart));
  let title: string | null = null;
  let custom: string | null = null;
  for (const o of tail) {
    if (o["type"] === "custom-title" && typeof o["customTitle"] === "string") custom = o["customTitle"];
    if (o["type"] === "ai-title" && typeof o["aiTitle"] === "string") title = o["aiTitle"];
  }
  return { cwd, first_prompt: first ?? firstCommand, title: custom ?? title };
}

/** The transcript directory for a folder: the encoded name, else a scan by the recorded cwd. */
export function transcriptDir(home: string, dir: string): string | null {
  const root = join(home, ".claude", "projects");
  const direct = join(root, encodeCwd(dir));
  if (existsSync(direct)) return direct;
  if (!existsSync(root)) return null;
  for (const d of readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const files = readdirSync(join(root, d.name)).filter((f) => f.endsWith(".jsonl"));
    const probe = files[0];
    if (probe && summarize(join(root, d.name, probe)).cwd === dir) return join(root, d.name);
  }
  return null;
}

/** Claude Code's sessions for a folder, newest first, each with its first prompt and title. */
export function resumeList(home: string, dir: string, limit = 30): ResumeEntry[] {
  const tdir = transcriptDir(home, dir);
  if (!tdir) return [];
  const files = readdirSync(tdir)
    .filter((f) => f.endsWith(".jsonl") && isSessionId(f.slice(0, -6)))
    .map((f) => {
      const st = statSync(join(tdir, f));
      return { f, mtime: st.mtimeMs, bytes: st.size };
    })
    .sort((a, b) => b.mtime - a.mtime);
  const out: ResumeEntry[] = [];
  for (const { f, mtime, bytes } of files) {
    if (out.length >= limit) break;
    const s = summarize(join(tdir, f));
    if (!s.first_prompt) continue;
    out.push({ id: f.slice(0, -6), first_prompt: s.first_prompt, title: s.title, last_at: new Date(mtime).toISOString(), bytes });
  }
  return out;
}

/** A session's transcript file, if it exists yet. */
export function transcriptFile(home: string, dir: string, sessionId: string): string | null {
  if (!isSessionId(sessionId)) return null;
  const tdir = transcriptDir(home, dir);
  const file = tdir ? join(tdir, `${sessionId}.jsonl`) : null;
  return file && existsSync(file) ? file : null;
}

/**
 * The text of Claude's last reply: every assistant text block after the last real prompt, read
 * from the transcript's tail (one content block per record), so it is the reply as written rather
 * than the screen's wrapped lines. Null while there is none.
 */
export function lastReply(home: string, dir: string, sessionId: string): string | null {
  const file = transcriptFile(home, dir, sessionId);
  if (!file) return null;
  const size = statSync(file).size;
  const start = Math.max(0, size - 1024 * 1024);
  let parts: string[] = [];
  for (const o of lines(readRange(file, start, size - start))) {
    if (o["isSidechain"]) continue;
    const p = promptText(o);
    if (p && commandOrPrompt(p).kind === "prompt") {
      parts = [];
      continue;
    }
    if (o["type"] !== "assistant") continue;
    const content = (o["message"] as { content?: unknown } | undefined)?.content;
    if (!Array.isArray(content)) continue;
    for (const c of content as { type?: string; text?: string }[]) if (c.type === "text" && c.text?.trim()) parts.push(c.text.trim());
  }
  return parts.length ? parts.join("\n\n") : null;
}

/** The first real prompt of one session, once its transcript exists (for the tab title). */
export function firstPromptOf(home: string, dir: string, sessionId: string): string | null {
  const tdir = transcriptDir(home, dir);
  if (!tdir) return null;
  const file = join(tdir, `${sessionId}.jsonl`);
  if (!existsSync(file)) return null;
  const s = summarize(file);
  return s.first_prompt && !s.first_prompt.startsWith("/") ? s.first_prompt : null;
}
