// The backend in the right panel: the tasks for today and this week, or the open tasks of the
// project the active tab works in, where a tick completes one in the backend; the open questions and
// proposal cards as counts; and a box to ask the assistant. The tasks and the counts come from one
// read shared by both widgets. When the backend does not answer the widgets say so with the time the
// app last heard from it, and everything else in the app carries on.
import { useEffect, useRef, useState } from "preact/hooks";
import { OFFLINE, bar, type Seg } from "./attention";
import { api, type Projects, type BackendContext, type Task } from "./api";
import type { Tab } from "./app";
import { clock } from "./claude";
import { shortTitle } from "./groups";
import { Icon } from "./icons";

/** "Overdue", "Today 9:00 AM", "Fri", or nothing, from a task's due time. */
export function dueLabel(
  iso: string | null,
  now = new Date(),
): { text: string; late: boolean } | null {
  if (!iso) return null;
  const d = new Date(iso);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(now)) / 86_400_000);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (d.getTime() < now.getTime() && diff <= 0)
    return {
      text: diff < 0 ? "Overdue" : `Today ${time}`,
      late: diff < 0 || d.getTime() < now.getTime() - 3600_000,
    };
  if (diff === 0) return { text: `Today ${time}`, late: false };
  if (diff === 1) return { text: "Tomorrow", late: false };
  if (diff < 7) return { text: d.toLocaleDateString([], { weekday: "short" }), late: false };
  return { text: d.toLocaleDateString([], { month: "short", day: "numeric" }), late: false };
}

export function openOutside(url: string): void {
  window.open(url, "_blank", "noopener,noreferrer");
}

export interface BackendLive {
  ctx: BackendContext | null;
  loading: boolean;
  slug: string | null;
  projectTitle: string | null;
  reload: () => void;
}

