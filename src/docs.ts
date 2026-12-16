// Docs: a listed folder's docs/ folder, read in Zora Code.
// Read only, and only inside docs/: no path that climbs out, no symlink anywhere on the way (the
// walk skips them and a read refuses them), no hidden file, nothing that looks like a secret, and
// only the kinds the view renders (Markdown, HTML, plain text). HTML goes out as its own page with
// a sandbox policy, so a document runs in an opaque origin and cannot reach Zora Code's data.
import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { extname, isAbsolute, join, sep } from "node:path";

export type DocKind = "md" | "html" | "text";

export interface DocFile {
  /** Relative to docs/, with forward slashes. */
  path: string;
  kind: DocKind;
  size: number;
  mtime: string;
}

export interface DocsLink {
  label: string;
  url: string;
}

/** The optional `docs` field of a folder in folders.json: files pinned at the top, and links. */
export interface DocsConfig {
  pins?: string[];
  links?: DocsLink[];
}

const KINDS: Record<string, DocKind> = {
  ".md": "md",
  ".markdown": "md",
  ".html": "html",
  ".htm": "html",
  ".txt": "text",
};
const SKIP = new Set(["node_modules", "dist", "build", "__pycache__"]);
/** A name with one of these words as a whole part is never listed or served. */
const SECRET =
  /(^|[._-])(env|secrets?|credentials?|passwords?|passwd|private[._-]?key|id_rsa|id_ed25519)([._-]|$)/i;
const CAP = 2000;
export const MAX_DOC_BYTES = 4 * 1024 * 1024;

export class DocsError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function real(p: string): string | null {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
}

function within(p: string, root: string): boolean {
  return p === root || p.startsWith(root.endsWith(sep) ? root : root + sep);
}

/** True for a name the view may show: not hidden, not secret looking. */
export function safeName(name: string): boolean {
  return !!name && !name.startsWith(".") && !SECRET.test(name);
}

export function kindOf(name: string): DocKind | null {
  return KINDS[extname(name).toLowerCase()] ?? null;
}

/** The project's docs/ folder, resolved, or null when there is none or it points outside the project. */
export function docsRoot(project: string): string | null {
  const proj = real(project);
  if (!proj) return null;
  const docs = join(proj, "docs");
  try {
    if (lstatSync(docs).isSymbolicLink() || !statSync(docs).isDirectory()) return null;
  } catch {
    return null;
  }
  const r = real(docs);
  return r && within(r, proj) && r !== proj ? r : null;
}

/** Every document under docs/, sorted, symlinks and hidden or secret looking names left out. */
export function listDocs(project: string): { files: DocFile[]; capped: boolean } {
  const root = docsRoot(project);
  if (!root) return { files: [], capped: false };
  const out: DocFile[] = [];
  const go = (dir: string, rel: string, depth: number): void => {
    if (depth > 8 || out.length >= CAP) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= CAP) return;
      if (!safeName(e.name) || e.isSymbolicLink()) continue;
      const p = join(dir, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) go(p, r, depth + 1);
        continue;
      }
      const kind = kindOf(e.name);
      if (!e.isFile() || !kind) continue;
      try {
        const st = statSync(p);
        out.push({ path: r, kind, size: st.size, mtime: st.mtime.toISOString() });
      } catch {
        /* gone between the listing and the stat */
      }
    }
  };
  go(root, "", 0);
  out.sort((a, b) => a.path.localeCompare(b.path));
  return { files: out, capped: out.length >= CAP };
}

/** "docs/roadmap.html" or "roadmap.html" as the path inside docs/, or null when it is not a plain one. */
export function cleanRel(rel: string): string | null {
  let r = rel.trim().replace(/\\/g, "/");
  if (!r || r.includes("\0") || isAbsolute(r) || r.startsWith("/")) return null;
  if (r.startsWith("docs/")) r = r.slice(5);
  const parts = r.split("/");
  if (parts.some((s) => !s || s === "." || s === ".." || !safeName(s))) return null;
  return parts.join("/");
}

/**
 * The absolute path of a document inside docs/, or a DocsError: 404 when there is no such
 * document, 403 when the path climbs out, passes a symlink, or names something it may not serve.
 */
export function resolveDoc(
  project: string,
  rel: string,
): { file: string; path: string; kind: DocKind } {
  const root = docsRoot(project);
  if (!root) throw new DocsError("this folder has no docs folder", 404);
  const clean = cleanRel(rel);
  if (!clean) throw new DocsError("that path is not allowed", 403);
  const kind = kindOf(clean);
  if (!kind) throw new DocsError("only Markdown, HTML, and text files are shown", 403);
  const file = join(root, ...clean.split("/"));
  // The resolved path must be the very path asked for: a symlink anywhere on the way changes it.
  const r = real(file);
  if (!r) throw new DocsError("no such document", 404);
  if (r !== file || !within(r, root)) throw new DocsError("that path is not allowed", 403);
  const st = statSync(r);
  if (!st.isFile()) throw new DocsError("no such document", 404);
  if (st.size > MAX_DOC_BYTES) throw new DocsError("that document is too large to show", 413);
  return { file: r, path: clean, kind };
}

export function readDoc(
  project: string,
  rel: string,
): { path: string; kind: DocKind; text: string; mtime: string } {
  const d = resolveDoc(project, rel);
  return {
    path: d.path,
    kind: d.kind,
    text: readFileSync(d.file, "utf8"),
    mtime: statSync(d.file).mtime.toISOString(),
  };
}

/** The config from folders.json, with only what is shaped right: plain paths and web links. */
export function docsConfig(raw: unknown): DocsConfig | null {
  if (typeof raw !== "object" || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const pins = (Array.isArray(o["pins"]) ? o["pins"] : [])
    .filter((p): p is string => typeof p === "string")
    .map((p) => cleanRel(p))
    .filter((p): p is string => p !== null && kindOf(p) !== null)
    .slice(0, 20);
  const links = (Array.isArray(o["links"]) ? o["links"] : [])
    .filter((l): l is Record<string, unknown> => typeof l === "object" && l !== null)
    .filter((l) => typeof l["url"] === "string" && /^https:\/\/[^\s]+$/i.test(l["url"]))
    .map((l) => ({
      label:
        typeof l["label"] === "string" && l["label"].trim()
          ? l["label"].trim().slice(0, 60)
          : String(l["url"]),
      url: String(l["url"]),
    }))
    .slice(0, 12);
  if (!pins.length && !links.length) return null;
  return { ...(pins.length ? { pins } : {}), ...(links.length ? { links } : {}) };
}

/** The policy an HTML document is served under: its own opaque origin, no scripts, fonts and images from the web. */
export function docPagePolicy(port: number): string {
  return [
    "sandbox allow-popups allow-popups-to-escape-sandbox",
    "default-src 'none'",
    "style-src 'unsafe-inline' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com data:",
    "img-src data: https:",
    `frame-ancestors 'self' http://127.0.0.1:${port}`,
    "form-action 'none'",
  ].join("; ");
}

/** The document with its links sent to a new window (the shell opens those in the browser). */
export function docPageHtml(html: string): string {
  const base = '<base target="_blank">';
  const head = /<head(\s[^>]*)?>/i.exec(html);
  if (head)
    return (
      html.slice(0, head.index + head[0].length) + base + html.slice(head.index + head[0].length)
    );
  return base + html;
}
