// The composer's slash palette: Claude Code's built-in commands (from its commands reference,
// captured in claude-commands.json with the date read) and the skills and custom commands a session
// in a folder can run, read from disk with their descriptions: the folder's own .claude/skills and
// .claude/commands and those of every folder above it up to the home folder, and the personal ones
// in ~/.claude.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import reference from "./claude-commands.json" with { type: "json" };

export interface PaletteItem {
  name: string;
  args: string;
  summary: string;
  kind: "command" | "skill" | "workflow" | "custom";
  source: string;
}

const BUILT_IN: PaletteItem[] = (reference.commands as Omit<PaletteItem, "source">[]).map((c) => ({ ...c, source: "Claude Code" }));

/**
 * `name:` and `description:` from a Markdown file's front matter, including YAML's folded and
 * literal block forms (`description: >` with indented lines under it); exported for the tests.
 */
export function frontMatter(md: string): Record<string, string> {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md);
  const out: Record<string, string> = {};
  if (!m?.[1]) return out;
  const lines = m[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(lines[i] ?? "");
    if (!kv?.[1] || kv[2] === undefined) continue;
    let value = kv[2].trim();
    if (/^[>|][+-]?$/.test(value)) {
      const block: string[] = [];
      while (i + 1 < lines.length && /^(\s+\S|\s*$)/.test(lines[i + 1] ?? "")) block.push((lines[++i] ?? "").trim());
      value = block.join(value.startsWith(">") ? " " : "\n").trim();
    }
    out[kv[1]] = value.replace(/^["']|["']$/g, "");
  }
  return out;
}

function firstSentence(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  const s = /^(.+?[.!?])(\s|$)/.exec(t)?.[1] ?? t;
  return s.length > 140 ? `${s.slice(0, 137).replace(/\s+\S*$/, "")}…` : s;
}

function readSafe(file: string): string {
  try {
    return statSync(file).size < 256 * 1024 ? readFileSync(file, "utf8") : "";
  } catch {
    return "";
  }
}

function skillsIn(dir: string, source: string): PaletteItem[] {
  if (!existsSync(dir)) return [];
  const out: PaletteItem[] = [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const e of entries) {
    if (!(e.isDirectory() || e.isSymbolicLink())) continue;
    const file = join(dir, e.name, "SKILL.md");
    if (!existsSync(file)) continue;
    const fm = frontMatter(readSafe(file));
    if (fm["user-invocable"] === "false") continue;
    out.push({ name: `/${e.name}`, args: "", summary: firstSentence(fm["description"] ?? ""), kind: "skill", source });
  }
  return out;
}

function commandsIn(dir: string, source: string): PaletteItem[] {
  if (!existsSync(dir)) return [];
  const out: PaletteItem[] = [];
  const walk = (d: string) => {
    let entries;
    try {
      entries = readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".md")) {
        // A command in a subfolder is named with a colon: frontend/review.md is /frontend:review.
        const name = relative(dir, p).slice(0, -3).split(sep).join(":");
        const md = readSafe(p);
        const fm = frontMatter(md);
        const body = md.replace(/^---[\s\S]*?---/, "").trim();
        out.push({ name: `/${name}`, args: fm["argument-hint"] ?? "", summary: firstSentence(fm["description"] ?? body.split("\n")[0] ?? ""), kind: "custom", source });
      }
    }
  };
  walk(dir);
  return out;
}

/** Everything a Claude Code session started in `directory` can run with a slash. */
export function paletteFor(directory: string, home: string): PaletteItem[] {
  const found: PaletteItem[] = [];
  // The folder and every folder above it, up to (not including) the home folder.
  for (let d = directory; d.startsWith(home + sep) && d !== home; d = dirname(d)) {
    const label = d === directory ? "this folder" : relative(home, d) || "~";
    found.push(...skillsIn(join(d, ".claude", "skills"), `skill in ${label}`), ...commandsIn(join(d, ".claude", "commands"), `command in ${label}`));
    if (dirname(d) === d) break;
  }
  found.push(...skillsIn(join(home, ".claude", "skills"), "personal skill"), ...commandsIn(join(home, ".claude", "commands"), "personal command"));
  // The nearest definition of a name wins.
  const seen = new Set<string>();
  const merged: PaletteItem[] = [];
  for (const item of found) {
    if (seen.has(item.name)) continue;
    seen.add(item.name);
    merged.push(item);
  }
  const custom = merged.sort((a, b) => a.name.localeCompare(b.name));
  return [...custom, ...BUILT_IN.filter((b) => !seen.has(b.name))];
}