/** The tasks and counts, read once for the Tasks and Waiting widgets together. */
export function useBackendContext(tab: Tab | null, projects: Projects | null): BackendLive {
  const project =
    tab && projects
      ? (projects.projects.find(
          (z) => tab.directory === z.dir || tab.directory.startsWith(`${z.dir}/`),
        ) ?? null)
      : null;
  const slug = project?.slug ?? null;
  const [ctx, setCtx] = useState<BackendContext | null>(null);
  const [loading, setLoading] = useState(true);
  const live = useRef(true);
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const load = async () => {
    try {
      const c = await api.context(slug);
      if (!live.current) return;
      setCtx(c);
      // One re-read five seconds after a failure, so a single slow answer clears quickly.
      if (!c.ok && !retry.current) retry.current = setTimeout(() => void load(), 5000);
      if (c.ok) retry.current = null;
    } catch {
      /* the service itself is down; the app says so elsewhere */
    } finally {
      if (live.current) setLoading(false);
    }
  };
  useEffect(() => {
    live.current = true;
    setLoading(true);
    void load();
    const t = setInterval(() => !document.hidden && load(), 60_000);
    const onVis = () => !document.hidden && load();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      live.current = false;
      clearInterval(t);
      if (retry.current) clearTimeout(retry.current);
      retry.current = null;
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [slug]);
  return {
    ctx,
    loading,
    slug,
    projectTitle: project ? shortTitle(project.title) : null,
    reload: () => void load(),
  };
}

export function Unreachable({
  error,
  lastOk,
  what,
}: {
  error: string | null;
  lastOk: string | null;
  what: string;
}) {
  return (
    <div class="note warn">
      <Icon name="alert" size={14} />
      <span>
        The backend is unreachable ({error}).{" "}
        {lastOk
          ? `Last heard at ${clock(lastOk)}; ${what} are from then.`
          : "Nothing heard since the app started."}
      </span>
    </div>
  );
}

export function tasksSummary(z: BackendLive): Seg[] {
  if (!z.ctx) return bar(z.loading && "Reading");
  const late = z.ctx.tasks.filter((t) => dueLabel(t.due_at)?.late).length;
  return bar(
    `${z.ctx.tasks.length} open`,
    late > 0 && { text: `${late} overdue`, tone: "down" },
    !z.ctx.ok && OFFLINE,
  );
}

export function TasksBody({ z, onNote }: { z: BackendLive; onNote: (t: string) => void }) {
  const [done, setDone] = useState<number[]>([]);
  const ctx = z.ctx;
  const assistantUrl = ctx?.assistant_url ?? "";
  const complete = async (t: Task) => {
    setDone((d) => [...d, t.id]);
    try {
      const r = await api.completeTask(t.id);
      onNote(r.next ? `Done: ${t.title}. The next one is set.` : `Done: ${t.title}`);
      z.reload();
    } catch (err) {
      setDone((d) => d.filter((x) => x !== t.id));
      onNote(
        err instanceof Error
          ? `Could not complete it: ${err.message}`
          : "Could not complete the task",
      );
    }
  };
  const tasks = (ctx?.tasks ?? []).filter((t) => !done.includes(t.id));
  return (
    <>
      {ctx && !ctx.ok && (
        <Unreachable error={ctx.error} lastOk={ctx.last_ok_at} what="the tasks below" />
      )}
      <div class="zc-sub">
        <span class="muted">
          {z.slug && z.projectTitle ? `Open in ${z.projectTitle}` : "Today and this week"}
        </span>
        {assistantUrl && (
          <button
            class="link-btn"
            onClick={() => openOutside(`${assistantUrl}/tasks`)}
            title="Open the tasks in the assistant"
          >
            Open
            <Icon name="chevronDown" size={12} class="rot" />
          </button>
        )}
      </div>
      {z.loading && !ctx && (
        <div class="sb-empty" style={{ padding: 0 }}>
          Reading the backend
        </div>
      )}
      {ctx && tasks.length === 0 && (
        <div class="sb-empty" style={{ padding: 0 }}>
          {ctx.ok
            ? z.slug
              ? "No open tasks in this project."
              : "Nothing due today or this week."
            : "No tasks to show."}
        </div>
      )}
      <ul class="zc-tasks">
        {tasks.slice(0, 8).map((t) => {
          const due = dueLabel(t.due_at);
          return (
            <li key={t.id}>
              <button
                class="zc-check"
                aria-label={`Complete ${t.title}`}
                title="Complete it in the backend"
                disabled={!ctx?.ok}
                onClick={() => void complete(t)}
              >
                <Icon name="check" size={11} />
              </button>
              <span class="zc-title" title={t.title}>
                {t.title}
              </span>
              {due && <span class={due.late ? "zc-due late" : "zc-due"}>{due.text}</span>}
            </li>
          );
        })}
      </ul>
      {tasks.length > 8 && (
        <span class="muted" style={{ fontSize: "12px" }}>
          And {tasks.length - 8} more
        </span>
      )}
    </>
  );
}

function cardsOf(ctx: BackendContext | null) {
  const c = ctx?.counts;
  if (!c) return null;
  return [
    { n: c.memory, one: "memory question", many: "memory questions" },
    { n: c.suggestions, one: "suggested task", many: "suggested tasks" },
    { n: c.projects, one: "project question", many: "project questions" },
    { n: c.cards, one: "other card", many: "other cards" },
  ].filter((x) => x.n > 0);
}

export function waitingSummary(z: BackendLive): Seg[] {
  const cards = cardsOf(z.ctx);
  if (!cards) return [];
  const n = cards.reduce((a, x) => a + x.n, 0);
  return n ? bar({ text: `${n} to answer`, tone: "warn" }) : bar("Nothing waiting");
}

export function WaitingBody({ z, onOpen }: { z: BackendLive; onOpen: () => void }) {
  const cards = cardsOf(z.ctx);
  if (!cards)
    return (
      <div class="sb-empty" style={{ padding: 0 }}>
        {z.loading ? "Reading the backend" : "The backend has not answered yet."}
      </div>
    );
  return (
    <div class="zc-cards">
      {cards.length === 0 ? (
        <span class="muted" style={{ fontSize: "12px" }}>
          No open questions or cards
        </span>
      ) : (
        cards.map((x) => (
          <button class="zc-count" key={x.one} onClick={onOpen} title="Answer them on the Questions page">
            <b>{x.n}</b> {x.n === 1 ? x.one : x.many}
          </button>
        ))
      )}
    </div>
  );
}

export function AskBody({ onAsked }: { onAsked: () => void }) {
  const [q, setQ] = useState("");
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<{ q: string; a: string; error?: boolean } | null>(null);
  const ask = async () => {
    const text = q.trim();
    if (!text || asking) return;
    setAsking(true);
    setAnswer(null);
    try {
      const r = await api.ask(text);
      setAnswer({ q: text, a: r.text });
      setQ("");
      onAsked();
    } catch (err) {
      setAnswer({
        q: text,
        a: err instanceof Error ? err.message : "The assistant did not answer",
        error: true,
      });
    } finally {
      setAsking(false);
    }
  };
  return (
    <>
      <form
        class="zc-ask"
        onSubmit={(e) => {
          e.preventDefault();
          void ask();
        }}
      >
        <label class="sr" for="backend-ask">
          Ask the assistant
        </label>
        <input
          id="backend-ask"
          value={q}
          placeholder="Ask the assistant"
          disabled={asking}
          onInput={(e) => setQ((e.target as HTMLInputElement).value)}
        />
        <button class="icon-btn sm" type="submit" aria-label="Ask" disabled={!q.trim() || asking}>
          {asking ? <span class="spin" /> : <Icon name="send" size={13} />}
        </button>
      </form>
      {answer && (
        <div class={answer.error ? "zc-answer error" : "zc-answer"}>
          <span class="zc-q">{answer.q}</span>
          <span class="zc-a">{answer.a}</span>
        </div>
      )}
    </>
  );
}
