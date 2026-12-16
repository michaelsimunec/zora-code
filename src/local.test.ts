import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { loadConfig, type Config } from "./config.js";
import { Folders } from "./folders.js";
import { createLocalServer } from "./local.js";
import { claudeArgs, SessionManager } from "./sessions.js";
import { openStore } from "./store.js";
import { FakePty } from "./test-helpers.js";
import { DEMO_PROJECTS } from "./mock/data.js";
import { MockBackend } from "./mock/backend.js";
import { encodeCwd } from "./transcripts.js";

const TOKEN = "k".repeat(43);

let server: Server;
let cfg: Config;
let manager: SessionManager;
let ptys: FakePty[];
let port: number;
let app: string;

function call(method: string, path: string, opts: { token?: string | null; origin?: string; body?: unknown; host?: string } = {}): Promise<{ status: number; body: Record<string, unknown>; headers: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { host: opts.host ?? `127.0.0.1:${port}` };
    if (opts.token !== null) headers["x-zora-token"] = opts.token ?? TOKEN;
    if (opts.origin) headers["origin"] = opts.origin;
    const data = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    if (data) headers["content-type"] = "application/json";
    const r = request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      let s = "";
      res.on("data", (c: Buffer) => (s += c.toString()));
      res.on("end", () => {
        let body: Record<string, unknown>;
        try {
          body = JSON.parse(s) as Record<string, unknown>;
        } catch {
          body = { raw: s };
        }
        resolve({ status: res.statusCode ?? 0, body, headers: res.headers });
      });
    });
    r.on("error", reject);
    if (data) r.write(data);
    r.end();
  });
}

beforeAll(async () => {
  const root = mkdtempSync(join(tmpdir(), "zc-local-"));
  app = join(root, "app");
  mkdirSync(app);
  const home = join(root, "home");
  const tdir = join(home, ".claude", "projects", encodeCwd(app));
  mkdirSync(tdir, { recursive: true });
  writeFileSync(join(tdir, "23e48241-d81b-4d3b-93e8-f2aaa4f1a664.jsonl"), JSON.stringify({ type: "user", message: { role: "user", content: "Build the app" }, cwd: app }));
  cfg = loadConfig({ HOME: home, ZORA_CODE_DATA: join(root, "support") });
  const store = openStore(":memory:");
  ptys = [];
  manager = new SessionManager({
    store,
    detachMs: cfg.detachMs,
    softCap: cfg.softCap,
    hardCap: cfg.hardCap,
    scrollbackMax: cfg.scrollbackMax,
    spawn: (file, args, o) => {
      const p = new FakePty(file, args, o.cwd);
      ptys.push(p);
      return p;
    },
    launch: (spec) => (spec.kind === "shell" ? { file: "/bin/zsh", args: ["-l"], env: {}, claudeSessionId: null } : { file: "/bin/claude", ...claudeArgs(spec), env: {} }),
  });
  const folders = new Folders(join(root, "support", "folders.json"));
  folders.add(app);
  server = createLocalServer({ cfg, manager, store, folders, token: TOKEN, claudeBin: () => "/bin/claude", publicDir: join(root, "public"), envSource: () => "login-shell", claudeThemes: { light: "custom:zora-light", dark: "custom:zora-dark", installed: true }, backend: new MockBackend() });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  port = (server.address() as AddressInfo).port;
  cfg.port = port;
});

afterAll(() => {
  manager.endAll("test over");
  manager.dispose();
  server.close();
});

