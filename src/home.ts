// The home page's recommended sessions: two to five Claude Code sessions worth starting now, each
// with the folder it runs in, why it matters, and the prompt to start it with. Claude picks them
// with `claude -p` on this machine, on the user's own Claude login, from what the backend knows: the
// tasks, the goals and today's check-in, the projects, and the sessions just finished. The last good
// set is kept in home.json; while a new one is made, or when Claude cannot be reached, a plain set
// built from the tasks stands in and says so. With the mock backend the caller passes a runner that
// answers with a pre-written set instead of calling Claude.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TodaySnapshot } from "./backend.js";

export interface HomeFolder {
  /** A short id the model picks by, never a path it could invent. */
  id: string;
  label: string;
  dir: string;
  about: string;
}

export interface HomeTask {
  id: number;
  title: string;
  due_at: string | null;
  priority: string;
  project_id: string | null;
}

export interface HomeInput {
  now: Date;
  tasks: HomeTask[];
  /** The backend's "Right now" in plain lines (goals, check-in, habits), or null when unreachable. */
  right_now: string[] | null;
  folders: HomeFolder[];
  /** The sessions that ended most recently: title, folder, when. */
  recent: string[];
  /** Cards the user waved away; the next set is asked not to bring them back. */
  passed: string[];
}

export interface Recommendation {
  title: string;
  why: string;
  folder_id: string;
  directory: string;
  folder_label: string;
  prompt: string;
  task_ids: number[];
  /** How big a sitting it is: a quick fix, a focused hour, or a deep block. */
  effort: "quick" | "focused" | "deep";
}

export interface HomeRecs {
  at: string | null;
  source: "claude" | "tasks";
  input_hash: string | null;
  recommendations: Recommendation[];
  /** Why the last attempt to ask Claude failed, if it did. */
  error: string | null;
  refreshing: boolean;
}

export const REC_SCHEMA = {
  type: "object",
  properties: {
    recommendations: {
      type: "array",
      minItems: 1,
      maxItems: 5,
      items: {
        type: "object",
        properties: {
          title: {
            type: "string",
            description:
              "What the session does, under eight words, sentence case, starting with a verb and a concrete noun (Fix fraction parsing in the importer). Never begin with Session to, Work on, or Continue",
          },
          why: {
            type: "string",
            description: "One sentence: the task, goal, or deadline it moves, and why now",
          },
          folder_id: {
            type: "string",
            description: "The id of the folder the session runs in, from the list",
          },
          prompt: {
            type: "string",
            description:
              "The first message to Claude Code in that folder, written as the user would, specific and ready to send",
          },
          task_ids: {
            type: "array",
            items: { type: "integer" },
            description: "Task ids this session works on, if any",
          },
          effort: { type: "string", enum: ["quick", "focused", "deep"] },
        },
        required: ["title", "why", "folder_id", "prompt", "task_ids", "effort"],
      },
    },
  },
  required: ["recommendations"],
} as const;

const SYSTEM = [
  "You plan the user's next Claude Code sessions. Zora Code is the app on their machine where they run Claude Code in project folders.",
  "Recommend between two and five sessions worth starting now, best first. Two strong ones beat five with filler in them: leave out anything you would not start yourself.",
  "Favour what is overdue or due soon, what moves one of their goals, and work left half done in a recent session.",
  "Only recommend work a Claude Code session in one of the listed folders can do: writing or changing code, docs, research written into a folder, planning, drafting. Leave out tasks that need the user away from the keyboard (calls, errands, meeting people) unless a session can prepare them, and then say so in the title.",
  "Each prompt is the first message the user sends, in plain prose, specific enough that Claude can start without asking what they mean: name the task, the outcome, and what to read first. No em dashes.",
  "Pick folder_id only from the list. Use task_ids only from the tasks listed.",
].join("\n");

function dueText(iso: string | null, now: Date): string {
  if (!iso) return "no due date";
  const d = new Date(iso);
  const days = Math.round((d.getTime() - now.getTime()) / 86_400_000);
  if (d.getTime() < now.getTime()) return `overdue since ${iso.slice(0, 10)}`;
  if (days <= 0) return "due today";
  if (days === 1) return "due tomorrow";
  return `due ${iso.slice(0, 10)}`;
}

