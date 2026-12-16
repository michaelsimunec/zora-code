// The Backend over HTTP: the wire format the real assistant answers (docs/backend-api.md). Reads go
// through GET /api/agent?path=..., writes through POST /api/agent with {path, body} (a tool call or a
// note), the ask bar through POST /api/inbound, and live events through the SSE stream /api/events.
// Every call carries the optional bearer token and a time limit, so a slow backend never hangs the app.
import type { Backend, BackendProject, CalendarEvent, Task, TaskQuery, TodaySnapshot } from "./backend.js";
import { answerCalls, type Answer, type QuestionRow } from "./questions.js";

/** Event types after which the questions can have changed. */
const QUESTION_EVENTS = new Set(["question", "item", "habit", "money", "project", "trade"]);

export class HttpBackend implements Backend {
  readonly mock = false;
  private readonly listeners = new Set<(type: string) => void>();
  /** Set while the event stream runs; aborting it stops the stream. */
  private streaming: AbortController | null = null;

  constructor(
    readonly address: string,
    private readonly token = "",
    private readonly timeoutMs = 4000,
  ) {}

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { ...extra, ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) };
  }

  private async get<T>(path: string, params: Record<string, string> = {}): Promise<T> {
    const qs = new URLSearchParams({ path, ...params });
    const r = await fetch(`${this.address}/api/agent?${qs.toString()}`, { headers: this.headers(), signal: AbortSignal.timeout(this.timeoutMs) });
    if (!r.ok) throw new Error(`the backend answered ${r.status}`);
    return (await r.json()) as T;
  }

  /** One POST through the agent proxy; returns `result` and throws the backend's own error. */
  private async post<T>(path: string, body: unknown, timeoutMs = 10_000): Promise<T> {
    const r = await fetch(`${this.address}/api/agent`, {
      method: "POST",
      headers: this.headers({ "content-type": "application/json" }),
      body: JSON.stringify({ path, body }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const out = (await r.json().catch(() => ({}))) as { result?: T; error?: string };
    if (!r.ok || out.error) throw new Error(out.error ?? `the backend answered ${r.status}`);
    return out.result as T;
  }

  async tasks(q: TaskQuery): Promise<Task[]> {
    const params: Record<string, string> = { view: q.view, limit: String(q.limit) };
    if (q.open) params["status"] = "open";
    if (q.project) params["project_id"] = q.project;
    return (await this.get<{ data?: Task[] }>("/modules/tasks/list", params)).data ?? [];
  }

  async today(): Promise<TodaySnapshot> {
    return (await this.get<{ data?: TodaySnapshot }>("/modules/goals/today")).data ?? {};
  }

  async calendar(from: string, days: number): Promise<CalendarEvent[]> {
    return (await this.get<{ data?: CalendarEvent[] }>("/modules/calendar/events", { from, days: String(days) })).data ?? [];
  }

  async projects(): Promise<BackendProject[]> {
    return (await this.get<{ data?: BackendProject[] }>("/modules/projects/list", { kind: "all", archived: "1" })).data ?? [];
  }

  async questions(): Promise<QuestionRow[]> {
    return (await this.get<{ questions?: QuestionRow[] }>("/questions")).questions ?? [];
  }

  completeTask(id: number): Promise<{ done: Task; next: Task | null }> {
    return this.post("/tools/tasks.complete", { input: { id } }, 5000);
  }

  async archiveProject(slug: string, archived: boolean): Promise<void> {
    await this.post("/tools/projects.archive", { input: { slug, archived } });
  }

  /** One answer, through the same routes the assistant's own buttons use (questions.ts). */
  async answer(a: Answer): Promise<void> {
    for (const c of answerCalls(a)) await this.post(c.path, c.body);
  }

  addNote(title: string, text: string, kind: "session_handoff" | "decision" = "session_handoff"): Promise<{ id: number }> {
    return this.post("/notes", { title, body: text, kind, from: "zora-code" }, 5000);
  }

  projectLog(slug: string, text: string): Promise<{ line: string }> {
    return this.post("/tools/projects.log", { input: { slug, text: text.slice(0, 1000) } }, 5000);
  }

  /** The assistant can take a while to reply, so this waits up to 90 s. */
  async ask(text: string): Promise<string> {
    const r = await fetch(`${this.address}/api/inbound`, {
      method: "POST",
      headers: this.headers({ "content-type": "application/json" }),
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(90_000),
    });
    const body = (await r.json().catch(() => ({}))) as { text?: string; error?: string };
    if (!r.ok) throw new Error(body.error ?? `the backend answered ${r.status}`);
    return body.text ?? "(no reply)";
  }

  /**
   * The stream opens with the first listener and closes after the last one leaves; while open it
   * reconnects with a backoff up to a minute.
   */
  onEvent(fn: (type: string) => void): () => void {
    this.listeners.add(fn);
    if (!this.streaming) {
      this.streaming = new AbortController();
      void this.stream(this.streaming.signal);
    }
    return () => {
      this.listeners.delete(fn);
      if (!this.listeners.size) {
        this.streaming?.abort();
        this.streaming = null;
      }
    };
  }

  private async stream(signal: AbortSignal): Promise<void> {
    let wait = 2000;
    while (!signal.aborted) {
      try {
        const r = await fetch(`${this.address}/api/events`, { headers: this.headers({ accept: "text/event-stream" }), signal });
        if (!r.ok || !r.body) throw new Error(`events ${r.status}`);
        wait = 2000;
        const reader = r.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          // Server-sent events are separated by a blank line; only the event name matters here.
          let i: number;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const type = /^event: (.+)$/m.exec(buf.slice(0, i))?.[1]?.trim();
            buf = buf.slice(i + 2);
            if (type && QUESTION_EVENTS.has(type)) for (const fn of this.listeners) fn(type);
          }
        }
      } catch {
        /* the backend is away, or the stream was stopped; try again after the wait */
      }
      if (signal.aborted) return;
      await new Promise((res) => setTimeout(res, wait));
      wait = Math.min(wait * 2, 60_000);
    }
  }
}
