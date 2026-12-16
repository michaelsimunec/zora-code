// The git glance: a folder's branch, how far it is ahead of or behind its upstream (as of
// the last fetch; the glance never fetches), the changed files, and the last commit. Read with
// `git status --porcelain=v2 --branch` and `git log -1`, cached for five seconds per folder.
import { execFile } from "node:child_process";

export interface GitChange {
  path: string;
  /** M modified, A added, D deleted, R renamed, U conflicted, ? untracked. */
  code: string;
}

export interface GitGlance {
  dir: string;
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  changed: GitChange[];
  last: { hash: string; subject: string; at: string } | null;
  at: string;
}

function git(dir: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile("git", ["-C", dir, ...args], { timeout: 4000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => resolve(err ? null : stdout));
  });
}

/** `git status --porcelain=v2 --branch` read into the glance's fields. */
export function parseStatus(out: string): Pick<GitGlance, "branch" | "upstream" | "ahead" | "behind" | "changed"> {
  let branch: string | null = null;
  let upstream: string | null = null;
  let ahead = 0;
  let behind = 0;
  const changed: GitChange[] = [];
  for (const line of out.split("\n")) {
    if (!line) continue;
    if (line.startsWith("# branch.head ")) branch = line.slice(14) === "(detached)" ? null : line.slice(14);
    else if (line.startsWith("# branch.upstream ")) upstream = line.slice(18);
    else if (line.startsWith("# branch.ab ")) {
      const m = /\+(\d+) -(\d+)/.exec(line);
      ahead = Number(m?.[1] ?? 0);
      behind = Number(m?.[2] ?? 0);
    } else if (line.startsWith("? ")) changed.push({ path: line.slice(2), code: "?" });
    else if (/^[12u] /.test(line)) {
      const f = line.split(" ");
      const xy = f[1] ?? "..";
      const skip = line[0] === "1" ? 8 : line[0] === "2" ? 9 : 10;
      const path = f.slice(skip).join(" ").split("\t")[0] ?? "";
      const code = line[0] === "u" ? "U" : xy[0] !== "." ? (xy[0] as string) : (xy[1] as string);
      changed.push({ path, code: code === "C" ? "A" : code === "T" ? "M" : code });
    }
  }
  return { branch, upstream, ahead, behind, changed };
}

const cache = new Map<string, { at: number; g: GitGlance | null }>();

export async function gitGlance(dir: string, maxAgeMs = 5000): Promise<GitGlance | null> {
  const hit = cache.get(dir);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.g;
  const [status, log] = await Promise.all([git(dir, ["status", "--porcelain=v2", "--branch", "--untracked-files=normal"]), git(dir, ["log", "-1", "--format=%h%x1f%s%x1f%cI"])]);
  let g: GitGlance | null = null;
  if (status !== null) {
    const [hash, subject, at] = (log ?? "").trim().split("\x1f");
    g = { dir, ...parseStatus(status), last: hash && subject !== undefined && at ? { hash, subject, at } : null, at: new Date().toISOString() };
  }
  if (cache.size > 50) cache.clear();
  cache.set(dir, { at: Date.now(), g });
  return g;
}

/**
 * What a deploy would carry: the files changed but not committed, and the files in commits that
 * are not on the upstream yet. A clean tree with commits waiting still needs the deploy their
 * files ask for, which is why both are read.
 */
export async function pendingFiles(dir: string): Promise<{ uncommitted: string[]; unpushed: string[]; all: string[] }> {
  const g = await gitGlance(dir, 0);
  const uncommitted = (g?.changed ?? []).map((c) => c.path);
  const out = g?.upstream ? await git(dir, ["diff", "--name-only", `${g.upstream}...HEAD`]) : null;
  const unpushed = (out ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  return { uncommitted, unpushed, all: [...new Set([...uncommitted, ...unpushed])] };
}

/** The folder's push target, or null when it has no origin yet. */
export async function remoteUrl(dir: string): Promise<string | null> {
  const out = await git(dir, ["remote", "get-url", "origin"]);
  return out?.trim() ? out.trim() : null;
}

/** The summary line of `git diff --stat HEAD`: what is changed and not yet committed. */
export async function diffSummary(dir: string): Promise<string | null> {
  const out = await git(dir, ["diff", "--stat", "HEAD"]);
  const last = out?.trim().split("\n").pop()?.trim();
  return last && /changed/.test(last) ? last : null;
}