export function buildPrompt(input: HomeInput): string {
  const lines: string[] = [`It is ${input.now.toString().slice(0, 21)}.`, ""];
  lines.push("Folders (id: label, what it is):");
  for (const f of input.folders) lines.push(`- ${f.id}: ${f.label}. ${f.about}`);
  lines.push("", "Open tasks:");
  if (!input.tasks.length) lines.push("- none listed");
  for (const t of input.tasks)
    lines.push(
      `- #${t.id} ${t.title} (${dueText(t.due_at, input.now)}, ${t.priority}${t.project_id ? `, project ${t.project_id}` : ""})`,
    );
  lines.push("", "Right now:");
  lines.push(
    ...(input.right_now?.length ? input.right_now.map((l) => `- ${l}`) : ["- the backend did not answer"]),
  );
  if (input.passed.length)
    lines.push(
      "",
      "They waved these away, so do not offer them again:",
      ...input.passed.map((l) => `- ${l}`),
    );
  if (input.recent.length)
    lines.push("", "Sessions that ended recently:", ...input.recent.map((l) => `- ${l}`));
  return lines.join("\n");
}

/** Changes when anything the recommendations rest on changes; the clock is left out. */
export function inputHash(input: HomeInput): string {
  const { now: _now, ...rest } = input;
  return createHash("sha256").update(JSON.stringify(rest)).digest("hex").slice(0, 16);
}

/** The model's answer made safe: known folders only, known tasks only, text trimmed. */
export function validate(raw: unknown, input: HomeInput): Recommendation[] {
  const list = (raw as { recommendations?: unknown })?.recommendations;
  if (!Array.isArray(list)) return [];
  const folders = new Map(input.folders.map((f) => [f.id, f]));
  const taskIds = new Set(input.tasks.map((t) => t.id));
  const out: Recommendation[] = [];
  for (const r of list.slice(0, 5)) {
    const x = r as Record<string, unknown>;
    const f = folders.get(String(x["folder_id"] ?? ""));
    const prompt = String(x["prompt"] ?? "").trim();
    const title = String(x["title"] ?? "").trim();
    if (!f || !prompt || !title) continue;
    const effort = x["effort"] === "quick" || x["effort"] === "deep" ? x["effort"] : "focused";
    out.push({
      title: title.slice(0, 90),
      why: String(x["why"] ?? "")
        .trim()
        .slice(0, 300),
      folder_id: f.id,
      directory: f.dir,
      folder_label: f.label,
      prompt: prompt.slice(0, 4000),
      task_ids: Array.isArray(x["task_ids"])
        ? (x["task_ids"] as unknown[]).map(Number).filter((n) => taskIds.has(n))
        : [],
      effort,
    });
  }
  return out;
}

/** The stand-in set: the most pressing tasks, each as a session in its project's folder or the first folder. */
export function fromTasks(input: HomeInput): Recommendation[] {
  const home = input.folders[0];
  if (!home) return [];
  const rank = (t: HomeTask) =>
    (t.due_at ? new Date(t.due_at).getTime() : Number.MAX_SAFE_INTEGER) -
    (t.priority === "high" ? 2 * 86_400_000 : 0);
  return [...input.tasks]
    .sort((a, b) => rank(a) - rank(b))
    .filter((t) => !input.passed.some((x) => x.toLowerCase() === t.title.toLowerCase()))
    .slice(0, 4)
    .map((t) => {
      const f =
        input.folders.find((x) => t.project_id && x.id === `project:${t.project_id}`) ?? home;
      return {
        title: t.title.slice(0, 90),
        why: `${dueText(t.due_at, input.now).replace(/^./, (c) => c.toUpperCase())}, ${t.priority} priority.`,
        folder_id: f.id,
        directory: f.dir,
        folder_label: f.label,
        prompt: `Let's work on task #${t.id}: "${t.title}". Read what you need in this folder first, then tell me how you would do it before you start.`,
        task_ids: [t.id],
        effort: "focused" as const,
      };
    });
}

export interface RunClaude {
  (prompt: string): Promise<unknown>;
}

/** `claude -p` with no tools, no settings, no MCP, and no saved session: one structured answer. */
export function claudeRunner(claudeBin: string, cwd: string, timeoutMs = 120_000): RunClaude {
  return (prompt) =>
    new Promise((resolve, reject) => {
      if (!existsSync(cwd)) mkdirSync(cwd, { recursive: true });
      const args = [
        "-p",
        "--model",
        "sonnet",
        "--output-format",
        "json",
        "--json-schema",
        JSON.stringify(REC_SCHEMA),
        "--system-prompt",
        SYSTEM,
        "--tools",
        "",
        "--no-session-persistence",
        "--setting-sources",
        "",
        "--strict-mcp-config",
        "--disable-slash-commands",
      ];
      const env = { ...process.env };
      delete env["CLAUDE_CODE_OAUTH_TOKEN"];
      delete env["ANTHROPIC_API_KEY"];
      const child = spawn(claudeBin, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
      let out = "";
      let err = "";
      const timer = setTimeout(() => {
        child.kill("SIGTERM");
        reject(new Error("Claude took longer than two minutes"));
      }, timeoutMs);
      child.stdout.on("data", (b: Buffer) => (out += b.toString()));
      child.stderr.on("data", (b: Buffer) => (err += b.toString()));
      child.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        try {
          const j = JSON.parse(out) as {
            is_error?: boolean;
            structured_output?: unknown;
            result?: string;
          };
          if (j.is_error || code !== 0)
            return reject(
              new Error(
                String(j.result ?? err)
                  .split("\n")[0]
                  ?.slice(0, 200) || `claude exited ${code}`,
              ),
            );
          resolve(j.structured_output);
        } catch {
          reject(new Error((err || out).split("\n")[0]?.slice(0, 200) || `claude exited ${code}`));
        }
      });
      child.stdin.end(prompt);
    });
}

