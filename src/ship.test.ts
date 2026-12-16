import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { commitMessage, folderSteps, shipScript, shortRemote } from "./ship.js";
import type { Workspace } from "./workspace.js";

const words = (cmd: string): string[] => JSON.parse(execFileSync("python3", ["-c", "import shlex,sys,json; print(json.dumps(shlex.split(sys.argv[1])))", cmd]).toString());

describe("Ship in a folder", () => {
  const ws = (over: Partial<Workspace> = {}): Workspace => ({ dir: "/home/u/code/budget-cli", manager: "pnpm", scripts: { test: "vitest run", lint: "eslint .", build: "next build" }, git: true, remote: "git@github.com:someone/budget-cli.git", config: null, ...over });

  it("runs that folder's own checks, commits, and pushes", () => {
    const s = shipScript(folderSteps(ws(), { nothingToCommit: false, upstream: true }), "/tmp/m.txt");
    expect(s).toContain("pnpm test && pnpm lint");
    expect(s).toContain("git add -A && git commit -F");
    expect(s).toContain("git push");
    expect(s).not.toContain("ssh ");
    expect(s).not.toContain("systemctl");
  });

  it("stops at the first failure: every step is chained", () => {
    const withDeploy = ws({ config: { deploy: { command: "vercel deploy --prod", what: "the site" } } });
    const s = shipScript(folderSteps(withDeploy, { nothingToCommit: false, upstream: true }), "/tmp/m.txt");
    const steps = s.split(" && \\\n");
    // The step names are printed as quoted shell words, so bash itself reads them back here.
    const names = steps.map((x) => execFileSync("bash", ["-c", `label() { printf "%s" "$2"; }; ${x.replace(/^printf /, "label ").split(" && ")[0] as string}`]).toString());
    expect(names).toEqual(["Checks", "Commit", "Push to github.com/someone/budget-cli", "Deploy: the site"]);
    // The message goes in by file, so a quote in it cannot break the command.
    expect(words(steps[1]?.split(" && ").slice(1).join(" && ") as string)).toEqual(["git", "add", "-A", "&&", "git", "commit", "-F", "/tmp/m.txt"]);
    // No bare newline may start a command, or a failed step would not stop the next one.
    expect(s.split("\n").filter((l) => l.trim() && !l.trim().endsWith("\\"))).toHaveLength(1);
    // A ";" would run the next command whatever happened before it.
    expect(s.replace(/'[^']*'/g, "")).not.toContain(";");
  });

  it("names the remote in a few words", () => {
    expect(shortRemote("git@github.com:someone/budget-cli.git")).toBe("github.com/someone/budget-cli");
    expect(shortRemote("https://github.com/someone/budget-cli.git")).toBe("github.com/someone/budget-cli");
    expect(shortRemote("/tmp/scratch/budget-cli-origin.git")).toBe("budget-cli-origin");
  });

  it("takes the remote's new commits before it pushes, so a push is never refused as behind", () => {
    const s = shipScript(folderSteps(ws(), { nothingToCommit: false, upstream: true }), "/tmp/m.txt");
    expect(s).toContain("git pull --rebase --autostash && git push");
    expect(s.indexOf("git commit")).toBeLessThan(s.indexOf("git pull --rebase"));
  });

  it("sets the branch to follow origin the first time, and says so when there is nowhere to push", () => {
    expect(shipScript(folderSteps(ws(), { nothingToCommit: false, upstream: false }), "/tmp/m.txt")).toContain("git push -u origin HEAD");
    const alone = folderSteps(ws({ remote: null }), { nothingToCommit: true, upstream: false });
    expect(alone.push).toBeNull();
    expect(shipScript(alone, "/tmp/m.txt")).not.toContain("git push");
  });

  it("runs the folder's own deploy when it has one, and nothing when it does not", () => {
    const withDeploy = ws({ config: { deploy: { command: "vercel deploy --prod", what: "the Vercel project" } } });
    const s = shipScript(folderSteps(withDeploy, { nothingToCommit: false, upstream: true }), "/tmp/m.txt");
    expect(s).toContain("Deploy: the Vercel project");
    expect(s).toContain("vercel deploy --prod");
    const plain = folderSteps(ws({ scripts: {}, remote: null, git: false }), { nothingToCommit: true, upstream: false });
    expect(shipScript(plain, "/tmp/m.txt")).toContain("Nothing to check, commit, push, or deploy");
  });
});

describe("the commit message", () => {
  it("leaves out what the handoff said was not committed yet", () => {
    const m = commitMessage({ subject: "Fix it", body: "Zora Code session: 1 turn. Edited a.ts. Not committed yet: 2 files changed, 3 insertions. Where it ended: done.", session: null });
    expect(m).not.toContain("Not committed yet");
    expect(m).toContain("Edited a.ts. Where it ended: done.");
  });

  it("is a subject, the session's paragraph, and where it came from", () => {
    const m = commitMessage({ subject: "Fix the header spacing", body: "Zora Code session: 3 turns. Edited layout.tsx.", session: "session 12" });
    expect(m.split("\n")).toEqual(["Fix the header spacing", "", "Zora Code session: 3 turns. Edited layout.tsx.", "", "Shipped from Zora Code (session 12).", ""]);
    expect(commitMessage({ subject: "x".repeat(200), body: "b", session: null }).split("\n")[0]).toHaveLength(96);
    expect(commitMessage({ subject: "  ", body: "b", session: null }).split("\n")[0]).toBe("Work from a Zora Code session");
  });
});

describe("the step a Ship ended in", () => {
  it("reads the last announced step before the exit mark", async () => {
    const { lastStep } = await import("./actions.js");
    const raw = "\n\x1b[1;34m== Checks\x1b[0m\nbuilding\nFAIL x.test.ts\n\x1b]7707;exit=1\x07";
    expect(lastStep(raw)).toBe("Checks");
    expect(lastStep("\x1b[1;34m== Checks\x1b[0m\nok\n\x1b[1;34m== Push to origin\x1b[0m\nrejected\n")).toBe("Push to origin");
    expect(lastStep("nothing announced")).toBeNull();
  });
});
