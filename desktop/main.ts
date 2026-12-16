// Zora Code's desktop window (Electron). One window: the first view is the local service's own page
// at 127.0.0.1, unchanged; the others are claude.ai and Claude Design, created when first opened and
// kept loaded, placed by the page over its sheet. If the service is not running, the window starts
// it (node dist/index.js) and stops it again on quit. The window reads nothing but the service's
// token file and sends nothing anywhere of its own; it is a window around the page and two sites.
import {
  app,
  BaseWindow,
  Menu,
  WebContentsView,
  clipboard,
  ipcMain,
  session,
  shell,
  type Rectangle,
  type Session,
} from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  PANE_HOME,
  allowedInPane,
  chromeUserAgent,
  composeUrl,
  forwardedKey,
  pagePermissionAllowed,
  paneId,
  permissionAllowed,
} from "./rules";

// The same two settings the service reads (src/config.ts), so the window finds the service it runs.
const PORT = Number(process.env.ZORA_CODE_PORT ?? 4710);
const DATA_DIR = process.env.ZORA_CODE_DATA ?? join(process.env.HOME ?? homedir(), ".zora-code");
const ORIGIN = `http://127.0.0.1:${PORT}`;
const TOKEN_FILE = join(DATA_DIR, "token");
// The service's entry, from desktop/dist/main.js.
const SERVICE_ENTRY = join(__dirname, "..", "..", "dist", "index.js");
const PARTITION = "persist:claude";

let win: BaseWindow | null = null;
let page: WebContentsView | null = null;
const panes = new Map<string, WebContentsView>();
let shown: string | null = null;
let quitting = false;
let tokenUsed = "";
/** The service, when this window started it; stopped again on quit. */
let service: ChildProcess | null = null;

function readToken(): string {
  try {
    return readFileSync(TOKEN_FILE, "utf8").trim();
  } catch {
    return "";
  }
}

