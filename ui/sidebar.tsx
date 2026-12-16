// The sidebar: the brand, a search that filters what is below, the sessions as vertical tabs under
// their project or folder (detached ones inline with their minutes left), the projects and folders
// with nothing open, New session, and a footer card with the backend's state, the working folder's
// git glance, and the quick actions.
import { useEffect, useRef, useState } from "preact/hooks";
import type { AppState, Projects, SessionView } from "./api";
import type { Tab } from "./app";
import { detachLabel, leftLabel, relTime } from "./claude";
import { buildGroups, displayTitle, ownTitle, type ClosedEntry } from "./groups";
import { NO_HUE } from "./domain";
import { Icon } from "./icons";
import { RenameInput, type DialogSpec } from "./parts";
import { statusOf } from "./status";
import { load, save } from "./prefs";
import { GitLine, QuickActions } from "./quick";
import { PANE_KIND, paneTitle, type PaneKind, type PaneTab } from "./shell";
import type { ThemeName } from "./theme";

/** Where the session stands, as a mark at the row's end; its words are in the tooltip and the title bar. */
function Mark({ tab }: { tab: Tab }) {
  const st = statusOf(tab);
  if (st.key === "working") return <span class="spin" title={st.text} />;
  if (st.key === "ended" || st.key === "shell") return null;
  return <span class="st-dot" data-status={st.key} title={st.text} aria-label={st.text} />;
}

export interface SidebarProps {
  state: AppState | null;
  projects: Projects | null;
  tabs: Tab[];
  active: number | null;
  renaming: number | null;
  theme: ThemeName;
  onTheme: () => void;
  onCollapse: () => void;
  onActivate: (id: number) => void;
  onClose: (id: number) => void;
  onReattach: (s: SessionView) => void;
  onEnd: (id: number, title: string) => void;
  onRenameStart: (id: number) => void;
  onRename: (id: number, title: string | null) => void;
  onOpenClosed: (c: ClosedEntry) => void;
  onNew: () => void;
  onAddFolder: (path: string) => Promise<boolean>;
  onRemoveFolder: (path: string) => void;
  /** Archive a backend project, or bring it back (archived false). */
  onArchiveProject: (slug: string, archived: boolean) => void;
  /** The quick actions: the size for a new tab, the confirmation dialog, a toast. */
  size: () => { cols: number; rows: number };
  onDialog: (d: DialogSpec) => void;
  onNote: (t: string) => void;
  onDetach: (minutes: number) => void;
  onFlushOutbox: () => void;
  onShip: () => void;
  /** The folder the buttons, the git line, and Ship act on: the active tab's, or the home folder. */
  workDir: string;
  /** The Claude panes, only inside a native shell: which is on the sheet, and opening one. */
  panes: {
    list: PaneTab[];
    active: string | null;
    onOpen: (id: string) => void;
    onNew: (k: PaneKind) => void;
    onClose: (id: string) => void;
  } | null;
  /** Home: recommended sessions and the quick starts. */
  home: { active: boolean; onOpen: () => void };
  /** Questions: what waits on the user's answer, from the backend and from sessions (ui/questions.tsx). */
  questions: { active: boolean; count: number | null; onOpen: () => void };
  /** Docs: a local folder's docs/ read in the app (ui/docs.tsx); `dirs` are the folders that have one. */
  docs: { active: boolean; dirs: string[]; onOpen: (dir: string | null) => void };
}

function AddFolder({
  onAdd,
  onDone,
}: {
  onAdd: (path: string) => Promise<boolean>;
  onDone: () => void;
}) {
  const [v, setV] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <label class="sb-search" style={{ marginLeft: "8px" }}>
      <Icon name="folder" size={14} />
      <input
        ref={ref}
        id="sb-add-folder"
        value={v}
        placeholder="/Users/you/code/my-project"
        aria-label="Absolute path of the folder to add"
        onInput={(e) => setV((e.target as HTMLInputElement).value)}
        onKeyDown={async (e) => {
          if (e.key === "Escape") onDone();
          if (e.key === "Enter" && v.trim() && (await onAdd(v.trim()))) onDone();
        }}
        onBlur={() => !v.trim() && onDone()}
      />
    </label>
  );
}

