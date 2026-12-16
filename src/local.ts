// The HTTP and WebSocket server behind the page. 127.0.0.1 only, the per-boot token on every request
// and socket, the one origin http://127.0.0.1:<port>. Several sessions (Claude Code or a shell),
// each started by the user from the page, never by the service on its own. Everything the page
// shows from the assistant comes through the Backend (backend.ts).
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, isAbsolute, join, normalize, resolve, sep } from "node:path";
import { WebSocketServer } from "ws";
import { localCheck, setCookieHeader } from "./auth.js";
import { whyUnreachable, type Backend } from "./backend.js";
import type { Config } from "./config.js";
import { ContextReader } from "./context.js";
import { FolderError, type Folders } from "./folders.js";
import { listFiles } from "./files.js";
import { docPageHtml, docPagePolicy, docsRoot, DocsError, listDocs, readDoc } from "./docs.js";
import { BodyError, json, log, parseFrame, readBody, readJson, wsSink } from "./http.js";
import { paletteFor } from "./palette.js";
import { SessionError, type Kind, type SessionManager, type SessionView } from "./sessions.js";
import type { Store } from "./store.js";
import { readScreen, saveScreen } from "./archive.js";
import { sessionEnded } from "./autolog.js";
import { Outbox } from "./outbox.js";
import { DETACH_CHOICES, readSettings, valid, writeSettings } from "./settings.js";
import { commitMessage, folderSteps, shipScript } from "./ship.js";
import { actionsFor, readWorkspace } from "./workspace.js";
import { backendProjects, localProjects, starterPrompt } from "./projects.js";
import { lastReply, resumeList } from "./transcripts.js";
import { ActionError, ActionRunner, lastStep } from "./actions.js";
import { diffSummary, gitGlance, pendingFiles, remoteUrl } from "./git.js";
import { shipGuard } from "./ship-guard.js";
import { appendSessionLog, draftHandoff } from "./handoff.js";
import { timeline } from "./timeline.js";
import { transcriptFile } from "./transcripts.js";
import type { Answer } from "./questions.js";
import { projectDomain, type Domain } from "./domain.js";
import {
  HOME_CWD,
  HomeRecommender,
  claudeRunner,
  rightNowLines,
  type HomeFolder,
  type HomeInput,
  type HomeTask,
} from "./home.js";
import { WIDGETS, WidgetReader, type WidgetId } from "./widgets.js";
import { demoRecommendations } from "./mock/data.js";

export interface LocalDeps {
  cfg: Config;
  manager: SessionManager;
  store: Store;
  folders: Folders;
  token: string;
  /** The claude binary this service starts, or null when none was found. */
  claudeBin: () => string | null;
  publicDir: string;
  /** How the session environment was resolved ("login-shell" or "fallback"), for /state. */
  envSource: () => string;
  /** The Claude Code themes that match the app's light and dark. */
  claudeThemes: { light: string; dark: string; installed: boolean };
  /** The assistant behind the page: the HTTP one or the mock. */
  backend: Backend;
  /** True once the service is on its way out, so nothing new starts then. */
  stopping?: () => boolean;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".map": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".json": "application/json",
};

function securityHeaders(res: ServerResponse, port: number): void {
  res.setHeader("x-frame-options", "DENY");
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("referrer-policy", "no-referrer");
  res.setHeader(
    "content-security-policy",
    `default-src 'self'; connect-src 'self' ws://127.0.0.1:${port}; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
  );
}

function refusedPage(res: ServerResponse): void {
  res.writeHead(403, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(
    `<!doctype html><meta charset="utf-8"><title>Zora Code</title><body style="font:15px -apple-system,system-ui,sans-serif;margin:15vh auto;max-width:34rem;padding:0 1rem;color:#1c1f24">` +
      `<p style="letter-spacing:.08em;text-transform:uppercase;font-size:11px;color:#6b7280">Zora Code</p>` +
      `<h1 style="font-size:20px;font-weight:600">Open Zora Code from its address</h1>` +
      `<p>This page needs the key in the address the service printed when it started. Open that address.</p></body>`,
  );
}

function serveStatic(res: ServerResponse, publicDir: string, path: string): boolean {
  const rel = path === "/" ? "/index.html" : path;
  const file = normalize(join(publicDir, rel));
  if (!file.startsWith(publicDir.endsWith(sep) ? publicDir : publicDir + sep)) return false;
  if (!existsSync(file) || !statSync(file).isFile()) return false;
  res.writeHead(200, {
    "content-type": TYPES[extname(file)] ?? "application/octet-stream",
    "cache-control": "no-cache",
  });
  res.end(readFileSync(file));
  return true;
}

/** 20260911-153012-4821: a sortable name for a pasted or dropped file. */
function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${Math.floor(Math.random() * 9000 + 1000)}`;
}

/** A dropped file's own name, reduced to what is safe in a path. */
export function safeName(name: string): string {
  return (
    (name.split(/[\\/]/).pop() ?? "file")
      .replace(/[^\w.@+-]+/g, "-")
      .replace(/^[.-]+/, "")
      .slice(0, 120) || "file"
  );
}

/**
 * A file dragged in from Finder (macOS): the browser tells the page its name, size, and modification
 * time but not its path, so Spotlight finds files by that name and the one whose size and time match
 * is it. Null when none matches (the page then saves a copy instead).
 */
function locate(name: string, size: number, lastModified: number): Promise<string | null> {
  if (!name || name.includes("/") || !Number.isFinite(size)) return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile(
      "/usr/bin/mdfind",
      ["-name", name],
      { timeout: 4000, maxBuffer: 4 * 1024 * 1024 },
      (_err, stdout) => {
        for (const p of (stdout ?? "").split("\n").filter(Boolean)) {
          try {
            const st = statSync(p);
            if (
              st.isFile() &&
              st.size === size &&
              (!Number.isFinite(lastModified) || Math.abs(st.mtimeMs - lastModified) < 2000) &&
              p.split("/").pop() === name
            )
              return resolve(p);
          } catch {
            /* gone since Spotlight indexed it */
          }
        }
        resolve(null);
      },
    );
  });
}