async function serviceUp(): Promise<boolean> {
  try {
    const r = await fetch(`${ORIGIN}/health`, { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch {
    return false;
  }
}

/**
 * Start the service as a child process when nothing answers on the port. It runs under the system's
 * own Node (node-pty is built for Node, not for Electron), with the same environment as the window.
 */
async function ensureService(): Promise<void> {
  if (await serviceUp()) return;
  const node = process.env.ZORA_CODE_NODE ?? "node";
  // stdin stays an open pipe: when this process ends, however it ends, the pipe closes and the
  // service stops itself (ZORA_CODE_PARENT, src/parent.ts).
  service = spawn(node, [SERVICE_ENTRY], {
    env: { ...process.env, ZORA_CODE_PARENT: "stdin" },
    stdio: ["pipe", "inherit", "inherit"],
  });
  service.on("error", (e) => console.error(`zora-code desktop: could not start the service with ${node}: ${e.message}`));
  service.on("exit", (code) => {
    service = null;
    if (!quitting) console.error(`zora-code desktop: the service stopped (exit ${code ?? "signal"})`);
  });
}

function stopService(): void {
  if (service && service.exitCode === null) service.kill("SIGTERM");
  service = null;
}
process.on("exit", stopService);

const WAITING = `data:text/html;charset=utf-8,${encodeURIComponent(
  `<!doctype html><meta charset="utf-8"><title>Zora Code</title><body style="font:15px -apple-system,system-ui,sans-serif;margin:15vh auto;max-width:34rem;padding:0 1rem;color:#1c1f24;background:#f4f5f7">` +
    `<p style="letter-spacing:.08em;text-transform:uppercase;font-size:11px;color:#6b7280">Zora Code</p>` +
    `<h1 style="font-size:20px;font-weight:600">Waiting for the service</h1>` +
    `<p>The local service is not answering on 127.0.0.1:${PORT} yet. This window opens it as soon as it does. If it stays like this, the terminal that ran <code>pnpm app</code> shows why.</p></body>`,
)}`;

/** Load the page with this boot's key, waiting for the service if it is not up yet. */
async function loadPage(): Promise<void> {
  if (!page) return;
  for (let i = 0; ; i++) {
    const token = readToken();
    if (token && (await serviceUp())) {
      tokenUsed = token;
      await page.webContents
        .loadURL(`${ORIGIN}/?token=${encodeURIComponent(token)}`)
        .catch(() => undefined);
      return;
    }
    if (i === 0) await page.webContents.loadURL(WAITING).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 2000));
  }
}

function sendState(id: string): void {
  const v = panes.get(id);
  if (!v || !page) return;
  const wc = v.webContents;
  page.webContents.send("pane:state", {
    id,
    url: wc.getURL(),
    title: wc.getTitle(),
    loading: wc.isLoading(),
    canBack: wc.navigationHistory.canGoBack(),
    canForward: wc.navigationHistory.canGoForward(),
  });
}

let claudeSession: Session | null = null;
function paneSession(): Session {
  if (claudeSession) return claudeSession;
  const s = session.fromPartition(PARTITION);
  s.setUserAgent(chromeUserAgent(s.getUserAgent()));
  s.setPermissionRequestHandler((wc, permission, done) =>
    done(permissionAllowed(permission, wc.getURL())),
  );
  s.setPermissionCheckHandler((_wc, permission, origin) => permissionAllowed(permission, origin));
  claudeSession = s;
  return s;
}

function openOutside(url: string): void {
  if (/^https?:\/\//i.test(url) || /^mailto:/i.test(url)) void shell.openExternal(url);
}

function homeOf(id: string): string {
  return PANE_HOME[paneId(id)?.kind ?? "chat"];
}

function makePane(id: string, url?: string): WebContentsView {
  const v = new WebContentsView({
    webPreferences: {
      session: paneSession(),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  const wc = v.webContents;
  v.setVisible(false);
  // Every new window and every link off Anthropic's sites goes to the default browser.
  wc.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: "deny" };
  });
  wc.on("will-navigate", (e) => {
    if (!allowedInPane(e.url)) {
      e.preventDefault();
      openOutside(e.url);
    }
  });
  wc.on("will-redirect", (e) => {
    if (!allowedInPane(e.url)) {
      e.preventDefault();
      openOutside(e.url);
    }
  });
  // The app's shortcuts work with focus in a pane: the page handles them as its own keys.
  wc.on("before-input-event", (e, input) => {
    const k = {
      type: input.type,
      key: input.key,
      code: input.code,
      meta: input.meta,
      shift: input.shift,
      control: input.control,
      alt: input.alt,
    };
    if (!forwardedKey(k) || !page) return;
    e.preventDefault();
    page.webContents.send("shell:key", {
      key: input.key,
      code: input.code,
      shift: input.shift,
      alt: input.alt,
    });
  });
  for (const ev of [
    "did-navigate",
    "did-navigate-in-page",
    "page-title-updated",
    "did-start-loading",
    "did-stop-loading",
  ] as const) {
    wc.on(ev as "did-stop-loading", () => sendState(id));
  }
  win?.contentView.addChildView(v);
  void wc.loadURL(url ?? homeOf(id));
  panes.set(id, v);
  return v;
}

/** A pane the user closed: its view goes, and with it the page it held. */
function closePane(id: string): void {
  const v = panes.get(id);
  if (!v) return;
  win?.contentView.removeChildView(v);
  v.webContents.close();
  panes.delete(id);
  if (shown === id) {
    shown = null;
    page?.webContents.focus();
  }
}

function clampRect(r: Rectangle): Rectangle {
  return {
    x: Math.round(r.x),
    y: Math.round(r.y),
    width: Math.max(0, Math.round(r.width)),
    height: Math.max(0, Math.round(r.height)),
  };
}

function showPane(id: string, rect: Rectangle): void {
  const v = panes.get(id) ?? makePane(id);
  v.setBounds(clampRect(rect));
  for (const [k, other] of panes) if (k !== id) other.setVisible(false);
  const wasShown = shown === id && v.getVisible();
  v.setVisible(true);
  shown = id;
  if (!wasShown) v.webContents.focus();
  sendState(id);
}

function hidePanes(): void {
  const had = shown !== null;
  for (const v of panes.values()) v.setVisible(false);
  shown = null;
  if (had) page?.webContents.focus();
}

function layout(): void {
  if (!win || !page) return;
  const { width, height } = win.getContentBounds();
  page.setBounds({ x: 0, y: 0, width, height });
}

function createWindow(): void {
  win = new BaseWindow({
    width: 1440,
    height: 900,
    minWidth: 560,
    minHeight: 400,
    title: "Zora Code",
    backgroundColor: "#f4f5f7",
    show: false,
  });
  page = new WebContentsView({
    webPreferences: {
      preload: join(__dirname, "preload.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.contentView.addChildView(page);
  layout();
  win.on("resize", layout);
  const wc = page.webContents;
  wc.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: "deny" };
  });
  // The page view stays on the service's own pages (and the waiting page); anything else, by link or
  // by redirect, opens in the default browser instead.
  const stayOnPage = (e: { url: string; preventDefault: () => void }) => {
    if (!e.url.startsWith(`${ORIGIN}/`) && !e.url.startsWith("data:text/html")) {
      e.preventDefault();
      openOutside(e.url);
    }
  };
  wc.on("will-navigate", stayOnPage);
  wc.on("will-redirect", stayOnPage);
  // The page's own session grants only what the page uses (rules.ts pagePermissionAllowed).
  wc.session.setPermissionRequestHandler((w, permission, done) => done(pagePermissionAllowed(permission, w.getURL(), ORIGIN)));
  wc.session.setPermissionCheckHandler((_w, permission, origin) => pagePermissionAllowed(permission, origin, ORIGIN));
  // Closing the window only hides it and the sessions keep running, so the page's unload warning is
  // not shown.
  wc.on("will-prevent-unload", (e) => e.preventDefault());
  // A refused page means the token file has a newer token (the service restarted): load again.
  wc.on("did-navigate", (_e, url, code) => {
    if (code === 403 && url.startsWith(ORIGIN) && readToken() && readToken() !== tokenUsed)
      void loadPage();
  });
  wc.on("page-title-updated", (_e, title) => win?.setTitle(title || "Zora Code"));
  wc.on("did-finish-load", () => {
    const url = wc.getURL();
    if (url.startsWith(ORIGIN)) console.log(`zora-code desktop: page loaded from ${ORIGIN}`);
    win?.show();
  });
  // Show the window after a few seconds even if the page is slow, so a stuck start is visible.
  setTimeout(() => win && !win.isVisible() && win.show(), 4000);
  win.on("close", (e) => {
    if (quitting) return;
    e.preventDefault();
    win?.hide();
  });
  void loadPage();
}

function buildMenu(): void {
  const devtools = () => {
    const v = shown ? panes.get(shown) : page;
    v?.webContents.toggleDevTools();
  };
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: "appMenu" },
      // No Close item: Cmd+W belongs to the page (it closes a tab, or leaves a pane).
      { role: "editMenu" },
      {
        label: "View",
        submenu: [
          {
            label: "Reload the page",
            accelerator: "CmdOrCtrl+R",
            click: () => page?.webContents.reload(),
          },
          {
            label: "Reload Claude pane",
            click: () => shown && panes.get(shown)?.webContents.reload(),
          },
          { label: "Developer tools", accelerator: "Alt+Command+I", click: devtools },
          { type: "separator" },
          { role: "togglefullscreen" },
        ],
      },
      { role: "windowMenu" },
    ]),
  );
}

