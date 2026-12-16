// What a folder can do: the quick actions, the git line, and Ship follow the folder the active tab
// works in. The commands come from the folder itself: its package scripts and its package manager,
// its git remote, and a `.zora-code.json` beside them for anything the user wants to set by hand.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface FolderConfig {
  /** Replaces the detected checks (tests, typecheck, lint) in Ship. */
  checks?: string;
  /** Extra buttons for this folder, in order, after the detected ones. */
  actions?: { id: string; label: string; command: string; confirm?: string }[];
  /** What Ship runs after the push for this folder, when it has somewhere to go. */
  deploy?: { command: string; what?: string };
}

export interface Workspace {
  dir: string;
  /** pnpm, npm, yarn, or bun, from the lockfile; null when there is no package.json. */
  manager: string | null;
  scripts: Record<string, string>;
  git: boolean;
  remote: string | null;
  config: FolderConfig | null;
}

const KNOWN = ["test", "typecheck", "lint", "build", "dev", "start"] as const;

function readJson(file: string): Record<string, unknown> | null {
  try {
    return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function managerOf(dir: string): string | null {
  if (existsSync(join(dir, "pnpm-lock.yaml"))) return "pnpm";
  if (existsSync(join(dir, "bun.lockb")) || existsSync(join(dir, "bun.lock"))) return "bun";
  if (existsSync(join(dir, "yarn.lock"))) return "yarn";
  if (existsSync(join(dir, "package-lock.json"))) return "npm";
  return existsSync(join(dir, "package.json")) ? "npm" : null;
}

/** A folder's config file, with only the parts that are shaped right. */
export function readFolderConfig(dir: string): FolderConfig | null {
  const raw = readJson(join(dir, ".zora-code.json"));
  if (!raw) return null;
  const out: FolderConfig = {};
  if (typeof raw["checks"] === "string" && raw["checks"].trim()) out.checks = raw["checks"].trim();
  const actions = Array.isArray(raw["actions"]) ? raw["actions"] : [];
  const kept = actions
    .filter((a): a is Record<string, unknown> => typeof a === "object" && a !== null)
    .filter((a) => typeof a["id"] === "string" && /^[a-z][a-z0-9-]{0,20}$/.test(a["id"]) && typeof a["label"] === "string" && typeof a["command"] === "string" && a["command"].trim())
    .slice(0, 8)
    .map((a) => ({ id: a["id"] as string, label: String(a["label"]).slice(0, 24), command: String(a["command"]), ...(typeof a["confirm"] === "string" ? { confirm: String(a["confirm"]).slice(0, 300) } : {}) }));
  if (kept.length) out.actions = kept;
  const deploy = raw["deploy"] as Record<string, unknown> | undefined;
  if (deploy && typeof deploy["command"] === "string" && deploy["command"].trim()) out.deploy = { command: deploy["command"].trim(), ...(typeof deploy["what"] === "string" ? { what: String(deploy["what"]).slice(0, 300) } : {}) };
  return out;
}

export function readWorkspace(dir: string, remoteOf: (dir: string) => string | null): Workspace {
  const pkg = readJson(join(dir, "package.json"));
  const scriptsRaw = (pkg?.["scripts"] as Record<string, string> | undefined) ?? {};
  const scripts: Record<string, string> = {};
  for (const k of KNOWN) if (typeof scriptsRaw[k] === "string") scripts[k] = scriptsRaw[k];
  const git = existsSync(join(dir, ".git"));
  return { dir, manager: managerOf(dir), scripts, git, remote: git ? remoteOf(dir) : null, config: readFolderConfig(dir) };
}

export interface FolderAction {
  id: string;
  label: string;
  command: string;
  confirm: { title: string; body: string } | null;
}

/** The buttons a folder gets: what its scripts and its git can do, then anything its config adds. */
export function actionsFor(w: Workspace): FolderAction[] {
  const out: FolderAction[] = [];
  const run = (s: string) => `${w.manager ?? "npm"} ${w.manager === "npm" ? "run " : ""}${s}`;
  if (w.scripts["test"]) out.push({ id: "test", label: "Tests", command: run("test"), confirm: null });
  const checks = [w.scripts["typecheck"] ? run("typecheck") : null, w.scripts["lint"] ? run("lint") : null].filter(Boolean);
  if (checks.length) out.push({ id: "check", label: checks.length === 2 ? "Typecheck and lint" : w.scripts["typecheck"] ? "Typecheck" : "Lint", command: checks.join(" && "), confirm: null });
  if (w.scripts["build"]) out.push({ id: "build", label: "Build", command: run("build"), confirm: null });
  if (w.scripts["dev"]) out.push({ id: "dev", label: "Dev", command: run("dev"), confirm: null });
  if (w.git) {
    out.push({ id: "pull", label: "Pull", command: "git pull --ff-only", confirm: null });
    if (w.remote) out.push({ id: "push", label: "Push", command: "git push", confirm: { title: "Push?", body: `This sends this folder's new commits to ${w.remote}.` } });
  }
  for (const a of w.config?.actions ?? []) {
    if (out.some((x) => x.id === a.id)) continue;
    out.push({ id: a.id, label: a.label, command: a.command, confirm: a.confirm ? { title: `${a.label}?`, body: a.confirm } : null });
  }
  if (w.config?.deploy) out.push({ id: "deploy", label: "Deploy", command: w.config.deploy.command, confirm: { title: "Deploy?", body: w.config.deploy.what ?? "This runs this folder's own deploy command." } });
  return out;
}

/** What Ship runs as its checks here: the folder's own line, or its scripts, or nothing to check. */
export function checksFor(w: Workspace): string | null {
  if (w.config?.checks) return w.config.checks;
  const run = (s: string) => `${w.manager ?? "npm"} ${w.manager === "npm" ? "run " : ""}${s}`;
  const parts = [w.scripts["test"] ? run("test") : null, w.scripts["typecheck"] ? run("typecheck") : null, w.scripts["lint"] ? run("lint") : null].filter(Boolean);
  return parts.length ? parts.join(" && ") : null;
}