/** The kept set, one run of Claude at a time, and the stand-in until a run lands. */
export class HomeRecommender {
  private cache: HomeRecs;
  private running: Promise<void> | null = null;
  private failedAt = 0;

  constructor(
    private readonly file: string,
    private readonly run: RunClaude,
    private readonly log: (o: Record<string, unknown>, msg: string) => void = () => undefined,
  ) {
    this.cache = {
      at: null,
      source: "tasks",
      input_hash: null,
      recommendations: [],
      error: null,
      refreshing: false,
    };
    try {
      if (existsSync(file))
        this.cache = {
          ...this.cache,
          ...(JSON.parse(readFileSync(file, "utf8")) as HomeRecs),
          refreshing: false,
        };
    } catch {
      /* a damaged file is replaced at the next run */
    }
  }

  /** The last set made, without starting a run (the Questions page reads it for its tasks). */
  latest(): Recommendation[] {
    return this.cache.recommendations;
  }

  /**
   * What the page shows now. A run starts on its own when there is none yet, when the inputs have
   * changed and the set is older than twenty minutes, or when it is older than six hours.
   */
  current(input: HomeInput, force = false): HomeRecs {
    const hash = inputHash(input);
    const age = this.cache.at ? input.now.getTime() - new Date(this.cache.at).getTime() : Infinity;
    const stale =
      this.cache.source !== "claude" ||
      age > 6 * 3600_000 ||
      (hash !== this.cache.input_hash && age > 20 * 60_000);
    // After a failure, wait ten minutes before trying on its own again; Refresh still tries at once.
    const resting = input.now.getTime() - this.failedAt < 10 * 60_000;
    if ((force || (stale && !resting)) && !this.running)
      this.running = this.refresh(input, hash).finally(() => (this.running = null));
    const recs =
      this.cache.source === "claude" && this.cache.recommendations.length
        ? this.cache.recommendations
        : fromTasks(input);
    return {
      ...this.cache,
      source:
        this.cache.source === "claude" && this.cache.recommendations.length ? "claude" : "tasks",
      recommendations: recs,
      refreshing: this.running !== null,
    };
  }

  /** For tests: wait for the run in flight. */
  async settled(): Promise<void> {
    await this.running;
  }

  private async refresh(input: HomeInput, hash: string): Promise<void> {
    const t0 = Date.now();
    try {
      const recs = validate(await this.run(buildPrompt(input)), input);
      if (!recs.length) throw new Error("Claude's answer had no usable sessions");
      this.cache = {
        at: input.now.toISOString(),
        source: "claude",
        input_hash: hash,
        recommendations: recs,
        error: null,
        refreshing: false,
      };
      this.log({ ms: Date.now() - t0, n: recs.length }, "home recommendations made");
    } catch (e) {
      this.failedAt = input.now.getTime();
      this.cache = { ...this.cache, error: e instanceof Error ? e.message : String(e) };
      this.log({ ms: Date.now() - t0, error: this.cache.error }, "home recommendations failed");
    }
    try {
      writeFileSync(this.file, `${JSON.stringify(this.cache, null, 2)}\n`, { mode: 0o600 });
    } catch {
      /* kept in memory until the next write */
    }
  }
}

export const HOME_CWD = (supportDir: string) => join(supportDir, "home-run");

/** The backend's goals snapshot as the few lines the recommender needs. */
export function rightNowLines(s: TodaySnapshot): string[] {
  const out: string[] = [];
  for (const g of s.goals ?? [])
    out.push(
      `Goal ${g.number}: ${g.title} (${g.measure}); this week ${g.week.actual} of ${g.week.target}, ${g.week.status}`,
    );
  if (s.morning?.one_thing) out.push(`Today's one thing: ${s.morning.one_thing}`);
  if (s.morning?.list.length) out.push(`Today's list: ${s.morning.list.join("; ")}`);
  if (s.waiting_on) out.push(`Waiting on: ${s.waiting_on}`);
  const due = (s.habits ?? []).filter((h) => !h.done_today).map((h) => h.name);
  if (due.length) out.push(`Habits not done today: ${due.join(", ")}`);
  return out;
}