function num(v: unknown, dflt: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : dflt;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

export function createLocalServer(d: LocalDeps): Server {
  const { cfg, manager, store, folders, backend } = d;
  const publicDir = resolve(d.publicDir);
  const reader = new ContextReader(backend);
  const actions = new ActionRunner(manager, join(cfg.dataDir, "actions.json"));
  // Every Ship's end goes into the log (exit code, the step it ended in, the last lines), and a
  // failed one keeps its whole output under ship-logs/ to read the cause later.
  actions.onEnd = (run, scrollback) => {
    if (run.action !== "ship") return;
    const step = lastStep(scrollback);
    let saved: string | null = null;
    if (run.exit !== 0) {
      const dir = join(cfg.dataDir, "ship-logs");
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      saved = join(dir, `${run.started_at.replace(/[:.]/g, "-")}-session-${run.session_id}.log`);
      writeFileSync(saved, scrollback, { mode: 0o600 });
    }
    log({ session: run.session_id, dir: run.dir, auto: run.label.includes("automatic"), exit: run.exit, step, tail: run.tail.slice(-8), output: saved }, run.exit === 0 ? "ship done" : "ship failed");
  };
  const widgets = new WidgetReader(backend);
  /** The folder a request names, or the first listed folder, or the home folder. */
  const defaultDir = () => folders.list()[0]?.path ?? cfg.home;

  /** What a folder can do: its scripts, its git remote, and its own config file. */
  async function workspaceOf(dir: string) {
    const w = readWorkspace(dir, () => null);
    return { ...w, remote: w.git ? await remoteUrl(dir) : null };
  }
  const settingsFile = join(cfg.dataDir, "settings.json");
  const settings = readSettings(settingsFile, {
    detach_minutes: cfg.detachMs / 60_000,
    auto_ship: false,
  });
  manager.setDetachMs(settings.detach_minutes * 60_000);
  const outbox = new Outbox(join(cfg.dataDir, "outbox.json"), backend, log);
  outbox.start();
  // Turns already covered by a handoff the user wrote by hand, so the automatic one does not repeat it.
  const covered = new Map<number, number>();
  // What the last session did, for Ship's commit message.
  let lastWork: { subject: string; body: string; session: string | null; dir: string } | null =
    null;
  const autoDeps = { home: cfg.home, projectsDir: cfg.projectsDir, outbox, covered, log };
  // Every session that ends, whichever way, leaves its screen on disk and its handoff behind.
  manager.on("ended", (view: SessionView, reason: string, screen: string) => {
    try {
      saveScreen(cfg.dataDir, view.id, screen);
      const wrote = sessionEnded(view, reason, autoDeps);
      if (wrote.line) {
        const prefix = `${view.folder}: `;
        lastWork = {
          subject: view.title.startsWith(prefix) ? view.title.slice(prefix.length) : view.title,
          body: wrote.line,
          session: `session ${view.id}`,
          dir: view.directory,
        };
        // Ship, when the user has turned it on and the folder has somewhere for the work to go.
        if (settings.auto_ship && !d.stopping?.()) {
          void workspaceOf(view.directory).then((w) => {
            if (w.git && (w.remote || w.config?.deploy))
              void ship({ dir: view.directory, cols: 120, rows: 34, auto: true }).catch((err: unknown) =>
                log({ dir: view.directory, err: String(err) }, "automatic ship did not start"),
              );
          });
        }
      }
    } catch (err) {
      log({ session: view.id, err: String(err) }, "the session's handoff was not written");
    }
  });

  // The projects: the project folders, merged with the backend's rows when it answers. Cached for
  // 20 s, since each read goes to the backend.
  let projectsCache: { at: number; body: Awaited<ReturnType<typeof buildProjects>> } | null = null;
  // Each project's domain, kept from the last time the backend answered, so a project does not
  // change colour while the backend is out of reach.
  const domains = new Map<string, Domain>();
  async function readDomains(): Promise<void> {
    const open = await backend.tasks({ view: "all", open: true, limit: 500 });
    const tags = new Map<string, string[][]>();
    for (const t of open) if (t.project_id) tags.set(t.project_id, [...(tags.get(t.project_id) ?? []), t.tags ?? []]);
    for (const [slug, list] of tags) domains.set(slug, projectDomain(list));
  }
  async function buildProjects() {
    const [listed] = await Promise.all([backend.projects().catch(() => null), readDomains().catch(() => undefined)]);
    const projects = (await backendProjects(cfg.projectsDir, listed)).map((p) => ({ ...p, domain: domains.get(p.slug) ?? projectDomain([]) }));
    return {
      projects,
      backend_ok: listed !== null,
      local: localProjects(folders.list()),
      at: new Date().toISOString(),
    };
  }
  async function projectsPayload(fresh: boolean) {
    if (!fresh && projectsCache && Date.now() - projectsCache.at < 20_000)
      return projectsCache.body;
    const body = await buildProjects();
    projectsCache = { at: Date.now(), body };
    return body;
  }

  // The home page's recommended sessions: Claude on this machine picks them from what the backend
  // knows. With the mock backend a pre-written set for the demo projects stands in for Claude's
  // answer, so Home looks like normal use and Claude is never called.
  const recommender = new HomeRecommender(
    join(cfg.dataDir, "home.json"),
    backend.mock
      ? async () => demoRecommendations()
      : (prompt) => claudeRunner(d.claudeBin() ?? cfg.claudeBin, HOME_CWD(cfg.dataDir))(prompt),
    log,
  );
  async function homeInput(passed: string[] = []): Promise<HomeInput> {
    const now = new Date();
    const [week, overdue, snap, projects] = await Promise.all([
      backend.tasks({ view: "week", limit: 40 }).catch(() => null),
      backend.tasks({ view: "overdue", limit: 20 }).catch(() => null),
      backend.today().catch(() => null),
      projectsPayload(false),
    ]);
    const tasks = new Map<number, HomeTask>();
    for (const t of [...(overdue ?? []), ...(week ?? [])])
      tasks.set(t.id, { id: t.id, title: t.title, due_at: t.due_at, priority: t.priority, project_id: t.project_id });
    const folders: HomeFolder[] = [];
    for (const z of projects.projects.filter((x) => !x.archived))
      folders.push({
        id: `project:${z.slug}`,
        label: z.title,
        dir: z.dir,
        about: `A project folder (${z.status ?? "no status"}, ${z.open_tasks} open tasks${z.milestones.length ? `; next milestones: ${z.milestones.slice(0, 3).join("; ")}` : ""})`,
      });
    projects.local
      .filter((l) => !folders.some((f) => f.dir === l.path))
      .forEach((l, i) =>
        folders.push({
          id: `folder:${i + 1}`,
          label: l.label,
          dir: l.path,
          about: `A folder on this machine${l.branch ? `, a git repository on ${l.branch}` : ""}`,
        }),
      );
    const recent = store
      .list(12)
      .filter((r) => r.ended_at && r.kind !== "shell")
      .slice(0, 6)
      .map((r) => `"${r.title ?? "untitled"}" in ${r.directory.split("/").pop()}, ended ${r.ended_at?.slice(0, 16)}`);
    return { now, tasks: [...tasks.values()], right_now: snap ? rightNowLines(snap) : null, folders, recent, passed };
  }

  /** Ship's plan for a folder: the checks, the commit, the push, and its own deploy. */
  async function shipPlan(dir: string) {
    const w = await workspaceOf(dir);
    const g = await gitGlance(dir, 0);
    const pending = await pendingFiles(dir);
    const files = pending.uncommitted;
    const guard = await shipGuard(dir);
    const steps = folderSteps(w, { nothingToCommit: files.length === 0, upstream: Boolean(g?.upstream) });
    const message = commitMessage(
      lastWork && lastWork.dir === dir
        ? lastWork
        : {
            subject: files.length ? `Changes in ${[...new Set(files.map((f) => f.split("/")[0]))].slice(0, 3).join(", ")}` : "Nothing new here",
            body: files.length ? `Files: ${files.slice(0, 20).join(", ")}${files.length > 20 ? `, and ${files.length - 20} more` : ""}.` : "Nothing new to commit.",
            session: null,
          },
    );
    return {
      dir,
      git: g,
      steps,
      message,
      ahead: g?.ahead ?? 0,
      unpushed: pending.unpushed.length,
      nothing_to_commit: files.length === 0,
      guard,
      workspace: { manager: w.manager, scripts: Object.keys(w.scripts), remote: w.remote, config: Boolean(w.config) },
    };
  }

  async function ship(o: {
    dir: string;
    cols: number;
    rows: number;
    auto?: boolean;
    message?: string | undefined;
    allowLarge?: boolean;
  }) {
    const { steps, message, guard } = await shipPlan(o.dir);
    // The size guard: new files that look like an accident wait for the user, and an automatic Ship
    // never commits them.
    if (guard.held && !(o.allowLarge && !o.auto)) {
      log({ dir: o.dir, auto: Boolean(o.auto), reasons: guard.reasons }, "ship held by the size guard");
      throw new ActionError("large", `Ship is holding: ${guard.reasons.join("; ")}`, { guard });
    }
    const text = o.message?.trim() ? `${o.message.trim()}\n` : message;
    const messageFile = join(cfg.dataDir, "commit-message.txt");
    writeFileSync(messageFile, text, { mode: 0o600 });
    const def = { id: "ship", label: o.auto ? "Ship (automatic)" : "Ship", command: shipScript(steps, messageFile), confirm: null };
    const r = actions.runCustom(def, o.dir, { cols: o.cols, rows: o.rows });
    log({ session: r.session.id, dir: o.dir, deploy: steps.deploy?.name ?? null, auto: Boolean(o.auto) }, "ship started");
    return { ...r, steps };
  }

  const statePayload = () => ({
    token_ok: true,
    label: cfg.label,
    home: cfg.home,
    folders: folders.list(),
    sessions: manager.list(),
    last_by_directory: store.lastByDirectory(),
    cap: { soft: cfg.softCap, hard: cfg.hardCap },
    detach_minutes: manager.detachMs / 60_000,
    detach_choices: DETACH_CHOICES,
    auto_ship: settings.auto_ship,
    outbox: outbox.pending(),
    claude: d.claudeBin(),
    env: d.envSource(),
    claude_themes: d.claudeThemes,
    backend: backend.mock ? "mock" : "http",
    pid: process.pid,
  });

  const routes = async (
    req: IncomingMessage,
    res: ServerResponse,
    path: string,
    url: URL,
  ): Promise<void> => {
    const method = req.method ?? "GET";
    if (path === "/token-check") return json(res, 200, { ok: true });
    if (path === "/state" && method === "GET") return json(res, 200, statePayload());
    if (path === "/settings" && method === "POST") {
      const b = await readJson(req);
      if (b["detach_minutes"] !== undefined) {
        const minutes = valid(b["detach_minutes"]);
        if (minutes === null)
          return json(res, 400, { error: "a number of minutes up to a week, or 0 for no limit" });
        settings.detach_minutes = minutes;
        manager.setDetachMs(minutes * 60_000);
      }
      if (b["auto_ship"] !== undefined) settings.auto_ship = b["auto_ship"] === true;
      writeSettings(settingsFile, settings);
      log(
        { detach_minutes: settings.detach_minutes, auto_ship: settings.auto_ship },
        "setting changed",
      );
      return json(res, 200, {
        detach_minutes: settings.detach_minutes,
        auto_ship: settings.auto_ship,
      });
    }
    // The right panel's layout, shared by every window onto this service.
    if (path === "/layout" && method === "GET")
      return json(res, 200, { panel: settings.panel ?? null, order: settings.panel_order ?? 1 });
    if (path === "/layout" && method === "POST") {
      const b = await readJson(req);
      if (!Array.isArray(b["panel"]) || b["panel"].length > 64)
        return json(res, 400, { error: "panel must be a list of widgets" });
      settings.panel = (b["panel"] as unknown[]).map((x) => {
        const w = x as Record<string, unknown>;
        return {
          id: String(w["id"] ?? "").slice(0, 40),
          folded: w["folded"] === true,
          hidden: w["hidden"] === true,
        };
      });
      const order = Number(b["order"]);
      if (Number.isInteger(order) && order > 0 && order < 1000) settings.panel_order = order;
      writeSettings(settingsFile, settings);
      return json(res, 200, { panel: settings.panel });
    }
    // A widget's data from the backend: fixed reads only, the last good answer kept.
    if (path === "/backend/widget" && method === "GET") {
      const w = url.searchParams.get("w") ?? "";
      if (!WIDGETS.includes(w as WidgetId)) return json(res, 400, { error: "no such widget" });
      return json(res, 200, await widgets.read(w as WidgetId));
    }
    // The home page's recommended sessions.
    if (path === "/home" && method === "GET") {
      const passed = url.searchParams
        .getAll("not")
        .slice(0, 20)
        .map((x) => x.slice(0, 120));
      const input = await homeInput(passed);
      return json(res, 200, {
        ...recommender.current(input, url.searchParams.get("refresh") === "1"),
        backend_ok: input.right_now !== null,
        assistant_url: reader.assistantUrl,
      });
    }
    if (path === "/ship/plan" && method === "GET") {
      const dir = url.searchParams.get("directory") ?? defaultDir();
      if (!folders.allows(dir)) return json(res, 403, { error: "that folder is not in the list" });
      return json(res, 200, await shipPlan(dir));
    }
    if (path === "/ship" && method === "POST") {
      const b = await readJson(req);
      if (b["confirmed"] !== true)
        return json(res, 400, { error: "Ship needs a confirmation", code: "confirm" });
      try {
        const dir = str(b["directory"]) ?? defaultDir();
        if (!folders.allows(dir))
          return json(res, 403, { error: "that folder is not in the list" });
        const r = await ship({
          dir,
          cols: num(b["cols"], 120),
          rows: num(b["rows"], 34),
          message: typeof b["message"] === "string" ? b["message"] : undefined,
          allowLarge: b["allow_large"] === true,
        });
        return json(res, 201, r);
      } catch (err) {
        if (err instanceof ActionError)
          return json(res, 409, { error: err.message, code: err.code, ...err.extra });
        throw err;
      }
    }
    if (path === "/outbox/flush" && method === "POST")
      return json(res, 200, { ...(await outbox.flush()), ...outbox.pending() });
    if (path === "/history" && method === "GET")
      return json(res, 200, {
        sessions: store.list(Math.min(200, num(url.searchParams.get("limit"), 20))),
      });

    if (path === "/sessions" && method === "GET")
      return json(res, 200, { sessions: manager.list() });
    if (path === "/sessions" && method === "POST") {
      const b = await readJson(req);
      const kind =
        b["kind"] === "shell"
          ? "shell"
          : b["kind"] === "claude" || b["kind"] === undefined
            ? "claude"
            : null;
      if (!kind) return json(res, 400, { error: "kind is claude or shell" });
      const directory = str(b["directory"]) ?? defaultDir();
      if (!isAbsolute(directory) || !folders.allows(directory))
        return json(res, 403, { error: "that folder is not in the list", code: "not_allowed" });
      if (kind === "claude" && !d.claudeBin())
        return json(res, 503, {
          error: "claude was not found on this machine",
          code: "claude_missing",
        });
      const resumeId = str(b["resume_id"]);
      const cont = b["continue"] === true;
      // The id --continue will pick up is the newest transcript in the folder before it starts.
      const known =
        kind === "claude" && (cont || resumeId) ? resumeList(cfg.home, directory, 30) : [];
      const hint = resumeId
        ? (known.find((e) => e.id === resumeId)?.first_prompt ?? null)
        : cont
          ? (known[0]?.first_prompt ?? null)
          : null;
      const view = manager.start(
        {
          kind: kind as Kind,
          directory,
          title: str(b["title"]),
          model: str(b["model"]),
          permission_mode: str(b["permission_mode"]),
          continue: cont,
          resume_id: resumeId,
          theme: str(b["theme"]),
          cols: num(b["cols"], 120),
          rows: num(b["rows"], 32),
          promptHint: hint && !hint.startsWith("/") ? hint : null,
        },
        { overCap: b["over_cap"] === true },
      );
      if (cont && known[0]) manager.setClaudeSessionId(view.id, known[0].id);
      return json(res, 201, { session: manager.view(view.id) ?? view });
    }

    // An ended session comes back, with its conversation (Claude Code) or its screen (a shell).
    const ro = /^\/sessions\/(\d+)\/reopen$/.exec(path);
    if (ro && method === "POST") {
      const id = Number(ro[1]);
      if (manager.has(id))
        return json(res, 409, {
          error: "that session is still running",
          code: "running",
          session_id: id,
        });
      const row = store.get(id);
      if (!row) return json(res, 404, { error: "no such session" });
      const b = await readJson(req);
      const kind = (row.kind === "shell" ? "shell" : "claude") as Kind;
      const dir = row.directory;
      const screen = readScreen(cfg.dataDir, id);
      const size = { cols: num(b["cols"], 120), rows: num(b["rows"], 32) };
      const back = screen
        ? `${screen}\r\n\x1b[2m[Zora Code] The screen above is from the session that ended ${row.ended_at ? new Date(row.ended_at).toLocaleString() : "earlier"}. What follows is new.\x1b[0m\r\n`
        : undefined;
      if (!folders.allows(dir))
        return json(res, 403, { error: "that folder is not in the list", code: "not_allowed" });
      if (kind === "claude") {
        if (!d.claudeBin())
          return json(res, 503, {
            error: "claude was not found on this machine",
            code: "claude_missing",
          });
        // Claude Code redraws the conversation itself, so only a shell gets its old screen back.
        const resumeId =
          row.claude_session_id && transcriptFile(cfg.home, dir, row.claude_session_id)
            ? row.claude_session_id
            : undefined;
        const view = manager.start(
          {
            kind,
            directory: dir,
            resume_id: resumeId,
            title: row.title ?? undefined,
            promptHint: null,
            ...size,
          },
          { overCap: b["over_cap"] === true },
        );
        if (resumeId) manager.setClaudeSessionId(view.id, resumeId);
        return json(res, 201, {
          session: manager.view(view.id) ?? view,
          resumed: resumeId ? "conversation" : "new",
        });
      }
      const view = manager.start(
        { kind, directory: dir, title: row.title ?? undefined, replay: back, ...size },
        { overCap: b["over_cap"] === true },
      );
      return json(res, 201, { session: view, resumed: back ? "screen" : "new" });
    }

    const m = /^\/sessions\/(\d+)\/(resume-list|rename|end|last-reply|timeline|handoff)$/.exec(
      path,
    );
    if (m) {
      const id = Number(m[1]);
      const view = manager.view(id);
      // An ended session is renamed in its saved row, so the name holds when it is reopened.
      if (!view && m[2] === "rename" && method === "POST" && store.get(id)) {
        const b = await readJson(req);
        const t = String(b["title"] ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
        if (!t) return json(res, 400, { error: "the title is empty" });
        store.update(id, { title: t });
        return json(res, 200, { session: null, title: t });
      }
      if (!view) return json(res, 404, { error: "no such session" });
      if (m[2] === "resume-list" && method === "GET")
        return json(res, 200, {
          directory: view.directory,
          sessions: resumeList(cfg.home, view.directory),
        });
      if (m[2] === "last-reply" && method === "GET") {
        const text = view.claude_session_id
          ? lastReply(cfg.home, view.directory, view.claude_session_id)
          : null;
        return json(res, 200, { text });
      }
      if (m[2] === "timeline" && method === "GET") {
        const file = view.claude_session_id
          ? transcriptFile(cfg.home, view.directory, view.claude_session_id)
          : null;
        if (!file) return json(res, 200, { turns: [], bytes: 0, file: false });
        return json(res, 200, { ...timeline(file, view.directory), file: true });
      }
      if (m[2] === "handoff" && method === "GET") {
        const file = view.claude_session_id
          ? transcriptFile(cfg.home, view.directory, view.claude_session_id)
          : null;
        const turns = file ? timeline(file, view.directory, 1000).turns : [];
        const reply = view.claude_session_id
          ? lastReply(cfg.home, view.directory, view.claude_session_id)
          : null;
        const folder = view.directory.replace(cfg.home, "~");
        // The tab title leads with the folder ("my-app: Fix the header"); the paragraph names the folder itself.
        const prefix = `${view.directory.split("/").pop() ?? ""}: `;
        const title = view.title.startsWith(prefix) ? view.title.slice(prefix.length) : view.title;
        const draft = draftHandoff({
          title,
          folder,
          turns,
          diff: await diffSummary(view.directory),
          reply,
        });
        return json(res, 200, { draft, file: "HANDOFF.md" });
      }
      if (m[2] === "rename" && method === "POST") {
        const b = await readJson(req);
        const session = manager.rename(id, String(b["title"] ?? ""));
        return json(res, 200, { session, title: session.title });
      }
      if (m[2] === "end" && method === "POST") {
        manager.end(id, "ended by the user");
        return json(res, 200, { ended: id });
      }
    }
    if (path === "/resume-list" && method === "GET") {
      const dir = url.searchParams.get("directory") ?? defaultDir();
      if (!folders.allows(dir)) return json(res, 403, { error: "that folder is not in the list" });
      return json(res, 200, { directory: dir, sessions: resumeList(cfg.home, dir) });
    }

    if (path === "/projects" && method === "GET")
      return json(res, 200, await projectsPayload(url.searchParams.get("fresh") === "1"));
    const sp = /^\/projects\/([a-z0-9][a-z0-9-]{0,80})\/starter$/.exec(path);
    if (sp && method === "GET") {
      const p = (await projectsPayload(false)).projects.find((z) => z.slug === sp[1]);
      if (!p) return json(res, 404, { error: "no such project in the projects folder" });
      return json(res, 200, { directory: p.dir, prompt: starterPrompt(p) });
    }

    // The tasks and question counts for the panel, from the backend.
    if (path === "/backend/context" && method === "GET") {
      const project = url.searchParams.get("project");
      return json(
        res,
        200,
        await reader.context(project && /^[a-z0-9][a-z0-9-]{0,80}$/.test(project) ? project : null),
      );
    }
    // The Questions page: every open question the backend holds, answered with a tap (src/questions.ts).
    if (path === "/backend/questions" && method === "GET") {
      try {
        const recs = recommender.latest().map((r) => ({ title: r.title, directory: r.directory, prompt: r.prompt, task_ids: r.task_ids }));
        return json(res, 200, { questions: await reader.questions(recs), assistant_url: reader.assistantUrl });
      } catch (err) {
        return json(res, 502, { error: whyUnreachable(err) });
      }
    }
    // The page listens here and reads its questions again after each of the backend's events.
    if (path === "/backend/events" && method === "GET") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
      res.write(": hello\n\n");
      const off = backend.onEvent((type) => res.write(`event: backend\ndata: ${JSON.stringify({ type })}\n\n`));
      const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
      req.on("close", () => {
        off();
        clearInterval(ping);
      });
      return;
    }
    // Archive a project from the sidebar, or bring it back, in the backend so every view of it agrees.
    if (path === "/backend/projects/archive" && method === "POST") {
      const b = await readJson(req);
      const slug = String(b["slug"] ?? "");
      if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(slug)) return json(res, 400, { error: "a project slug is required" });
      try {
        await backend.archiveProject(slug, b["archived"] !== false);
        return json(res, 200, await projectsPayload(true));
      } catch (err) {
        return json(res, 502, { error: err instanceof Error ? err.message : String(err) });
      }
    }
    if (path === "/backend/questions/answer" && method === "POST") {
      const b = await readJson(req);
      const id = Number(b["id"]);
      if (!Number.isInteger(id) || id < 1) return json(res, 400, { error: "a question id is required" });
      try {
        await backend.answer({
          id,
          route: String(b["route"] ?? "") as Answer["route"],
          ids: Array.isArray(b["ids"]) ? (b["ids"] as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n > 0) : [id],
          ...(typeof b["choice"] === "string" ? { choice: b["choice"] } : {}),
          ...(Array.isArray(b["picks"]) ? { picks: (b["picks"] as unknown[]).map(String) } : {}),
          ...(typeof b["note"] === "string" ? { note: b["note"] } : {}),
          ...(typeof b["amount"] === "number" ? { amount: b["amount"] } : {}),
          ...(typeof b["project"] === "string" && /^[a-z0-9][a-z0-9-]{0,80}$/.test(b["project"]) ? { project: b["project"] } : {}),
          ...(typeof b["title"] === "string" ? { title: b["title"].slice(0, 300) } : {}),
        });
        return json(res, 200, { ok: true });
      } catch (err) {
        return json(res, 502, { error: err instanceof Error ? err.message : String(err) });
      }
    }
    if (path === "/backend/complete" && method === "POST") {
      const id = Number((await readJson(req))["id"]);
      if (!Number.isInteger(id) || id < 1)
        return json(res, 400, { error: "a task id is required" });
      try {
        return json(res, 200, await backend.completeTask(id));
      } catch (err) {
        return json(res, 502, { error: err instanceof Error ? err.message : String(err) });
      }
    }
    if (path === "/backend/ask" && method === "POST") {
      const text = String((await readJson(req))["text"] ?? "").trim();
      if (!text) return json(res, 400, { error: "type a message first" });
      try {
        return json(res, 200, { text: await backend.ask(text.slice(0, 4000)) });
      } catch (err) {
        return json(res, 502, {
          error:
            err instanceof Error && err.name === "TimeoutError"
              ? "the assistant did not answer within 90 s"
              : err instanceof Error
                ? err.message
                : String(err),
        });
      }
    }

    // Quick actions, the git glance, the handoff.
    if (path === "/actions" && method === "GET") {
      const dir = url.searchParams.get("directory") ?? defaultDir();
      if (!folders.allows(dir)) return json(res, 403, { error: "that folder is not in the list" });
      return json(res, 200, {
        directory: dir,
        actions: actionsFor(await workspaceOf(dir)),
        runs: actions.list(dir),
      });
    }
    const qa = /^\/actions\/([a-z][a-z0-9-]*)$/.exec(path);
    if (qa && method === "POST") {
      const b = await readJson(req);
      const dir = str(b["directory"]) ?? defaultDir();
      if (!folders.allows(dir)) return json(res, 403, { error: "that folder is not in the list" });
      const def = actionsFor(await workspaceOf(dir)).find((a) => a.id === qa[1]);
      if (!def) return json(res, 404, { error: "that folder has no such action", code: "unknown" });
      if (def.confirm && b["confirmed"] !== true)
        return json(res, 409, {
          error: `${def.label} needs a confirmation`,
          code: "confirm",
          confirm: def.confirm,
        });
      try {
        return json(
          res,
          201,
          actions.runCustom(def, dir, { cols: num(b["cols"], 120), rows: num(b["rows"], 32) }),
        );
      } catch (err) {
        if (err instanceof ActionError)
          return json(res, 409, { error: err.message, code: err.code, ...err.extra });
        throw err;
      }
    }
    if (path === "/git" && method === "GET") {
      const dir = url.searchParams.get("directory") ?? defaultDir();
      if (!folders.allows(dir)) return json(res, 403, { error: "that folder is not in the list" });
      return json(res, 200, { git: await gitGlance(dir) });
    }
    if (path === "/handoff" && method === "POST") {
      const b = await readJson(req);
      const text = String(b["text"] ?? "").trim();
      if (!text) return json(res, 400, { error: "the paragraph is empty" });
      const sid = Number(b["session_id"]);
      const sv = Number.isInteger(sid) ? manager.view(sid) : null;
      if (!sv) return json(res, 404, { error: "no such session" });
      // The line goes into HANDOFF.md in the session's folder (created when missing).
      const { line } = appendSessionLog(join(sv.directory, "HANDOFF.md"), text);
      // What this handoff covers, so the automatic one at the end does not say it again.
      if (sv.claude_session_id) {
        const f = transcriptFile(cfg.home, sv.directory, sv.claude_session_id);
        if (f)
          covered.set(
            sid,
            timeline(f, sv.directory, 1000).turns.filter(
              (t) => t.kind !== "start" && (!t.at || t.at >= sv.started_at),
            ).length,
          );
      }
      let note: { ok: boolean; skipped?: boolean; id?: number; error?: string } = {
        ok: false,
        skipped: true,
      };
      if (b["to_backend"] !== false) {
        try {
          const m = /^- (\S+ \S+): ([\s\S]*)$/.exec(line);
          note = {
            ok: true,
            ...(await backend.addNote(`Session handoff, ${m?.[1] ?? ""}`.trim(), m?.[2] ?? line)),
          };
        } catch (err) {
          note = { ok: false, error: whyUnreachable(err) };
        }
      }
      return json(res, 200, { line, file: "HANDOFF.md", note });
    }

    // The composer: the slash palette, the "@" picker, pasted images, dropped files.
    if ((path === "/palette" || path === "/files") && method === "GET") {
      const dir = url.searchParams.get("directory") ?? defaultDir();
      if (!folders.allows(dir)) return json(res, 403, { error: "that folder is not in the list" });
      if (path === "/palette")
        return json(res, 200, { items: paletteFor(dir, cfg.home) });
      return json(res, 200, await listFiles(dir));
    }
    if (path === "/pastes" && method === "POST") {
      const type = String(req.headers["content-type"] ?? "");
      const ext = (
        {
          "image/png": "png",
          "image/jpeg": "jpg",
          "image/gif": "gif",
          "image/webp": "webp",
        } as Record<string, string>
      )[type];
      if (!ext)
        return json(res, 415, { error: "only PNG, JPEG, GIF, and WebP images can be pasted" });
      const body = await readBody(req, 20 * 1024 * 1024);
      const dir = join(cfg.dataDir, "pastes");
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `${stamp()}.${ext}`);
      writeFileSync(file, body, { mode: 0o600 });
      return json(res, 201, { path: file, bytes: body.length });
    }
    if (path === "/locate" && method === "POST") {
      const b = await readJson(req);
      return json(res, 200, {
        path: await locate(String(b["name"] ?? ""), Number(b["size"]), Number(b["lastModified"])),
      });
    }
    if (path === "/drops" && method === "POST") {
      const name = safeName(decodeURIComponent(String(req.headers["x-file-name"] ?? "file")));
      const body = await readBody(req, 50 * 1024 * 1024);
      const dir = join(cfg.dataDir, "drops");
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `${stamp()}-${name}`);
      writeFileSync(file, body, { mode: 0o600 });
      return json(res, 201, { path: file, bytes: body.length });
    }

    // Docs: a listed folder's docs/ folder, read only (src/docs.ts).
    if (path.startsWith("/docs/") && method === "GET") {
      if (path === "/docs/projects")
        return json(res, 200, {
          projects: folders
            .list()
            .filter((f) => docsRoot(f.path))
            .map((f) => ({ path: f.path, label: f.label, ...(f.domain ? { domain: f.domain } : {}) })),
        });
      const dir = url.searchParams.get("dir") ?? "";
      const folder = folders.list().find((f) => f.path === dir);
      if (!folder) return json(res, 403, { error: "that folder is not in the list" });
      try {
        if (path === "/docs/list") {
          const { files, capped } = listDocs(folder.path);
          const have = new Set(files.map((x) => x.path));
          return json(res, 200, {
            dir: folder.path,
            label: folder.label,
            files,
            capped,
            pins: (folder.docs?.pins ?? []).filter((p) => have.has(p)),
            links: folder.docs?.links ?? [],
          });
        }
        if (path === "/docs/file") {
          const doc = readDoc(folder.path, url.searchParams.get("path") ?? "");
          return json(res, 200, doc);
        }
        if (path === "/docs/page") {
          const doc = readDoc(folder.path, url.searchParams.get("path") ?? "");
          if (doc.kind !== "html") return json(res, 415, { error: "only an HTML document is served as a page" });
          // Its own policy in place of the app's: framed only by Zora Code, in an opaque origin.
          res.removeHeader("x-frame-options");
          res.writeHead(200, {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
            "content-security-policy": docPagePolicy(cfg.port),
          });
          res.end(docPageHtml(doc.text));
          return;
        }
      } catch (err) {
        if (err instanceof DocsError) return json(res, err.status, { error: err.message });
        throw err;
      }
      return json(res, 404, { error: "not found" });
    }

    if (path === "/folders" && method === "GET") return json(res, 200, { folders: folders.list() });
    if (path === "/folders" && method === "POST") {
      const b = await readJson(req);
      return json(res, 200, { folders: folders.add(String(b["path"] ?? ""), str(b["label"])) });
    }
    const f = /^\/folders\/(\d+)$/.exec(path);
    if (f && method === "DELETE") return json(res, 200, { folders: folders.remove(Number(f[1])) });

    if (method === "GET" && serveStatic(res, publicDir, path)) return;
    if (method === "GET" && path === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(
        "<!doctype html><title>Zora Code</title><p>Zora Code is running. The interface is not built yet: pnpm build.</p>",
      );
      return;
    }
    return json(res, 404, { error: "not found" });
  };

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const path = url.pathname;
    securityHeaders(res, cfg.port);
    if (path === "/health")
      return json(res, 200, { service: "zora-code", ok: true, sessions: manager.count });
    const v = localCheck(req, d.token, cfg.port);
    if (!v.ok) {
      log({ path, reason: v.reason, origin: req.headers.origin ?? null }, "request refused");
      if (req.method === "GET" && (path === "/" || path === "/index.html")) return refusedPage(res);
      return json(res, 403, { error: "forbidden", reason: v.reason });
    }
    // The launcher's ?token= becomes a cookie, and the address bar loses the token.
    if (v.via === "query" && req.method === "GET" && (path === "/" || path === "/index.html")) {
      res.writeHead(302, {
        "set-cookie": setCookieHeader(d.token),
        location: "/",
        "cache-control": "no-store",
      });
      return res.end();
    }
    routes(req, res, path, url).catch((err: unknown) => {
      if (res.headersSent) return;
      if (err instanceof BodyError) return json(res, 400, { error: err.message });
      if (err instanceof FolderError) return json(res, 400, { error: err.message });
      if (err instanceof SessionError) {
        const code =
          err.code === "cap"
            ? 409
            : err.code === "not_found"
              ? 404
              : err.code === "not_allowed"
                ? 403
                : err.code === "spawn_failed"
                  ? 500
                  : 400;
        return json(res, code, { error: err.message, code: err.code, ...err.extra });
      }
      log({ path, err: String(err) }, "request failed");
      json(res, 500, { error: "internal error" });
    });
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const v = localCheck(req, d.token, cfg.port);
    const id = Number(url.searchParams.get("session"));
    if (url.pathname !== "/ws" || !v.ok) {
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      log({ path: url.pathname, reason: v.ok ? "path" : v.reason }, "socket refused");
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const sink = wsSink(ws);
      if (!manager.has(id)) {
        sink.send({ t: "exit", reason: "that session has ended" });
        ws.close(4004, "no such session");
        return;
      }
      manager.attach(id, sink, { takeover: true });
      ws.on("message", (raw) => {
        const m = parseFrame(raw);
        if (!m || !manager.has(id)) return;
        if (m.t === "in" && typeof m.d === "string") manager.input(id, m.d);
        else if (m.t === "resize" && m.cols && m.rows) manager.resize(id, m.cols, m.rows);
        else if (m.t === "repaint") manager.repaint(id);
        else if (m.t === "end") manager.end(id, "ended by the user");
        else if (m.t === "ping") sink.send({ t: "pong" });
      });
      ws.on("close", () => manager.release(id, sink));
    });
  });
  return server;
}
