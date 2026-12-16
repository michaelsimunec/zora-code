// Which project or folder each session sits under in the sidebar, and what is left over as
// "not open". Pure, so the tests can pin it down.
import type { Folder, Projects, SessionView } from "./api";
import { domainAt, type Hue } from "./domain";

export interface GroupItem {
  id: number;
  open: boolean;
}

export interface Group {
  key: string;
  kind: "project" | "local" | "other";
  label: string;
  sub: string | null;
  dir: string;
  letter: string;
  /** Its life domain's name and hue, the same as on Home; null draws a grey tile. */
  hue: Hue | null;
  branch: string | null;
  items: GroupItem[];
  /** Newest session start, for ordering. */
  newest: string;
}

export interface ClosedEntry {
  key: string;
  kind: "project" | "local";
  label: string;
  sub: string;
  dir: string;
  letter: string;
  hue: Hue | null;
  /** The newest session started in it, for "2 d ago". */
  last: string | null;
  slug?: string;
  /** Archived in the backend: listed under the folded Archived line, not with the rest. */
  archived?: boolean;
}

function letterOf(label: string): string {
  return (/[A-Za-z0-9]/.exec(label)?.[0] ?? "?").toUpperCase();
}

function inside(dir: string, root: string): boolean {
  return dir === root || dir.startsWith(root.endsWith("/") ? root : `${root}/`);
}

// Words a folder name spells in capitals or its own way, for niceName.
const SPELLED: Record<string, string> = {
  ai: "AI", api: "API", cli: "CLI", crm: "CRM", css: "CSS", dm: "DM", dms: "DMs", geo: "GEO", html: "HTML",
  ios: "iOS", js: "JS", llm: "LLM", mcp: "MCP", mlb: "MLB", pdf: "PDF", seo: "SEO", ts: "TS", ugc: "UGC",
  ui: "UI", url: "URL", ux: "UX",
};
const SMALL = new Set(["a", "an", "and", "as", "at", "by", "for", "in", "of", "on", "or", "the", "to", "via", "with"]);

/**
 * A folder or slug as a person would write it: "budget-cli" becomes "Budget CLI".
 * A name that already has spaces or capitals is someone's own choice and stays as it is.
 */
export function niceName(raw: string): string {
  const name = raw.trim();
  if (!name || /\s/.test(name) || /[A-Z]/.test(name)) return name;
  return name
    .split(/[-_.]+/)
    .filter(Boolean)
    .map((w, i) => SPELLED[w] ?? (i > 0 && SMALL.has(w) ? w : w[0]!.toUpperCase() + w.slice(1)))
    .join(" ");
}

/** A project title short enough for the sidebar: before a " via ", " with ", or colon. */
export function shortTitle(title: string): string {
  const cut = title.split(/\s+(?:via|with|using)\s+|:\s/)[0] ?? title;
  return cut.length > 34 ? `${cut.slice(0, 33)}…` : cut;
}

interface Where {
  key: string;
  kind: Group["kind"];
  label: string;
  sub: string | null;
  dir: string;
  branch: string | null;
}

/** A listed folder's name: its label made readable. */
export function folderName(f: Folder): string {
  return niceName(f.label);
}

export function placeOf(dir: string, folders: Folder[], projects: Projects | null): Where {
  const zp = projects?.projects.find((p) => inside(dir, p.dir));
  if (zp) return { key: `project:${zp.slug}`, kind: "project", label: shortTitle(niceName(zp.title)), sub: zp.title, dir: zp.dir, branch: null };
  const best = folders.filter((f) => inside(dir, f.path)).sort((a, b) => b.path.length - a.path.length)[0];
  if (best) {
    const local = projects?.local.find((l) => l.path === best.path);
    return { key: `folder:${best.path}`, kind: "local", label: folderName(best), sub: best.path, dir: best.path, branch: local?.branch ?? null };
  }
  return { key: `other:${dir}`, kind: "other", label: niceName(dir.split("/").filter(Boolean).pop() ?? dir), sub: dir, dir, branch: null };
}

/**
 * The groups with sessions (open tabs first, then the detached ones), and the projects and folders
 * with none, which the sidebar lists as "not open" with their last session.
 */
