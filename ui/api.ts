import type { Command } from "./fuzzy";

// The page's calls to its own service. Same origin; the per-boot token rides in the cookie the
// service's address set, so nothing here handles it.

export type Kind = "claude" | "shell";

export interface SessionView {
  id: number;
  kind: Kind;
  directory: string;
  folder: string;
  title: string;
  state: "running" | "detached";
  started_at: string;
  detach_until: string | null;
  pid: number;
  cols: number;
  rows: number;
  args: string[];
  claude_session_id: string | null;
  last_output_at: string;
  replayed: number;
}

export interface Folder {
  path: string;
  label: string;
  /** Set by hand in folders.json; none draws grey. */
  domain?: Domain;
}

export interface Project {
  slug: string;
  title: string;
  dir: string;
  status: string | null;
  open_tasks: number;
  tasks: { id: number | null; text: string; priority: string | null }[];
  milestones: string[];
  suggestions: number | null;
  research_files: number | null;
  last_activity_at: string | null;
  /** Its life domain (src/domain.ts); null until the backend has answered once. */
  domain?: Domain | null;
  /** Archived in the backend: folded under Archived in the sidebar. */
  archived?: boolean;
}

export interface Projects {
  projects: Project[];
  backend_ok: boolean;
  local: { path: string; label: string; branch: string | null }[];
  at: string;
}

export interface AppState {
  label: string;
  home: string;
  folders: Folder[];
  sessions: SessionView[];
  last_by_directory: Record<string, string>;
  cap: { soft: number; hard: number };
  detach_minutes: number;
  claude: string | null;
  env: string;
  claude_themes: { light: string; dark: string; installed: boolean };
  /** "mock" when the built-in mock backend stands in for the assistant. */
  backend: "mock" | "http";
  pid: number;
  detach_choices: number[];
  auto_ship: boolean;
  outbox: { count: number; oldest: string | null; last_error: string | null };
}

export interface Task {
  id: number;
  title: string;
  status: string;
  due_at: string | null;
  priority: string;
  tags: string[];
  project_id: string | null;
}

/** A panel widget's read from the backend; `data` is the backend's answer, kept when offline. */
export interface WidgetRead {
  ok: boolean;
  at: string;
  last_ok_at: string | null;
  error: string | null;
  data: unknown;
}

/** One open question from the backend on the Questions page (src/questions.ts has the shape). */
export interface Question {
  /** Unique across questions and tasks: "q:71" or "t:11523". */
  key: string;
  /** Set when this is an open task whose work is a decision (src/questions.ts DecisionTask). */
  task: {
    id: number;
    project: string | null;
    due_at: string | null;
    overdue: boolean;
    refs: { qid: string; open: boolean }[];
    session: { title: string; directory: string; prompt: string } | null;
  } | null;
  id: number;
  ids: number[];
  kind: string;
  group: string;
  space: string;
  title: string;
  detail: string;
  choices: { label: string; value: string; quiet?: boolean }[];
  route: "memory" | "suggestion" | "habit" | "money" | "business" | "task" | "tidy" | "link";
  options: string[];
  multi: boolean;
  needs_amount: boolean;
  created_at: string | null;
}

export interface QuestionAnswer {
  id: number;
  project?: string | null;
  title?: string;
  ids?: number[];
  route: Question["route"];
  choice?: string;
  picks?: string[];
  note?: string;
  amount?: number;
}

/** One recommended session on the home page. */
export interface Recommendation {
  title: string;
  why: string;
  folder_id: string;
  directory: string;
  folder_label: string;
  prompt: string;
  task_ids: number[];
  effort: "quick" | "focused" | "deep";
}

export type Domain = "family" | "friends" | "work" | "personal-projects" | "health" | "admin";

export interface HomeRecs {
  at: string | null;
  source: "claude" | "tasks";
  recommendations: Recommendation[];
  error: string | null;
  refreshing: boolean;
  backend_ok: boolean;
  /** The backend's address, for the task links on a card; empty for the mock. */
  assistant_url: string;
}

export interface BackendContext {
  ok: boolean;
  at: string;
  last_ok_at: string | null;
  error: string | null;
  scope: "week" | "project";
  project: string | null;
  tasks: Task[];
  counts: { memory: number; suggestions: number; projects: number; cards: number } | null;
  assistant_url: string;
}

export interface ShipSteps {
  where: string;
  checks: string | null;
  commit: boolean;
  push: { name: string; command: string } | null;
  deploy: { name: string; command: string } | null;
}

