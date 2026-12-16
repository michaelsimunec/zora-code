// The sheet's title bar. The composer docked under the terminal is in composer.tsx.
import type { Tab } from "./app";
import { displayTitle, ownTitle } from "./groups";
import { RenameInput } from "./parts";
import { Icon } from "./icons";
import { statusOf, type Tone } from "./status";

function stateOf(tab: Tab | null, offline: boolean): { text: string; tone?: Tone } {
  if (offline) return { text: "The service is not answering", tone: "warn" };
  if (!tab) return { text: "No session open" };
  const st = statusOf(tab);
  return st.tone === "muted" ? { text: st.text } : { text: st.text, tone: st.tone };
}

/** "~/code/…/recipe-box" for a long path, whole for a short one. */
export function shortPath(path: string, home: string | null): string {
  const p = home && path.startsWith(home) ? `~${path.slice(home.length)}` : path;
  if (p.length <= 44) return p;
  const parts = p.split("/");
  return `${parts.slice(0, 2).join("/")}/…/${parts[parts.length - 1]}`;
}

export function TitleBar(p: { tab: Tab | null; offline: boolean; home: string | null; sidebar: boolean; panel: boolean; notify: boolean; onShowSidebar: () => void; onTogglePanel: () => void; renaming: boolean; onRename: () => void; onRenameDone: (v: string | null) => void; onCopy: () => void; onSearch: () => void; onEnd: () => void; onNotify: () => void; onReopen: () => void; onSendToClaude: (() => void) | null }) {
  const st = stateOf(p.tab, p.offline);
  const title = p.tab ? displayTitle(p.tab.title, p.tab.folder, p.tab.kind) : "Zora Code";
  return (
    <div class="titlebar">
      {!p.sidebar && (
        <button class="icon-btn" aria-label="Show the sidebar (⌘B)" title="Show the sidebar  ⌘B" onClick={p.onShowSidebar}>
          <Icon name="sidebar" />
        </button>
      )}
      <h1 title={p.tab && !p.renaming ? `${p.tab.title}\nDouble-click to rename` : undefined} onDblClick={() => p.tab && !p.renaming && p.onRename()}>
        {p.tab && p.renaming ? <RenameInput value={ownTitle(p.tab.title, p.tab.folder)} onDone={p.onRenameDone} /> : title}
      </h1>
      <span class="state-pill" data-tone={st.tone} role="status">
        {st.tone === "accent" ? <span class="spin" /> : <span class="dot" />}
        {st.text}
      </span>
      <span class="grow" />
      {p.tab && (
        <>
          <span class="where" title={p.tab.directory}>
            {shortPath(p.tab.directory, p.home)}
          </span>
          {p.tab.kind === "claude" && (
            <button class="icon-btn" aria-pressed={p.notify} aria-label="Notify me when this session waits" title={p.notify ? "Notifications on: when Claude asks for permission, asks you something, or finishes a turn while you are elsewhere" : "Notify me when Claude waits for me in this tab"} onClick={p.onNotify}>
              <Icon name="bell" />
            </button>
          )}
          {p.onSendToClaude && (
            <button class="icon-btn" aria-label="Send to Claude (⇧⌘S)" title="Send to Claude: the selection, or Claude Code's last reply, into a new chat  ⇧⌘S" onClick={p.onSendToClaude}>
              <Icon name="sparkle" />
            </button>
          )}
          <button class="icon-btn" aria-label="Search the terminal (⌘F)" title="Search  ⌘F" onClick={p.onSearch}>
            <Icon name="search" />
          </button>
          <button class="icon-btn" aria-label={p.tab.kind === "claude" ? "Copy Claude's last reply" : "Copy the screen"} title={p.tab.kind === "claude" ? "Copy Claude's last reply, as written" : "Copy the visible screen"} onClick={p.onCopy}>
            <Icon name="copy" />
          </button>
          {p.tab.link !== "ended" ? (
            <button class="icon-btn" aria-label="End the session" title="End the session" onClick={p.onEnd}>
              <Icon name="stop" />
            </button>
          ) : (
            <button class="btn sm" title={p.tab.kind === "claude" ? "Start it again and resume the conversation" : "Start it again in the same folder, with this screen above"} onClick={p.onReopen}>
              <Icon name="reattach" size={13} />
              Reopen
            </button>
          )}
        </>
      )}
      {!p.panel && <PanelToggle open={p.panel} onToggle={p.onTogglePanel} />}
    </div>
  );
}

/** The button that shows the right panel again, at the right end of every sheet's title bar while it is hidden. */
export function PanelToggle(p: { open: boolean; onToggle: () => void }) {
  const what = p.open ? "Hide the right panel" : "Show the right panel";
  return (
    <button class="icon-btn" aria-label={`${what} (⌥⌘B)`} title={`${what}  ⌥⌘B`} aria-pressed={p.open} onClick={p.onToggle}>
      <Icon name="panel" />
    </button>
  );
}