export function buildGroups(o: { sessions: SessionView[]; openIds: number[]; folders: Folder[]; projects: Projects | null; lastByDir: Record<string, string> }): { groups: Group[]; closed: ClosedEntry[] } {
  const map = new Map<string, Group>();
  const byId = new Map(o.sessions.map((s) => [s.id, s]));
  const order = [...o.openIds.filter((id) => byId.has(id)), ...o.sessions.filter((s) => !o.openIds.includes(s.id)).map((s) => s.id)];
  for (const id of order) {
    const s = byId.get(id) as SessionView;
    const w = placeOf(s.directory, o.folders, o.projects);
    const hue = domainAt(w.dir, o.projects, o.folders);
    const g = map.get(w.key) ?? { ...w, letter: letterOf(w.label), hue, items: [], newest: s.started_at };
    g.items.push({ id, open: o.openIds.includes(id) });
    if (s.started_at > g.newest) g.newest = s.started_at;
    map.set(w.key, g);
  }
  // Newest session first.
  const groups = [...map.values()].sort((a, b) => b.newest.localeCompare(a.newest));
  const taken = new Set(groups.map((g) => g.key));
  const lastIn = (dir: string) =>
    Object.entries(o.lastByDir)
      .filter(([d]) => inside(d, dir))
      .map(([, at]) => at)
      .sort()
      .pop() ?? null;
  const closed: ClosedEntry[] = [];
  for (const p of o.projects?.projects ?? []) {
    const key = `project:${p.slug}`;
    if (taken.has(key)) continue;
    const last = lastIn(p.dir);
    const tasks = p.open_tasks ? `${p.open_tasks} open task${p.open_tasks === 1 ? "" : "s"}` : "no open tasks";
    const bits = [p.status ? p.status[0]?.toUpperCase() + p.status.slice(1) : null, tasks, p.suggestions ? `${p.suggestions} suggestion${p.suggestions === 1 ? "" : "s"}` : null].filter(Boolean) as string[];
    const sub = bits.join(" · ");
    closed.push({ key, kind: "project", label: shortTitle(niceName(p.title)), sub: sub[0]?.toUpperCase() + sub.slice(1), dir: p.dir, letter: letterOf(p.title), hue: domainAt(p.dir, o.projects, o.folders), last, slug: p.slug, archived: p.archived === true });
  }
  for (const f of o.folders) {
    const key = `folder:${f.path}`;
    if (taken.has(key)) continue;
    // A listed folder that is a project's own folder (or inside one) is that project's row already.
    if (o.projects?.projects.some((p) => inside(f.path, p.dir))) continue;
    const last = lastIn(f.path);
    const branch = o.projects?.local.find((l) => l.path === f.path)?.branch;
    closed.push({ key, kind: "local", label: folderName(f), sub: branch ? `On ${branch}` : last ? "Local folder" : "No sessions yet", dir: f.path, letter: letterOf(f.label), hue: domainAt(f.path, o.projects, o.folders), last });
  }
  return { groups, closed };
}

/**
 * A title without the markup a prompt carries: a pasted block's tags (whole, or cut off by the
 * title's length) and Claude Code's markers for an image or a collapsed paste.
 */
export function cleanTitle(title: string): string {
  return title
    .replace(/<\/?[A-Za-z][\w-]*(?:\s[^>]*)?(?:>|…?$)/g, " ")
    .replace(/\[(?:Image|Pasted text) #\d+[^\]]*\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** A session's name under its group: its own words, without the folder the group already shows. */
export function displayTitle(title: string, folder: string, kind: "claude" | "shell"): string {
  return ownTitle(title, folder) || (kind === "claude" ? "New conversation" : "Shell");
}

/** The session's own words, or "" when it has none yet: what the rename box starts with. */
export function ownTitle(title: string, folder: string): string {
  const prefix = `${folder}: `;
  const own = title === folder ? "" : cleanTitle(title.startsWith(prefix) ? title.slice(prefix.length) : title);
  if (!own || own === "…") return "";
  return own[0]!.toUpperCase() + own.slice(1);
}
