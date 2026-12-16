// The desktop window's rules, kept free of Electron so they can be tested: where a pane may browse,
// which keys belong to the app while a pane has focus, and where each pane starts.

export type PaneKind = "chat" | "design";

/**
 * A pane's id: its kind, and a number when there are several of that kind ("chat", "chat-2"). The
 * page names the panes and the window keeps one browser view per id.
 */
export function paneId(id: string): { kind: PaneKind; n: number } | null {
  const m = /^(chat|design)(?:-([2-9]|1\d))?$/.exec(id);
  if (!m) return null;
  return { kind: m[1] as PaneKind, n: m[2] ? Number(m[2]) : 1 };
}

export const PANE_HOME: Record<PaneKind, string> = {
  chat: "https://claude.ai/new",
  design: "https://claude.ai/design",
};

/** claude.ai opens a new chat with the text in its box when it is given as ?q=. */
export function composeUrl(text: string): string {
  return `https://claude.ai/new?q=${encodeURIComponent(text.slice(0, 6000))}`;
}

/** Anthropic's own sites and the Cloudflare check claude.ai shows; everything else leaves the app. */
const ALLOWED = ["claude.ai", "claude.com", "anthropic.com", "challenges.cloudflare.com"];

export function allowedInPane(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.href === "about:blank") return true;
  if (u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase();
  return ALLOWED.some((d) => host === d || host.endsWith(`.${d}`));
}

/** Only claude.ai itself may use the microphone, notifications, and the clipboard. */
export function permissionAllowed(permission: string, origin: string): boolean {
  let host: string;
  try {
    host = new URL(origin).hostname;
  } catch {
    return false;
  }
  if (host !== "claude.ai" && !host.endsWith(".claude.ai")) return false;
  return [
    "media",
    "notifications",
    "clipboard-read",
    "clipboard-sanitized-write",
    "fullscreen",
  ].includes(permission);
}

/**
 * The app page's own permissions: notifications (a turn finished) and writing to the clipboard (copy
 * buttons), and only for the page's own origin. Everything else is refused.
 */
export function pagePermissionAllowed(permission: string, origin: string, pageOrigin: string): boolean {
  let o: string;
  try {
    o = new URL(origin).origin;
  } catch {
    return false;
  }
  return o === pageOrigin && (permission === "notifications" || permission === "clipboard-sanitized-write");
}

export interface KeyInput {
  type: string;
  key: string;
  code: string;
  meta: boolean;
  shift: boolean;
  control: boolean;
  alt: boolean;
}

/** A key pressed in a pane that the app page should handle instead of claude.ai. */
export function forwardedKey(k: KeyInput): boolean {
  if (k.type !== "keyDown" || !k.meta || k.control) return false;
  // Option+Cmd+B, the right panel; Option otherwise stays with claude.ai.
  if (k.alt) return !k.shift && k.code === "KeyB";
  const key = k.key.toLowerCase();
  if (k.shift)
    return (
      k.code === "BracketLeft" ||
      k.code === "BracketRight" ||
      key === "c" ||
      key === "d" ||
      key === "h" ||
      key === "s"
    );
  return key === "t" || key === "w" || key === "b" || /^[1-9]$/.test(k.key);
}

/** Chrome's own user agent: the one Electron reports, less the Electron and app names. */
export function chromeUserAgent(ua: string): string {
  return ua
    .replace(/ Electron\/\S+/, "")
    .replace(/ @?zora[^ ]*\/\S+/i, "")
    .replace(/ Zora Code\/\S+/, "");
}
