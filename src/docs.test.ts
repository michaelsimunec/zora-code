import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  cleanRel,
  docPageHtml,
  docPagePolicy,
  docsConfig,
  docsRoot,
  listDocs,
  readDoc,
  resolveDoc,
} from "./docs.js";

describe("docs", () => {
  let root: string;
  let proj: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "zc-docs-"));
    proj = join(root, "recipe-box");
    mkdirSync(join(proj, "docs", "research"), { recursive: true });
    mkdirSync(join(proj, "docs", ".hidden"), { recursive: true });
    mkdirSync(join(root, "outside"));
    writeFileSync(join(root, "outside", "secret.md"), "# outside");
    writeFileSync(join(proj, ".env"), "KEY=1");
    writeFileSync(join(proj, "README.md"), "# readme");
    writeFileSync(join(proj, "docs", "HANDOFF.md"), "# Handoff");
    writeFileSync(
      join(proj, "docs", "roadmap.html"),
      "<!doctype html><html><head><title>R</title></head><body>hi</body></html>",
    );
    writeFileSync(join(proj, "docs", "research", "s1a.md"), "# s1a");
    writeFileSync(join(proj, "docs", "notes.txt"), "plain");
    writeFileSync(join(proj, "docs", "picture.png"), "png");
    writeFileSync(join(proj, "docs", ".env"), "KEY=1");
    writeFileSync(join(proj, "docs", "prod.env.md"), "KEY=1");
    writeFileSync(join(proj, "docs", "credentials.md"), "x");
    writeFileSync(join(proj, "docs", ".hidden", "a.md"), "x");
    symlinkSync(join(root, "outside", "secret.md"), join(proj, "docs", "link.md"));
    symlinkSync(join(root, "outside"), join(proj, "docs", "out"));
  });

  it("lists Markdown, HTML, and text under docs/, leaving out symlinks, hidden, secret looking, and other kinds", () => {
    expect(listDocs(proj).files.map((f) => f.path)).toEqual([
      "HANDOFF.md",
      "notes.txt",
      "research/s1a.md",
      "roadmap.html",
    ]);
    expect(listDocs(proj).files.find((f) => f.path === "roadmap.html")?.kind).toBe("html");
  });

  it("reads a document inside docs/ and nothing else", () => {
    expect(readDoc(proj, "research/s1a.md")).toMatchObject({
      path: "research/s1a.md",
      kind: "md",
      text: "# s1a",
    });
    expect(readDoc(proj, "docs/HANDOFF.md").path).toBe("HANDOFF.md");
    const refused = (rel: string) => {
      try {
        resolveDoc(proj, rel);
        return 0;
      } catch (e) {
        return (e as { status: number }).status;
      }
    };
    expect(refused("../README.md")).toBe(403);
    expect(refused("research/../../README.md")).toBe(403);
    expect(refused(join(proj, "docs", "HANDOFF.md"))).toBe(403);
    expect(refused("link.md")).toBe(403);
    expect(refused("out/secret.md")).toBe(403);
    expect(refused(".env")).toBe(403);
    expect(refused("prod.env.md")).toBe(403);
    expect(refused("credentials.md")).toBe(403);
    expect(refused(".hidden/a.md")).toBe(403);
    expect(refused("picture.png")).toBe(403);
    expect(refused("missing.md")).toBe(404);
    expect(refused("HANDOFF.md\0.md")).toBe(403);
  });

  it("has no docs root when docs/ is missing or a symlink out of the project", () => {
    const bare = join(root, "bare");
    mkdirSync(bare);
    expect(docsRoot(bare)).toBeNull();
    expect(listDocs(bare).files).toEqual([]);
    const linked = join(root, "linked");
    mkdirSync(linked);
    symlinkSync(join(root, "outside"), join(linked, "docs"));
    expect(docsRoot(linked)).toBeNull();
    expect(() => resolveDoc(linked, "secret.md")).toThrow(/no docs folder/);
  });

  it("cleans a relative path", () => {
    expect(cleanRel("docs/outreach/cold-outreach-kit.md")).toBe("outreach/cold-outreach-kit.md");
    expect(cleanRel("a//b.md")).toBeNull();
    expect(cleanRel("./a.md")).toBeNull();
    expect(cleanRel("/etc/passwd")).toBeNull();
    expect(cleanRel("a\\..\\b.md")).toBeNull();
  });

  it("keeps only plain pins and https links from folders.json", () => {
    expect(
      docsConfig({
        pins: ["docs/roadmap.html", "../x.md", 4, "docs/.env", "docs/a.png"],
        links: [
          { label: "Decisions", url: "https://example.com/decisions" },
          { url: "javascript:alert(1)" },
          { url: "http://a.b" },
          "x",
        ],
      }),
    ).toEqual({
      pins: ["roadmap.html"],
      links: [{ label: "Decisions", url: "https://example.com/decisions" }],
    });
    expect(docsConfig({ pins: [] })).toBeNull();
    expect(docsConfig("x")).toBeNull();
  });

  it("serves HTML in a sandbox with no scripts and its links sent to a new window", () => {
    const policy = docPagePolicy(7681);
    expect(policy).toMatch(/^sandbox allow-popups allow-popups-to-escape-sandbox;/);
    expect(policy).not.toMatch(/allow-scripts|allow-same-origin|script-src/);
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("frame-ancestors 'self' http://127.0.0.1:7681");
    expect(docPageHtml("<html><head><title>R</title></head></html>")).toBe(
      '<html><head><base target="_blank"><title>R</title></head></html>',
    );
    expect(docPageHtml("<p>x</p>")).toBe('<base target="_blank"><p>x</p>');
  });
});
