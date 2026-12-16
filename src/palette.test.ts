import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { frontMatter, paletteFor } from "./palette.js";

describe("the slash palette", () => {
  it("reads descriptions, folded blocks included", () => {
    expect(frontMatter("---\nname: research-brief\ndescription: A short brief.\n---\nbody")).toEqual({ name: "research-brief", description: "A short brief." });
    expect(frontMatter("---\nname: ugc\ndescription: >\n  Integrated workflow for\n  video pieces.\nversion: 2\n---\n")).toEqual({ name: "ugc", description: "Integrated workflow for video pieces.", version: "2" });
    expect(frontMatter("no front matter")).toEqual({});
  });

  it("lists this folder's skills, the ones above it, the personal ones, and Claude Code's commands", () => {
    const root = mkdtempSync(join(tmpdir(), "zc-pal-"));
    const home = join(root, "home");
    const code = join(home, "code");
    const repo = join(code, "app");
    mkdirSync(join(repo, ".claude", "skills", "local-skill"), { recursive: true });
    mkdirSync(join(repo, ".claude", "commands", "ops"), { recursive: true });
    mkdirSync(join(code, ".claude", "skills", "shared"), { recursive: true });
    mkdirSync(join(home, ".claude", "skills", "copywriting"), { recursive: true });
    writeFileSync(join(repo, ".claude", "skills", "local-skill", "SKILL.md"), "---\ndescription: Here only.\n---\n");
    writeFileSync(join(repo, ".claude", "commands", "ops", "deploy.md"), "---\ndescription: Deploy it. Carefully.\nargument-hint: <unit>\n---\n");
    writeFileSync(join(code, ".claude", "skills", "shared", "SKILL.md"), "---\ndescription: For every repo here.\n---\n");
    writeFileSync(join(home, ".claude", "skills", "copywriting", "SKILL.md"), "---\ndescription: Sales copy.\n---\n");
    const items = paletteFor(repo, home);
    const by = Object.fromEntries(items.map((i) => [i.name, i]));
    expect(by["/local-skill"]).toMatchObject({ source: "skill in this folder", summary: "Here only." });
    expect(by["/ops:deploy"]).toMatchObject({ kind: "custom", args: "<unit>", summary: "Deploy it." });
    expect(by["/shared"]).toMatchObject({ source: "skill in code" });
    expect(by["/copywriting"]).toMatchObject({ source: "personal skill" });
    expect(by["/compact"]).toMatchObject({ source: "Claude Code", kind: "command" });
    expect(items.findIndex((i) => i.source === "Claude Code")).toBeGreaterThan(items.findIndex((i) => i.name === "/shared"));
  });

  it("does not take a folder beside home, whose name starts the same, for one inside it", () => {
    const root = mkdtempSync(join(tmpdir(), "zc-pal-"));
    const home = join(root, "x");
    const beside = join(root, "x2");
    mkdirSync(join(beside, ".claude", "skills", "stray"), { recursive: true });
    writeFileSync(join(beside, ".claude", "skills", "stray", "SKILL.md"), "---\ndescription: Not under home.\n---\n");
    expect(paletteFor(beside, home).some((i) => i.name === "/stray")).toBe(false);
  });
});
