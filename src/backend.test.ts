// The backend seam: the HTTP backend against a stand-in server that speaks the wire format in
// docs/backend-api.md, the context reader on top of it, and the mock backend the app runs on alone.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { whyUnreachable } from "./backend.js";
import { HttpBackend } from "./backend-http.js";
import { ContextReader, countQuestions } from "./context.js";
import { MockBackend } from "./mock/backend.js";

const TOKEN = "test-token";
let server: Server;
let base = "";
let slow = false;
const seen: { method: string; path: string; auth: string; body?: unknown }[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    let raw = "";
    req.on("data", (c: Buffer) => (raw += c.toString()));
    req.on("end", () => {
      const auth = String(req.headers.authorization ?? "");
      if (url.pathname === "/api/events") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write('event: hello\ndata: {}\n\nevent: quote\ndata: {}\n\nevent: question\ndata: {"id":1}\n\n');
        setTimeout(() => res.write("event: item\ndata: {}\n\n"), 20);
        return;
      }
      if (auth !== `Bearer ${TOKEN}`) return send(401, { error: "unauthorised" });
      if (slow) return void setTimeout(() => send(200, {}), 600);
      if (req.method === "GET" && url.pathname === "/api/agent") {
        const path = url.searchParams.get("path") ?? "";
        seen.push({ method: "GET", path: `${path}?${[...url.searchParams].filter(([k]) => k !== "path").map(([k, v]) => `${k}=${v}`).join("&")}`, auth });
        if (path === "/modules/tasks/list") {
          const project = url.searchParams.get("project_id");
          return send(200, { data: [{ id: 1, title: project ? "Project task" : "Call the dentist", status: "open", due_at: "2026-09-11T13:00:00.000Z", priority: "none", tags: [], project_id: project }, { id: 2, title: "Done one", status: "done", due_at: null, priority: "none", tags: [], project_id: null }] });
        }
        if (path === "/questions") return send(200, { questions: [{ id: 1, kind: "new_kind" }, { id: 2, kind: "task_proposal" }, { id: 3, kind: "merge" }, { id: 4, kind: "project_question" }] });
        if (path === "/modules/goals/today") return send(200, { data: { goals: [] } });
      }
      if (req.method === "POST" && url.pathname === "/api/agent") {
        const b = JSON.parse(raw) as { path: string; body: { input?: { id?: number } } };
        seen.push({ method: "POST", path: b.path, auth, body: b.body });
        if (b.path === "/notes") return send(201, { result: { id: 77 } });
        if (b.path === "/tools/tasks.complete") return send(200, { result: { done: { id: b.body.input?.id, title: "Call the dentist", status: "done" }, next: null } });
        return send(403, { error: "path not allowed" });
      }
      if (req.method === "POST" && url.pathname === "/api/inbound") return send(200, { text: `You asked: ${(JSON.parse(raw) as { text: string }).text}` });
      send(404, { error: "not found" });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

describe("the HTTP backend", () => {
  it("reads through the agent proxy with the bearer token", async () => {
    const b = new HttpBackend(base, TOKEN);
    expect((await b.tasks({ view: "week", limit: 50 })).map((t) => t.title)).toEqual(["Call the dentist", "Done one"]);
    await b.tasks({ view: "all", open: true, project: "recipe-box", limit: 5 });
    expect(seen.at(-1)).toMatchObject({ path: "/modules/tasks/list?view=all&limit=5&status=open&project_id=recipe-box", auth: `Bearer ${TOKEN}` });
    expect(await b.today()).toEqual({ goals: [] });
    await expect(new HttpBackend(base, "wrong").today()).rejects.toThrow("the backend answered 401");
  });

  it("writes tool calls and notes, passes on the backend's own error, and asks through the inbound route", async () => {
    const b = new HttpBackend(base, TOKEN);
    expect((await b.completeTask(1)).done.status).toBe("done");
    expect(seen.at(-1)).toMatchObject({ method: "POST", path: "/tools/tasks.complete", body: { input: { id: 1 } } });
    expect(await b.addNote("Session handoff, 2026-09-11 16:40", "Built the panel.")).toEqual({ id: 77 });
    expect(seen.at(-1)?.body).toEqual({ title: "Session handoff, 2026-09-11 16:40", body: "Built the panel.", kind: "session_handoff", from: "zora-code" });
    await expect(b.archiveProject("x", true)).rejects.toThrow("path not allowed");
    expect(await b.ask("When is the dentist?")).toBe("You asked: When is the dentist?");
  });

  it("gives up after its time limit, and says why the backend could not be reached", async () => {
    slow = true;
    const t0 = Date.now();
    await expect(new HttpBackend(base, TOKEN, 200).today()).rejects.toMatchObject({ name: "TimeoutError" });
    slow = false;
    expect(Date.now() - t0).toBeLessThan(550);
    expect(whyUnreachable(Object.assign(new Error("x"), { name: "TimeoutError" }))).toBe("no answer in time");
    expect(whyUnreachable(Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } }))).toBe("the backend refused the connection");
    await expect(new HttpBackend("http://127.0.0.1:1").today()).rejects.toThrow();
  });

  it("passes on only the events after which the questions can have changed, and stops with the last listener", async () => {
    const b = new HttpBackend(base, TOKEN);
    const got: string[] = [];
    const off = b.onEvent((t) => got.push(t));
    await new Promise((r) => setTimeout(r, 200));
    off();
    expect(got).toEqual(["question", "item"]);
  });
});

