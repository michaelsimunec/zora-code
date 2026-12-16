// Docs: a local project's docs/ folder, read in Zora Code. A list of
// the documents on the left (the pinned ones and the project's links first, from folders.json),
// the document on the right: Markdown drawn from markdown.ts as elements, HTML in a sandboxed
// frame served by the service under its own policy (no scripts, an opaque origin), text as is.
// Read only: nothing here writes, and the service reads only inside docs/ (src/docs.ts).
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { ApiError, api, type DocFile, type DocsList, type DocsProject } from "./api";
import { relTime } from "./claude";
import { Icon } from "./icons";
import { linkTarget, parseMarkdown, type Block, type Inline } from "./markdown";
import { load, save } from "./prefs";
import { PanelToggle } from "./sheet";
import type { ThemeName } from "./theme";

/** The document to open: the one last read there if it is still listed, else the first pin, else a likely start. */
export function defaultDoc(
  list: Pick<DocsList, "files" | "pins">,
  saved: string | null,
): string | null {
  const have = new Set(list.files.map((f) => f.path));
  if (saved && have.has(saved)) return saved;
  if (list.pins[0]) return list.pins[0];
  for (const name of ["HANDOFF.md", "README.md", "index.md", "index.html"])
    if (have.has(name)) return name;
  return list.files[0]?.path ?? null;
}

/** The files by folder, top level first, in path order. */
export function groupDocs(files: DocFile[]): { folder: string; files: DocFile[] }[] {
  const out = new Map<string, DocFile[]>();
  for (const f of files) {
    const at = f.path.lastIndexOf("/");
    const folder = at < 0 ? "" : f.path.slice(0, at);
    out.set(folder, [...(out.get(folder) ?? []), f]);
  }
  return [...out.entries()]
    .sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)))
    .map(([folder, list]) => ({ folder, files: list }));
}

/** "research/s1a-direct-competitors.md" as "s1a-direct-competitors". */
export function docName(path: string): string {
  return (path.split("/").pop() ?? path).replace(/\.(md|markdown|html?|txt)$/i, "");
}

/** A link in a document to a file named from the project's root ("docs/x.md") still finds it. */
export function findDoc(path: string, have: Set<string>): string | null {
  if (have.has(path)) return path;
  if (path.startsWith("docs/") && have.has(path.slice(5))) return path.slice(5);
  return null;
}

const savedKey = (dir: string) => `zc.docs.file:${dir}`;

function Inlines({ c, ctx }: { c: Inline[]; ctx: Ctx }): preact.JSX.Element {
  return (
    <>
      {c.map((x, i) => {
        if (x.t === "text") return x.v;
        if (x.t === "br") return <br key={i} />;
        if (x.t === "code") return <code key={i}>{x.v}</code>;
        if (x.t === "link")
          return (
            <DocLink key={i} href={x.href} ctx={ctx}>
              <Inlines c={x.c} ctx={ctx} />
            </DocLink>
          );
        const Tag = x.t;
        return (
          <Tag key={i}>
            <Inlines c={x.c} ctx={ctx} />
          </Tag>
        );
      })}
    </>
  );
}

interface Ctx {
  from: string;
  have: Set<string>;
  open: (path: string, hash?: string) => void;
  jump: (id: string) => void;
}

function DocLink({ href, ctx, children }: { href: string; ctx: Ctx; children: ComponentChildren }) {
  const t = linkTarget(href, ctx.from);
  if (t.kind === "web")
    return (
      <a href={t.url} target="_blank" rel="noopener noreferrer" title={t.url}>
        {children}
      </a>
    );
  if (t.kind === "anchor")
    return (
      <a href={`#doc-${t.id}`} onClick={(e) => (e.preventDefault(), ctx.jump(t.id))}>
        {children}
      </a>
    );
  const found = t.kind === "doc" ? findDoc(t.path, ctx.have) : null;
  if (t.kind === "doc" && found)
    return (
      <a
        href={`#${found}`}
        title={found}
        onClick={(e) => (e.preventDefault(), ctx.open(found, t.hash))}
      >
        {children}
      </a>
    );
  return (
    <span class="docs-deadlink" title={`${href} is outside docs/ or missing`}>
      {children}
    </span>
  );
}

