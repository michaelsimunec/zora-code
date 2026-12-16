// The right panel. Every section is a widget that folds to a one line bar, drags to a new place, and
// can be taken off the panel and added back; the order and the folds are kept by the service, so
// every window shows the same panel. The backend's widgets read through the service; the session's
// facts, the timeline and the history are local, so they show with the backend down.
import { Fragment, type ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { api, type HistoryRow, type Projects } from "./api";
import type { Tab } from "./app";
import { clock, relTime } from "./claude";
import { bar, edgeOf, ordered, plain, type Seg } from "./attention";
import { HandoffDialog } from "./handoff";
import { Icon } from "./icons";
import {
  DEFAULT_LAYOUT,
  LAYOUT_ORDER,
  WIDGETS,
  addBack,
  move,
  normalize,
  nudge,
  patch,
  reorder,
  type WidgetId,
  type WidgetPlace,
} from "./layout";
import { load, save } from "./prefs";
import { TimelineBody } from "./timeline";
import { BackendWidgetBody, useBackendWidget, widgetSummary, type BackendWidgetId } from "./widgets";
import {
  AskBody,
  TasksBody,
  WaitingBody,
  tasksSummary,
  useBackendContext,
  waitingSummary,
} from "./backend-card";

function argsSummary(args: string[]): { model: string; mode: string; start: string } {
  // A flag may also sit quoted inside a wrapped command ('--model' 'haiku').
  const joined = args.join(" ");
  const at = (flag: string) => {
    const i = args.indexOf(flag);
    if (i >= 0) return args[i + 1] ?? "";
    return new RegExp(`${flag}[^\\w]+([\\w-]+)`).exec(joined)?.[1] ?? "";
  };
  const mode: Record<string, string> = {
    plan: "Plan",
    acceptEdits: "Accept edits",
    bypassPermissions: "Bypass",
    auto: "Auto",
    manual: "Manual",
    dontAsk: "Don't ask",
  };
  return {
    model: at("--model") || "Default",
    mode: mode[at("--permission-mode")] ?? "Default",
    start: args.includes("--continue")
      ? "Continued"
      : args.includes("--resume")
        ? "Resumed"
        : "New",
  };
}

function duration(s: number | null): string {
  if (s === null) return "";
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  return `${(s / 3600).toFixed(1)} h`;
}

const BACKEND_WIDGETS: BackendWidgetId[] = ["today", "calendar"];
const isBackendWidget = (id: WidgetId): id is WidgetId & BackendWidgetId =>
  (BACKEND_WIDGETS as string[]).includes(id);

interface FrameProps {
  place: WidgetPlace;
  summary: Seg[];
  drop: "before" | null;
  onFold: () => void;
  onHide: () => void;
  onNudge: (dir: -1 | 1) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragOver: (e: DragEvent) => void;
  onDrop: (e: DragEvent) => void;
  children: ComponentChildren;
}

/** One widget: a header that folds, drags, and hides, and the body while it is open. */
function Frame(p: FrameProps) {
  const w = WIDGETS[p.place.id];
  const folded = p.place.folded;
  const segs = ordered(p.summary);
  const text = plain(segs);
  return (
    <section
      class="pcard widget"
      aria-label={w.title}
      data-folded={folded ? "" : undefined}
      data-tone={edgeOf(p.summary) ?? undefined}
      data-drop={p.drop ?? undefined}
      onDragOver={p.onDragOver}
      onDrop={p.onDrop}
    >
      <div
        class="pcard-h w-head"
        draggable
        title="Drag to move; Alt+Up and Alt+Down move it from the keyboard"
        onDragStart={(e) => {
          e.dataTransfer?.setData("text/x-panel-widget", p.place.id);
          if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
          p.onDragStart();
        }}
        onDragEnd={p.onDragEnd}
      >
        <span class="w-grip" aria-hidden="true">
          <Icon name="grip" size={12} />
        </span>
        <button
          class="w-fold"
          aria-expanded={!folded}
          title={folded ? `Open ${w.title}` : `Fold ${w.title} to its bar`}
          onClick={p.onFold}
          onKeyDown={(e) => {
            if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
              e.preventDefault();
              p.onNudge(e.key === "ArrowUp" ? -1 : 1);
            }
          }}
        >
          <Icon name={folded ? "chevronRight" : "chevronDown"} size={12} />
          <span class="eyebrow">{w.title}</span>
        </button>
        <span class="meta w-sum" title={text}>
          {segs.map((x, i) => (
            <Fragment key={i}>
              {i > 0 && " · "}
              {x.tone ? <b class={`w-ink ${x.tone}`}>{x.text}</b> : x.text}
            </Fragment>
          ))}
        </span>
        <button
          class="icon-btn sm w-hide"
          aria-label={`Take ${w.title} off the panel`}
          title="Take it off the panel (add it back below)"
          onClick={p.onHide}
        >
          <Icon name="x" size={12} />
        </button>
      </div>
      {!folded && <div class="w-body">{p.children}</div>}
    </section>
  );
}

