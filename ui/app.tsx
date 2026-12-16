// Zora Code's page: the header, the sidebar, the tab strip, one terminal per open tab on a sheet,
// the footer. Sessions live in the service; this page only opens tabs onto them. Closing a tab
// detaches (the session keeps running for its window and shows under Detached); End stops it.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  api,
  ApiError,
  type AppState,
  type Kind,
  type Projects,
  type ResumeEntry,
  type SessionView,
  type StartRequest,
} from "./api";
import type { Activity } from "./claude";
import { detachLabel } from "./claude";
import { buildGroups, displayTitle, type ClosedEntry } from "./groups";
import { FINISHED_AFTER_MS, waitKind, waitText } from "./notify";
import { ContextPanel } from "./panel";
import { Icon } from "./icons";
import { Dialog, SearchBar, Toast, type DialogSpec } from "./parts";
import { HomeSheet } from "./home";
import { QuestionsSheet, useQuestions } from "./questions";
import { DocsSheet } from "./docs";
import { Composer } from "./composer";
import { TitleBar } from "./sheet";
import { Sidebar } from "./sidebar";
import { load, save } from "./prefs";
import { PaneSheet } from "./pane";
import {
  DEFAULT_PANES,
  nextPaneId,
  normalizePanes,
  paneTitle,
  nativeShell,
  type PaneKind,
  type PaneState,
  type PaneTab,
} from "./shell";
import { ShipDialog } from "./ship";
import { afterClose, moved, opened, paneKey, parseKey, pruned, stripKeys, tabKey, type StripKey } from "./strip";
import { TabStrip } from "./tabstrip";
import { StartPopover, type StartChoice } from "./start";
import { TermView, type Link } from "./term";
import type { ThemeName } from "./theme";

export interface Tab {
  id: number;
  kind: Kind;
  directory: string;
  folder: string;
  title: string;
  started_at: string;
  pid: number;
  cols: number;
  rows: number;
  claude_session_id: string | null;
  activity: Activity | null;
  task: string | null;
  attention: boolean;
  /** Claude Code shows a question on screen (a permission prompt, a picker) and waits on it. */
  asking: boolean;
  link: Link;
  detail?: string | undefined;
  args: string[];
  /** Median keystroke echo in ms over the last keys typed. */
  echo?: number | null;
}

const FONT_MIN = 10;
const FONT_MAX = 24;
const FONT_DEFAULT = 14;

function tabFrom(s: SessionView): Tab {
  return {
    id: s.id,
    kind: s.kind,
    directory: s.directory,
    folder: s.folder,
    title: s.title,
    started_at: s.started_at,
    pid: s.pid,
    cols: s.cols,
    rows: s.rows,
    claude_session_id: s.claude_session_id,
    activity: null,
    task: null,
    attention: false,
    asking: false,
    link: "connecting",
    args: s.args,
  };
}