export function Sidebar(p: SidebarProps) {
  const [q, setQ] = useState("");
  // The footer card folds to its one line, so the sessions and projects above have the room.
  const [cardOpen, setCardOpen] = useState<boolean>(() => load("zc.card", true));
  const [adding, setAdding] = useState(false);
  const [showArchived, setShowArchived] = useState(() => load("zc.archived.open", false));
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);
  const sessions = p.state?.sessions ?? [];
  const tabIds = p.tabs.map((t) => t.id);
  // A tab whose session ended stays in the list until closed; give it a stand-in session view.
  const ended = p.tabs
    .filter((t) => !sessions.some((s) => s.id === t.id))
    .map((t) => ({
      id: t.id,
      kind: t.kind,
      directory: t.directory,
      folder: t.folder,
      title: t.title,
      state: "running" as const,
      started_at: t.started_at,
      detach_until: null,
      pid: t.pid,
      cols: t.cols,
      rows: t.rows,
      args: [],
      claude_session_id: t.claude_session_id,
      last_output_at: t.started_at,
      replayed: 0,
    }));
  const all = [...sessions, ...ended];
  const { groups, closed } = buildGroups({
    sessions: all,
    openIds: tabIds,
    folders: p.state?.folders ?? [],
    projects: p.projects,
    lastByDir: p.state?.last_by_directory ?? {},
  });
  const needle = q.trim().toLowerCase();
  const byId = new Map(all.map((s) => [s.id, s]));
  const tabById = new Map(p.tabs.map((t) => [t.id, t]));
  const match = (...parts: (string | null | undefined)[]) =>
    !needle || parts.some((x) => x?.toLowerCase().includes(needle));

  const live = closed.filter((c) => !c.archived);
  const archived = closed.filter((c) => c.archived);
  // One row of Not open or Archived. A backend project archives from its row (through the backend,
  // so every other view agrees) and comes back from the Archived list; a local folder only leaves
  // the list, and the folder itself is never touched.
  const closedRow = (c: ClosedEntry) => (
    <div class="closed-item" key={c.key} data-archived={c.archived ? "" : undefined}>
      <button
        class="gh"
        title={
          c.kind === "project"
            ? `Start Claude Code in ${c.dir} with the plan in the composer`
            : `New session in ${c.dir}`
        }
        onClick={() => p.onOpenClosed(c)}
      >
        <span class="tile" style={{ background: c.hue?.color ?? NO_HUE }}>
          {c.letter}
        </span>
        <span class="gname">
          <b>{c.label}</b>
          <span>
            {c.hue && (
              <span class="gdomain" style={{ color: c.hue.color }}>
                {c.hue.name}
              </span>
            )}
            {c.sub}
          </span>
        </span>
        <span class="meta">{c.last ? relTime(c.last).replace(" ago", "") : ""}</span>
      </button>
      {c.kind === "project" && c.slug && !c.archived && (
        <button
          class="icon-btn sm close"
          aria-label={`Archive ${c.label}`}
          title="Archive it: it folds under Archived here and in the backend; the folder and tasks are kept"
          onClick={() => c.slug && p.onArchiveProject(c.slug, true)}
        >
          <Icon name="archive" size={13} />
        </button>
      )}
      {c.kind === "project" && c.slug && c.archived && (
        <button
          class="btn ghost sm close"
          aria-label={`Restore ${c.label}`}
          title="Bring it back, here and in the backend"
          onClick={() => c.slug && p.onArchiveProject(c.slug, false)}
        >
          Restore
        </button>
      )}
      {c.kind === "local" && p.docs.dirs.includes(c.dir) && (
        <button
          class="icon-btn sm close docs-open"
          aria-label={`Read ${c.label}'s docs`}
          title="Read its docs folder here"
          onClick={() => p.docs.onOpen(c.dir)}
        >
          <Icon name="book" size={13} />
        </button>
      )}
      {c.kind === "local" && (
        <button
          class="icon-btn sm close"
          aria-label={`Remove ${c.label} from the list`}
          title="Remove from the list (the folder itself is untouched)"
          onClick={() => p.onRemoveFolder(c.dir)}
        >
          <Icon name="x" size={13} />
        </button>
      )}
    </div>
  );

  return (
    <aside class="sidebar" aria-label="Sessions and projects">
      <div class="sb-brand">
        <span class="brand-mark" aria-hidden="true">
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="3.2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M5 5h14L5 19h14" />
          </svg>
        </span>
        <span class="word">Zora</span>
        <span class="word soft grow">Code</span>
        <button
          class="icon-btn"
          aria-label={p.theme === "dark" ? "Light theme" : "Dark theme"}
          title={p.theme === "dark" ? "Light theme" : "Dark theme"}
          onClick={p.onTheme}
        >
          <Icon name={p.theme === "dark" ? "sun" : "moon"} />
        </button>
        <button
          class="icon-btn"
          aria-label="Hide the sidebar (⌘B)"
          title="Hide the sidebar  ⌘B"
          onClick={p.onCollapse}
        >
          <Icon name="sidebar" />
        </button>
      </div>

      <label class="sb-search">
        <Icon name="search" size={14} />
        <input
          id="sb-search"
          value={q}
          placeholder="Filter sessions and projects"
          aria-label="Filter sessions and projects"
          onInput={(e) => setQ((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => e.key === "Escape" && setQ("")}
        />
      </label>

      <div class="sb-list">
        <div
          class="vt sb-home"
          role="button"
          tabIndex={0}
          aria-current={p.home.active}
          title="Recommended sessions and quick starts  ⇧⌘H"
          onClick={p.home.onOpen}
          onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && p.home.onOpen()}
        >
          <span class="kind">
            <Icon name="home" size={14} />
          </span>
          <span class="vt-title">Home</span>
          <span class="meta">⇧⌘H</span>
        </div>
        <div
          class="vt sb-home sb-questions"
          role="button"
          tabIndex={0}
          aria-current={p.questions.active}
          title="Questions waiting on your answer, from the backend and from sessions  ⇧⌘A"
          onClick={p.questions.onOpen}
          onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && p.questions.onOpen()}
        >
          <span class="kind">
            <Icon name="question" size={14} />
          </span>
          <span class="vt-title">Questions</span>
          {p.questions.count ? (
            <span class="sb-count warn" aria-label={`${p.questions.count} waiting on you`}>
              {p.questions.count}
            </span>
          ) : (
            <span class="meta">⇧⌘A</span>
          )}
        </div>
        {p.docs.dirs.length > 0 && (
          <div
            class="vt sb-home sb-questions"
            role="button"
            tabIndex={0}
            aria-current={p.docs.active}
            title="Read a project's docs folder: Markdown and HTML, read only"
            onClick={() => p.docs.onOpen(null)}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && p.docs.onOpen(null)}
          >
            <span class="kind">
              <Icon name="book" size={14} />
            </span>
            <span class="vt-title">Docs</span>
          </div>
        )}
        {p.panes && (
          <section class="group" aria-label="Claude">
            <div class="gh" title="claude.ai and Claude Design, signed in to your Claude account">
              <span class="tile claude-tile">
                <Icon name="claude" size={12} />
              </span>
              <span class="gname">
                <b>Claude</b>
              </span>
              <button
                class="icon-btn sm"
                aria-label="New Claude chat"
                title="Another chat pane"
                onClick={() => p.panes?.onNew("chat")}
              >
                <Icon name="plus" size={13} />
              </button>
            </div>
            {p.panes.list.map((t) => (
              <div
                class="vt"
                role="button"
                tabIndex={0}
                key={t.id}
                aria-current={p.panes?.active === t.id}
                title={`${PANE_KIND[t.kind].sub}${t.id === t.kind ? `  ${PANE_KIND[t.kind].key}` : ""}`}
                onClick={() => p.panes?.onOpen(t.id)}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && p.panes?.onOpen(t.id)}
              >
                <span class="kind">
                  <Icon name={PANE_KIND[t.kind].icon} size={14} />
                </span>
                <span class="vt-title">{paneTitle(t.id)}</span>
                {t.id === t.kind ? (
                  <span class="meta">{PANE_KIND[t.kind].key}</span>
                ) : (
                  <button
                    class="icon-btn sm close"
                    aria-label={`Close ${paneTitle(t.id)}`}
                    title="Close this pane"
                    onClick={(e) => {
                      e.stopPropagation();
                      p.panes?.onClose(t.id);
                    }}
                  >
                    <Icon name="x" size={13} />
                  </button>
                )}
              </div>
            ))}
          </section>
        )}
        {groups.map((g) => {
          const items = g.items.filter(({ id }) => {
            const s = byId.get(id);
            return match(g.label, g.sub, s?.title);
          });
          if (!items.length) return null;
          return (
            <section class="group" aria-label={g.label} key={g.key}>
              <div class="gh" title={g.sub ?? g.dir}>
                <span class="tile" style={{ background: g.hue?.color ?? NO_HUE }}>
                  {g.letter}
                </span>
                <span class="gname">
                  <b>{g.label}</b>
                </span>
                {g.hue && (
                  <span class="gdomain" style={{ color: g.hue.color }}>
                    {g.hue.name}
                  </span>
                )}
                {g.branch && (
                  <span class="chip">
                    <Icon name="branch" size={11} />
                    {g.branch}
                  </span>
                )}
                {g.kind === "local" && p.docs.dirs.includes(g.dir) && (
                  <button
                    class="icon-btn sm"
                    aria-label={`Read ${g.label}'s docs`}
                    title="Read its docs folder here"
                    onClick={() => p.docs.onOpen(g.dir)}
                  >
                    <Icon name="book" size={13} />
                  </button>
                )}
              </div>
              {items.map(({ id, open }) => {
                const s = byId.get(id) as SessionView;
                const t = tabById.get(id);
                const title = displayTitle(t?.title ?? s.title, s.folder, s.kind);
                if (open && t)
                  return (
                    <div
                      class="vt"
                      role="button"
                      tabIndex={0}
                      key={id}
                      aria-current={id === p.active}
                      data-ended={t.link === "ended" ? "" : undefined}
                      data-status={statusOf(t).key}
                      title={`${title}\n${statusOf(t).text}\n${t.directory}\nDouble-click the name to rename`}
                      onClick={() => p.onActivate(id)}
                      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && p.onActivate(id)}
                      onMouseDown={(e) => {
                        if (e.button === 1) {
                          e.preventDefault();
                          p.onClose(id);
                        }
                      }}
                    >
                      <span class="kind" data-kind={t.kind}>
                        <Icon name={t.kind === "claude" ? "claude" : "shell"} size={14} />
                      </span>
                      <span
                        class="vt-title"
                        onDblClick={(e) => {
                          e.stopPropagation();
                          if (p.renaming !== id) p.onRenameStart(id);
                        }}
                      >
                        {p.renaming === id ? (
                          <RenameInput
                            value={ownTitle(t.title, t.folder)}
                            onDone={(v) => p.onRename(id, v)}
                          />
                        ) : (
                          title
                        )}
                      </span>
                      <Mark tab={t} />
                      <button
                        class="icon-btn sm close"
                        aria-label={`Close ${title}`}
                        title="Close the tab (the session keeps running)  ⌘W"
                        onClick={(e) => {
                          e.stopPropagation();
                          p.onClose(id);
                        }}
                      >
                        <Icon name="x" size={13} />
                      </button>
                    </div>
                  );
                return (
                  <div
                    class="vt detached"
                    role="button"
                    tabIndex={0}
                    key={id}
                    title={
                      s.state === "running"
                        ? "Open in another window; click to bring it here"
                        : "Detached; click to reattach"
                    }
                    onClick={() => p.onReattach(s)}
                    onKeyDown={(e) => e.key === "Enter" && p.onReattach(s)}
                  >
                    <span class="kind">
                      <Icon name={s.kind === "claude" ? "claude" : "shell"} size={14} />
                    </span>
                    <span class="vt-title">{title}</span>
                    <span
                      class="meta"
                      title={
                        s.detach_until
                          ? "Left open until this runs out; it is saved and can be reopened after that"
                          : "No time limit; end it here when you are done"
                      }
                    >
                      {s.state === "running" ? "elsewhere" : leftLabel(s.detach_until)}
                    </span>
                    <button
                      class="icon-btn sm close"
                      aria-label={`End ${title}`}
                      title="End the session"
                      onClick={(e) => {
                        e.stopPropagation();
                        p.onEnd(id, s.title);
                      }}
                    >
                      <Icon name="stop" size={13} />
                    </button>
                  </div>
                );
              })}
            </section>
          );
        })}

        {(live.some((c) => match(c.label, c.sub)) || adding) && (
          <section class="group closed-list" aria-label="Not open">
            <div class="gh" style={{ minHeight: "24px", paddingBottom: 0 }}>
              <span class="eyebrow grow">Not open</span>
              <button
                class="icon-btn sm"
                aria-label="Add a folder"
                title="Add a folder"
                onClick={() => setAdding(true)}
              >
                <Icon name="plus" size={13} />
              </button>
            </div>
            {adding && <AddFolder onAdd={p.onAddFolder} onDone={() => setAdding(false)} />}
            {live.filter((c) => match(c.label, c.sub)).map((c) => closedRow(c))}
          </section>
        )}
        {archived.length > 0 && (
          <section class="group closed-list archived-list" aria-label="Archived">
            <button
              class="gh archived-h"
              aria-expanded={showArchived || q !== ""}
              onClick={() => {
                setShowArchived(!showArchived);
                save("zc.archived.open", !showArchived);
              }}
              title="Archived projects; the folders and tasks are kept"
            >
              <Icon name={showArchived || q ? "chevronDown" : "chevronRight"} size={12} />
              <span class="eyebrow grow">Archived</span>
              <span class="meta">{archived.length}</span>
            </button>
            {(showArchived || q !== "") &&
              archived.filter((c) => match(c.label, c.sub)).map((c) => closedRow(c))}
          </section>
        )}
        {p.projects && !p.projects.backend_ok && (
          <div class="sb-empty">
            The backend is not answering, so projects show from their folders, without status or
            suggestions.
          </div>
        )}
      </div>

      <button class="sb-new" onClick={p.onNew} title="New session  ⌘T">
        <Icon name="plus" size={15} />
        <span class="grow">New session</span>
        <span class="kbd">⌘T</span>
      </button>

      <div class="sb-card" data-folded={cardOpen ? undefined : ""}>
        <div class="line">
          <button
            class="w-fold"
            aria-expanded={cardOpen}
            title={cardOpen ? "Fold this card away" : "Open the backend's state and the actions"}
            onClick={() => {
              setCardOpen(!cardOpen);
              save("zc.card", !cardOpen);
            }}
          >
            <Icon name={cardOpen ? "chevronDown" : "chevronRight"} size={12} />
            <span class="eyebrow ell">
              {p.state?.backend === "mock" ? "Mock backend" : "Backend"}
            </span>
          </button>
          <span class="grow" />
          {!cardOpen && p.projects && !p.projects.backend_ok && (
            <span class="dot down" title="The backend is not answering" />
          )}
          {!cardOpen && (
            <button
              class="icon-btn sm"
              aria-label="Ship"
              title="Ship this folder"
              onClick={p.onShip}
            >
              <Icon name="send" size={13} />
            </button>
          )}
        </div>
        {cardOpen && p.projects && (
          <div class="line" title={p.state?.backend === "mock" ? "Invented data, kept in memory" : "The assistant behind BACKEND_URL"}>
            <span class={`dot ${p.projects.backend_ok ? "up" : "down"}`} />
            <span class="grow ell">
              {p.state?.backend === "mock"
                ? "Demo data, nothing leaves this machine"
                : p.projects.backend_ok
                  ? "Backend connected"
                  : "Backend unreachable"}
            </span>
          </div>
        )}
        {cardOpen && p.state && p.state.outbox.count > 0 && (
          <button
            class="line outbox"
            onClick={p.onFlushOutbox}
            title={`${p.state.outbox.last_error ?? "Waiting for the backend"}. Click to try again now.`}
          >
            <span class={`dot ${p.state.outbox.count > 5 ? "down" : "warn"}`} />
            <span class="grow ell">
              {p.state.outbox.count} handoff {p.state.outbox.count === 1 ? "note" : "notes"} waiting
              for the backend
            </span>
            <span class="meta">Retry</span>
          </button>
        )}
        {cardOpen && p.state && (
          <div
            class="line stack"
            title="How long a closed tab's session keeps running. Ended sessions are saved and can be reopened either way."
          >
            <span class="wrap-label">Keep closed tabs running for</span>
            <select
              class="select sm"
              aria-label="Keep closed tabs running for"
              value={String(p.state.detach_minutes)}
              onChange={(e) => p.onDetach(Number((e.target as HTMLSelectElement).value))}
            >
              {(p.state.detach_choices ?? []).map((m) => (
                <option value={String(m)}>{detachLabel(m)}</option>
              ))}
            </select>
          </div>
        )}
        {cardOpen && p.state && (
          <>
            <div class="sb-card-rule" />
            <div class="line">
              <span class="eyebrow grow ell" title={p.workDir}>
                {p.workDir.split("/").pop() ?? p.workDir}
              </span>
            </div>
            <GitLine dir={p.workDir} />
            <QuickActions
              dir={p.workDir}
              size={p.size}
              openIds={p.tabs.map((t) => t.id)}
              autoShip={Boolean(p.state?.auto_ship)}
              onShip={p.onShip}
              onSession={p.onReattach}
              onActivate={p.onActivate}
              onDialog={p.onDialog}
              onNote={p.onNote}
            />
          </>
        )}
      </div>
    </aside>
  );
}