function Blocks({ blocks, ctx }: { blocks: Block[]; ctx: Ctx }): preact.JSX.Element {
  return (
    <>
      {blocks.map((b, i) => {
        switch (b.t) {
          case "h": {
            const H = `h${Math.min(6, b.level)}` as "h1";
            return (
              <H key={i} id={`doc-${b.id}`}>
                <Inlines c={b.c} ctx={ctx} />
              </H>
            );
          }
          case "p":
            return (
              <p key={i}>
                <Inlines c={b.c} ctx={ctx} />
              </p>
            );
          case "code":
            return (
              <pre key={i} data-lang={b.lang || undefined}>
                <code>{b.v}</code>
              </pre>
            );
          case "quote":
            return (
              <blockquote key={i}>
                <Blocks blocks={b.c} ctx={ctx} />
              </blockquote>
            );
          case "hr":
            return <hr key={i} />;
          case "list": {
            const items = b.items.map((it, k) => (
              <li key={k} data-task={it.task === null ? undefined : it.task ? "done" : "open"}>
                {it.task !== null && (
                  <span class="docs-box" aria-label={it.task ? "Done" : "Open"}>
                    {it.task && <Icon name="check" size={11} />}
                  </span>
                )}
                {/* A one-paragraph item reads as a line, not as a paragraph with margins. */}
                {it.c.length === 1 && it.c[0]?.t === "p" ? (
                  <Inlines c={it.c[0].c} ctx={ctx} />
                ) : (
                  <Blocks blocks={it.c} ctx={ctx} />
                )}
              </li>
            ));
            return b.ordered ? (
              <ol key={i} start={b.start}>
                {items}
              </ol>
            ) : (
              <ul key={i}>{items}</ul>
            );
          }
          case "table":
            return (
              <div class="docs-table" key={i}>
                <table>
                  <thead>
                    <tr>
                      {b.head.map((c, k) => (
                        <th key={k} style={b.align[k] ? { textAlign: b.align[k] } : undefined}>
                          <Inlines c={c} ctx={ctx} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((r, j) => (
                      <tr key={j}>
                        {r.map((c, k) => (
                          <td key={k} style={b.align[k] ? { textAlign: b.align[k] } : undefined}>
                            <Inlines c={c} ctx={ctx} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
        }
      })}
    </>
  );
}

function Markdown({ text, ctx }: { text: string; ctx: Ctx }) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  return (
    <article class="docs-md">
      <Blocks blocks={blocks} ctx={ctx} />
    </article>
  );
}

function why(e: unknown): string {
  // A page newer than the running service: the docs routes come with the next restart.
  if (e instanceof ApiError && e.status === 404 && e.message === "not found")
    return "This build of Zora Code is not running yet. Restart Zora Code from the sidebar card to load Docs.";
  return e instanceof Error ? e.message : String(e);
}

export interface DocsSheetProps {
  /** The project to show; null picks the first one with docs. */
  dir: string | null;
  theme: ThemeName;
  sidebar: boolean;
  onShowSidebar: () => void;
  panel: boolean;
  onTogglePanel: () => void;
  onPickProject: (dir: string) => void;
}

export function DocsSheet(p: DocsSheetProps) {
  const [projects, setProjects] = useState<DocsProject[] | null>(null);
  const [list, setList] = useState<DocsList | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [doc, setDoc] = useState<{ path: string; text: string; mtime: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const read = useRef<HTMLDivElement>(null);
  const pendingHash = useRef<string>("");

  useEffect(() => {
    api
      .docsProjects()
      .then((r) => setProjects(r.projects))
      .catch((e: unknown) => {
        setProjects([]);
        setError(why(e));
      });
  }, []);
  const dir =
    p.dir && projects?.some((x) => x.path === p.dir) ? p.dir : (projects?.[0]?.path ?? null);

  const loadList = useCallback(
    (keep: boolean) => {
      if (!dir) return;
      api
        .docsList(dir)
        .then((l) => {
          setList(l);
          setError(null);
          if (!keep) setFile(defaultDoc(l, load<string | null>(savedKey(dir), null)));
        })
        .catch((e: unknown) => setError(why(e)));
    },
    [dir],
  );
  useEffect(() => {
    setList(null);
    setDoc(null);
    setFile(null);
    setFilter("");
    loadList(false);
  }, [loadList]);

  const meta = list?.files.find((f) => f.path === file) ?? null;
  // The text of a Markdown or text document, read again when the file on disk changes.
  useEffect(() => {
    if (!dir || !meta || meta.kind === "html") {
      setDoc(null);
      return;
    }
    let gone = false;
    api
      .docsFile(dir, meta.path)
      .then((d) => !gone && setDoc(d))
      .catch((e: unknown) => !gone && setError(why(e)));
    return () => {
      gone = true;
    };
  }, [dir, meta?.path, meta?.mtime, meta?.kind]);

  // A document edited while it is open shows the edit: the list is read again every half minute.
  useEffect(() => {
    const t = setInterval(() => !document.hidden && loadList(true), 30_000);
    return () => clearInterval(t);
  }, [loadList]);

  const open = useCallback(
    (path: string, hash = "") => {
      setFile(path);
      pendingHash.current = hash;
      if (dir) save(savedKey(dir), path);
      read.current?.scrollTo({ top: 0 });
    },
    [dir],
  );
  const jump = useCallback((id: string) => {
    const el = read.current?.querySelector(`[id="doc-${CSS.escape(id)}"]`);
    el?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, []);
  useEffect(() => {
    if (doc && doc.path === file && pendingHash.current) {
      jump(pendingHash.current);
      pendingHash.current = "";
    }
  }, [doc, file, jump]);

  const have = useMemo(() => new Set(list?.files.map((f) => f.path) ?? []), [list]);
  const needle = filter.trim().toLowerCase();
  const shown = (list?.files ?? []).filter((f) => !needle || f.path.toLowerCase().includes(needle));
  const pins = (list?.pins ?? [])
    .map((x) => list?.files.find((f) => f.path === x))
    .filter((f): f is DocFile => !!f);
  const ctx: Ctx = { from: file ?? "", have, open, jump };
  const label = projects?.find((x) => x.path === dir)?.label ?? "";

  const row = (f: DocFile, full: boolean) => (
    <button
      key={f.path}
      class="docs-item"
      aria-current={f.path === file}
      title={`docs/${f.path}\nChanged ${relTime(f.mtime)}`}
      onClick={() => open(f.path)}
    >
      <Icon name={f.kind === "html" ? "palette" : "file"} size={13} />
      <span class="ell">{full ? f.path : docName(f.path)}</span>
    </button>
  );

  return (
    <section class="sheet home-sheet docs-sheet" aria-label="Docs">
      <div class="titlebar">
        {!p.sidebar && (
          <button
            class="icon-btn"
            aria-label="Show the sidebar (⌘B)"
            title="Show the sidebar  ⌘B"
            onClick={p.onShowSidebar}
          >
            <Icon name="sidebar" />
          </button>
        )}
        <h1>Docs</h1>
        {projects && projects.length > 1 ? (
          <select
            class="select docs-project"
            aria-label="Project"
            value={dir ?? ""}
            onChange={(e) => p.onPickProject((e.target as HTMLSelectElement).value)}
          >
            {projects.map((x) => (
              <option key={x.path} value={x.path}>
                {x.label}
              </option>
            ))}
          </select>
        ) : (
          label && <span class="muted">{label}</span>
        )}
        <span class="grow" />
        {meta && (
          <span class="where" title={`${dir}/docs/${meta.path}`}>
            docs/{meta.path} · {relTime(meta.mtime)}
          </span>
        )}
        <button
          class="icon-btn"
          aria-label="Read again"
          title="Read the folder and the document again"
          onClick={() => loadList(true)}
        >
          <Icon name="refresh" />
        </button>
        {!p.panel && <PanelToggle open={p.panel} onToggle={p.onTogglePanel} />}
      </div>
      <div class="docs">
        <nav class="docs-nav" aria-label="Documents">
          {list && list.files.length > 10 && (
            <label class="sb-search docs-filter">
              <Icon name="search" size={14} />
              <input
                value={filter}
                placeholder="Filter documents"
                aria-label="Filter documents"
                onInput={(e) => setFilter((e.target as HTMLInputElement).value)}
                onKeyDown={(e) => e.key === "Escape" && setFilter("")}
              />
            </label>
          )}
          {!needle && pins.length > 0 && (
            <div class="docs-sec">
              <span class="eyebrow">Pinned</span>
              {pins.map((f) => row(f, false))}
            </div>
          )}
          {!needle && list && list.links.length > 0 && (
            <div class="docs-sec">
              <span class="eyebrow">Links</span>
              {list.links.map((l) => (
                <a
                  key={l.url}
                  class="docs-item"
                  href={l.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`${l.url}\nOpens in the browser`}
                >
                  <Icon name="external" size={13} />
                  <span class="ell">{l.label}</span>
                </a>
              ))}
            </div>
          )}
          {needle ? (
            <div class="docs-sec">
              <span class="eyebrow">{shown.length ? `${shown.length} found` : "None found"}</span>
              {shown.map((f) => row(f, true))}
            </div>
          ) : (
            groupDocs(shown).map((g) => (
              <div class="docs-sec" key={g.folder}>
                <span class="eyebrow">{g.folder || "docs"}</span>
                {g.files.map((f) => row(f, false))}
              </div>
            ))
          )}
          {list?.capped && (
            <span class="muted home-small">Only the first 2,000 documents are listed.</span>
          )}
        </nav>
        <div class="docs-read" ref={read} data-frame={meta?.kind === "html" ? "" : undefined}>
          {error && (
            <div class="note warn">
              <Icon name="alert" size={14} />
              <span>{error}</span>
            </div>
          )}
          {projects && projects.length === 0 && !error && (
            <div class="q-empty">No folder in the list has a docs folder.</div>
          )}
          {list && list.files.length === 0 && (
            <div class="q-empty">The docs folder has no Markdown, HTML, or text files.</div>
          )}
          {meta?.kind === "html" && dir && (
            <iframe
              key={`${meta.path}:${meta.mtime}`}
              class="docs-frame"
              title={docName(meta.path)}
              src={`/docs/page?dir=${encodeURIComponent(dir)}&path=${encodeURIComponent(meta.path)}`}
              sandbox="allow-popups allow-popups-to-escape-sandbox"
              referrerpolicy="no-referrer"
              style={{ colorScheme: p.theme }}
            />
          )}
          {meta &&
            meta.kind !== "html" &&
            doc?.path === meta.path &&
            (meta.kind === "md" ? (
              <Markdown text={doc.text} ctx={ctx} />
            ) : (
              <pre class="docs-text">{doc.text}</pre>
            ))}
        </div>
      </div>
    </section>
  );
}