function BackendWidget(p: Omit<FrameProps, "summary" | "children"> & { id: BackendWidgetId }) {
  const r = useBackendWidget(p.id, p.place.folded);
  return (
    <Frame {...p} summary={widgetSummary(p.id, r)}>
      <BackendWidgetBody w={p.id} r={r} />
    </Frame>
  );
}

export function ContextPanel(p: {
  tab: Tab | null;
  renderer: string;
  fontSize: number;
  projects: Projects | null;
  onNote: (t: string) => void;
  onReopen: (id: number) => void;
  onHide: () => void;
  /** Opens the Questions page, where the counted cards are answered. */
  onQuestions: () => void;
}) {
  const [layout, setLayout] = useState<WidgetPlace[]>(() => normalize(load("zc.panel", null)));
  const [dragging, setDragging] = useState<WidgetId | null>(null);
  const [dropAt, setDropAt] = useState<WidgetId | "end" | null>(null);
  const [adding, setAdding] = useState(false);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [handoff, setHandoff] = useState(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const z = useBackendContext(p.tab, p.projects);

  const update = (next: WidgetPlace[]) => {
    setLayout(next);
    save("zc.panel", next);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(
      () => void api.setLayout(next, LAYOUT_ORDER).catch(() => undefined),
      400,
    );
  };
  // The service's copy wins over this window's, so the app and the Chrome window agree. A panel
  // saved under an older default order is put in the new one once.
  useEffect(() => {
    void api
      .layout()
      .then((r) => {
        if (!Array.isArray(r.panel) || !r.panel.length) return;
        const saved = normalize(r.panel);
        if ((r.order ?? 1) < LAYOUT_ORDER) update(reorder(saved));
        else setLayout(saved);
      })
      .catch(() => undefined);
  }, []);

  const historyOn = layout.some((w) => w.id === "history" && !w.hidden && !w.folded);
  useEffect(() => {
    if (!historyOn) return;
    let live = true;
    const read = () =>
      api
        .history(20)
        .then((r) => live && setHistory(r.sessions))
        .catch(() => undefined);
    void read();
    const t = setInterval(read, 20_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [historyOn, p.tab?.id, p.tab?.link]);

  const a = p.tab ? argsSummary(p.tab.args) : null;

  /** The body and bar of a widget that does not read the backend, or null when it has nothing to show. */
  const local = (id: WidgetId): { summary: Seg[]; body: ComponentChildren } | null => {
    switch (id) {
      case "tasks":
        return { summary: tasksSummary(z), body: <TasksBody z={z} onNote={p.onNote} /> };
      case "waiting":
        return { summary: waitingSummary(z), body: <WaitingBody z={z} onOpen={p.onQuestions} /> };
      case "ask":
        return { summary: [], body: <AskBody onAsked={z.reload} /> };
      case "session":
        if (!p.tab || !a) return null;
        return {
          summary: bar(p.tab.kind === "claude" ? `${a.model} · ${a.mode}` : "Shell"),
          body: (
            <>
              <dl class="kv">
                {p.tab.kind === "claude" && (
                  <>
                    <dt>Model</dt>
                    <dd>{a.model}</dd>
                    <dt>Permissions</dt>
                    <dd>{a.mode}</dd>
                    <dt>Start</dt>
                    <dd>{a.start}</dd>
                  </>
                )}
                <dt>Started</dt>
                <dd>{clock(p.tab.started_at)}</dd>
                <dt>Process</dt>
                <dd>PID {p.tab.pid}</dd>
                <dt>Size</dt>
                <dd>
                  {p.tab.cols} × {p.tab.rows} · {p.fontSize} px ·{" "}
                  {p.renderer === "webgl" ? "WebGL" : "DOM"}
                </dd>
                {typeof p.tab.echo === "number" && (
                  <>
                    <dt>Echo</dt>
                    <dd title="The time from a key to its echo on screen, the median of the last keys typed in this tab">
                      {p.tab.echo < 10 ? p.tab.echo.toFixed(1) : Math.round(p.tab.echo)} ms
                    </dd>
                  </>
                )}
              </dl>
              {p.tab.kind === "claude" && (
                <button
                  class="btn ghost sm handoff-btn"
                  onClick={() => setHandoff(true)}
                  title="Draft a paragraph for the folder's HANDOFF.md session log"
                >
                  <Icon name="pen" size={13} />
                  Write the handoff
                </button>
              )}
            </>
          ),
        };
      case "timeline":
        if (p.tab?.kind !== "claude") return null;
        return { summary: bar("Open to follow this session"), body: <TimelineBody tab={p.tab} /> };
      case "history":
        return {
          summary: bar(history.length > 0 && `last ${history.length}`),
          body: (
            <>
              {history.length === 0 && (
                <div class="sb-empty" style={{ padding: 0 }}>
                  Sessions show here once they end.
                </div>
              )}
              <div class="hist">
                {history.map((h) => (
                  <div
                    class="hist-row"
                    key={h.id}
                    title={`${h.directory}\n${h.end_reason ?? "running"}`}
                  >
                    <Icon name={h.kind === "shell" ? "shell" : "claude"} size={13} />
                    <span class="t">{h.title ?? h.directory.split("/").pop()}</span>
                    <span class="meta">
                      {h.ended_at ? duration(h.duration_s) : "open"} ·{" "}
                      {relTime(h.started_at).replace(" ago", "")}
                    </span>
                    {h.ended_at && (
                      <button
                        class="icon-btn sm"
                        aria-label={`Reopen ${h.title ?? "the session"}`}
                        title="Reopen: the conversation for Claude Code, the screen for a shell"
                        onClick={() => p.onReopen(h.id)}
                      >
                        <Icon name="reattach" size={12} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </>
          ),
        };
      default:
        return null;
    }
  };

  const shown = layout.filter((w) => !w.hidden);
  const hidden = layout.filter((w) => w.hidden);
  const frameProps = (w: WidgetPlace, i: number) => ({
    place: w,
    drop: dragging && dragging !== w.id && dropAt === w.id ? ("before" as const) : null,
    onFold: () => update(patch(layout, w.id, { folded: !w.folded })),
    onHide: () => {
      update(patch(layout, w.id, { hidden: true }));
      p.onNote(`${WIDGETS[w.id].title} is off the panel; add it back at the bottom`);
    },
    onNudge: (dir: -1 | 1) => update(nudge(layout, w.id, dir)),
    onDragStart: () => setDragging(w.id),
    onDragEnd: () => {
      setDragging(null);
      setDropAt(null);
    },
    onDragOver: (e: DragEvent) => {
      if (!dragging) return;
      e.preventDefault();
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const lower = e.clientY > r.top + r.height / 2;
      const next = shown[i + 1];
      setDropAt(lower ? (next ? next.id : "end") : w.id);
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      if (dragging && dropAt) update(move(layout, dragging, dropAt === "end" ? null : dropAt));
      setDragging(null);
      setDropAt(null);
    },
  });

  return (
    <aside class="panel" aria-label="Context">
      {/* Its own hide button, where the sidebar keeps its own; the title bar shows it again. */}
      <div class="panel-head">
        <button class="icon-btn" aria-label="Hide the right panel (⌥⌘B)" title="Hide the right panel  ⌥⌘B" onClick={p.onHide}>
          <Icon name="panel" />
        </button>
      </div>
      {shown.map((w, i) => {
        const fp = frameProps(w, i);
        if (isBackendWidget(w.id)) return <BackendWidget key={w.id} id={w.id} {...fp} />;
        const l = local(w.id);
        if (!l) return null;
        return (
          <Frame key={w.id} {...fp} summary={l.summary}>
            {l.body}
          </Frame>
        );
      })}
      {handoff && p.tab && (
        <HandoffDialog sessionId={p.tab.id} onClose={() => setHandoff(false)} onNote={p.onNote} />
      )}

      <div
        class="w-end"
        data-drop={dragging && dropAt === "end" ? "" : undefined}
        onDragOver={(e) => {
          if (!dragging) return;
          e.preventDefault();
          setDropAt("end");
        }}
        onDrop={(e) => {
          e.preventDefault();
          if (dragging) update(move(layout, dragging, null));
          setDragging(null);
          setDropAt(null);
        }}
      >
        <button class="link-btn" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
          <Icon name={adding ? "chevronUp" : "plus"} size={13} />
          {adding
            ? "Done"
            : hidden.length
              ? `Add to the panel (${hidden.length})`
              : "Customise the panel"}
        </button>
        {adding && (
          <div class="w-add">
            {hidden.length === 0 && (
              <div class="muted">Everything is on the panel. Take a widget off with its ×.</div>
            )}
            {hidden.map((w) => (
              <button class="w-add-row" key={w.id} onClick={() => update(addBack(layout, w.id))}>
                <Icon name="plus" size={13} />
                <span>
                  <b>{WIDGETS[w.id].title}</b>
                  <span class="muted">{WIDGETS[w.id].about}</span>
                </span>
              </button>
            ))}
            <button
              class="link-btn"
              style={{ alignSelf: "flex-start" }}
              onClick={() => update(DEFAULT_LAYOUT.map((x) => ({ ...x })))}
            >
              Put the panel back as it started
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
