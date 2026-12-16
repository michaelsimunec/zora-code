// Matching for the composer's two pickers: the "/" palette over commands and skills, and
// the "@" picker over a folder's files. Pure functions, so the tests pin them down.

export interface Command {
  name: string;
  args: string;
  summary: string;
  kind: string;
  source: string;
}

/**
 * A subsequence match of `q` in `t`, scored: consecutive letters, a match at the start of a word
 * or path segment, and a short target all score higher. Null when `q` is not a subsequence.
 */
export function fuzzyScore(q: string, t: string): number | null {
  if (!q) return 0;
  const query = q.toLowerCase();
  const target = t.toLowerCase();
  let score = 0;
  let ti = 0;
  let prev = -2;
  for (const ch of query) {
    const at = target.indexOf(ch, ti);
    if (at < 0) return null;
    const boundary = at === 0 || "/-_. ".includes(target[at - 1] ?? "");
    score += at === prev + 1 ? 5 : 1;
    if (boundary) score += 3;
    prev = at;
    ti = at + 1;
  }
  return score - target.length * 0.02;
}

/** Files for "@query": a match in the file's own name outranks one spread over its folders. */
export function rankFiles(files: string[], query: string, limit = 8): string[] {
  if (!query) return files.filter((f) => !f.includes("/")).slice(0, limit).concat(files.filter((f) => f.includes("/")).slice(0, Math.max(0, limit - files.filter((f) => !f.includes("/")).length)));
  const scored: [number, string][] = [];
  for (const f of files) {
    const base = f.slice(f.lastIndexOf("/") + 1);
    const inBase = fuzzyScore(query, base);
    const inPath = fuzzyScore(query, f);
    const s = inBase !== null ? inBase + 10 : inPath;
    if (s !== null) scored.push([s, f]);
  }
  return scored
    .sort((a, b) => b[0] - a[0] || a[1].length - b[1].length)
    .slice(0, limit)
    .map(([, f]) => f);
}

/** Commands for "/query": names that start with it, then names that contain it, then summaries. */
export function rankCommands(items: Command[], query: string, limit = 50): Command[] {
  const q = query.toLowerCase();
  const name = (c: Command) => c.name.slice(1).toLowerCase();
  const starts = items.filter((c) => name(c).startsWith(q));
  const contains = items.filter((c) => !name(c).startsWith(q) && name(c).includes(q));
  const summary = q.length > 2 ? items.filter((c) => !name(c).includes(q) && c.summary.toLowerCase().includes(q)) : [];
  return [...starts, ...contains, ...summary].slice(0, limit);
}

/** The "/query" being typed: only while the text is a single slash word from the start. */
export function slashQuery(text: string, caret: number): string | null {
  if (caret !== text.length) return null;
  const m = /^\/([\w:.-]*)$/.exec(text);
  return m ? (m[1] ?? "") : null;
}

/** The "@query" just before the caret, with where it starts, or null. */
export function atToken(text: string, caret: number): { start: number; query: string } | null {
  const m = /(^|\s)@([^\s@]*)$/.exec(text.slice(0, caret));
  if (!m) return null;
  return { start: caret - (m[2]?.length ?? 0) - 1, query: m[2] ?? "" };
}

/** A path as it goes into a prompt: quoted when it holds a space. */
export function quotePath(p: string): string {
  return /\s/.test(p) ? `"${p}"` : p;
}
