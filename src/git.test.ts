import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { gitGlance, parseStatus } from "./git.js";

describe("the git glance", () => {
  it("reads porcelain v2", () => {
    const out = ["# branch.oid abc", "# branch.head main", "# branch.upstream origin/main", "# branch.ab +2 -1", "1 .M N... 100644 100644 100644 a b src/local.ts", "1 A. N... 000000 100644 100644 a b docs/new file.md", "2 R. N... 100644 100644 100644 a b R100 docs/b.md\tdocs/a.md", "u UU N... 1 2 3 4 a b c conflict.ts", "? scratch.txt", ""].join("\n");
    expect(parseStatus(out)).toEqual({
      branch: "main",
      upstream: "origin/main",
      ahead: 2,
      behind: 1,
      changed: [
        { path: "src/local.ts", code: "M" },
        { path: "docs/new file.md", code: "A" },
        { path: "docs/b.md", code: "R" },
        { path: "conflict.ts", code: "U" },
        { path: "scratch.txt", code: "?" },
      ],
    });
  });

  it("matches git status in a real repository", async () => {
    const dir = mkdtempSync(join(tmpdir(), "zc-git-"));
    const g = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
    g("init", "-q", "-b", "main");
    writeFileSync(join(dir, "a.txt"), "one\n");
    g("add", "a.txt");
    g("commit", "-q", "-m", "First commit");
    writeFileSync(join(dir, "a.txt"), "two\n");
    writeFileSync(join(dir, "b.txt"), "new\n");
    const glance = await gitGlance(dir, 0);
    expect(glance).toMatchObject({ branch: "main", upstream: null, ahead: 0, behind: 0, changed: [{ path: "a.txt", code: "M" }, { path: "b.txt", code: "?" }] });
    expect(glance?.last?.subject).toBe("First commit");
    expect(await gitGlance(join(dir, "missing"), 0)).toBeNull();
  });
});