export interface ShipView {
  dir: string;
  git: GitGlance | null;
  steps: ShipSteps;
  message: string;
  ahead: number;
  unpushed: number;
  nothing_to_commit: boolean;
  /** The size guard: new files that look like an accident hold Ship until the user says so. */
  guard: { held: boolean; reasons: string[]; count: number; total_bytes: number; largest: { path: string; bytes: number }[] };
  workspace: { manager: string | null; scripts: string[]; remote: string | null; config: boolean };
}

export interface ActionDef {
  id: string;
  label: string;
  command: string;
  confirm: { title: string; body: string } | null;
}

export interface ActionRun {
  action: string;
  label: string;
  dir: string;
  session_id: number;
  started_at: string;
  ended_at: string | null;
  exit: number | null;
  stopped: boolean;
  tail: string[];
}

export interface GitGlance {
  dir: string;
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  changed: { path: string; code: string }[];
  last: { hash: string; subject: string; at: string } | null;
  at: string;
}

export interface TimelineTool {
  id: string;
  name: string;
  target: string;
  at: string;
  error: boolean;
}

export interface TimelineTurn {
  at: string;
  prompt: string;
  kind: "prompt" | "command" | "start";
  tools: TimelineTool[];
  edits: string[];
  commits: { hash: string; subject: string }[];
}

export interface ResumeEntry {
  id: string;
  first_prompt: string | null;
  title: string | null;
  last_at: string;
}

export interface HistoryRow {
  id: number;
  directory: string;
  started_at: string;
  ended_at: string | null;
  duration_s: number | null;
  end_reason: string | null;
  kind?: string | null;
  title?: string | null;
}

export interface StartRequest {
  kind: Kind;
  directory: string;
  model?: string;
  permission_mode?: string;
  continue?: boolean;
  resume_id?: string;
  theme?: string;
  cols: number;
  rows: number;
  over_cap?: boolean;
}

/** A local folder with a docs/ folder, for the Docs page (src/docs.ts). */
export interface DocsProject {
  path: string;
  label: string;
  domain?: Domain;
}

export interface DocFile {
  path: string;
  kind: "md" | "html" | "text";
  size: number;
  mtime: string;
}

export interface DocsList {
  dir: string;
  label: string;
  files: DocFile[];
  capped: boolean;
  pins: string[];
  links: { label: string; url: string }[];
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: Record<string, unknown>,
  ) {
    super(typeof body["error"] === "string" ? body["error"] : `HTTP ${status}`);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
  };
  if (body !== undefined) init.body = JSON.stringify(body);
  const r = await fetch(path, init);
  const data = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) throw new ApiError(r.status, data);
  return data as T;
}

