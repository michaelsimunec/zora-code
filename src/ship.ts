// Ship: what you do by hand after a piece of work, in one action. The folder's checks first
// (tests, typecheck, lint), then the commit, the push, and the folder's own deploy when it defines
// one in .zora-code.json. Each step is announced and the whole run stops at the first failure.
import { sq } from "./actions.js";
import { checksFor, type Workspace } from "./workspace.js";

/** The steps one Ship will run, in order. */
export interface ShipSteps {
  /** What this Ship is about, for the dialog and the tab's title. */
  where: string;
  checks: string | null;
  commit: boolean;
  push: { name: string; command: string } | null;
  deploy: { name: string; command: string } | null;
}

/** Another machine may have pushed since, so take its commits first: a plain push is refused with
 *  "fetch first". A rebase conflict stops Ship there, with nothing forced. */
export const PULL_THEN_PUSH = "git pull --rebase --autostash && git push";

/** A remote in a few words: "github.com/someone/my-app" for a URL, the folder name for a path. */
export function shortRemote(url: string): string {
  const ssh = /^[\w.-]+@([\w.-]+):(.+?)(?:\.git)?$/.exec(url);
  if (ssh) return `${ssh[1]}/${ssh[2]}`;
  const web = /^https?:\/\/([^/]+)\/(.+?)(?:\.git)?$/.exec(url);
  if (web) return `${web[1]}/${web[2]}`;
  return (url.replace(/\.git$/, "").split("/").pop() ?? url) || url;
}

/** A folder's steps: its own checks, its own remote, and only a deploy it defines itself. */
export function folderSteps(w: Workspace, o: { nothingToCommit: boolean; upstream: boolean }): ShipSteps {
  return {
    where: w.dir.split("/").pop() ?? w.dir,
    checks: checksFor(w),
    commit: !o.nothingToCommit,
    // A branch with nowhere to go yet is pushed and set to follow origin.
    push: w.remote ? { name: shortRemote(w.remote), command: o.upstream ? PULL_THEN_PUSH : "git push -u origin HEAD" } : null,
    deploy: w.config?.deploy ? { name: w.config.deploy.what ?? "this folder's own deploy", command: w.config.deploy.command } : null,
  };
}

/** One step: its name, then the command, joined so that a failure stops everything after it. */
function step(say: string, cmd: string): string {
  return `printf '\\n\\033[1;34m== %s\\033[0m\\n' ${sq(say)} && ${cmd}`;
}

/** The script Ship runs in its tab: each step announced, the whole thing stopping at the first failure. */
export function shipScript(s: ShipSteps, messageFile: string): string {
  const parts: string[] = [];
  if (s.checks) parts.push(step("Checks", s.checks));
  if (s.commit) parts.push(step("Commit", `git add -A && git commit -F ${sq(messageFile)}`));
  if (s.push) parts.push(step(`Push to ${s.push.name}`, s.push.command));
  if (s.deploy) parts.push(step(`Deploy: ${s.deploy.name}`, s.deploy.command));
  if (!parts.length) parts.push(step("Nothing to do", "echo 'Nothing to check, commit, push, or deploy in this folder.'"));
  return parts.join(" && \\\n");
}

/** The commit message: a subject from the session's work, then the paragraph, then where it came from. */
export function commitMessage(o: { subject: string; body: string; session: string | null }): string {
  const subject = o.subject.replace(/\s+/g, " ").trim().slice(0, 96) || "Work from a Zora Code session";
  // The handoff says what was not committed yet; in the commit itself that sentence is wrong.
  const body = o.body
    .replace(/\s*Not committed yet:[^.]*\.\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const lines = [subject, "", body];
  lines.push("", `Shipped from Zora Code${o.session ? ` (${o.session})` : ""}.`);
  return `${lines.join("\n")}\n`;
}
