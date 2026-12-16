// The files the composer's "@" picker offers: in a git checkout, what git knows plus the untracked
// files it does not ignore (so .gitignore is respected exactly as git reads it); in any other
// folder, a walk that skips the usual heavy folders. Paths are relative to the session's folder,
// capped, and cached briefly.
import { execFile } from "node:child_process";
import { readdir } from "node:fs/promises";
import { join, relative } from "node:path";

const SKIP = new Set(["node_modules", ".git", ".next", "dist", "build", ".turbo", ".cache", "__pycache__", ".venv"]);
const CAP = 20_000;
const cache = new Map<string, { at: number; files: string[] }>();

function git(dir: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => execFile("git", ["-C", dir, ...args], { maxBuffer: 32 * 1024 * 1024, timeout: 8000 }, (err, stdout) => resolve(err ? null : stdout)));
}

async function walk(root: string): Promise<string[]> {
  const out: string[] = [];
  const go = async (d: string, depth: number): Promise<void> => {
    if (depth > 8 || out.length >= CAP) return;
    let entries;
    try {
      entries = await readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= CAP) return;
      if (e.name.startsWith(".") && e.name !== ".claude") continue;
      const p = join(d, e.name);
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) await go(p, depth + 1);
      } else out.push(relative(root, p));
    }
  };
  await go(root, 0);
  return out;
}

export async function listFiles(dir: string): Promise<{ files: string[]; source: "git" | "walk"; capped: boolean }> {
  const hit = cache.get(dir);
  if (hit && Date.now() - hit.at < 15_000) return { files: hit.files, source: "git", capped: hit.files.length >= CAP };
  const inRepo = (await git(dir, ["rev-parse", "--is-inside-work-tree"]))?.trim() === "true";
  let files: string[];
  let source: "git" | "walk";
  if (inRepo) {
    // Paths relative to the session's folder, which may sit below the repository's root.
    const out = (await git(dir, ["ls-files", "--cached", "--others", "--exclude-standard", "--", "."])) ?? "";
    files = out.split("\n").filter(Boolean).slice(0, CAP);
    source = "git";
  } else {
    files = await walk(dir);
    source = "walk";
  }
  cache.set(dir, { at: Date.now(), files });
  return { files, source, capped: files.length >= CAP };
}
