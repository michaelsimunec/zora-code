// Notifications: what a Claude Code tab that has just stopped working is waiting for,
// read from its screen, and the words for the macOS notification. Pure, so the tests pin it down.

export type Wait = "permission" | "question" | "finished";

/** A permission prompt, a question on screen (a picker, the trust question), or neither. */
export function waitKind(screen: string): "permission" | "question" | null {
  if (/Do you want to /.test(screen)) return "permission";
  if (/Is this a project you trust|Do you trust the files|Enter to (confirm|select)|Esc to cancel/.test(screen)) return "question";
  return null;
}

/** The notification's body: the question itself when there is one on screen. */
export function waitText(kind: Wait, screen: string): string {
  if (kind === "permission") {
    const q = /Do you want to [^\n?]*\??/.exec(screen)?.[0]?.replace(/\s+/g, " ").trim();
    return q ? `Claude Code asks: ${q}` : "Claude Code wants your permission";
  }
  if (kind === "question") return "Claude Code has a question for you";
  return "Claude Code finished and is waiting for you";
}

/** A turn that ends without a question notifies only after real work, not after a quick reply. */
export const FINISHED_AFTER_MS = 15_000;