describe("the context reader", () => {
  it("counts memory questions apart from proposals, project questions and unknown kinds", () => {
    expect(countQuestions([{ kind: "new_kind" }, { kind: "task_proposal" }, { kind: "other_kind" }, { kind: "merge" }, { kind: "orphan" }, { kind: "project_question" }])).toEqual({ memory: 2, suggestions: 1, projects: 1, cards: 2 });
  });

  it("reads the open tasks for the week or the project in focus, and keeps the last good ones when the backend stops", async () => {
    const b = new HttpBackend(base, TOKEN, 200);
    const r = new ContextReader(b);
    const week = await r.context(null);
    expect(week).toMatchObject({ ok: true, scope: "week", counts: { memory: 1, suggestions: 1, projects: 1, cards: 1 }, assistant_url: base });
    expect(week.tasks.map((t) => t.title)).toEqual(["Call the dentist"]);
    expect((await r.context("recipe-box")).tasks[0]?.title).toBe("Project task");
    await r.context(null);
    slow = true;
    const bad = await r.context(null);
    slow = false;
    expect(bad).toMatchObject({ ok: false, error: "no answer in time" });
    expect(bad.tasks.map((t) => t.id)).toEqual([1]);
    expect(bad.last_ok_at).not.toBeNull();
  });
});

describe("the mock backend", () => {
  const now = new Date(2026, 8, 22, 10, 0);

  it("has something overdue, something this week, and open questions from the start", async () => {
    const m = new MockBackend(() => now);
    const overdue = await m.tasks({ view: "overdue", limit: 50 });
    const week = await m.tasks({ view: "week", limit: 50 });
    expect(overdue.length).toBeGreaterThan(0);
    expect(week.length).toBeGreaterThan(overdue.length);
    expect((await m.questions()).map((q) => q.kind)).toEqual(["task_proposal", "project_question", "entity_create"]);
    expect((await new ContextReader(m).context(null)).assistant_url).toBe("");
  });

  it("turns an accepted proposal into a task, and fires an event for each change", async () => {
    const m = new MockBackend(() => now);
    const events: string[] = [];
    m.onEvent((t) => events.push(t));
    await m.answer({ id: 201, route: "suggestion", choice: "accept" });
    const added = (await m.tasks({ view: "all", project: "recipe-box", limit: 50 })).find((t) => t.title.startsWith("Add a test for recipes"));
    expect(added?.status).toBe("open");
    await m.completeTask(added?.id ?? 0);
    await m.archiveProject("trail-log", true);
    expect((await m.projects()).find((p) => p.slug === "trail-log")?.archived).toBe(true);
    expect(events).toEqual(["question", "item", "project"]);
    await expect(m.answer({ id: 201, route: "suggestion", choice: "accept" })).rejects.toThrow("already answered");
  });

  it("records a decision in the project's log before it closes the task", async () => {
    const m = new MockBackend(() => now);
    const [task] = await m.tasks({ view: "all", project: "trail-log", limit: 1 });
    await expect(m.answer({ id: task?.id ?? 0, route: "task", project: "trail-log", title: "Pick the database", choice: "answer" })).rejects.toThrow("write the answer first");
    await m.answer({ id: task?.id ?? 0, route: "task", project: "trail-log", title: "Pick the database", choice: "answer", note: "SQLite" });
    expect(m.logs.at(-1)?.line).toMatch(/: Decided: Pick the database: SQLite$/);
    expect((await m.tasks({ view: "all", project: "trail-log", limit: 50 })).find((t) => t.id === task?.id)?.status).toBe("done");
  });
});
