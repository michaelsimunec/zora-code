// The folders Zora Code offers: folders.json in the data folder. A session may start in a listed
// folder or anywhere inside one; this list is the only allowlist for where sessions run.
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, sep } from "node:path";
import { docsConfig, type DocsConfig } from "./docs.js";
import { asDomain, type Domain } from "./domain.js";

export interface Folder {
  path: string;
  label: string;
  /** The life domain it wears in the sidebar and on Home, set by hand in folders.json; none draws grey. */
  domain?: Domain;
  /** Files pinned at the top of its Docs page and links shown beside them, set by hand in folders.json. */
  docs?: DocsConfig;
}

function real(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
}

export class Folders {
  constructor(private readonly file: string) {}

  list(): Folder[] {
    let saved: Folder[] = [];
    try {
      const raw = JSON.parse(readFileSync(this.file, "utf8")) as { folders?: unknown };
      if (Array.isArray(raw.folders)) {
        saved = raw.folders
          .filter((f): f is { path: string; label?: unknown; domain?: unknown; docs?: unknown } => typeof f === "object" && f !== null && typeof (f as { path?: unknown }).path === "string")
          .map((f) => {
            const domain = typeof f.domain === "string" ? asDomain(f.domain) : null;
            const docs = docsConfig(f.docs);
            return { path: f.path, label: typeof f.label === "string" && f.label ? f.label : basename(f.path), ...(domain ? { domain } : {}), ...(docs ? { docs } : {}) };
          });
      }
    } catch {
      /* no file yet, or unreadable: no folders */
    }
    return saved;
  }

  private save(folders: Folder[]): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ folders }, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  add(path: string, label?: string): Folder[] {
    if (!isAbsolute(path)) throw new FolderError("the path must be absolute");
    if (!existsSync(path) || !statSync(path).isDirectory()) throw new FolderError("no such folder");
    const all = this.list();
    if (all.some((f) => real(f.path) === real(path))) return all;
    const next = [...all, { path, label: label?.trim() || basename(path) }];
    this.save(next);
    return next;
  }

  remove(index: number): Folder[] {
    const all = this.list();
    if (!Number.isInteger(index) || index < 0 || index >= all.length) throw new FolderError("no folder at that index");
    const next = all.filter((_, i) => i !== index);
    this.save(next);
    return next;
  }

  /** True when `dir` is a listed folder or inside one (symlinks resolved). */
  allows(dir: string): boolean {
    if (!isAbsolute(dir) || !existsSync(dir)) return false;
    const d = real(dir);
    return this.list().some((f) => {
      const r = real(f.path);
      return d === r || d.startsWith(r.endsWith(sep) ? r : r + sep);
    });
  }
}

export class FolderError extends Error {}