export const api = {
  state: () => call<AppState>("GET", "/state"),
  docsProjects: () => call<{ projects: DocsProject[] }>("GET", "/docs/projects"),
  docsList: (dir: string) => call<DocsList>("GET", `/docs/list?dir=${encodeURIComponent(dir)}`),
  docsFile: (dir: string, path: string) =>
    call<{ path: string; kind: DocFile["kind"]; text: string; mtime: string }>(
      "GET",
      `/docs/file?dir=${encodeURIComponent(dir)}&path=${encodeURIComponent(path)}`,
    ),
  start: (req: StartRequest) => call<{ session: SessionView }>("POST", "/sessions", req),
  end: (id: number) => call<{ ended: number }>("POST", `/sessions/${id}/end`),
  rename: (id: number, title: string) =>
    call<{ session: SessionView | null; title?: string }>("POST", `/sessions/${id}/rename`, { title }),
  resumeList: (directory: string) =>
    call<{ sessions: ResumeEntry[] }>(
      "GET",
      `/resume-list?directory=${encodeURIComponent(directory)}`,
    ),
  lastReply: (id: number) => call<{ text: string | null }>("GET", `/sessions/${id}/last-reply`),
  history: (limit = 20) => call<{ sessions: HistoryRow[] }>("GET", `/history?limit=${limit}`),
  addFolder: (path: string) => call<{ folders: Folder[] }>("POST", "/folders", { path }),
  removeFolder: (index: number) => call<{ folders: Folder[] }>("DELETE", `/folders/${index}`),
  palette: (directory: string) =>
    call<{ items: Command[] }>("GET", `/palette?directory=${encodeURIComponent(directory)}`),
  files: (directory: string) =>
    call<{ files: string[]; source: string; capped: boolean }>(
      "GET",
      `/files?directory=${encodeURIComponent(directory)}`,
    ),
  locate: (f: File) =>
    call<{ path: string | null }>("POST", "/locate", {
      name: f.name,
      size: f.size,
      lastModified: f.lastModified,
    }),
  upload: async (kind: "pastes" | "drops", f: Blob, name = "file") => {
    const r = await fetch(`/${kind}`, {
      method: "POST",
      headers: {
        "content-type": f.type || "application/octet-stream",
        "x-file-name": encodeURIComponent(name),
      },
      body: f,
    });
    const data = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (!r.ok) throw new ApiError(r.status, data);
    return data as { path: string; bytes: number };
  },
  actions: (directory: string) =>
    call<{ directory: string; actions: ActionDef[]; runs: Record<string, ActionRun> }>(
      "GET",
      `/actions?directory=${encodeURIComponent(directory)}`,
    ),
  runAction: (
    id: string,
    o: { directory: string; confirmed: boolean; cols: number; rows: number },
  ) => call<{ session: SessionView; run: ActionRun }>("POST", `/actions/${id}`, o),
  git: (directory?: string) =>
    call<{ git: GitGlance | null }>(
      "GET",
      `/git${directory ? `?directory=${encodeURIComponent(directory)}` : ""}`,
    ),
  timeline: (id: number) =>
    call<{ turns: TimelineTurn[]; bytes: number; file: boolean }>(
      "GET",
      `/sessions/${id}/timeline`,
    ),
  handoffDraft: (id: number) =>
    call<{ draft: string; file: string }>("GET", `/sessions/${id}/handoff`),
  setDetach: (minutes: number) =>
    call<{ detach_minutes: number }>("POST", "/settings", { detach_minutes: minutes }),
  setAutoShip: (on: boolean) =>
    call<{ auto_ship: boolean }>("POST", "/settings", { auto_ship: on }),
  shipPlan: (directory: string) =>
    call<ShipView>("GET", `/ship/plan?directory=${encodeURIComponent(directory)}`),
  ship: (o: {
    directory: string;
    confirmed: boolean;
    message: string;
    cols: number;
    rows: number;
    allow_large?: boolean;
  }) => call<{ session: SessionView; run: ActionRun; steps: ShipSteps }>("POST", "/ship", o),
  reopen: (id: number, size: { cols: number; rows: number }) =>
    call<{ session: SessionView; resumed: string }>("POST", `/sessions/${id}/reopen`, size),
  flushOutbox: () => call<{ sent: number; left: number; count: number }>("POST", "/outbox/flush"),
  health: () => fetch("/health").then((r) => r.ok),
  handoff: (text: string, toBackend: boolean, sessionId: number) =>
    call<{
      line: string;
      file: string;
      note: { ok: boolean; skipped?: boolean; id?: number; error?: string };
    }>("POST", "/handoff", { text, to_backend: toBackend, session_id: sessionId }),
  context: (project: string | null) =>
    call<BackendContext>(
      "GET",
      `/backend/context${project ? `?project=${encodeURIComponent(project)}` : ""}`,
    ),
  completeTask: (id: number) =>
    call<{ done: Task; next: Task | null }>("POST", "/backend/complete", { id }),
  questions: () => call<{ questions: Question[]; assistant_url: string }>("GET", "/backend/questions"),
  answerQuestion: (a: QuestionAnswer) => call<{ ok: true }>("POST", "/backend/questions/answer", a),
  ask: (text: string) => call<{ text: string }>("POST", "/backend/ask", { text }),
  widget: (w: string) => call<WidgetRead>("GET", `/backend/widget?w=${encodeURIComponent(w)}`),
  layout: () => call<{ panel: unknown; order?: number }>("GET", "/layout"),
  setLayout: (panel: unknown, order: number) =>
    call<{ panel: unknown }>("POST", "/layout", { panel, order }),
  home: (refresh = false, not: string[] = []) => {
    const q = new URLSearchParams();
    if (refresh) q.set("refresh", "1");
    for (const t of not.slice(0, 20)) q.append("not", t);
    return call<HomeRecs>("GET", `/home${q.toString() ? `?${q.toString()}` : ""}`);
  },
  archiveProject: (slug: string, archived: boolean) =>
    call<Projects>("POST", "/backend/projects/archive", { slug, archived }),
  projects: (fresh = false) => call<Projects>("GET", `/projects${fresh ? "?fresh=1" : ""}`),
  starter: (slug: string) =>
    call<{ directory: string; prompt: string }>(
      "GET",
      `/projects/${encodeURIComponent(slug)}/starter`,
    ),
};
