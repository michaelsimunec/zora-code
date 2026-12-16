// The handoff written when a Claude Code session ends (by the user, by the closed-tab timer, or by a
// restart): the same paragraph the handoff button drafts, with the reason it ended. It goes to the
// project's log for work in a backend project folder, and to the backend as a "Session handoff"
// note either way, through the outbox so nothing is lost while the backend is out of reach.
// Sessions with no turn of their own write nothing, and a session whose handoff the user wrote by
// hand only writes again if it did more afterwards.
import { execFileSync } from "node:child_process";
import { draftHandoff } from "./handoff.js";
import type { Outbox } from "./outbox.js";
import type { SessionView } from "./sessions.js";
import { timeline } from "./timeline.js";
import { lastReply, transcriptFile } from "./transcripts.js";

export interface AutoLogDeps {
  home: string;
  /** The folder holding one sub-folder per backend project. */
  projectsDir: string;
  outbox: Outbox;
  /** Turns already covered by a handoff the user wrote by hand, per session. */
  covered: Map<number, number>;
  log?: (o: Record<string, unknown>, msg: string) => void;
}

/** `git diff --stat HEAD` in one line, read without waiting on the event loop (this runs at shutdown too). */
export function diffLine(dir: string): string | null {
  try {
    const out = execFileSync("git", ["-C", dir, "diff", "--stat", "HEAD"], { timeout: 3000, maxBuffer: 4 * 1024 * 1024 }).toString();
    const last = out.trim().split("\n").pop()?.trim();
    return last && /changed/.test(last) ? last : null;
  } catch {
    return null;
  }
}

/** The backend project a folder belongs to, when it is inside one of the project folders. */
export function projectSlug(dir: string, projectsDir: string): string | null {
  if (!dir.startsWith(`${projectsDir}/`)) return null;
  const slug = dir.slice(projectsDir.length + 1).split("/")[0];
  return slug && /^[a-z0-9][a-z0-9-]{0,80}$/.test(slug) ? slug : null;
}

export interface AutoLogResult {
  wrote: ("project" | "note")[];
  line: string | null;
  skipped: string | null;
}

export function sessionEnded(view: SessionView, reason: string, d: AutoLogDeps): AutoLogResult {
  const none = (skipped: string): AutoLogResult => ({ wrote: [], line: null, skipped });
  if (view.kind !== "claude") return none("not a Claude Code session");
  if (!view.claude_session_id) return none("no conversation id");
  const file = transcriptFile(d.home, view.directory, view.claude_session_id);
  if (!file) return none("no transcript");
  const turns = timeline(file, view.directory, 1000).turns.filter((t) => t.kind !== "start" && (!t.at || t.at >= view.started_at));
  if (turns.length === 0) return none("no turns in this session");
  const covered = d.covered.get(view.id) ?? 0;
  if (turns.length <= covered) return none("already in the handoff the user wrote");
  d.covered.delete(view.id);

  const prefix = `${view.folder}: `;
  const title = view.title.startsWith(prefix) ? view.title.slice(prefix.length) : view.title;
  const slug = projectSlug(view.directory, d.projectsDir);
  const folder = slug ? `the ${slug} project` : view.directory.replace(d.home, "~");
  const draft = draftHandoff({ title, folder, turns: turns.slice(covered), diff: diffLine(view.directory), reply: lastReply(d.home, view.directory, view.claude_session_id) });
  const line = `${draft} The session ended: ${reason}.`;
  const wrote: AutoLogResult["wrote"] = [];
  if (slug) {
    d.outbox.add({ kind: "project_log", slug, text: line });
    wrote.push("project");
  }
  d.outbox.add({ kind: "note", title: `Session handoff, ${new Date().toISOString().slice(0, 16).replace("T", " ")}`, text: line });
  wrote.push("note");
  d.log?.({ session: view.id, wrote, reason }, "handoff written");
  return { wrote, line, skipped: null };
}
