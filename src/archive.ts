// What an ended session leaves behind: its screen, saved next to the database, so the
// session can be reopened with its output above the new one and read long after it ended. One file
// per session, the newest 200 kept.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const KEEP = 200;

export function archiveDir(supportDir: string): string {
  return join(supportDir, "sessions");
}

export function saveScreen(supportDir: string, id: number, screen: string, max = 256 * 1024): void {
  if (!screen.trim()) return;
  const dir = archiveDir(supportDir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, `${id}.log`), screen.length > max ? screen.slice(screen.length - max) : screen, { mode: 0o600 });
  prune(dir);
}

export function readScreen(supportDir: string, id: number): string | null {
  const file = join(archiveDir(supportDir), `${id}.log`);
  try {
    return existsSync(file) ? readFileSync(file, "utf8") : null;
  } catch {
    return null;
  }
}

function prune(dir: string): void {
  try {
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".log"))
      .map((f) => ({ f, at: statSync(join(dir, f)).mtimeMs }))
      .sort((a, b) => b.at - a.at);
    for (const { f } of files.slice(KEEP)) unlinkSync(join(dir, f));
  } catch {
    /* the next end prunes instead */
  }
}