ipcMain.on("pane:show", (_e, id: string, rect: Rectangle) => {
  if (paneId(id)) showPane(id, rect);
});
ipcMain.on("pane:close", (_e, id: string) => {
  if (paneId(id)) closePane(id);
});
/**
 * Send to Claude: a new chat in that pane with the text already in its box. The text also
 * goes to the clipboard, so if claude.ai ever stops taking it in the address it is one paste away.
 */
ipcMain.on("pane:compose", (_e, id: string, text: string) => {
  if (!paneId(id) || typeof text !== "string" || !text.trim()) return;
  clipboard.writeText(text);
  const v = panes.get(id);
  if (v) void v.webContents.loadURL(composeUrl(text));
  else makePane(id, composeUrl(text));
});
ipcMain.on("pane:hide", () => hidePanes());
ipcMain.on("pane:nav", (_e, id: string, action: string) => {
  const v = panes.get(id);
  if (!v) return;
  const wc = v.webContents;
  if (action === "back" && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
  else if (action === "forward" && wc.navigationHistory.canGoForward())
    wc.navigationHistory.goForward();
  else if (action === "reload") wc.reload();
  else if (action === "home") void wc.loadURL(homeOf(id));
  else if (action === "outside") openOutside(wc.getURL());
});

// The window's profile (the claude.ai sign-in, the panes' storage) lives in the data folder, so one
// data folder has one running window and two windows never hold the same panes.
app.setName("Zora Code");
app.setPath("userData", join(DATA_DIR, "desktop"));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    win?.show();
    win?.focus();
  });
  app.on("activate", () => win?.show());
  app.on("before-quit", () => {
    quitting = true;
    stopService();
  });
  app.on("window-all-closed", () => app.quit());
  void app.whenReady().then(async () => {
    buildMenu();
    await ensureService();
    createWindow();
  });
}