describe("the service over HTTP", () => {
  it("answers /health without the token and nothing else", async () => {
    expect((await call("GET", "/health", { token: null })).status).toBe(200);
    expect((await call("GET", "/state", { token: null })).status).toBe(403);
    expect((await call("GET", "/state", { token: "wrong".repeat(9) })).status).toBe(403);
    expect((await call("GET", "/state", { origin: "http://127.0.0.1:9999" })).body).toMatchObject({ reason: "origin" });
    expect((await call("GET", "/state", { host: "evil.example" })).body).toMatchObject({ reason: "host" });
    const page = await call("GET", "/", { token: null });
    expect(page.status).toBe(403);
    expect(String(page.body["raw"])).toContain("Open Zora Code from its address");
  });

  it("turns the printed address's ?token= into a cookie and a clean address", async () => {
    const r = await call("GET", `/?token=${TOKEN}`, { token: null });
    expect(r.status).toBe(302);
    expect(r.headers["location"]).toBe("/");
    expect(String(r.headers["set-cookie"])).toContain("HttpOnly; SameSite=Strict");
  });

  it("starts sessions only in listed folders, lists them, renames, and ends them", async () => {
    const denied = await call("POST", "/sessions", { body: { kind: "claude", directory: "/etc", cols: 100, rows: 30 } });
    expect(denied.status).toBe(403);
    const a = await call("POST", "/sessions", { origin: `http://127.0.0.1:${port}`, body: { kind: "claude", directory: app, model: "sonnet", cols: 100, rows: 30 } });
    expect(a.status).toBe(201);
    const sa = a.body["session"] as { id: number; args: string[]; title: string };
    expect(sa.args.slice(0, 3)).toEqual(["--model", "sonnet", "--session-id"]);
    const b = await call("POST", "/sessions", { body: { kind: "claude", directory: app, continue: true } });
    const sb = b.body["session"] as { id: number; claude_session_id: string; title: string };
    expect(sb.claude_session_id).toBe("23e48241-d81b-4d3b-93e8-f2aaa4f1a664");
    expect(sb.title).toBe("app: Build the app");
    const c = await call("POST", "/sessions", { body: { kind: "shell", directory: app } });
    expect(c.status).toBe(201);
    expect((await call("POST", "/sessions", { body: { kind: "claude", model: "bad model" } })).status).toBe(400);

    const state = await call("GET", "/state");
    expect((state.body["sessions"] as unknown[]).length).toBe(3);
    expect(state.body).toMatchObject({ backend: "mock", cap: { soft: 4, hard: 8 }, detach_minutes: 30 });

    const rl = await call("GET", `/sessions/${sa.id}/resume-list`);
    expect((rl.body["sessions"] as { id: string }[])[0]?.id).toBe("23e48241-d81b-4d3b-93e8-f2aaa4f1a664");
    expect((await call("POST", `/sessions/${sa.id}/rename`, { body: { title: "Engine" } })).body).toMatchObject({ session: { title: "Engine" } });

    await call("POST", "/sessions", { body: { kind: "shell" } });
    const fifth = await call("POST", "/sessions", { body: { kind: "shell" } });
    expect(fifth.status).toBe(409);
    expect(fifth.body).toMatchObject({ code: "cap", open: 4 });
    expect((await call("POST", "/sessions", { body: { kind: "shell", over_cap: true } })).status).toBe(201);

    for (const s of manager.list()) expect((await call("POST", `/sessions/${s.id}/end`)).status).toBe(200);
    // An ended session keeps a new name in its saved row, for when it is reopened.
    expect((await call("POST", `/sessions/${sa.id}/rename`, { body: { title: "  Engine   notes " } })).body).toMatchObject({ session: null, title: "Engine notes" });
    expect((await call("POST", `/sessions/${sa.id}/rename`, { body: { title: " " } })).status).toBe(400);
    expect((await call("POST", "/sessions/99999/rename", { body: { title: "x" } })).status).toBe(404);
    const hist = await call("GET", "/history");
    expect((hist.body["sessions"] as { id: number; title: string }[]).find((r) => r.id === sa.id)?.title).toBe("Engine notes");
    expect((hist.body["sessions"] as { end_reason: string }[]).every((r) => r.end_reason === "ended by the user")).toBe(true);
  });

  it("gives Home the pre-written demo set with the mock backend, without calling Claude", async () => {
    for (const p of DEMO_PROJECTS) mkdirSync(join(cfg.projectsDir, p.slug), { recursive: true });
    let r = await call("GET", "/home");
    for (let i = 0; i < 20 && r.body["source"] !== "claude"; i++) {
      await new Promise((ok) => setTimeout(ok, 25));
      r = await call("GET", "/home");
    }
    expect(r.body).toMatchObject({ source: "claude", error: null });
    const recs = r.body["recommendations"] as { directory: string; task_ids: number[] }[];
    expect(recs).toHaveLength(4);
    expect(recs[0]).toMatchObject({ directory: join(cfg.projectsDir, "recipe-box"), task_ids: [101] });
  });

  it("adds and removes folders", async () => {
    expect((await call("POST", "/folders", { body: { path: "nope" } })).status).toBe(400);
    const tmp = mkdtempSync(join(tmpdir(), "zc-extra-"));
    expect(((await call("POST", "/folders", { body: { path: tmp } })).body["folders"] as unknown[]).length).toBe(2);
    expect((await call("DELETE", "/folders/7")).status).toBe(400);
    expect(((await call("DELETE", "/folders/1")).body["folders"] as unknown[]).length).toBe(1);
  });

  it("reads a listed folder's docs, and serves HTML only as a sandboxed page", async () => {
    mkdirSync(join(app, "docs"), { recursive: true });
    writeFileSync(join(app, "docs", "HANDOFF.md"), "# Handoff");
    writeFileSync(join(app, "docs", "roadmap.html"), "<html><head></head><body>Roadmap</body></html>");
    writeFileSync(join(app, ".env"), "KEY=1");
    const projects = await call("GET", "/docs/projects");
    expect(projects.body["projects"]).toEqual([{ path: app, label: "app" }]);
    const q = `dir=${encodeURIComponent(app)}`;
    const list = await call("GET", `/docs/list?${q}`);
    expect((list.body["files"] as { path: string }[]).map((f) => f.path)).toEqual(["HANDOFF.md", "roadmap.html"]);
    expect((await call("GET", `/docs/file?${q}&path=HANDOFF.md`)).body).toMatchObject({ kind: "md", text: "# Handoff" });
    expect((await call("GET", `/docs/file?${q}&path=${encodeURIComponent("../.env")}`)).status).toBe(403);
    expect((await call("GET", `/docs/file?dir=${encodeURIComponent(tmpdir())}&path=HANDOFF.md`)).status).toBe(403);
    expect((await call("GET", `/docs/file?${q}&path=HANDOFF.md`, { token: null })).status).toBe(403);
    expect((await call("GET", `/docs/page?${q}&path=HANDOFF.md`)).status).toBe(415);
    const page = await call("GET", `/docs/page?${q}&path=roadmap.html`);
    expect(page.status).toBe(200);
    expect(String(page.body["raw"])).toContain('<head><base target="_blank"></head>');
    expect(String(page.headers["content-security-policy"])).toMatch(/^sandbox allow-popups allow-popups-to-escape-sandbox; default-src 'none'/);
    expect(page.headers["x-frame-options"]).toBeUndefined();
    // The app's own pages still refuse to be framed.
    expect((await call("GET", "/state")).headers["x-frame-options"]).toBe("DENY");
  });

  it("attaches a socket with the token, replays, relays, and refuses one without", async () => {
    const r = await call("POST", "/sessions", { body: { kind: "shell", directory: app } });
    const id = (r.body["session"] as { id: number }).id;
    ptys.at(-1)?.emit("prompt% ");
    const refused = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?session=${id}`);
      ws.on("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
      ws.on("open", () => resolve(101));
    });
    expect(refused).toBe(403);
    const other = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?session=${id}&token=${TOKEN}`, { headers: { origin: "https://evil.example" } });
      ws.on("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
      ws.on("open", () => resolve(101));
    });
    expect(other).toBe(403);

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?session=${id}&token=${TOKEN}`, { headers: { origin: `http://127.0.0.1:${port}` } });
    const got: Record<string, unknown>[] = [];
    await new Promise<void>((resolve) => {
      ws.on("message", (raw) => {
        got.push(JSON.parse(String(raw)) as Record<string, unknown>);
        if (got.length === 2) resolve();
      });
    });
    expect(got[0]?.["t"]).toBe("state");
    expect(got[1]).toEqual({ t: "out", d: "prompt% ", replay: true });
    ws.send(JSON.stringify({ t: "in", d: "echo hi\r" }));
    await new Promise((r) => setTimeout(r, 50));
    expect(ptys.at(-1)?.written).toEqual(["echo hi\r"]);
    ws.close();
    await new Promise((r) => setTimeout(r, 50));
    expect(manager.view(id)?.state).toBe("detached");
  });
});
