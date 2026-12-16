// The tab strip above the sheet: Home, the open sessions and the Claude panes in the order they
// were opened, like an editor's tabs. The sidebar keeps its own list; this only switches faster.
// A tab drags to a new place (a line shows where it will land) and a session's tab renames on a
// double-click, as in VS Code and a browser.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Tab } from "./app";
import { displayTitle, ownTitle } from "./groups";
import { Icon } from "./icons";
import { RenameInput } from "./parts";
import { PANE_KIND, paneTitle, type PaneTab } from "./shell";
import { parseKey, type StripKey } from "./strip";

export function TabStrip(p: {
  keys: StripKey[];
  active: StripKey;
  tabs: Tab[];
  panes: PaneTab[];
  onPick: (k: StripKey) => void;
  onClose: (k: StripKey) => void;
  /** A tab was dragged onto another and dropped on its left or right half. */
  onMove: (from: StripKey, to: StripKey, side: "before" | "after") => void;
  /** The session whose tab holds the rename box, if any. */
  renaming: number | null;
  onRenameStart: (id: number) => void;
  onRenameDone: (id: number, v: string | null) => void;
  /** The page the first tab stands for: Home, or Questions or Docs once opened from the sidebar. */
  page?: "home" | "questions" | "docs";
}) {
  const strip = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<StripKey | null>(null);
  const [over, setOver] = useState<{ k: StripKey; side: "before" | "after" } | null>(null);
  const endDrag = () => {
    setDragging(null);
    setOver(null);
  };
  useEffect(() => {
    strip.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [p.active, p.keys.length]);

  return (
    <div class="tabstrip" role="tablist" aria-label="Open tabs" ref={strip} data-dragging={dragging ? "" : undefined}>
      {p.keys.map((k) => {
        const on = k === p.active;
        const what = parseKey(k);
        let title = p.page === "questions" ? "Questions" : p.page === "docs" ? "Docs" : "Home";
        let hint: string | undefined;
        let lead = <Icon name={p.page === "questions" ? "question" : p.page === "docs" ? "book" : "home"} size={14} />;
        let mark = null;
        let kind: string | undefined;
        let rename: Tab | null = null;
        if (what.kind === "tab") {
          const t = p.tabs.find((x) => x.id === what.id);
          if (!t) return null;
          title = displayTitle(t.title, t.folder, t.kind);
          hint = `${t.title}\n${t.directory}`;
          kind = t.kind;
          const working = t.link === "live" && t.kind === "claude" && t.activity === "working";
          lead = working ? <span class="spin" title="Claude is working" /> : <Icon name={t.kind} size={14} />;
          if (t.attention && !working) mark = <span class="attn" title="Waiting for you" />;
          if (p.renaming === t.id) rename = t;
          else hint += "\nDouble-click to rename, drag to move";
        } else if (what.kind === "pane") {
          const pane = p.panes.find((x) => x.id === what.id);
          if (!pane) return null;
          title = paneTitle(pane.id);
          hint = `${title} · ${PANE_KIND[pane.kind].sub}`;
          kind = pane.kind;
          lead = <Icon name={PANE_KIND[pane.kind].icon} size={14} />;
        }
        return (
          <div
            class="strip-tab"
            role="tab"
            tabIndex={0}
            key={k}
            aria-selected={on}
            data-kind={kind}
            data-home={k === "home" ? "" : undefined}
            data-dragging={dragging === k ? "" : undefined}
            data-drop={dragging && dragging !== k && over?.k === k ? over.side : undefined}
            title={rename ? undefined : (hint ?? title)}
            draggable={k !== "home" && !rename}
            onDragStart={(e) => {
              if (!e.dataTransfer) return;
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", title);
              setDragging(k);
            }}
            onDragOver={(e) => {
              if (!dragging) return;
              e.preventDefault();
              if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
              const r = e.currentTarget.getBoundingClientRect();
              // Nothing lands before Home, so all of Home counts as its right half.
              const side = k === "home" || e.clientX > r.left + r.width / 2 ? "after" : "before";
              if (over?.k !== k || over.side !== side) setOver({ k, side });
            }}
            onDrop={(e) => {
              if (!dragging) return;
              e.preventDefault();
              if (over && dragging !== over.k) p.onMove(dragging, over.k, over.side);
              endDrag();
            }}
            onDragEnd={endDrag}
            onClick={() => p.onPick(k)}
            onDblClick={() => what.kind === "tab" && !rename && p.onRenameStart(what.id)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") p.onPick(k);
              if (e.key === "F2" && what.kind === "tab") p.onRenameStart(what.id);
            }}
            onMouseDown={(e) => {
              // Middle-click closes, as in a browser; Home stays.
              if (e.button === 1) {
                e.preventDefault();
                if (k !== "home") p.onClose(k);
              }
            }}
          >
            {lead}
            {rename ? (
              <RenameInput value={ownTitle(rename.title, rename.folder)} onDone={(v) => p.onRenameDone(what.kind === "tab" ? what.id : -1, v)} />
            ) : (
              <span class="strip-t">{title}</span>
            )}
            {mark}
            {k !== "home" && (
              <button
                class="icon-btn sm strip-x"
                aria-label={`Close ${title}`}
                title={what.kind === "tab" ? "Close the tab; the session keeps running  ⌘W" : "Close the tab"}
                onClick={(e) => {
                  e.stopPropagation();
                  p.onClose(k);
                }}
              >
                <Icon name="x" size={13} />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
