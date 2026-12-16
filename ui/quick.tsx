// The sidebar card's lower half: the git glance for the working folder (branch, ahead or behind
// its upstream as of the last fetch, the changed files with their names on hover, the last
// commit), the quick actions, each run in a shell tab of its own, and a small log pane with the
// last run's exit code and tail. Push and Deploy ask first, and the dialog shows the command.
import { useEffect, useRef, useState } from "preact/hooks";
import { api, ApiError, type ActionDef, type ActionRun, type GitGlance, type SessionView } from "./api";
import { relTime } from "./claude";
import { Icon } from "./icons";
import type { DialogSpec } from "./parts";
import { load, save } from "./prefs";

const SHORT: Record<string, string> = { test: "Test", check: "Check", build: "Build", pull: "Pull", push: "Push", deploy: "Deploy" };
const CODE: Record<string, string> = { M: "modified", A: "added", D: "deleted", R: "renamed", U: "conflicted", "?": "untracked" };

function duration(run: ActionRun): string {
  const end = run.ended_at ? Date.parse(run.ended_at) : Date.now();
  const s = Math.max(0, Math.round((end - Date.parse(run.started_at)) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

function useVisibleInterval(fn: () => void, ms: number, deps: unknown[]): void {
  useEffect(() => {
    fn();
    const t = setInterval(() => !document.hidden && fn(), ms);
    const onVis = () => !document.hidden && fn();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, deps);
}

export function GitLine({ dir }: { dir: string }) {
  const [g, setG] = useState<GitGlance | null | undefined>(undefined);
  useVisibleInterval(() => void api.git(dir).then((r) => setG(r.git)).catch(() => undefined), 15_000, [dir]);
  if (g === undefined) return null;
  if (g === null) return <div class="line muted">Not a git repository</div>;
  const names = g.changed.map((c) => `${CODE[c.code] ?? c.code}  ${c.path}`).join("\n");
  return (
    <div class="git-glance">
      <div class="line">
        <Icon name="branch" size={13} />
        <span class="git-branch ell">{g.branch ?? "detached"}</span>
        {g.upstream && (g.ahead > 0 || g.behind > 0) ? (
          <span class="meta" title={`Against ${g.upstream}, as of the last fetch`}>
            {g.ahead > 0 && `↑${g.ahead}`}
            {g.ahead > 0 && g.behind > 0 && " "}
            {g.behind > 0 && `↓${g.behind}`}
          </span>
        ) : g.upstream ? (
          <span class="meta" title={`Level with ${g.upstream}, as of the last fetch`}>
            synced
          </span>
        ) : null}
        <span class="grow" />
        <span class={g.changed.length ? "git-changed on" : "git-changed"} title={names || "Nothing changed"}>
          {g.changed.length ? `${g.changed.length} changed` : "clean"}
        </span>
      </div>
      {g.last && (
        <div class="line muted ell" title={`${g.last.hash} ${g.last.subject}\n${new Date(g.last.at).toLocaleString()}`}>
          <Icon name="commit" size={13} />
          <span class="mono-sm">{g.last.hash}</span>
          <span class="ell grow">{g.last.subject}</span>
          <span class="meta">{relTime(g.last.at)}</span>
        </div>
      )}
    </div>
  );
}

export function QuickActions(p: { dir: string; size: () => { cols: number; rows: number }; openIds: number[]; autoShip: boolean; onShip: () => void; onSession: (s: SessionView) => void; onActivate: (id: number) => void; onDialog: (d: DialogSpec) => void; onNote: (t: string) => void }) {
  const [defs, setDefs] = useState<ActionDef[]>([]);
  const [runs, setRuns] = useState<Record<string, ActionRun>>({});
  // The tail opens by itself for a failed run; a passing one shows only its line until asked.
  const [open, setOpen] = useState<boolean | null>(null);
  const [, tick] = useState(0);
  const [showAll, setShowAll] = useState<boolean>(() => load("zc.commands", false));
  const running = Object.values(runs).some((r) => r.exit === null && !r.stopped);
  const pre = useRef<HTMLPreElement>(null);

  const refresh = () =>
    void api
      .actions(p.dir)
      .then((r) => {
        setDefs(r.actions);
        setRuns(r.runs);
      })
      .catch(() => undefined);
  useVisibleInterval(refresh, running ? 1500 : 15_000, [running, p.dir]);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [running]);

  const last = Object.values(runs).sort((a, b) => b.started_at.localeCompare(a.started_at))[0] ?? null;
  // A run that finishes while the user is elsewhere says so, for the ones they did not start themselves.
  const told = useRef<string | null>(null);
  useEffect(() => {
    if (!last || last.exit === null || told.current === `${last.session_id}`) return;
    told.current = `${last.session_id}`;
    const away = document.hidden || !document.hasFocus();
    const worth = last.exit !== 0 || last.label.includes("automatic");
    if (worth && away && typeof Notification !== "undefined" && Notification.permission === "granted") {
      new Notification("Zora Code", { body: last.exit === 0 ? `${last.label} finished.` : `${last.label} stopped at exit ${last.exit}. Its tab has the log.`, tag: "zc-action" });
    }
  }, [last?.session_id, last?.exit]);
  useEffect(() => setOpen(null), [last?.session_id]);

  const go = async (def: ActionDef, confirmed: boolean) => {
    try {
      const r = await api.runAction(def.id, { directory: p.dir, confirmed, ...p.size() });
      p.onSession(r.session);
      setRuns((rs) => ({ ...rs, [def.id]: r.run }));
    } catch (err) {
      if (err instanceof ApiError && err.body["code"] === "running" && typeof err.body["session_id"] === "number") {
        p.onActivate(err.body["session_id"]);
        p.onNote(`${def.label} is still running`);
      } else p.onNote(err instanceof Error ? err.message : String(err));
    }
  };
  const run = (def: ActionDef) => {
    if (!def.confirm) return void go(def, false);
    p.onDialog({
      title: def.confirm.title,
      body: def.confirm.body,
      list: [def.command],
      confirm: def.label,
      cancel: "Cancel",
      danger: def.id === "deploy",
      onConfirm: () => go(def, true),
    });
  };

  const state = !last ? null : last.exit === null && !last.stopped ? "running" : last.stopped ? "stopped" : last.exit === 0 ? "ok" : "fail";
  const shown = open ?? state === "fail";
  useEffect(() => {
    if (pre.current) pre.current.scrollTop = pre.current.scrollHeight;
  }, [last?.tail.length, shown]);
  return (
    <div class="quick">
      <button class="qa ship" onClick={p.onShip} title="The checks, the commit, the push, and the deploy this change needs, in one step">
        <Icon name="send" size={12} />
        Ship
        {p.autoShip && <span class="tag auto">auto</span>}
      </button>
      {p.autoShip && <div class="muted qa-auto">Ships by itself when a session ends: the checks, the commit, the push, and any deploy this folder needs.</div>}
      {defs.length > 0 && (
        <button
          class="link-btn qa-more"
          aria-expanded={showAll}
          onClick={() => {
            setShowAll(!showAll);
            save("zc.commands", !showAll);
          }}
        >
          <Icon name={showAll ? "chevronUp" : "chevronDown"} size={12} />
          {showAll ? "Hide the single commands" : `Single commands (${defs.length})`}
        </button>
      )}
      {showAll && defs.length === 0 && <div class="sb-empty" style={{ padding: 0 }}>No commands found in this folder. A package.json with scripts, a git repository, or a .zora-code.json gives it buttons.</div>}
      {showAll && <div class="muted qa-auto">Each opens a tab of its own and runs one command in this folder.</div>}
      <div class="qa-row" role="group" aria-label="Commands for this folder" hidden={!showAll}>
        {defs.map((d) => {
          const busy = runs[d.id]?.exit === null && !runs[d.id]?.stopped;
          return (
            <button key={d.id} class={d.confirm ? "qa warn" : "qa"} aria-busy={busy} title={`${d.label}${d.confirm ? ", asks first" : ""}\n${d.command}`} onClick={() => run(d)}>
              {busy ? <span class="spin" /> : null}
              {SHORT[d.id] ?? d.label}
            </button>
          );
        })}
      </div>
      {last && state && (showAll || state === "running" || state === "fail") && (
        <div class="qa-log">
          <button
            class="qa-log-h"
            aria-expanded={shown}
            onClick={() => setOpen(!shown)}
          >
            {state === "running" ? <span class="spin" /> : <span class={`dot ${state === "ok" ? "up" : state === "fail" ? "down" : "warn"}`} />}
            <span class="grow ell">
              {last.label}
              {state === "running" ? " is running" : state === "stopped" ? ", closed before it finished" : `, exit ${last.exit}`}
            </span>
            <span class="meta">{duration(last)}</span>
            <Icon name={shown ? "chevronUp" : "chevronDown"} size={12} />
          </button>
          {shown && (
            <>
              <pre class="qa-tail" ref={pre} aria-label={`The last lines of ${last.label}`}>
                {last.tail.length ? last.tail.join("\n") : state === "running" ? "Running in its tab." : "No output."}
              </pre>
              {p.openIds.includes(last.session_id) && (
                <button class="link-btn" onClick={() => p.onActivate(last.session_id)}>
                  Open its tab
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
