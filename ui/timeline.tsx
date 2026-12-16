// The timeline in the right panel: the active Claude Code session's turns read from its
// transcript, each with the tool calls and their targets, the files edited, and the commits made.
// Off by default; while on it reads the transcript's new lines every three seconds.
import { useEffect, useState } from "preact/hooks";
import { api, type TimelineTool, type TimelineTurn } from "./api";
import type { Tab } from "./app";
import { clock } from "./claude";
import { Icon } from "./icons";

const EDITS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const READS = new Set(["Read", "Grep", "Glob", "LS"]);

function tone(t: TimelineTool): string {
  if (t.error) return "err";
  if (EDITS.has(t.name)) return "edit";
  if (t.name === "Bash") return "run";
  if (READS.has(t.name)) return "read";
  return "other";
}

function Turn({ turn, open, onToggle }: { turn: TimelineTurn; open: boolean; onToggle: () => void }) {
  const shown = open ? turn.tools : turn.tools.slice(-8);
  const hidden = turn.tools.length - shown.length;
  return (
    <li class="tl-turn">
      <div class="tl-prompt">
        <span class="tl-time">{turn.at ? clock(turn.at) : ""}</span>
        <span class={turn.kind === "command" ? "tl-text mono-sm" : "tl-text"} title={turn.prompt}>
          {turn.prompt}
        </span>
      </div>
      {turn.commits.map((c) => (
        <div class="tl-commit" key={c.hash} title={c.subject}>
          <Icon name="commit" size={12} />
          <span class="mono-sm">{c.hash}</span>
          <span class="ell">{c.subject}</span>
        </div>
      ))}
      {turn.edits.length > 0 && (
        <div class="tl-edits" title={turn.edits.join("\n")}>
          Edited {turn.edits.length} {turn.edits.length === 1 ? "file" : "files"}: {turn.edits.map((e) => e.split("/").pop()).join(", ")}
        </div>
      )}
      {hidden > 0 && (
        <button class="link-btn tl-more" onClick={onToggle}>
          {hidden} earlier {hidden === 1 ? "call" : "calls"}
        </button>
      )}
      {shown.length > 0 && (
        <ul class="tl-tools">
          {shown.map((t) => (
            <li key={t.id} class={`tl-tool ${tone(t)}`} title={`${t.name} ${t.target}${t.error ? "\nFailed" : ""}\n${t.at ? clock(t.at) : ""}`}>
              <span class="tl-name">{t.name}</span>
              <span class="tl-target">{t.target}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** The timeline of the active Claude Code tab; it reads while its widget is open. */
export function TimelineBody({ tab }: { tab: Tab }) {
  const [turns, setTurns] = useState<TimelineTurn[] | null>(null);
  const [found, setFound] = useState(true);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setTurns(null);
    setExpanded({});
    let live = true;
    const read = () =>
      void api
        .timeline(tab.id)
        .then((r) => {
          if (!live) return;
          setTurns(r.turns);
          setFound(r.file);
        })
        .catch(() => undefined);
    read();
    const t = setInterval(() => !document.hidden && read(), 3000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [tab.id]);

  const list = (turns ?? []).slice().reverse();
  const calls = (turns ?? []).reduce((n, t) => n + t.tools.length, 0);
  return (
    <>
      {turns && list.length > 0 && (
        <span class="meta">
          {turns.length} {turns.length === 1 ? "turn" : "turns"} · {calls} calls
        </span>
      )}
      {turns === null && <div class="sb-empty" style={{ padding: 0 }}>Reading the transcript</div>}
      {turns !== null && list.length === 0 && <div class="sb-empty" style={{ padding: 0 }}>{found ? "Nothing yet. Turns show here as Claude works." : "No transcript yet. It starts with the first prompt."}</div>}
      {list.length > 0 && (
        <ol class="tl">
          {list.map((t, i) => {
            const key = `${t.at}-${list.length - i}`;
            return <Turn key={key} turn={t} open={Boolean(expanded[key])} onToggle={() => setExpanded((e) => ({ ...e, [key]: !e[key] }))} />;
          })}
        </ol>
      )}
    </>
  );
}
