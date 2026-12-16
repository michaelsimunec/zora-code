// A small Markdown reader for the Docs page: headings, paragraphs, lists (nested, with task boxes),
// quotes, fenced code, tables, rules, and inline code, emphasis, strike, and links. It builds a
// tree that docs.tsx renders as elements, so nothing in a document is ever read as HTML; raw HTML
// in Markdown shows as its text. No library.

export type Inline =
  | { t: "text"; v: string }
  | { t: "code"; v: string }
  | { t: "strong" | "em" | "del"; c: Inline[] }
  | { t: "link"; href: string; c: Inline[] }
  | { t: "br" };

export type Align = "left" | "center" | "right" | null;

export interface ListItem {
  /** null for a plain item, true or false for a task box. */
  task: boolean | null;
  c: Block[];
}

export type Block =
  | { t: "h"; level: number; c: Inline[]; id: string }
  | { t: "p"; c: Inline[] }
  | { t: "code"; lang: string; v: string }
  | { t: "quote"; c: Block[] }
  | { t: "hr" }
  | { t: "list"; ordered: boolean; start: number; items: ListItem[] }
  | { t: "table"; align: Align[]; head: Inline[][]; rows: Inline[][][] };

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)/;
const HEADING = /^ {0,3}(#{1,6})(?:\s+(.*?))?\s*#*\s*$/;
const HR = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^ {0,3}>\s?/;
const MARKER = /^(\s*)([-*+]|\d{1,9}[.)])(\s+|$)(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

function indentOf(line: string): number {
  let n = 0;
  for (const ch of line) {
    if (ch === " ") n += 1;
    else if (ch === "\t") n += 4;
    else break;
  }
  return n;
}

function blank(line: string): boolean {
  return !line.trim();
}

/** Strips up to `n` columns of leading space. */
function dedent(line: string, n: number): string {
  let i = 0;
  let col = 0;
  while (i < line.length && col < n) {
    if (line[i] === " ") col += 1;
    else if (line[i] === "\t") col += 4;
    else break;
    i += 1;
  }
  return line.slice(i);
}

function isTableStart(lines: string[], i: number): boolean {
  const a = lines[i] ?? "";
  const b = lines[i + 1] ?? "";
  return a.includes("|") && TABLE_SEP.test(b) && b.includes("-");
}

function startsBlock(lines: string[], i: number): boolean {
  const l = lines[i] ?? "";
  return (
    HEADING.test(l) ||
    FENCE.test(l) ||
    QUOTE.test(l) ||
    HR.test(l) ||
    MARKER.test(l) ||
    isTableStart(lines, i)
  );
}

/** "Talkset: the plan" as "talkset-the-plan", the way GitHub names a heading's anchor. */
export function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s/g, "-");
}

