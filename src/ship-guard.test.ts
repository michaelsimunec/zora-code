import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GUARD_LIMITS, judgeNewFiles, newFiles, shipGuard } from "./ship-guard.js";

const MB = 1024 * 1024;

describe("the Ship size guard", () => {
  it("lets ordinary work through: screenshots and a new feature folder", () => {
    const files = Array.from({ length: 120 }, (_, i) => ({
      path: `docs/shots/${i}.png`,
      bytes: 700 * 1024,
    }));
    const g = judgeNewFiles(files);
    expect(g.held).toBe(false);
    expect(g.reasons).toEqual([]);
  });

  it("holds one very large file and names it", () => {
    const g = judgeNewFiles([
      { path: "a.txt", bytes: 10 },
      { path: "export.zip", bytes: 40 * MB },
    ]);
    expect(g.held).toBe(true);
    expect(g.reasons[0]).toContain("export.zip");
    expect(g.largest[0]!.path).toBe("export.zip");
  });

  it("holds a dump of thousands of small files, like the Instagram export", () => {
    const files = Array.from({ length: 6692 }, (_, i) => ({
      path: `instagram/${i}.html`,
      bytes: 66 * 1024,
    }));
    const g = judgeNewFiles(files);
    expect(g.held).toBe(true);
    expect(g.reasons.some((r) => r.includes("6692 new files"))).toBe(true);
    expect(g.reasons.some((r) => r.includes("add up to"))).toBe(true);
  });

  it("holds a large total made of medium files", () => {
    const files = Array.from({ length: 10 }, (_, i) => ({ path: `v${i}.mov`, bytes: 15 * MB }));
    expect(judgeNewFiles(files).held).toBe(true);
    expect(judgeNewFiles(files.slice(0, 5)).held).toBe(false);
  });

  it("keeps its limits high", () => {
    expect(GUARD_LIMITS.fileBytes).toBeGreaterThanOrEqual(25 * MB);
    expect(GUARD_LIMITS.files).toBeGreaterThanOrEqual(500);
    expect(GUARD_LIMITS.totalBytes).toBeGreaterThanOrEqual(100 * MB);
  });

  it("reads new files from git, skipping ignored and tracked ones", async () => {
    const dir = mkdtempSync(join(tmpdir(), "zc-guard-"));
    execFileSync("git", ["-C", dir, "init", "-q"]);
    writeFileSync(join(dir, ".gitignore"), "ignored/\n");
    writeFileSync(join(dir, "tracked.txt"), "x");
    execFileSync("git", ["-C", dir, "add", "."]);
    execFileSync("git", [
      "-C",
      dir,
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@t",
      "commit",
      "-qm",
      "1",
    ]);
    mkdirSync(join(dir, "ignored"));
    writeFileSync(join(dir, "ignored", "big.bin"), Buffer.alloc(30 * MB));
    mkdirSync(join(dir, "new"));
    writeFileSync(join(dir, "new", "a.txt"), "hello");
    const files = await newFiles(dir);
    expect(files).toEqual([{ path: "new/a.txt", bytes: 5 }]);
    expect((await shipGuard(dir)).held).toBe(false);
    writeFileSync(join(dir, "new", "huge.bin"), Buffer.alloc(30 * MB));
    expect((await shipGuard(dir)).held).toBe(true);
  });
});
