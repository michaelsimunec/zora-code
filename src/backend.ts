// The one seam between Zora Code and the assistant behind it. Everything the app reads from or
// sends to the assistant (tasks, goals, calendar, projects, questions, notes, the ask bar, live
// events) goes through this interface. Two implementations ship: HttpBackend (backend-http.ts),
// which speaks the assistant's HTTP API, and MockBackend (mock/backend.ts), which runs on invented
// data in memory so the app works with no server at all.
import type { Answer, QuestionRow } from "./questions.js";

export interface Task {
  id: number;
  title: string;
  /** "open", "snoozed" or "done". */
  status: string;
  due_at: string | null;
  /** "low", "normal" or "high". */
  priority: string;
  tags: string[];
  /** The backend project the task belongs to, by slug. */
  project_id: string | null;
}

export interface TaskQuery {
  /** "week": due this week or undated; "overdue": past due; "all": every task. */
  view: "week" | "overdue" | "all";
  /** Only open (and snoozed) tasks. */
  open?: boolean;
  project?: string;
  limit: number;
}

/** A project as the backend lists it; its folder (README.md, tasks.md, plan.md) lives under PROJECTS_DIR. */
export interface BackendProject {
  slug: string;
  title?: string;
  status?: string;
  open_tasks?: number;
  suggestions?: number;
  research_files?: number;
  last_activity_at?: string | null;
  archived?: boolean;
}

/** Today's goals and check-in, as the Home recommender and the Today widget read them. */
export interface TodaySnapshot {
  goals?: { number: number; title: string; measure: string; week: { actual: number; target: number; status: string } }[];
  morning?: { status: string; one_thing: string | null; list: string[] } | null;
  waiting_on?: string | null;
  habits?: { name: string; done_today: boolean; this_week: number; target: number }[];
}

export interface CalendarEvent {
  id: number;
  title: string;
  start: string;
}

export interface Backend {
  /** "mock" or the backend's base URL, shown in the page and its links. */
  readonly address: string;
  readonly mock: boolean;

  // Reads.
  tasks(q: TaskQuery): Promise<Task[]>;
  today(): Promise<TodaySnapshot>;
  calendar(from: string, days: number): Promise<CalendarEvent[]>;
  projects(): Promise<BackendProject[]>;
  /** Every open question and proposal card the assistant holds for the user. */
  questions(): Promise<QuestionRow[]>;

  // Writes.
  completeTask(id: number): Promise<{ done: Task; next: Task | null }>;
  archiveProject(slug: string, archived: boolean): Promise<void>;
  answer(a: Answer): Promise<void>;
  /** A note item in the assistant (session handoffs, decisions with no project). */
  addNote(title: string, text: string, kind?: "session_handoff" | "decision"): Promise<{ id: number }>;
  /** One dated line in a project's log. */
  projectLog(slug: string, text: string): Promise<{ line: string }>;
  /** A message from the command bar; resolves with the assistant's reply. */
  ask(text: string): Promise<string>;

  /** Calls `fn` after each event that can change the questions; returns a function that stops it. */
  onEvent(fn: (type: string) => void): () => void;
}

/** A failed call in words: what went wrong on the way to the backend. */
export function whyUnreachable(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  if (err.name === "TimeoutError" || err.name === "AbortError") return "no answer in time";
  const code = (err.cause as { code?: string } | undefined)?.code;
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "the backend's address does not resolve";
  if (code === "ECONNREFUSED") return "the backend refused the connection";
  if (code === "EHOSTUNREACH" || code === "ENETUNREACH") return "no route to the backend";
  if (code === "ECONNRESET") return "the connection to the backend dropped";
  return code ? `${err.message} (${code})` : err.message;
}
