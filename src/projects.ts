// The sidebar's projects. The backend's projects each have a folder under PROJECTS_DIR: README.md's
// heading, tasks.md's open tasks (a mirror of the backend's task list), and plan.md's milestones.
// The backend's own list adds the status and counts; when it cannot be reached, the folders alone
// still give the list. Local projects are the listed folders that are git repositories.
import { existsSync, readFileSync, statSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { BackendProject } from "./backend.js";
import type { Domain } from "./domain.js";

export interface ProjectTask {
  id: number | null;
  text: string;
  priority: string | null;
}

export interface Project {
  slug: string;
  title: string;
  dir: string;
  status: string | null;
  open_tasks: number;
  tasks: ProjectTask[];
  milestones: string[];
  suggestions: number | null;
  research_files: number | null;
  last_activity_at: string | null;
  /** Its life domain, the colour it wears on Home and in the sidebar; null until it is known. */
  domain: Domain | null;
  /** Archived in the backend: folded under Archived in the sidebar and left out of Home. */
  archived: boolean;
}

export interface LocalProject {
  path: string;
  label: string;
  branch: string | null;
}

export function readmeTitle(md: string, fallback: string): string {
  return /^#\s+(.+)$/m.exec(md)?.[1]?.trim() || fallback;
}

/** "- [ ] Write the GPX import (#104, normal)" under "## Open". */
export function openTasks(md: string): ProjectTask[] {
  const at = md.search(/^##\s+Open\s*$/m);
  if (at < 0) return [];
  const rest = md.slice(at).split("\n").slice(1);
  const out: ProjectTask[] = [];
  for (const line of rest) {
    if (/^##\s/.test(line)) break;
    const m = /^\s*[-*]\s+\[ \]\s+(.+?)\s*$/.exec(line);
    if (!m?.[1]) continue;
    const meta = /\s*\(#(\d+)(?:,\s*([a-z]+))?\)\s*$/.exec(m[1]);
    out.push({ id: meta?.[1] ? Number(meta[1]) : null, text: meta ? m[1].slice(0, meta.index).trim() : m[1], priority: meta?.[2] ?? null });
  }
  return out;
}

/** The numbered items under "## Milestones". */
export function milestones(md: string): string[] {
  const at = md.search(/^##\s+Milestones\s*$/m);
  if (at < 0) return [];
  const out: string[] = [];
  for (const line of md.slice(at).split("\n").slice(1)) {
    if (/^##\s/.test(line)) break;
    const m = /^\s*\d+\.\s+(.+?)\s*$/.exec(line);
    if (m?.[1]) out.push(m[1]);
  }
  return out;
}

async function text(file: string): Promise<string> {
  try {
    return await readFile(file, "utf8");
  } catch {
    return "";
  }
}

/**
 * Every project folder under the projects folder, merged with the backend's rows by slug. The
 * backend lists every project that is not removed, so when it answered, a folder it leaves out is
 * one removed in the backend and stays out here too.
 */
export async function backendProjects(root: string, listed: BackendProject[] | null): Promise<Project[]> {
  let dirs: string[];
  try {
    dirs = (await readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory() && !d.name.startsWith(".")).map((d) => d.name);
  } catch {
    dirs = [];
  }
  const bySlug = new Map((listed ?? []).map((p) => [p.slug, p]));
  if (listed) dirs = dirs.filter((slug) => bySlug.has(slug));
  const out = await Promise.all(
    dirs.map(async (slug) => {
      const dir = join(root, slug);
      const [readme, tasksMd, plan] = await Promise.all([text(join(dir, "README.md")), text(join(dir, "tasks.md")), text(join(dir, "plan.md"))]);
      const tasks = openTasks(tasksMd);
      const d = bySlug.get(slug);
      return {
        slug,
        title: d?.title || readmeTitle(readme, slug),
        dir,
        status: d?.status ?? null,
        open_tasks: d?.open_tasks ?? tasks.length,
        tasks,
        milestones: milestones(plan),
        suggestions: d?.suggestions ?? null,
        research_files: d?.research_files ?? null,
        last_activity_at: d?.last_activity_at ?? null,
        domain: null,
        archived: d?.archived === true,
      } satisfies Project;
    }),
  );
  return out.sort((a, b) => (b.last_activity_at ?? "").localeCompare(a.last_activity_at ?? "") || a.title.localeCompare(b.title));
}

/** The branch a folder's git checkout is on, read from .git/HEAD without running git. */
export function gitBranch(dir: string): string | null {
  const head = join(dir, ".git", "HEAD");
  try {
    if (!existsSync(head) || !statSync(head).isFile()) return null;
    const ref = readFileSync(head, "utf8").trim();
    return /^ref: refs\/heads\/(.+)$/.exec(ref)?.[1] ?? ref.slice(0, 7);
  } catch {
    return null;
  }
}

export function localProjects(folders: { path: string; label: string }[]): LocalProject[] {
  return folders.filter((f) => existsSync(join(f.path, ".git"))).map((f) => ({ path: f.path, label: f.label || basename(f.path), branch: gitBranch(f.path) }));
}

/**
 * The prompt a project's first session opens with, placed in the composer for the user to edit,
 * never sent on its own. A folder with OPENING.md has its own opening instructions, so the long
 * paragraph gives way to one line.
 */
export function starterPrompt(p: Project): string {
  const first = `Let's work on the project "${p.title}".`;
  if (existsSync(join(p.dir, "OPENING.md"))) return `${first} Follow OPENING.md.`;
  const lines = [`${first} Its folder is ${p.dir}.`];
  if (p.milestones.length) lines.push("", "The plan's milestones:", ...p.milestones.map((m, i) => `${i + 1}. ${m}`));
  if (p.tasks.length) lines.push("", "Open tasks:", ...p.tasks.map((t) => `- ${t.text}${t.id ? ` (#${t.id}${t.priority ? `, ${t.priority}` : ""})` : ""}`));
  lines.push("", "Read README.md, plan.md, tasks.md, decisions.md, and log.md first, then tell me where the project stands and what you would do next. tasks.md is a mirror of the task list, so change tasks in the assistant rather than in that file.");
  return lines.join("\n");
}
