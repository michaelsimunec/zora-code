// The mock backend: the Backend interface on invented data held in memory (mock/data.ts). Writes
// change that memory, so completing a task or answering a question behaves as it would against a
// real assistant, and each change fires an event so the Questions page refreshes on its own.
import type { Backend, BackendProject, CalendarEvent, Task, TaskQuery, TodaySnapshot } from "../backend.js";
import type { Answer, QuestionRow } from "../questions.js";
import { DEMO_PROJECTS, demoCalendar, demoQuestions, demoTasks, demoToday } from "./data.js";

const WEEK = 7 * 86_400_000;

export class MockBackend implements Backend {
  readonly address = "mock";
  readonly mock = true;
  private readonly taskList: Task[];
  private questionRows: QuestionRow[];
  private readonly archived = new Set<string>();
  private readonly listeners = new Set<(type: string) => void>();
  private nextId = 1000;
  /** Notes and project log lines sent here, newest last, so the demo can show them. */
  readonly notes: { id: number; title: string; text: string; kind: string }[] = [];
  readonly logs: { slug: string; line: string }[] = [];

  constructor(private readonly now: () => Date = () => new Date()) {
    const start = now();
    this.taskList = demoTasks(start);
    this.questionRows = demoQuestions(start);
  }

  private changed(type: string): void {
    for (const fn of this.listeners) fn(type);
  }

  async tasks(q: TaskQuery): Promise<Task[]> {
    const t = this.now().getTime();
    const due = (x: Task) => (x.due_at ? Date.parse(x.due_at) : null);
    return this.taskList
      .filter((x) => !q.open || x.status === "open" || x.status === "snoozed")
      .filter((x) => !q.project || x.project_id === q.project)
      .filter((x) => {
        const d = due(x);
        if (q.view === "overdue") return x.status !== "done" && d !== null && d < t;
        if (q.view === "week") return x.status !== "done" && (d === null || d < t + WEEK);
        return true;
      })
      .slice(0, q.limit);
  }

  async today(): Promise<TodaySnapshot> {
    return demoToday();
  }

  async calendar(from: string, days: number): Promise<CalendarEvent[]> {
    const a = Date.parse(from);
    const b = a + days * 86_400_000;
    return demoCalendar(this.now()).filter((e) => Date.parse(e.start) >= a && Date.parse(e.start) < b);
  }

  async projects(): Promise<BackendProject[]> {
    return DEMO_PROJECTS.map((p) => ({
      slug: p.slug,
      title: p.title,
      ...(p.status ? { status: p.status } : {}),
      open_tasks: this.taskList.filter((t) => t.project_id === p.slug && t.status === "open").length,
      last_activity_at: this.now().toISOString(),
      archived: this.archived.has(p.slug),
    }));
  }

  async questions(): Promise<QuestionRow[]> {
    return [...this.questionRows];
  }

  async completeTask(id: number): Promise<{ done: Task; next: Task | null }> {
    const t = this.taskList.find((x) => x.id === id);
    if (!t) throw new Error(`no task #${id}`);
    t.status = "done";
    this.changed("item");
    return { done: { ...t }, next: null };
  }

  async archiveProject(slug: string, archived: boolean): Promise<void> {
    if (archived) this.archived.add(slug);
    else this.archived.delete(slug);
    this.changed("project");
  }

  async answer(a: Answer): Promise<void> {
    if (a.route === "task") {
      // A decision task: the answer is recorded (in the project's log, or as a note), then the task closes.
      if (a.choice !== "done") {
        const note = a.note?.trim();
        if (!note) throw new Error("write the answer first");
        const line = `${a.title ? `${a.title}: ` : ""}${note}`;
        if (a.project) await this.projectLog(a.project, `Decided: ${line}`);
        else await this.addNote(`Decision: ${a.title ?? "a task"}`, note, "decision");
      }
      await this.completeTask(a.id);
      return;
    }
    const ids = new Set(a.ids?.length ? a.ids : [a.id]);
    const row = this.questionRows.find((q) => ids.has(q.id));
    if (!row) throw new Error("that question is already answered");
    // An accepted task proposal becomes a task, as the real assistant would add it.
    if (row.kind === "task_proposal" && a.choice === "accept") {
      const p = row.payload;
      this.taskList.push({ id: this.nextId++, title: String(p["title"]), status: "open", due_at: null, priority: "normal", tags: [], project_id: typeof p["project"] === "string" ? p["project"] : null });
    }
    this.questionRows = this.questionRows.filter((q) => !ids.has(q.id));
    this.changed("question");
  }

  async addNote(title: string, text: string, kind: "session_handoff" | "decision" = "session_handoff"): Promise<{ id: number }> {
    const id = this.nextId++;
    this.notes.push({ id, title, text, kind });
    return { id };
  }

  async projectLog(slug: string, text: string): Promise<{ line: string }> {
    const line = `- ${this.now().toISOString().slice(0, 16).replace("T", " ")}: ${text}`;
    this.logs.push({ slug, line });
    return { line };
  }

  async ask(text: string): Promise<string> {
    return `This is the mock backend, so nobody is listening yet. A real assistant would answer "${text.slice(0, 120)}" here.`;
  }

  onEvent(fn: (type: string) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}