function initialTheme(): ThemeName {
  try {
    return localStorage.getItem("zc.theme") === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

function isTyping(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.classList.contains("xterm-helper-textarea")) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [offline, setOffline] = useState(false);
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState<number | null>(null);
  const [theme, setTheme] = useState<ThemeName>(initialTheme);
  const [fontSize, setFontSize] = useState<number>(() => load("zc.font", FONT_DEFAULT));
  const [sidebar, setSidebar] = useState<boolean>(() => load("zc.sidebar", true));
  const [startOpen, setStartOpen] = useState<Partial<StartChoice> | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [dialog, setDialog] = useState<DialogSpec | null>(null);
  // The Claude panes, inside a native shell only: which are open, which is on the sheet, and each
  // one's page state.
  const [panes, setPanes] = useState<PaneTab[]>(() =>
    nativeShell ? normalizePanes(load("zc.panes", DEFAULT_PANES)) : [],
  );
  const [pane, setPane] = useState<string | null>(null);
  // Home: shown when no tab is open, or when chosen in the sidebar.
  const [home, setHome] = useState(false);
  // Which page the sheet shows when it is not a session: Home, or Questions or Docs from the sidebar.
  const [sheetKind, setSheetKind] = useState<"home" | "questions" | "docs">("home");
  // The project the Docs page shows (ui/docs.tsx), and the folders that have a docs folder.
  const [docsDir, setDocsDir] = useState<string | null>(() => load<string | null>("zc.docs.dir", null));
  const [docsDirs, setDocsDirs] = useState<string[]>([]);
  const [paneStates, setPaneStates] = useState<Record<string, PaneState>>({});
  // The tab strip's order: sessions and panes in the order they were opened, or where a drag put
  // them (strip.ts).
  const [stripOrder, setStripOrder] = useState<string[]>(() => load("zc.strip", []));
  // Set when the strip closes a tab and names what comes after it, so dropTab moves there.
  const stripNext = useRef<{ id: number; next: StripKey } | null>(null);
  // Keeps the next change of the active session from sending a pane or Home off the sheet.
  const holdView = useRef(false);
  const paneRef = useRef(pane);
  paneRef.current = pane;
  const [toast, setToast] = useState<string | null>(null);
  // Which session is being renamed, and where the box is: the sidebar row or the title bar.
  const [renaming, setRenaming] = useState<{ id: number; at: "side" | "title" | "strip" } | null>(null);
  // A name just saved, held against a poll that left before the save and would put the old one back.
  const savedTitle = useRef(new Map<number, string>());
  const [recent, setRecent] = useState<ResumeEntry[]>([]);
  const [projects, setProjects] = useState<Projects | null>(null);
  // Its own key: "zc.panel" holds the widget layout, and sharing it left the panel open after a reload.
  const [panel, setPanel] = useState<boolean>(() => load("zc.panelOpen", true));
  const [composer, setComposer] = useState<boolean>(() => load("zc.composer", true));
  const [drafts, setDrafts] = useState<Record<number, string>>(() => load("zc.drafts", {}));
  const [focusKey, setFocusKey] = useState(0);
  const [oneMessage, setOneMessage] = useState<boolean>(() => load("zc.oneMessage", true));
  const [notify, setNotify] = useState<number[]>(() => load("zc.notify", []));
  const [shipOpen, setShipOpen] = useState(false);
  const [dropping, setDropping] = useState(false);
  // A narrow window has no room for three columns: the panel goes first, then the sidebar. The user's
  // own choices are kept and come back when the window grows again.
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  // Below these widths a column would squeeze the terminal, so the sidebar and the panel are out of
  // the layout and open over it instead, at a tap of their own buttons.
  const narrowSide = width < 760;
  const narrowPanel = width < 1000;
  const [floatSide, setFloatSide] = useState(false);
  const [floatPanel, setFloatPanel] = useState(false);
  useEffect(() => {
    if (!narrowSide) setFloatSide(false);
  }, [narrowSide]);
  useEffect(() => {
    if (!narrowPanel) setFloatPanel(false);
  }, [narrowPanel]);
  const showSidebar = narrowSide ? floatSide : sidebar;
  const showPanel = narrowPanel ? floatPanel : panel;
  const toggleSidebar = useCallback(
    () => (narrowSide ? setFloatSide((v) => !v) : setSidebar((v) => !v)),
    [narrowSide],
  );
  const togglePanel = useCallback(
    () => (narrowPanel ? setFloatPanel((v) => !v) : setPanel((v) => !v)),
    [narrowPanel],
  );
  // The keyboard effect is set up once; the ref keeps its toggle current as the window narrows.
  const togglePanelRef = useRef(togglePanel);
  togglePanelRef.current = togglePanel;
  useEffect(() => {
    const t = setTimeout(() => {
      for (const v of views.current.values()) v.fit();
    }, 260);
    return () => clearTimeout(t);
  }, [showPanel, showSidebar]);
  const dropHandler = useRef<((files: File[]) => void) | null>(null);

  const stack = useRef<HTMLDivElement>(null);
  const views = useRef(new Map<number, TermView>());
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const panesRef = useRef(panes);
  panesRef.current = panes;
  const activeRef = useRef(active);
  activeRef.current = active;
  const booted = useRef(false);
  const lastInterrupt = useRef(0);
  const oneMessageRef = useRef(true);
  const themeRef = useRef(theme);
  themeRef.current = theme;
  oneMessageRef.current = oneMessage;
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const workStart = useRef(new Map<number, number>());
  if (__DEV__) (window as unknown as { __zc: unknown }).__zc = { views: views.current };

  const patch = useCallback(
    (id: number, p: Partial<Tab>) =>
      setTabs((ts) => ts.map((t) => (t.id === id ? { ...t, ...p } : t))),
    [],
  );

  const say = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((t) => (t === msg ? null : t)), 1800);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const s = await api.state();
      setState(s);
      setOffline(false);
      const live = new Map(s.sessions.map((x) => [x.id, x]));
      setTabs((ts) =>
        ts.map((t) => {
          const v = live.get(t.id);
          if (v) {
            const held = savedTitle.current.get(t.id);
            if (held !== undefined && v.title === held) savedTitle.current.delete(t.id);
            const title = held ?? v.title;
            return title !== t.title || v.pid !== t.pid ? { ...t, title, pid: v.pid } : t;
          }
          return t.link === "ended" ? t : { ...t, link: "ended", detail: t.detail ?? "ended" };
        }),
      );
      return s;
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) location.reload();
      setOffline(true);
      return null;
    }
  }, []);

  // A macOS notification when a tab with the bell on stops working while the user is elsewhere: a
  // permission prompt, a question on screen, or a turn that ends after real work (off by default,
  // per tab; the browser asks for permission the first time a bell is turned on).
  const maybeNotify = (id: number, worked: number) => {
    if (
      !notifyRef.current.includes(id) ||
      typeof Notification === "undefined" ||
      Notification.permission !== "granted"
    )
      return;
    if (activeRef.current === id && !document.hidden && document.hasFocus()) return;
    setTimeout(() => {
      const v = views.current.get(id);
      if (!v) return;
      const screen = v.screenText();
      const kind = waitKind(screen) ?? (worked >= FINISHED_AFTER_MS ? "finished" : null);
      if (!kind) return;
      const tab = tabsRef.current.find((t) => t.id === id);
      const n = new Notification(
        tab ? displayTitle(tab.title, tab.folder, tab.kind) : "Claude Code",
        { body: waitText(kind, screen), tag: `zc-${id}` },
      );
      n.onclick = () => {
        window.focus();
        setPane(null);
        setActive(id);
        n.close();
      };
    }, 400);
  };

  const toggleNotify = async (id: number) => {
    if (notifyRef.current.includes(id)) {
      setNotify((n) => n.filter((x) => x !== id));
      say("Notifications off for this tab");
      return;
    }
    if (typeof Notification === "undefined") return say("This browser cannot show notifications");
    const perm =
      Notification.permission === "default"
        ? await Notification.requestPermission()
        : Notification.permission;
    if (perm !== "granted")
      return say("Chrome blocks notifications for this page; allow them in its site settings");
    setNotify((n) => [...n, id]);
    say("Notifications on for this tab");
    // One right away, so the whole path (Chrome, then macOS) is checked now rather than later.
    const tab = tabsRef.current.find((t) => t.id === id);
    new Notification("Zora Code", {
      body: `Notifications are on for ${tab ? displayTitle(tab.title, tab.folder, tab.kind) : "this tab"}. One like this comes when Claude Code waits for you.`,
      tag: "zc-test",
    });
  };

  useEffect(() => save("zc.notify", notify), [notify]);

  // One terminal per tab, created when the tab opens and disposed when it closes.
  const openTab = useCallback(
    (s: SessionView, activate = true) => {
      if (!views.current.has(s.id) && stack.current) {
        const v = new TermView(
          s.id,
          s.kind,
          {
            link: (link, detail) => patch(s.id, { link, detail }),
            activity: (a, task) => {
              const prev = tabsRef.current.find((t) => t.id === s.id)?.activity ?? null;
              if (a === "working" && prev !== "working") workStart.current.set(s.id, Date.now());
              if (prev === "working" && a === "idle")
                maybeNotify(s.id, Date.now() - (workStart.current.get(s.id) ?? Date.now()));
              setTabs((ts) =>
                ts.map((t) => {
                  if (t.id !== s.id) return t;
                  const done = t.activity === "working" && a === "idle";
                  const away = activeRef.current !== s.id || document.hidden;
                  return {
                    ...t,
                    activity: a,
                    task,
                    asking: a === "working" ? false : t.asking,
                    attention: t.attention || (done && away),
                  };
                }),
              );
              // A question on screen shows as its own state; the screen has drawn it a moment later.
              if (a === "idle")
                setTimeout(() => {
                  const asking = views.current.get(s.id)?.asking() ?? false;
                  setTabs((ts) =>
                    ts.map((t) =>
                      t.id === s.id && t.asking !== asking && t.activity === "idle"
                        ? { ...t, asking }
                        : t,
                    ),
                  );
                }, 350);
            },
            title: (title) => patch(s.id, { title }),
            size: (cols, rows) => patch(s.id, { cols, rows }),
            session: (view) =>
              patch(s.id, {
                title: view.title,
                pid: view.pid,
                claude_session_id: view.claude_session_id,
              }),
            bell: () => undefined,
            echo: (ms) =>
              setTabs((ts) =>
                ts.map((t) => (t.id === s.id && t.echo !== ms ? { ...t, echo: ms } : t)),
              ),
          },
          { fontSize, theme, renderer: load<"webgl" | "dom">("zc.renderer", "webgl") },
        );
        v.mount(stack.current);
        views.current.set(s.id, v);
        v.connect();
        setTabs((ts) => (ts.some((t) => t.id === s.id) ? ts : [...ts, tabFrom(s)]));
      }
      if (activate) setActive(s.id);
    },
    [fontSize, theme, patch],
  );

  // Show the active terminal, hide the rest; clear its "waiting for you" dot.
  useEffect(() => {
    for (const [id, v] of views.current) v.show(id === active);
    if (active !== null) patch(active, { attention: false });
    // Nothing is saved until the boot has read what the last page left.
    if (booted.current) save("zc.active", active);
  }, [active]);

  useEffect(() => {
    if (booted.current)
      save(
        "zc.tabs",
        tabs.filter((t) => t.link !== "ended").map((t) => t.id),
      );
  }, [tabs]);

  // Boot: reopen the tabs this page had, poll the service while visible.
  useEffect(() => {
    void (async () => {
      const s = await refresh();
      if (!s || booted.current) return;
      booted.current = true;
      const saved = load<number[]>("zc.tabs", []);
      const byId = new Map(s.sessions.map((x) => [x.id, x]));
      for (const id of saved) {
        const v = byId.get(id);
        if (v) openTab(v, false);
      }
      const want = load<number | null>("zc.active", null);
      const first = saved.find((id) => byId.has(id));
      setActive(want !== null && byId.has(want) && saved.includes(want) ? want : (first ?? null));
      api
        .resumeList(s.home)
        .then((r) => setRecent(r.sessions.slice(0, 4)))
        .catch(() => undefined);
    })();
    const t = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 4000);
    const onVis = () => {
      if (!document.hidden) {
        void refresh();
        if (activeRef.current !== null) patch(activeRef.current, { attention: false });
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset["theme"] = theme;
    try {
      localStorage.setItem("zc.theme", theme);
    } catch {
      /* default next time */
    }
    // The terminal reads its colours from the tokens, so wait for the new ones to apply.
    requestAnimationFrame(() => {
      for (const v of views.current.values()) v.setTheme(theme);
    });
  }, [theme]);

  useEffect(() => {
    save("zc.font", fontSize);
    for (const v of views.current.values()) v.setFontSize(fontSize);
  }, [fontSize]);

  // Projects come from the backend, so every 30 s, and soon after it reports a change.
  useEffect(() => {
    let live = true;
    const load = () =>
      api
        .projects()
        .then((p) => live && setProjects(p))
        .catch(() => undefined);
    void load();
    const t = setInterval(() => !document.hidden && load(), 30_000);
    // A project archived or brought back elsewhere shows here within a second.
    let es: EventSource | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      es = new EventSource("/backend/events");
      es.addEventListener("backend", (e) => {
        const type = (JSON.parse((e as MessageEvent<string>).data) as { type?: string }).type;
        if (type !== "project" && type !== "item") return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => void api.projects(true).then((p) => live && setProjects(p)).catch(() => undefined), 500);
      });
    } catch {
      /* the 30 s read still keeps it current */
    }
    return () => {
      live = false;
      clearInterval(t);
      es?.close();
      if (timer) clearTimeout(timer);
    };
  }, []);

  useEffect(() => save("zc.panelOpen", panel), [panel]);
  useEffect(() => save("zc.composer", composer), [composer]);
  useEffect(() => save("zc.oneMessage", oneMessage), [oneMessage]);
  useEffect(() => {
    // Drafts of tabs that no longer exist are dropped with the next save.
    const live = new Set(tabs.map((t) => t.id));
    save(
      "zc.drafts",
      Object.fromEntries(Object.entries(drafts).filter(([id, v]) => live.has(Number(id)) && v)),
    );
  }, [drafts, tabs]);

  useEffect(() => {
    // The panel and the composer change the terminal's size; refit once the grid settles.
    const t = setTimeout(() => views.current.get(activeRef.current ?? -1)?.fit(), 260);
    return () => clearTimeout(t);
  }, [panel, composer]);

  useEffect(() => {
    save("zc.sidebar", sidebar);
    // The grid animates its column; refit once it settles.
    const t = setTimeout(() => views.current.get(activeRef.current ?? -1)?.fit(), 260);
    return () => clearTimeout(t);
  }, [sidebar]);

  const size = () => {
    const v = activeRef.current !== null ? views.current.get(activeRef.current) : undefined;
    if (v) return { cols: v.term.cols, rows: v.term.rows };
    const el = stack.current;
    return {
      cols: el ? Math.max(40, Math.floor((el.clientWidth - 24) / (fontSize * 0.602))) : 120,
      rows: el ? Math.max(10, Math.floor((el.clientHeight - 24) / (fontSize * 1.2))) : 32,
    };
  };

  const start = useCallback(
    async (c: StartChoice, overCap = false, draft?: string): Promise<void> => {
      setStartOpen(null);
      const req: StartRequest = { kind: c.kind, directory: c.directory, ...size() };
      if (c.kind === "claude") {
        req.model = c.model;
        req.permission_mode = c.permission_mode;
        if (c.how === "continue") req.continue = true;
        if (c.how === "resume" && c.resume_id) req.resume_id = c.resume_id;
        req.theme = state?.claude_themes?.[themeRef.current] ?? themeRef.current;
      }
      if (overCap) req.over_cap = true;
      try {
        const { session } = await api.start(req);
        if (draft) {
          setDrafts((d) => ({ ...d, [session.id]: draft }));
          setFocusKey((k) => k + 1);
        }
        openTab(session);
        void refresh();
      } catch (err) {
        if (err instanceof ApiError && err.status === 409 && err.body["code"] === "cap") {
          const open = Number(err.body["open"]);
          const hard = open >= Number(err.body["hard_cap"] ?? 8);
          setDialog({
            title: hard ? `${open} sessions are open` : `${open} sessions are already open`,
            body: hard
              ? "That is the most Zora Code runs at once. End one to start another."
              : "Four is the soft limit, to keep the machine and your usage in check. Close or end one first, or open another anyway.",
            confirm: hard ? undefined : "Open anyway",
            cancel: hard ? "OK" : "Cancel",
            onConfirm: () => void start(c, true, draft),
          });
        } else say(err instanceof Error ? err.message : "Could not start the session");
      }
    },
    [openTab, refresh, say, fontSize, state],
  );

  const dropTab = useCallback((id: number) => {
    const v = views.current.get(id);
    v?.dispose();
    views.current.delete(id);
    const ts = tabsRef.current;
    const i = ts.findIndex((t) => t.id === id);
    const rest = ts.filter((t) => t.id !== id);
    setTabs(rest);
    setStripOrder((o) => o.filter((k) => k !== tabKey(id)));
    const want = stripNext.current?.id === id ? stripNext.current.next : null;
    stripNext.current = null;
    if (want) {
      const w = parseKey(want);
      if (w.kind === "tab" && rest.some((t) => t.id === w.id)) {
        setActive(w.id);
        return;
      }
      if (activeRef.current === id) {
        holdView.current = true;
        setActive(rest[Math.min(i, rest.length - 1)]?.id ?? null);
      }
      if (w.kind === "pane") {
        setHome(false);
        setPane(w.id);
      } else if (w.kind === "home") {
        setPane(null);
        setHome(true);
      }
      return;
    }
    if (activeRef.current === id) setActive(rest[Math.min(i, rest.length - 1)]?.id ?? null);
  }, []);

  const closeTab = useCallback(
    (id: number, ask = true) => {
      const t = tabsRef.current.find((x) => x.id === id);
      if (!t) return;
      if (ask && t.link === "live" && t.kind === "claude" && t.activity === "working") {
        setDialog({
          title: "Claude is working in this tab",
          body: `Closing the tab leaves the session running; it shows under Detached for ${state?.detach_minutes ?? 30} minutes and ends after that.`,
          confirm: "Close tab",
          cancel: "Keep it open",
          onConfirm: () => {
            dropTab(id);
            void refresh();
          },
        });
        return;
      }
      dropTab(id);
      void refresh();
    },
    [dropTab, refresh, state],
  );

  const endSession = useCallback(
    (id: number, title: string) => {
      setDialog({
        title: "End this session?",
        body: `“${title}” stops now. A Claude Code conversation can be resumed later from its folder; a shell's work is gone.`,
        confirm: "End session",
        danger: true,
        cancel: "Cancel",
        onConfirm: async () => {
          await api.end(id).catch(() => undefined);
          if (views.current.has(id)) dropTab(id);
          void refresh();
        },
      });
    },
    [dropTab, refresh],
  );

  // An ended session comes back, with its conversation (Claude Code) or its screen (a shell).
  const reopen = useCallback(
    async (id: number) => {
      try {
        const r = await api.reopen(id, size());
        setTabs((ts) => ts.filter((t) => t.id !== id));
        views.current.get(id)?.dispose();
        views.current.delete(id);
        openTab(r.session);
        void refresh();
        say(
          r.resumed === "conversation"
            ? "Reopened, conversation and all"
            : r.resumed === "screen"
              ? "Reopened with the old screen above"
              : "Started again in the same folder",
        );
      } catch (err) {
        say(err instanceof Error ? `Could not reopen it: ${err.message}` : "Could not reopen it");
      }
    },
    [openTab, refresh, say],
  );

  const reattach = useCallback(
    (s: SessionView) => {
      openTab(s);
      void refresh();
    },
    [openTab, refresh],
  );

  // Renaming works the same whether Claude is working, waiting, or the session has ended: the name
  // shows at once, the service saves it (an ended one in its saved row), and a poll that set off
  // before the save cannot put the old name back.
  const rename = useCallback(
    async (id: number, title: string | null) => {
      setRenaming(null);
      if (!title) return;
      const before = tabsRef.current.find((t) => t.id === id)?.title;
      savedTitle.current.set(id, title);
      patch(id, { title });
      try {
        const r = await api.rename(id, title);
        // A service older than this page answers with the session alone.
        const saved = r.title ?? r.session?.title ?? title;
        savedTitle.current.set(id, saved);
        patch(id, { title: saved });
      } catch (err) {
        savedTitle.current.delete(id);
        if (before !== undefined) patch(id, { title: before });
        say(err instanceof Error ? `Could not rename it: ${err.message}` : "Could not rename it");
      }
    },
    [patch, say],
  );

  // A backend project opens Claude Code in its folder with the plan in the composer, not sent;
  // a local folder opens the start popover with that folder chosen.
  const openClosed = useCallback(
    async (c: ClosedEntry) => {
      if (c.kind === "project" && c.slug) {
        try {
          const st = await api.starter(c.slug);
          await start(
            {
              kind: "claude",
              directory: st.directory,
              model: "default",
              permission_mode: "default",
              how: "new",
            },
            false,
            st.prompt,
          );
        } catch (err) {
          say(err instanceof Error ? err.message : "Could not open the project");
        }
      } else setStartOpen({ directory: c.dir });
    },
    [start, say],
  );

  const sendFromComposer = useCallback(
    (id: number, text: string) => {
      const v = views.current.get(id);
      if (!v) return;
      if (v.asking()) {
        say("Claude Code is asking something on screen; answer it in the terminal first");
        v.focus();
        return;
      }
      if (oneMessageRef.current) {
        // One message: pasted (bracketed when the program asked for it), then Enter once the
        // program has finished taking the paste in.
        v.paste(text);
        void v.settle().then(() => v.send({ t: "in", d: "\r" }));
      } else {
        // Line by line: each line typed and entered on its own.
        text
          .split("\n")
          .forEach((line, i) => setTimeout(() => v.send({ t: "in", d: `${line}\r` }), i * 60));
      }
      setDrafts((d) => ({ ...d, [id]: "" }));
    },
    [say],
  );

  const copyReply = useCallback(async () => {
    const t = tabsRef.current.find((x) => x.id === activeRef.current);
    const v = t ? views.current.get(t.id) : undefined;
    if (!t || !v) return;
    let text: string | null = null;
    if (t.kind === "claude" && t.link !== "ended")
      text = (await api.lastReply(t.id).catch(() => ({ text: null }))).text;
    // A shell: the screen.
    if (!text && t.kind === "shell") text = v.screenText();
    if (!text) return say("No reply to copy yet");
    await navigator.clipboard.writeText(text);
    say(t.kind === "claude" ? "Copied Claude's last reply" : "Copied the screen");
  }, [say]);

  // The keyboard. Capture phase, so the app's shortcuts win over the terminal; Cmd+T and Cmd+W
  // reach a page only in a Chrome app window (Chrome reserves them in a normal tab).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || e.ctrlKey) return;
      const typing = isTyping(e.target);
      const k = e.key.toLowerCase();
      const cur = activeRef.current;
      const v = cur !== null ? views.current.get(cur) : undefined;
      const stop = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      // The Claude panes: Cmd+Shift+C and Cmd+Shift+D open them, Cmd+W leaves one, and the
      // terminal's own keys (copy or interrupt, select all, clear, search) do nothing to a hidden terminal.
      if (nativeShell && e.shiftKey && (k === "c" || k === "d")) {
        stop();
        setHome(false);
        setPane(k === "c" ? "chat" : "design");
        return;
      }
      if (nativeShell?.compose && e.shiftKey && k === "s") {
        stop();
        void sendToClaude();
        return;
      }
      // Option+Cmd+B shows or hides the right panel, as it does the secondary sidebar in VS Code.
      if (e.altKey && e.code === "KeyB") {
        stop();
        togglePanelRef.current();
        return;
      }
      if (e.shiftKey && k === "h") {
        stop();
        setPane(null);
        setSheetKind("home");
        setHome(true);
        return;
      }
      if (e.shiftKey && k === "a") {
        stop();
        setPane(null);
        setSheetKind("questions");
        setHome(true);
        return;
      }
      if (paneRef.current) {
        if (k === "w" && !e.shiftKey) {
          stop();
          setPane(null);
          return;
        }
        if (["c", "a", "k", "f"].includes(k)) return;
      }
      if (k === "t" && !e.shiftKey) {
        stop();
        setStartOpen((o) => (o ? null : {}));
      } else if (k === "w" && !e.shiftKey) {
        stop();
        if (cur !== null) closeTab(cur);
      } else if (/^[1-9]$/.test(e.key) && !e.shiftKey && !e.altKey) {
        stop();
        const ts = orderRef.current;
        const t = e.key === "9" ? ts[ts.length - 1] : ts[Number(e.key) - 1];
        if (t) {
          setPane(null);
          setActive(t.id);
        }
      } else if ((e.code === "BracketLeft" || e.code === "BracketRight") && e.shiftKey) {
        stop();
        const ts = orderRef.current;
        const i = ts.findIndex((t) => t.id === cur);
        const next =
          ts[(i + (e.code === "BracketRight" ? 1 : -1) + ts.length) % Math.max(1, ts.length)];
        if (next) {
          setPane(null);
          setActive(next.id);
        }
      } else if (k === "f" && !e.shiftKey) {
        if (cur === null) return;
        stop();
        setSearchOpen(true);
      } else if (k === "=" || k === "+") {
        stop();
        setFontSize((f) => Math.min(FONT_MAX, f + 1));
      } else if (k === "-") {
        stop();
        setFontSize((f) => Math.max(FONT_MIN, f - 1));
      } else if (k === "0" && !e.shiftKey) {
        stop();
        setFontSize(FONT_DEFAULT);
      } else if (k === "k" && !typing) {
        stop();
        v?.clear();
      } else if (k === "b" && !e.shiftKey) {
        stop();
        toggleSidebar();
      } else if (k === "j" && !e.shiftKey) {
        stop();
        setComposer((c) => !c);
      } else if (k === "c" && !typing && v) {
        stop();
        // Copy the selection; with nothing selected, an interrupt, as the spec asks. Claude Code
        // exits on a second Ctrl+C in a row, so in a Claude tab a second Cmd+C within two seconds
        // is held back (Ctrl+C itself still goes straight through).
        if (v.hasSelection()) void navigator.clipboard.writeText(v.selection());
        else if (v.kind === "claude" && Date.now() - lastInterrupt.current < 2000)
          say("Held back a second interrupt; Ctrl+C exits Claude Code");
        else {
          lastInterrupt.current = Date.now();
          v.interrupt();
        }
      } else if (k === "a" && !typing && v) {
        stop();
        v.selectAll();
      }
    };
    window.addEventListener("keydown", onKey, true);
    const onUnload = (e: BeforeUnloadEvent) => {
      if (tabsRef.current.some((t) => t.link === "live")) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [closeTab]);

  useEffect(() => {
    if (nativeShell) save("zc.panes", panes);
  }, [panes]);

  /** Another Claude pane of that kind, opened on the sheet. */
  const openPane = useCallback(
    (kind: PaneKind) => {
      const id = nextPaneId(panesRef.current, kind);
      if (!id) {
        say("Ten panes of one kind is the limit; close one first");
        return;
      }
      setPanes((p) => (p.some((x) => x.id === id) ? p : [...p, { id, kind }]));
      setHome(false);
      setPane(id);
    },
    [say],
  );

  const closePane = useCallback((id: string) => {
    if (id === "chat" || id === "design") return;
    nativeShell?.close?.(id);
    setPanes((p) => p.filter((x) => x.id !== id));
    setPane((cur) => (cur === id ? null : cur));
  }, []);

  /**
   * Send to Claude: what is selected in the terminal, or Claude Code's last reply, into a
   * new chat in a chat pane. The text goes to the clipboard as well, so a paste always works.
   */
  const sendToClaude = useCallback(async () => {
    if (!nativeShell?.compose) return;
    const t = tabsRef.current.find((x) => x.id === activeRef.current);
    const v = t ? views.current.get(t.id) : undefined;
    if (!t || !v) return say("Open a session first; Send to Claude takes its text");
    let text = v.hasSelection() ? v.selection() : "";
    let what = "the selection";
    if (!text && t.kind === "claude" && t.link !== "ended") {
      text = (await api.lastReply(t.id).catch(() => ({ text: null }))).text ?? "";
      what = "Claude Code's last reply";
    }
    if (!text) {
      text = v.screenText();
      what = "the screen";
    }
    if (!text.trim()) return say("Nothing to send yet");
    const front = panesRef.current.find((x) => x.id === paneRef.current && x.kind === "chat");
    const target = front ??
      panesRef.current.find((x) => x.kind === "chat") ?? { id: "chat", kind: "chat" as const };
    if (!panesRef.current.some((x) => x.id === target.id)) setPanes((p) => [...p, target]);
    nativeShell.compose(target.id, text);
    setHome(false);
    setPane(target.id);
    say(`Sent ${what} to ${paneTitle(target.id)}`);
    return undefined;
  }, [say]);

  const activeTab = tabs.find((t) => t.id === active) ?? null;
  // A native view draws above the page, so the pane steps aside while anything covers the sheet.
  const paneCovered = Boolean(
    startOpen || dialog || shipOpen || (narrowSide && floatSide) || (narrowPanel && floatPanel),
  );
  useEffect(() => nativeShell?.onState((st) => setPaneStates((m) => ({ ...m, [st.id]: st }))), []);
  // A new or switched tab leaves the pane, and leaving it puts the keys back in the terminal.
  useEffect(() => {
    if (holdView.current) {
      holdView.current = false;
      return;
    }
    setPane(null);
    setHome(false);
  }, [active]);
  const showHome = !pane && (home || tabs.length === 0);
  const showQuestions = showHome && sheetKind === "questions";
  const showDocs = showHome && sheetKind === "docs";
  const questionFeed = useQuestions(showQuestions);
  const openDocs = useCallback((dir: string | null) => {
    setPane(null);
    setSheetKind("docs");
    setHome(true);
    if (dir) {
      setDocsDir(dir);
      save("zc.docs.dir", dir);
    }
  }, []);
  const asking = tabs
    .filter((t) => t.kind === "claude" && t.asking && t.link === "live")
    .map((t) => ({ id: t.id, title: displayTitle(t.title, t.folder, t.kind), folder: t.folder.split("/").pop() || t.folder }));
  useEffect(() => {
    if (!pane && activeRef.current !== null) views.current.get(activeRef.current)?.focus();
  }, [pane]);
  const detached = useMemo(
    () => (state?.sessions ?? []).filter((s) => !tabs.some((t) => t.id === s.id)),
    [state, tabs],
  );
  const folders = state?.folders ?? [];
  const folderKey = folders.map((f) => f.path).join("\n");
  useEffect(() => {
    api
      .docsProjects()
      .then((r) => setDocsDirs(r.projects.map((x) => x.path)))
      .catch(() => setDocsDirs([]));
  }, [folderKey]);
  // The folder the sidebar's buttons act on: where the active tab works, or the home folder.
  const workDir = activeTab ? activeTab.directory : (state?.home ?? "");

  // Cmd+1 to Cmd+9 follow the sidebar's order: tabs grouped under their project or folder.
  const visual = useMemo(() => {
    const { groups } = buildGroups({
      sessions: [
        ...(state?.sessions ?? []),
        ...tabs
          .filter((t) => !(state?.sessions ?? []).some((x) => x.id === t.id))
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
            args: t.args,
            claude_session_id: t.claude_session_id,
            last_output_at: t.started_at,
            replayed: 0,
          })),
      ],
      openIds: tabs.map((t) => t.id),
      folders,
      projects,
      lastByDir: {},
    });
    const byId = new Map(tabs.map((t) => [t.id, t]));
    return groups.flatMap((g) => g.items.filter((i) => i.open).map((i) => byId.get(i.id) as Tab));
  }, [state, tabs, projects, folders]);
  const orderRef = useRef<Tab[]>([]);
  orderRef.current = visual;

  // The tab strip. A session joins it when its tab opens, a pane when it first comes to the sheet.
  // A session's key stays while the service still has it: after a reload the tabs come back a moment
  // after the panes, and pruning on the tabs alone would put every session after the panes.
  useEffect(() => {
    if (!state) return;
    setStripOrder((o) => {
      const live = state.sessions.map((x) => x.id);
      let next = pruned(o, [...new Set([...live, ...tabs.map((t) => t.id)])], panes.map((x) => x.id));
      for (const t of tabs) next = opened(next, tabKey(t.id));
      if (pane) next = opened(next, paneKey(pane));
      return next.length === o.length && next.every((k, i) => k === o[i]) ? o : next;
    });
  }, [tabs, panes, pane, state]);
  useEffect(() => save("zc.strip", stripOrder), [stripOrder]);
  const stripPanes = panes.filter((x) => stripOrder.includes(paneKey(x.id)));
  const strip = stripKeys(stripOrder, tabs.map((t) => t.id), stripPanes.map((x) => x.id));
  const stripActive: StripKey = pane
    ? paneKey(pane)
    : showHome || active === null
      ? "home"
      : tabKey(active);
  const pickStrip = (k: StripKey) => {
    const w = parseKey(k);
    if (w.kind === "home") {
      // The first tab goes back to whichever page it names, Home or Questions.
      setPane(null);
      setHome(true);
    } else if (w.kind === "pane") {
      setHome(false);
      setPane(w.id);
    } else {
      setPane(null);
      setHome(false);
      setActive(w.id);
    }
  };
  const closeStrip = (k: StripKey) => {
    const next = afterClose(strip, stripActive, k);
    const w = parseKey(k);
    if (w.kind === "tab") {
      // What the sidebar's × does: the tab closes and the session keeps running, detached.
      stripNext.current = { id: w.id, next };
      closeTab(w.id);
      return;
    }
    if (w.kind === "pane") {
      // Chat and Design stay in the sidebar and only leave the strip; another pane closes.
      if (w.id === "chat" || w.id === "design") {
        setStripOrder((o) => o.filter((x) => x !== k));
        if (pane === w.id) setPane(null);
      } else closePane(w.id);
      if (next !== stripActive) pickStrip(next);
    }
  };
  const onTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    if (tabs.some((t) => t.kind === "claude" && t.link === "live"))
      say(`New Claude Code tabs start in its ${next} palette; /theme changes an open one`);
  };

  return (
    <div
      class="app"
      data-sidebar={showSidebar && !narrowSide ? "open" : "closed"}
      data-panel={showPanel && !narrowPanel ? "open" : "closed"}
      data-float-sidebar={narrowSide && floatSide ? "" : undefined}
      data-float-panel={narrowPanel && floatPanel ? "" : undefined}
    >
      {((narrowSide && floatSide) || (narrowPanel && floatPanel)) && (
        <div
          class="float-scrim"
          onClick={() => {
            setFloatSide(false);
            setFloatPanel(false);
          }}
        />
      )}
      <Sidebar
        state={state}
        projects={projects}
        tabs={tabs}
        active={pane ? null : active}
        renaming={renaming?.at === "side" ? renaming.id : null}
        theme={theme}
        onTheme={onTheme}
        onCollapse={() => (narrowSide ? setFloatSide(false) : setSidebar(false))}
        onActivate={(id) => {
          setPane(null);
          setHome(false);
          setActive(id);
          if (narrowSide) setFloatSide(false);
          // The tab already on the sheet: the keys go back to its terminal, not to the row.
          if (id === activeRef.current) requestAnimationFrame(() => views.current.get(id)?.focus());
        }}
        onClose={(id) => {
          stripNext.current = null;
          closeTab(id);
        }}
        onReattach={reattach}
        onEnd={endSession}
        onRenameStart={(id) => setRenaming({ id, at: "side" })}
        onRename={rename}
        onOpenClosed={(c) => void openClosed(c)}
        onNew={() => setStartOpen((o) => (o ? null : {}))}
        home={{
          active: showHome && !showQuestions && !showDocs,
          onOpen: () => {
            setPane(null);
            setSheetKind("home");
            setHome(true);
            if (narrowSide) setFloatSide(false);
          },
        }}
        questions={{
          active: showQuestions,
          count: questionFeed.list ? questionFeed.list.length + asking.length : asking.length || null,
          onOpen: () => {
            setPane(null);
            setSheetKind("questions");
            setHome(true);
            if (narrowSide) setFloatSide(false);
          },
        }}
        docs={{
          active: showDocs,
          dirs: docsDirs,
          onOpen: (dir) => {
            openDocs(dir);
            if (narrowSide) setFloatSide(false);
          },
        }}
        panes={
          nativeShell
            ? {
                list: panes,
                active: pane,
                onOpen: (id) => {
                  setHome(false);
                  setPane(id);
                  if (narrowSide) setFloatSide(false);
                },
                onNew: openPane,
                onClose: closePane,
              }
            : null
        }
        size={size}
        onDialog={setDialog}
        onNote={say}
        onDetach={(minutes) => {
          void api
            .setDetach(minutes)
            .then(() => refresh())
            .then(() =>
              say(
                minutes
                  ? `Closed tabs end after ${detachLabel(minutes).toLowerCase()}`
                  : "Closed tabs keep running until you end them",
              ),
            )
            .catch((err: unknown) =>
              say(err instanceof Error ? err.message : "Could not change it"),
            );
        }}
        workDir={workDir}
        onShip={() => setShipOpen(true)}
        onFlushOutbox={() => {
          void api
            .flushOutbox()
            .then((r) => {
              void refresh();
              say(r.left ? `${r.sent} sent, ${r.left} still waiting` : "Everything reached the backend");
            })
            .catch(() => say("The backend is still out of reach"));
        }}
        onAddFolder={async (path) => {
          try {
            await api.addFolder(path);
            await refresh();
            void api.projects(true).then(setProjects);
            say(`Added ${path.split("/").pop()}`);
            return true;
          } catch (err) {
            say(
              err instanceof Error
                ? `Could not add it: ${err.message}`
                : "Could not add the folder",
            );
            return false;
          }
        }}
        onArchiveProject={(slug, archived) => {
          void api
            .archiveProject(slug, archived)
            .then((p) => {
              setProjects(p);
              say(archived ? "Archived; it is under Archived" : "Back in the list");
            })
            .catch((e: unknown) => say(`Not archived: ${e instanceof Error ? e.message : String(e)}`));
        }}
        onRemoveFolder={async (path) => {
          const i = (state?.folders ?? []).findIndex((f) => f.path === path);
          if (i < 0) return;
          await api.removeFolder(i).catch(() => undefined);
          await refresh();
          void api.projects(true).then(setProjects);
        }}
      />
      <main class="main">
        {startOpen && (
          <StartPopover
            folders={folders}
            initial={startOpen}
            onStart={(c) => void start(c)}
            onClose={() => setStartOpen(null)}
          />
        )}
        <TabStrip
          keys={strip}
          active={stripActive}
          tabs={tabs}
          panes={stripPanes}
          onPick={pickStrip}
          onClose={closeStrip}
          onMove={(from, to, side) => setStripOrder((o) => moved(o, strip, from, to, side))}
          renaming={renaming?.at === "strip" ? renaming.id : null}
          onRenameStart={(id) => setRenaming({ id, at: "strip" })}
          onRenameDone={(id, v) => void rename(id, v)}
          page={sheetKind}
        />
        <section
          class="sheet"
          data-behind={pane || showHome ? "" : undefined}
          data-drop={dropping ? "" : undefined}
          onDragOver={(e) => {
            if (!e.dataTransfer?.types.includes("Files")) return;
            e.preventDefault();
            setDropping(true);
          }}
          onDragLeave={(e) => {
            if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node))
              setDropping(false);
          }}
          onDrop={(e) => {
            setDropping(false);
            const files = [...(e.dataTransfer?.files ?? [])];
            if (!files.length || !activeTab) return;
            e.preventDefault();
            // The composer takes them: it puts each path in at the caret, an image saved as a file.
            if (!composer) setComposer(true);
            if (dropHandler.current) dropHandler.current(files);
            else say("Open the composer (Cmd+J) to attach a file");
            setFocusKey((k) => k + 1);
          }}
        >
          {dropping && (
            <div class="drop-over" aria-hidden="true">
              <Icon name="file" size={20} />
              Drop to attach the path to your message
            </div>
          )}
          <TitleBar
            tab={activeTab}
            offline={offline}
            home={state?.home ?? null}
            sidebar={showSidebar}
            panel={showPanel}
            onShowSidebar={toggleSidebar}
            onTogglePanel={togglePanel}
            renaming={activeTab !== null && renaming?.id === activeTab.id && renaming.at === "title"}
            onRename={() => activeTab && setRenaming({ id: activeTab.id, at: "title" })}
            onRenameDone={(v) => activeTab && void rename(activeTab.id, v)}
            onCopy={() => void copyReply()}
            onSearch={() => setSearchOpen(true)}
            onEnd={() => activeTab && endSession(activeTab.id, activeTab.title)}
            notify={activeTab ? notify.includes(activeTab.id) : false}
            onNotify={() => activeTab && void toggleNotify(activeTab.id)}
            onReopen={() => activeTab && void reopen(activeTab.id)}
            onSendToClaude={nativeShell?.compose ? () => void sendToClaude() : null}
          />
          <div class="stack" ref={stack}>
            {searchOpen && activeTab && views.current.get(activeTab.id) && (
              <SearchBar
                view={views.current.get(activeTab.id) as TermView}
                onClose={() => {
                  setSearchOpen(false);
                  views.current.get(activeTab.id)?.focus();
                }}
              />
            )}
            {activeTab && activeTab.link === "ended" && (
              <div class="banner">
                <span>
                  Session ended <span class="muted">· {activeTab.detail}</span>
                </span>
                <button class="btn ghost" onClick={() => closeTab(activeTab.id, false)}>
                  Close tab
                </button>
                <button
                  class="btn primary"
                  onClick={() =>
                    void start({
                      kind: activeTab.kind,
                      directory: activeTab.directory,
                      model: "default",
                      permission_mode: "default",
                      how: activeTab.kind === "claude" ? "continue" : "new",
                    })
                  }
                >
                  {activeTab.kind === "claude" ? "Continue here" : "New shell here"}
                </button>
              </div>
            )}
            {activeTab && activeTab.link === "taken" && (
              <div class="banner">
                <span>This session is open in another window.</span>
                <button
                  class="btn primary"
                  onClick={() => views.current.get(activeTab.id)?.connect()}
                >
                  Bring it here
                </button>
              </div>
            )}
            {activeTab && activeTab.link === "reconnecting" && (
              <div class="banner top">
                <span class="spin" />
                <span>Reconnecting to the session</span>
              </div>
            )}
          </div>
          {activeTab && composer && (
            <Composer
              tab={activeTab}
              draft={drafts[activeTab.id] ?? ""}
              focusKey={focusKey}
              oneMessage={oneMessage}
              onOneMessage={setOneMessage}
              onDraft={(text) => setDrafts((d) => ({ ...d, [activeTab.id]: text }))}
              onSend={(text) => sendFromComposer(activeTab.id, text)}
              onNote={say}
              onDropHere={(h) => (dropHandler.current = h)}
            />
          )}
        </section>
        {showQuestions && (
          <QuestionsSheet
            feed={questionFeed}
            asking={asking}
            sidebar={showSidebar}
            onShowSidebar={toggleSidebar}
            panel={showPanel}
            onTogglePanel={togglePanel}
            onOpenSession={(id) => {
              setPane(null);
              setHome(false);
              setActive(id);
            }}
            onTalk={(t) => {
              setComposer(true);
              void start(
                { kind: "claude", directory: t.directory, model: "default", permission_mode: "default", how: "new" },
                false,
                t.prompt,
              );
            }}
            onNote={say}
          />
        )}
        {showDocs && (
          <DocsSheet
            dir={docsDir}
            theme={theme}
            sidebar={showSidebar}
            onShowSidebar={toggleSidebar}
            panel={showPanel}
            onTogglePanel={togglePanel}
            onPickProject={(dir) => openDocs(dir)}
          />
        )}
        {showHome && !showQuestions && !showDocs && state && (
          <HomeSheet
            state={state}
            recent={recent}
            detached={detached}
            sidebar={showSidebar}
            onShowSidebar={toggleSidebar}
            panel={showPanel}
            onTogglePanel={togglePanel}
            onStart={(c) => void start(c)}
            onChoose={(c) => setStartOpen(c)}
            onReattach={reattach}
            projects={projects}
            onStartRec={(r, prompt) => {
              setComposer(true);
              void start(
                {
                  kind: "claude",
                  directory: r.directory,
                  model: "default",
                  permission_mode: "default",
                  how: "new",
                },
                false,
                prompt,
              );
            }}
          />
        )}
        {pane && (
          <PaneSheet
            id={pane}
            kind={panes.find((x) => x.id === pane)?.kind ?? "chat"}
            state={paneStates[pane] ?? null}
            covered={paneCovered}
            sidebar={showSidebar}
            onShowSidebar={toggleSidebar}
            panel={showPanel}
            onTogglePanel={togglePanel}
            onClose={() => closePane(pane)}
          />
        )}
      </main>
      <ContextPanel
        tab={activeTab}
        renderer={activeTab ? (views.current.get(activeTab.id)?.renderer ?? "dom") : "dom"}
        fontSize={fontSize}
        projects={projects}
        onNote={say}
        onReopen={(id) => void reopen(id)}
        onHide={togglePanel}
        onQuestions={() => {
          setPane(null);
          setSheetKind("questions");
          setHome(true);
        }}
      />
      {shipOpen && (
        <ShipDialog
          dir={workDir}
          autoShip={Boolean(state?.auto_ship)}
          onClose={() => setShipOpen(false)}
          onShipped={(id) => {
            void refresh().then((s) => {
              const v = s?.sessions.find((x) => x.id === id);
              if (v) openTab(v);
            });
          }}
          onNote={say}
          onAuto={(on) => {
            void api
              .setAutoShip(on)
              .then(() => refresh())
              .then(() =>
                say(on ? "Zora Code will ship when a session ends" : "Automatic shipping off"),
              )
              .catch(() => say("Could not change it"));
          }}
        />
      )}
      {dialog && <Dialog spec={dialog} onClose={() => setDialog(null)} />}
      {toast && <Toast text={toast} />}
    </div>
  );
}
