// The Ship size guard: Ship commits with `git add -A`, so any new file in the folder goes in, and a
// large export left in a folder by accident would reach the remote. Before a commit, this lists the
// new (untracked, not ignored) files and holds Ship when they look like an accident: one very large
// file, a very large number of files, or a very large total. The user then sees the list and can
// ship anyway. Limits are set high on purpose, so ordinary work (screenshots, a new feature folder)
// never trips it.
import { execFile } from "node:child_process";
import { lstatSync } from "node:fs";
import { join } from "node:path";

export const GUARD_LIMITS = {
  /** One new file larger than this holds Ship. */
  fileBytes: 25 * 1024 * 1024,
  /** More new files than this holds Ship. */
  files: 500,
  /** New files adding up to more than this holds Ship. */
  totalBytes: 100 * 1024 * 1024,
};

export interface NewFile {
  path: string;
  bytes: number;
}

export interface ShipGuard {
  held: boolean;
  reasons: string[];
  count: number;
  total_bytes: number;
  /** The largest new files, biggest first, at most ten. */
  largest: NewFile[];
}

const mb = (n: number) => `${Math.round(n / (1024 * 1024))} MB`;

/** Pure: whether these new files should hold Ship, and why, in plain words. */
export function judgeNewFiles(files: NewFile[], limits = GUARD_LIMITS): ShipGuard {
  const total = files.reduce((s, f) => s + f.bytes, 0);
  const sorted = [...files].sort((a, b) => b.bytes - a.bytes);
  const big = sorted.filter((f) => f.bytes > limits.fileBytes);
  const reasons: string[] = [];
  if (big.length)
    reasons.push(
      `${big.length === 1 ? "A new file is" : `${big.length} new files are`} over ${mb(limits.fileBytes)} (largest ${big[0]!.path}, ${mb(big[0]!.bytes)})`,
    );
  if (files.length > limits.files)
    reasons.push(`${files.length} new files, more than ${limits.files}`);
  if (total > limits.totalBytes)
    reasons.push(`The new files add up to ${mb(total)}, more than ${mb(limits.totalBytes)}`);
  return {
    held: reasons.length > 0,
    reasons,
    count: files.length,
    total_bytes: total,
    largest: sorted.slice(0, 10),
  };
}

/** The folder's new files (untracked and not ignored) with their sizes; an empty list when git fails. */
export function newFiles(dir: string): Promise<NewFile[]> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["-C", dir, "ls-files", "--others", "--exclude-standard", "-z"],
      { timeout: 15_000, maxBuffer: 64 * 1024 * 1024 },
      (err, stdout) => {
        if (err) return resolve([]);
        const out: NewFile[] = [];
        for (const path of stdout.split("\0")) {
          if (!path) continue;
          try {
            out.push({ path, bytes: lstatSync(join(dir, path)).size });
          } catch {
            /* gone since git listed it */
          }
        }
        resolve(out);
      },
    );
  });
}

export async function shipGuard(dir: string): Promise<ShipGuard> {
  return judgeNewFiles(await newFiles(dir));
}
