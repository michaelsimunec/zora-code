// The handoff button: a paragraph drafted from the session's timeline, the uncommitted diff, and the
// end of Claude's last reply, edited by the user, then appended as one dated line under
// "## Session log" at the end of the folder's HANDOFF.md (the file and heading are added when
// missing), and sent to the backend as a note. Plain prose: no line breaks, no em dashes.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { TimelineTurn } from "./timeline.js";

const HEADING = "## Session log";

/** One line of plain prose: whitespace collapsed, em dashes turned into commas, a sane length. */
export function cleanParagraph(text: string, max = 2000): string {
  const t = text
    .replace(/\s*\u2014\s*/g, ", ")
    .replace(/\s+/g, " ")
    .replace(/ ,/g, ",")
    .trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function list(items: string[], max: number): string {
  const shown = items.slice(0, max);
  const more = items.length - shown.length;
  const body = shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}` : (shown[0] ?? "");
  return more > 0 ? `${shown.join(", ")}, and ${more} more` : body;
}

function hhmm(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("en-CA", { hour: "2-digit", minute: "2-digit", hour12: false });
}

/** The closing sentences of Claude's last reply: its last paragraph, at most two sentences. */
export function closingLines(reply: string | null): string | null {
  if (!reply) return null;
  const paras = reply
    .split(/\n\s*\n/)
    .map((p) => p.replace(/^[#>*\-\s]+/gm, "").trim())
    .filter((p) => p && !p.startsWith("```"));
  const last = paras[paras.length - 1];
  if (!last) return null;
  const sentences = last.replace(/\s+/g, " ").match(/[^.!?]+[.!?]+(\s|$)/g) ?? [last];
  return cleanParagraph(sentences.slice(-2).join(" "), 420);
}

export function draftHandoff(o: { title: string; folder: string; turns: TimelineTurn[]; diff: string | null; reply: string | null }): string {
  const turns = o.turns.filter((t) => t.kind !== "start");
  const edits = [...new Set(o.turns.flatMap((t) => t.edits))];
  const commits = o.turns.flatMap((t) => t.commits);
  const parts: string[] = [];
  const first = turns[0]?.at;
  const last = o.turns[o.turns.length - 1]?.tools.at(-1)?.at ?? turns[turns.length - 1]?.at;
  const span = first && last ? ` from ${hhmm(first)} to ${hhmm(last)}` : "";
  parts.push(`Zora Code session "${o.title}" in ${o.folder}: ${turns.length} ${turns.length === 1 ? "turn" : "turns"}${span}.`);
  if (edits.length) parts.push(`Edited ${list(edits.map((e) => e.split("/").slice(-2).join("/")), 8)}.`);
  if (commits.length) parts.push(`${commits.length === 1 ? "Commit" : "Commits"}: ${commits.map((c) => `${c.hash} "${c.subject.length > 90 ? `${c.subject.slice(0, 89)}…` : c.subject}"`).join("; ")}.`);
  if (o.diff) parts.push(`Not committed yet: ${o.diff.replace(/\(\+\)|\(-\)/g, "")}.`);
  const closing = closingLines(o.reply);
  if (closing) parts.push(`Where it ended: ${closing}`);
  return cleanParagraph(parts.join(" "));
}

/** "2026-09-11 16:40" in the machine's own time zone. */
export function stampOf(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** The handoff file's text with the line added at the end of its Session log (the heading added once). */
export function withSessionLine(doc: string, line: string): string {
  const at = doc.search(/^## Session log[ \t]*$/m);
  if (at < 0) return `${doc.replace(/\s*$/, "")}\n\n${HEADING}\n\n${line}\n`;
  const after = doc.slice(at + HEADING.length);
  const next = after.search(/^## /m);
  const end = next < 0 ? doc.length : at + HEADING.length + next;
  const section = doc.slice(0, end).replace(/\s*$/, "");
  const rest = doc.slice(end);
  const sep = section.endsWith(HEADING) ? "\n\n" : "\n";
  return `${section}${sep}${line}\n${rest ? `\n${rest}` : ""}`;
}

export function appendSessionLog(file: string, text: string, now = new Date()): { line: string } {
  const body = cleanParagraph(text);
  if (!body) throw new Error("the paragraph is empty");
  const line = `- ${stampOf(now)}: ${body}`;
  const doc = existsSync(file) ? readFileSync(file, "utf8") : "# Handoff\n";
  writeFileSync(file, withSessionLine(doc, line));
  return { line };
}
