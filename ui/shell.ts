// The native shell's bridge: present only when the page runs inside a desktop shell that offers
// Claude panes (claude.ai chat and Claude Design beside the terminals). In a browser tab it is
// undefined, and the panes and their shortcuts are not shown.
export type PaneKind = "chat" | "design";

/** A pane the page has opened: its id is what the shell keeps a browser view under. */
export interface PaneTab {
  id: string;
  kind: PaneKind;
}

export interface PaneState {
  id: string;
  url: string;
  title: string;
  loading: boolean;
  canBack: boolean;
  canForward: boolean;
}

export type PaneAction = "back" | "forward" | "reload" | "home" | "outside";

interface Bridge {
  show: (id: string, rect: { x: number; y: number; width: number; height: number }) => void;
  hide: () => void;
  nav: (id: string, action: PaneAction) => void;
  close?: (id: string) => void;
  compose?: (id: string, text: string) => void;
  onState: (cb: (s: PaneState) => void) => () => void;
}

export const nativeShell: Bridge | undefined = (globalThis as { nativeShell?: Bridge }).nativeShell;

export const PANE_KIND: Record<
  PaneKind,
  { title: string; sub: string; key: string; icon: "sparkle" | "palette" }
> = {
  chat: { title: "Chat", sub: "claude.ai", key: "⇧⌘C", icon: "sparkle" },
  design: { title: "Design", sub: "Claude Design", key: "⇧⌘D", icon: "palette" },
};

export const DEFAULT_PANES: PaneTab[] = [
  { id: "chat", kind: "chat" },
  { id: "design", kind: "design" },
];

/** "Chat", then "Chat 2" for the second of its kind. */
export function paneTitle(id: string): string {
  const m = /^(chat|design)(?:-(\d+))?$/.exec(id);
  if (!m) return id;
  const base = PANE_KIND[m[1] as PaneKind].title;
  return m[2] ? `${base} ${m[2]}` : base;
}

/** A saved pane list made whole: known ids only, no repeats, Chat and Design always present. */
export function normalizePanes(saved: unknown): PaneTab[] {
  const out: PaneTab[] = [];
  const seen = new Set<string>();
  if (Array.isArray(saved)) {
    for (const x of saved) {
      const id = String((x as { id?: unknown })?.id ?? "");
      const m = /^(chat|design)(?:-([2-9]|1\d))?$/.exec(id);
      if (!m || seen.has(id)) continue;
      seen.add(id);
      out.push({ id, kind: m[1] as PaneKind });
    }
  }
  const missing = DEFAULT_PANES.filter((d) => !seen.has(d.id));
  return [...missing, ...out];
}

/** The id for another pane of that kind: chat-2, chat-3, and so on, up to ten. */
export function nextPaneId(panes: PaneTab[], kind: PaneKind): string | null {
  const taken = new Set(panes.map((p) => p.id));
  if (!taken.has(kind)) return kind;
  for (let n = 2; n <= 10; n++) if (!taken.has(`${kind}-${n}`)) return `${kind}-${n}`;
  return null;
}

/** "claude.ai/chat/1f2e…" for the title bar: the host and path, without the scheme or a query. */
export function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname === "/" ? "" : u.pathname;
    const s = `${u.hostname}${path}`;
    return s.length > 60 ? `${s.slice(0, 59)}…` : s;
  } catch {
    return url;
  }
}
