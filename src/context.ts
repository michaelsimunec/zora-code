// What the page shows from the backend, with the last good answer kept: the tasks for this week
// (or the open tasks of the project in focus) with the question counts, and the Questions page's
// list. When the backend is slow or down the panel says so at once, with when it last heard, and
// nothing else in the app waits on it.
import { whyUnreachable, type Backend, type Task } from "./backend.js";
import { questionViews, taskViews, type QuestionView, type SessionHint } from "./questions.js";

export interface QuestionCounts {
  /** Memory questions: facts the assistant wants confirmed. */
  memory: number;
  /** Task proposals. */
  suggestions: number;
  /** Decisions a project waits on. */
  projects: number;
  /** Every other proposal card (a habit, a subscription, and so on). */
  cards: number;
}

export interface BackendContext {
  ok: boolean;
  at: string;
  last_ok_at: string | null;
  error: string | null;
  scope: "week" | "project";
  project: string | null;
  tasks: Task[];
  counts: QuestionCounts | null;
  /** The backend's address for "open in the assistant" links; empty for the mock. */
  assistant_url: string;
}

/** Question kinds that are proposal cards rather than memory questions. */
const CARD_KINDS: Record<string, keyof QuestionCounts> = { task_proposal: "suggestions", project_question: "projects", subscription: "cards", habit_proposal: "cards", trade_idea: "cards" };

export function countQuestions(rows: { kind?: string }[]): QuestionCounts {
  const c: QuestionCounts = { memory: 0, suggestions: 0, projects: 0, cards: 0 };
  for (const r of rows) c[CARD_KINDS[r.kind ?? ""] ?? "memory"] += 1;
  return c;
}

export class ContextReader {
  private last: BackendContext | null = null;
  private lastOkAt: string | null = null;

  constructor(private readonly backend: Backend) {}

  get assistantUrl(): string {
    return this.backend.mock ? "" : this.backend.address;
  }

  /** The tasks and counts; `project` narrows the tasks to that project's open ones. */
  async context(project: string | null): Promise<BackendContext> {
    const at = new Date().toISOString();
    const scope = project ? "project" : "week";
    try {
      const [all, rows] = await Promise.all([
        this.backend.tasks(project ? { view: "all", open: true, project, limit: 50 } : { view: "week", limit: 50 }),
        this.backend.questions(),
      ]);
      const tasks = all.filter((x) => x.status === "open" || x.status === "snoozed");
      this.lastOkAt = at;
      this.last = { ok: true, at, last_ok_at: at, error: null, scope, project, tasks, counts: countQuestions(rows), assistant_url: this.assistantUrl };
      return this.last;
    } catch (err) {
      // The last good tasks stay on screen, marked as of when they were read.
      return { ok: false, at, last_ok_at: this.lastOkAt, error: whyUnreachable(err), scope, project, tasks: this.last?.project === project ? (this.last?.tasks ?? []) : [], counts: this.last?.counts ?? null, assistant_url: this.assistantUrl };
    }
  }

  /** Every open question as the Questions page shows it: the decision tasks first, then the cards. */
  async questions(recs: SessionHint[] = []): Promise<QuestionView[]> {
    const [rows, tasks] = await Promise.all([this.backend.questions(), this.backend.tasks({ view: "all", open: true, limit: 200 })]);
    return [...taskViews(tasks, rows, recs, new Date()), ...questionViews(rows)];
  }
}
