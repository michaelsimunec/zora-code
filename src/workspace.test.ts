import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { actionsFor, checksFor, readFolderConfig, readWorkspace } from "./workspace.js";

function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "zc-ws-"));
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), body);
  }
  return dir;
}

describe("what a folder can do", () => {
  it("reads its package manager and scripts", () => {
    const dir = folder({ "package.json": JSON.stringify({ scripts: { test: "vitest run", build: "next build", dev: "next dev", start: "next start" } }), "pnpm-lock.yaml": "" });
    const w = readWorkspace(dir, () => null);
    expect(w).toMatchObject({ manager: "pnpm", git: false, remote: null });
    expect(Object.keys(w.scripts).sort()).toEqual(["build", "dev", "start", "test"]);
    expect(actionsFor(w).map((a) => `${a.id}:${a.command}`)).toEqual(["test:pnpm test", "build:pnpm build", "dev:pnpm dev"]);
    expect(checksFor(w)).toBe("pnpm test");
  });

  it("uses npm run for an npm folder, and adds git buttons when there is a repository", () => {
    const dir = folder({ "package.json": JSON.stringify({ scripts: { test: "jest", lint: "eslint .", typecheck: "tsc --noEmit" } }), "package-lock.json": "{}", ".git/HEAD": "ref: refs/heads/main" });
    const w = { ...readWorkspace(dir, () => null), remote: "git@github.com:someone/p.git" };
    expect(w.manager).toBe("npm");
    const ids = actionsFor(w).map((a) => a.id);
    expect(ids).toEqual(["test", "check", "pull", "push"]);
    expect(actionsFor(w).find((a) => a.id === "check")?.command).toBe("npm run typecheck && npm run lint");
    expect(actionsFor(w).find((a) => a.id === "push")?.confirm?.body).toContain("git@github.com:someone/p.git");
    expect(checksFor(w)).toBe("npm run test && npm run typecheck && npm run lint");
  });

  it("has no buttons in a plain folder, and no push without a remote", () => {
    const dir = folder({ "notes.md": "hello" });
    const w = readWorkspace(dir, () => null);
    expect(actionsFor(w)).toEqual([]);
    expect(checksFor(w)).toBeNull();
  });

  it("takes the folder's own file for its checks, extra buttons, and a deploy", () => {
    const dir = folder({
      "package.json": JSON.stringify({ scripts: { test: "vitest run" } }),
      ".zora-code.json": JSON.stringify({ checks: "pnpm test -- --run", actions: [{ id: "seed", label: "Seed data", command: "pnpm seed", confirm: "This rewrites the local database." }, { id: "BAD ID", label: "no", command: "x" }], deploy: { command: "fly deploy", what: "the Fly app" } }),
    });
    const w = readWorkspace(dir, () => null);
    expect(checksFor(w)).toBe("pnpm test -- --run");
    const a = actionsFor(w);
    expect(a.map((x) => x.id)).toEqual(["test", "seed", "deploy"]);
    expect(a.find((x) => x.id === "seed")?.confirm?.body).toBe("This rewrites the local database.");
    expect(a.find((x) => x.id === "deploy")?.command).toBe("fly deploy");
    expect(readFolderConfig(join(dir, "nowhere"))).toBeNull();
  });
});