export function plainText(c: Inline[]): string {
  return c
    .map((x) => (x.t === "text" || x.t === "code" ? x.v : x.t === "br" ? " " : plainText(x.c)))
    .join("");
}

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  let tick = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\" && s[i + 1] === "|") {
      cur += "|";
      i += 1;
    } else if (ch === "`") {
      tick = !tick;
      cur += ch;
    } else if (ch === "|" && !tick) {
      cells.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function parseList(lines: string[], start: number): { block: Block; next: number } {
  const first = MARKER.exec(lines[start] ?? "");
  const base = indentOf(first?.[1] ?? "");
  const ordered = /\d/.test(first?.[2] ?? "");
  const items: ListItem[] = [];
  let i = start;
  while (i < lines.length) {
    const m = MARKER.exec(lines[i] ?? "");
    if (!m || indentOf(m[1] ?? "") !== base || /\d/.test(m[2] ?? "") !== ordered) break;
    const contentIndent = base + (m[2] ?? "").length + Math.max(1, (m[3] ?? " ").length);
    const body: string[] = [m[4] ?? ""];
    i += 1;
    while (i < lines.length) {
      const l = lines[i] ?? "";
      if (blank(l)) {
        // A blank line keeps the item open only when what follows is indented under it.
        let j = i;
        while (j < lines.length && blank(lines[j] ?? "")) j += 1;
        if (j < lines.length && indentOf(lines[j] ?? "") > base) {
          for (; i < j; i++) body.push("");
          continue;
        }
        break;
      }
      if (indentOf(l) > base) {
        body.push(dedent(l, contentIndent));
        i += 1;
        continue;
      }
      // A lazy line carries the paragraph on, unless it starts something else.
      if (!blank(body[body.length - 1] ?? "") && !startsBlock(lines, i)) {
        body.push(l.trim());
        i += 1;
        continue;
      }
      break;
    }
    let task: boolean | null = null;
    const box = /^\[([ xX])\]\s+/.exec(body[0] ?? "");
    if (box) {
      task = box[1] !== " ";
      body[0] = (body[0] ?? "").slice(box[0].length);
    }
    items.push({ task, c: parseBlocks(body) });
    // Blank lines between items of the same list.
    let j = i;
    while (j < lines.length && blank(lines[j] ?? "")) j += 1;
    const n = MARKER.exec(lines[j] ?? "");
    if (j > i && n && indentOf(n[1] ?? "") === base && /\d/.test(n[2] ?? "") === ordered) i = j;
  }
  return {
    block: {
      t: "list",
      ordered,
      start: ordered ? Number.parseInt(first?.[2] ?? "1", 10) || 1 : 1,
      items,
    },
    next: i,
  };
}

export function parseBlocks(lines: string[]): Block[] {
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (blank(line)) {
      i += 1;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const mark = fence[1] ?? "```";
      const pad = indentOf(line);
      const body: string[] = [];
      i += 1;
      while (
        i < lines.length &&
        !new RegExp(`^ {0,3}${mark[0] === "`" ? "`" : "~"}{${mark.length},}\\s*$`).test(
          lines[i] ?? "",
        )
      ) {
        body.push(dedent(lines[i] ?? "", pad));
        i += 1;
      }
      i += 1;
      out.push({ t: "code", lang: fence[2] ?? "", v: body.join("\n") });
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      const c = inline(h[2] ?? "");
      out.push({ t: "h", level: (h[1] ?? "#").length, c, id: slug(plainText(c)) });
      i += 1;
      continue;
    }
    if (HR.test(line)) {
      out.push({ t: "hr" });
      i += 1;
      continue;
    }
    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (
        i < lines.length &&
        !blank(lines[i] ?? "") &&
        (QUOTE.test(lines[i] ?? "") || !startsBlock(lines, i))
      ) {
        body.push((lines[i] ?? "").replace(QUOTE, ""));
        i += 1;
      }
      out.push({ t: "quote", c: parseBlocks(body) });
      continue;
    }
    if (MARKER.test(line)) {
      const { block, next } = parseList(lines, i);
      out.push(block);
      i = next;
      continue;
    }
    if (isTableStart(lines, i)) {
      const head = splitRow(line);
      const align: Align[] = splitRow(lines[i + 1] ?? "").map((c) => {
        const l = c.startsWith(":");
        const r = c.endsWith(":");
        return l && r ? "center" : r ? "right" : l ? "left" : null;
      });
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && !blank(lines[i] ?? "") && (lines[i] ?? "").includes("|")) {
        const cells = splitRow(lines[i] ?? "");
        rows.push(head.map((_, k) => inline(cells[k] ?? "")));
        i += 1;
      }
      out.push({
        t: "table",
        align: head.map((_, k) => align[k] ?? null),
        head: head.map((c) => inline(c)),
        rows,
      });
      continue;
    }
    const para: string[] = [];
    while (
      i < lines.length &&
      !blank(lines[i] ?? "") &&
      (para.length === 0 || !startsBlock(lines, i))
    ) {
      para.push(lines[i] ?? "");
      i += 1;
    }
    // A hard break is two spaces or a backslash at the end of a line; otherwise lines run on.
    const c: Inline[] = [];
    para.forEach((l, k) => {
      const hard = / {2,}$|\\$/.test(l);
      const text = l.trim().replace(/\\$/, "");
      c.push(...inline(text));
      if (k < para.length - 1) c.push(hard ? { t: "br" } : { t: "text", v: " " });
    });
    out.push({ t: "p", c: merge(c) });
  }
  return out;
}

export function parseMarkdown(md: string): Block[] {
  return parseBlocks(md.replace(/\r\n?/g, "\n").split("\n"));
}

function merge(c: Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const x of c) {
    const last = out[out.length - 1];
    if (x.t === "text" && last?.t === "text") last.v += x.v;
    else out.push(x.t === "text" ? { ...x } : x);
  }
  return out;
}

