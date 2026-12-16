// The session history: one row per terminal tab in a small SQLite file (sessions.db in the data
// folder), so the sidebar can list past sessions and reopen them. Uses Node's built-in node:sqlite.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface SessionRecord {
  id: number;
  directory: string;
  started_at: string;
  ended_at: string | null;
  duration_s: number | null;
  end_reason: string | null;
  kind: string | null;
  title: string | null;
  args: string | null;
  claude_session_id: string | null;
}

export interface StartRecord {
  directory: string;
  kind: string;
  title: string;
  args: string[];
  claude_session_id: string | null;
}

export interface Store {
  start(r: StartRecord): { id: number; started_at: string };
  end(id: number, reason: string): void;
  update(id: number, patch: { title?: string; claude_session_id?: string | null }): void;
  list(limit: number): SessionRecord[];
  get(id: number): SessionRecord | null;
  /** The most recent start per directory, for "last session" marks. */
  lastByDirectory(): Record<string, string>;
}

function nowIso(): string {
  return new Date().toISOString();
}

/** Opens (or creates) the history file; ":memory:" gives a throwaway one for tests. */
export function openStore(path: string): Store {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY, directory TEXT NOT NULL, started_at TEXT NOT NULL,
    ended_at TEXT, duration_s INTEGER, end_reason TEXT,
    kind TEXT, title TEXT, args TEXT, claude_session_id TEXT);
    CREATE INDEX IF NOT EXISTS sessions_started ON sessions (started_at DESC);`);

  return {
    start(r) {
      const started = nowIso();
      const res = db
        .prepare("INSERT INTO sessions (directory, started_at, kind, title, args, claude_session_id) VALUES (?, ?, ?, ?, ?, ?)")
        .run(r.directory, started, r.kind, r.title, JSON.stringify(r.args), r.claude_session_id);
      return { id: Number(res.lastInsertRowid), started_at: started };
    },
    end(id, reason) {
      const cur = db.prepare("SELECT started_at FROM sessions WHERE id = ?").get(id) as { started_at: string } | undefined;
      if (!cur) return;
      const ended = nowIso();
      const duration = Math.max(0, Math.round((Date.parse(ended) - Date.parse(cur.started_at)) / 1000));
      db.prepare("UPDATE sessions SET ended_at = ?, duration_s = ?, end_reason = ? WHERE id = ? AND ended_at IS NULL").run(ended, duration, reason, id);
    },
    update(id, patch) {
      if (patch.title !== undefined) db.prepare("UPDATE sessions SET title = ? WHERE id = ?").run(patch.title, id);
      if (patch.claude_session_id !== undefined) db.prepare("UPDATE sessions SET claude_session_id = ? WHERE id = ?").run(patch.claude_session_id, id);
    },
    get(id) {
      return (db.prepare("SELECT * FROM sessions WHERE id = ?").get(id) as SessionRecord | undefined) ?? null;
    },
    list(limit) {
      return db.prepare("SELECT * FROM sessions ORDER BY started_at DESC, id DESC LIMIT ?").all(limit) as unknown as SessionRecord[];
    },
    lastByDirectory() {
      const rows = db.prepare("SELECT directory, MAX(started_at) AS at FROM sessions GROUP BY directory").all() as unknown as { directory: string; at: string }[];
      return Object.fromEntries(rows.map((r) => [r.directory, r.at]));
    },
  };
}
