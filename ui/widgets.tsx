// The panel's widgets that read the backend: Today (goals, the check-in, habits) and Calendar. Each
// is a hook that reads its fixed route through the service and a summary line for the folded bar,
// then a small body. A folded widget still reads, less often, so its bar stays true.
import { useEffect, useState } from "preact/hooks";
import { api, type WidgetRead } from "./api";
import { OFFLINE, bar, soon, type Seg } from "./attention";
import { Unreachable } from "./backend-card";

export type BackendWidgetId = "today" | "calendar";

export function useBackendWidget(w: BackendWidgetId, folded: boolean): WidgetRead | null {
  const [r, setR] = useState<WidgetRead | null>(null);
  useEffect(() => {
    let live = true;
    const read = () =>
      void api
        .widget(w)
        .then((x) => live && setR(x))
        .catch(() => undefined);
    read();
    const t = setInterval(() => !document.hidden && read(), folded ? 5 * 60_000 : 60_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [w, folded]);
  return r;
}

// The routes' shapes, as far as the widgets read them (src/backend.ts has the full types).
interface Today {
  goals?: {
    number: number;
    title: string;
    week: { actual: number; target: number; status: string };
  }[];
  morning?: { status: string; one_thing: string | null; list: string[] } | null;
  waiting_on?: string | null;
  habits?: { name: string; done_today: boolean; this_week: number; target: number }[];
}
interface CalEvent {
  id: number;
  title: string;
  start: string;
}

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** The one line a folded widget shows, with the phrase that needs the user inked in its tone. */
export function widgetSummary(w: BackendWidgetId, r: WidgetRead | null): Seg[] {
  if (!r) return bar("Reading");
  const d = r.data;
  if (d === null || d === undefined) return r.ok ? [] : bar({ text: "Unreachable", tone: "warn" });
  const off = !r.ok && OFFLINE;
  switch (w) {
    case "today": {
      const t = d as Today;
      const habits = t.habits ?? [];
      const left = habits.filter((h) => !h.done_today).length;
      // A goal met this week is green; one behind stays plain, never red.
      const goals = (t.goals ?? []).map((g): Seg => ({
        text: `${g.week.actual}/${g.week.target}`,
        tone: g.week.actual >= g.week.target ? "up" : undefined,
      }));
      return bar(
        ...goals,
        t.waiting_on && { text: "check-in waiting", tone: "warn" },
        habits.length > 0 && (left ? `${left} habits left` : { text: "habits done", tone: "up" }),
        off,
      );
    }
    case "calendar": {
      const ev = (d as CalEvent[]).filter((e) => sameDay(new Date(e.start), new Date()));
      const now = ev.find((e) => soon(e.start));
      const next = ev.find((e) => new Date(e.start).getTime() > Date.now());
      return bar(
        ev.length ? `${ev.length} today` : "Nothing today",
        now ? { text: `now: ${now.title}`, tone: "accent" } : next && `next ${time(next.start)}`,
        off,
      );
    }
  }
}

function Empty({ text }: { text: string }) {
  return (
    <div class="sb-empty" style={{ padding: 0 }}>
      {text}
    </div>
  );
}

export function BackendWidgetBody({ w, r }: { w: BackendWidgetId; r: WidgetRead | null }) {
  if (!r) return <Empty text="Reading the backend" />;
  const warn = !r.ok ? (
    <Unreachable error={r.error} lastOk={r.last_ok_at} what="these figures" />
  ) : null;
  const d = r.data;
  if (d === null || d === undefined) return warn ?? <Empty text="Nothing yet." />;
  switch (w) {
    case "today": {
      const t = d as Today;
      const habits = t.habits ?? [];
      return (
        <>
          {warn}
          <div class="w-rows">
            {(t.goals ?? []).map((g) => (
              <div class="w-row" key={g.number} title={g.title}>
                <span class="w-n">{g.number}</span>
                <span class="w-t">{g.title}</span>
                <span
                  class={`w-v ${g.week.status === "on_track" || g.week.actual >= g.week.target ? "good" : ""}`}
                >
                  {g.week.actual}/{g.week.target}
                </span>
              </div>
            ))}
          </div>
          {t.morning?.one_thing && (
            <div class="w-line">
              <span class="eyebrow">One thing</span> {t.morning.one_thing}
            </div>
          )}
          {!!t.morning?.list.length && (
            <ul class="w-list">
              {t.morning.list.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          )}
          {t.waiting_on && (
            <div class="w-line">
              <span class="w-flag warn">Waiting on you</span> {t.waiting_on}
            </div>
          )}
          {habits.length > 0 && (
            <div class="w-chips">
              {habits.map((h) => (
                <span
                  class={`w-chip ${h.done_today ? "done" : ""}`}
                  key={h.name}
                  title={`${h.this_week} of ${h.target} this week`}
                >
                  {h.done_today ? "✓ " : ""}
                  {h.name}
                </span>
              ))}
            </div>
          )}
        </>
      );
    }
    case "calendar": {
      const ev = d as CalEvent[];
      const today = ev.filter((e) => sameDay(new Date(e.start), new Date()));
      const tomorrow = ev.filter((e) => !sameDay(new Date(e.start), new Date()));
      const days: [string, CalEvent[]][] = [
        ["Today", today],
        ["Tomorrow", tomorrow],
      ];
      return (
        <>
          {warn}
          {!ev.length && <Empty text="Nothing on the calendar today or tomorrow." />}
          {days.map(([label, list]) =>
            list.length ? (
              <div class="w-rows" key={label}>
                <span class="eyebrow">{label}</span>
                {list.map((e) => (
                  <div
                    class={`w-row ${soon(e.start) ? "" : new Date(e.start).getTime() < Date.now() ? "past" : ""}`}
                    key={e.id}
                  >
                    <span class="w-time">{time(e.start)}</span>
                    <span class="w-t">{e.title}</span>
                    {soon(e.start) && <span class="w-flag accent">Now</span>}
                  </div>
                ))}
              </div>
            ) : null,
          )}
        </>
      );
    }
  }
}