const PUNCT = /[!-/:-@[-`{-~]/;
const WORD = /[\p{L}\p{N}]/u;

/** The end of a [label] that opens at `at`, brackets nested, or -1. */
function closeBracket(s: string, at: number): number {
  let depth = 0;
  for (let i = at; i < s.length; i++) {
    if (s[i] === "\\") i += 1;
    else if (s[i] === "[") depth += 1;
    else if (s[i] === "]" && --depth === 0) return i;
  }
  return -1;
}

/** The (url "title") after a label, or null. */
function targetAfter(s: string, at: number): { href: string; end: number } | null {
  if (s[at] !== "(") return null;
  let depth = 0;
  for (let i = at; i < s.length; i++) {
    if (s[i] === "\\") i += 1;
    else if (s[i] === "(") depth += 1;
    else if (s[i] === ")" && --depth === 0) {
      const inner = s.slice(at + 1, i).trim();
      const href = (/^<([^>]*)>/.exec(inner)?.[1] ?? inner.split(/\s+/)[0] ?? "").trim();
      return { href, end: i + 1 };
    }
  }
  return null;
}

export function inline(s: string): Inline[] {
  const out: Inline[] = [];
  let text = "";
  const flush = () => {
    if (text) out.push({ t: "text", v: text });
    text = "";
  };
  let i = 0;
  while (i < s.length) {
    const ch = s[i] ?? "";
    const prev = i > 0 ? (s[i - 1] ?? "") : "";
    if (ch === "\\" && PUNCT.test(s[i + 1] ?? "")) {
      text += s[i + 1];
      i += 2;
      continue;
    }
    if (ch === "`") {
      const run = /^`+/.exec(s.slice(i))?.[0] ?? "`";
      const end = s.indexOf(run, i + run.length);
      if (end > 0) {
        flush();
        out.push({ t: "code", v: s.slice(i + run.length, end).replace(/^ (.+) $/, "$1") });
        i = end + run.length;
        continue;
      }
      text += run;
      i += run.length;
      continue;
    }
    if (ch === "[" || (ch === "!" && s[i + 1] === "[")) {
      const open = ch === "!" ? i + 1 : i;
      const close = closeBracket(s, open);
      const target = close > 0 ? targetAfter(s, close + 1) : null;
      if (target) {
        flush();
        const label = s.slice(open + 1, close);
        out.push({
          t: "link",
          href: target.href,
          c: label ? inline(label) : [{ t: "text", v: target.href }],
        });
        i = target.end;
        continue;
      }
    }
    if (ch === "<") {
      const auto = /^<((?:https?:\/\/|mailto:)[^>\s]+)>/i.exec(s.slice(i));
      if (auto?.[1]) {
        flush();
        out.push({
          t: "link",
          href: auto[1],
          c: [{ t: "text", v: auto[1].replace(/^mailto:/i, "") }],
        });
        i += auto[0].length;
        continue;
      }
    }
    if ((ch === "h" || ch === "H") && !WORD.test(prev)) {
      const bare = /^https?:\/\/[^\s<]+/i.exec(s.slice(i))?.[0];
      if (bare) {
        let url = bare.replace(/[.,;:!?'"*_]+$/, "");
        // A closing bracket that the URL did not open belongs to the sentence.
        while (
          url.endsWith(")") &&
          (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)
        )
          url = url.slice(0, -1);
        flush();
        out.push({ t: "link", href: url, c: [{ t: "text", v: url }] });
        i += url.length;
        continue;
      }
    }
    if (ch === "~" && s[i + 1] === "~") {
      const end = s.indexOf("~~", i + 2);
      if (end > i + 2) {
        flush();
        out.push({ t: "del", c: inline(s.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }
    if (ch === "*" || ch === "_") {
      const double = s[i + 1] === ch;
      const mark = double ? ch + ch : ch;
      const after = s[i + mark.length] ?? "";
      // An underscore inside a word (snake_case) is a letter, not emphasis.
      const opens = after && !/\s/.test(after) && !(ch === "_" && WORD.test(prev));
      if (opens) {
        let end = -1;
        for (let k = i + mark.length + 1; k <= s.length - mark.length; k++) {
          if (s[k - 1] === "\\") continue;
          if (s.slice(k, k + mark.length) !== mark) continue;
          if (/\s/.test(s[k - 1] ?? "")) continue;
          if (!double && s[k + 1] === ch) {
            k += 1;
            continue;
          }
          if (ch === "_" && WORD.test(s[k + mark.length] ?? "")) continue;
          end = k;
          break;
        }
        if (end > 0) {
          flush();
          out.push({ t: double ? "strong" : "em", c: inline(s.slice(i + mark.length, end)) });
          i = end + mark.length;
          continue;
        }
      }
      text += mark;
      i += mark.length;
      continue;
    }
    text += ch;
    i += 1;
  }
  flush();
  return out;
}

/** Where a link in a document goes: the web, another document in docs/, a heading, or nowhere. */
export type LinkTarget =
  | { kind: "web"; url: string }
  | { kind: "doc"; path: string; hash: string }
  | { kind: "anchor"; id: string }
  | { kind: "none" };

/**
 * A link's target, read from the document at `from` (a path inside docs/). A relative link to a
 * file outside docs/ goes nowhere: the page reads only docs/.
 */
export function linkTarget(href: string, from: string): LinkTarget {
  const h = href.trim();
  if (/^(https?:|mailto:)/i.test(h)) return { kind: "web", url: h };
  if (h.startsWith("#")) return { kind: "anchor", id: decodeURIComponent(h.slice(1)) };
  if (/^[a-z][a-z0-9+.-]*:/i.test(h) || h.startsWith("//")) return { kind: "none" };
  const [rawPath = "", hash = ""] = h.split("#");
  let path: string;
  try {
    path = decodeURIComponent(rawPath);
  } catch {
    return { kind: "none" };
  }
  const parts = path.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const seg of path.replace(/^\/+/, "").split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      // Climbing out of docs/ is allowed only to come straight back in by name ("../docs/x.md").
      if (!parts.length) parts.push("..");
      else if (parts[parts.length - 1] === "..") return { kind: "none" };
      else parts.pop();
    } else parts.push(seg);
  }
  if (parts[0] === "..") {
    if (parts[1] !== "docs") return { kind: "none" };
    parts.splice(0, 2);
  } else if (path.startsWith("/") && parts[0] === "docs") parts.shift();
  if (!parts.length) return { kind: "none" };
  return { kind: "doc", path: parts.join("/"), hash };
}
