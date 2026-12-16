import { mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { Folders } from "./folders.js";

describe("folders file", () => {
  let root: string;
  let app: string;
  let file: string;
  let f: Folders;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "zc-folders-"));
    app = join(root, "app");
    mkdirSync(join(app, "src"), { recursive: true });
    mkdirSync(join(root, "notes"));
    mkdirSync(join(root, "outside"));
    file = join(root, "support", "folders.json");
    f = new Folders(file);
  });

  it("starts empty when there is no file", () => {
    expect(f.list()).toEqual([]);
  });

  it("adds an absolute folder that exists, once, and saves it at mode 600", () => {
    f.add(app);
    f.add(join(root, "notes"));
    f.add(join(root, "notes"));
    expect(f.list().map((x) => x.label)).toEqual(["app", "notes"]);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ folders: [{ path: app, label: "app" }, { path: join(root, "notes"), label: "notes" }] });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(() => f.add("relative/path")).toThrow(/absolute/);
    expect(() => f.add(join(root, "missing"))).toThrow(/no such folder/);
    expect(new Folders(file).list()).toHaveLength(2);
  });

  it("reads a folder's docs pins and links, keeps them when the list is saved, and drops bad ones", () => {
    mkdirSync(join(root, "support"), { recursive: true });
    const docs = { pins: ["docs/roadmap.html", "../x.md"], links: [{ label: "Plan", url: "https://example.com/plan" }, { url: "file:///etc" }] };
    writeFileSync(file, JSON.stringify({ folders: [{ path: join(root, "notes"), label: "notes", docs }] }));
    const want = { pins: ["roadmap.html"], links: [{ label: "Plan", url: "https://example.com/plan" }] };
    expect(f.list()[0]).toEqual({ path: join(root, "notes"), label: "notes", docs: want });
    f.add(join(root, "outside"));
    expect(new Folders(file).list()[0]?.docs).toEqual(want);
  });

  it("reads a folder's domain from the file, keeps it on save, and drops one that is not a domain", () => {
    mkdirSync(join(root, "support"), { recursive: true });
    writeFileSync(file, JSON.stringify({ folders: [{ path: join(root, "notes"), label: "notes", domain: "personal-projects" }, { path: join(root, "outside"), label: "out", domain: "nope" }] }));
    expect(f.list()).toEqual([{ path: join(root, "notes"), label: "notes", domain: "personal-projects" }, { path: join(root, "outside"), label: "out" }]);
    f.remove(1);
    expect(JSON.parse(readFileSync(file, "utf8")).folders).toEqual([{ path: join(root, "notes"), label: "notes", domain: "personal-projects" }]);
  });

  it("removes by index, and refuses an index that is not there", () => {
    f.add(app);
    f.add(join(root, "notes"), "My notes");
    expect(() => f.remove(5)).toThrow(/no folder/);
    expect(f.remove(0)).toEqual([{ path: join(root, "notes"), label: "My notes" }]);
  });

  it("allows a listed folder and anything inside it, nothing else", () => {
    f.add(app);
    expect(f.allows(app)).toBe(true);
    expect(f.allows(join(app, "src"))).toBe(true);
    expect(f.allows(join(root, "notes"))).toBe(false);
    expect(f.allows(`${app}-evil`)).toBe(false);
    expect(f.allows("src")).toBe(false);
    // A symlink inside a listed folder that points out of it is judged by where it points.
    symlinkSync(join(root, "outside"), join(app, "escape"));
    expect(f.allows(join(app, "escape"))).toBe(false);
  });
});
