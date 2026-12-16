import { describe, expect, it } from "vitest";
import type { DocFile } from "./api";
import { defaultDoc, docName, findDoc, groupDocs } from "./docs";

const f = (path: string): DocFile => ({
  path,
  kind: path.endsWith(".html") ? "html" : "md",
  size: 1,
  mtime: "2026-10-19T00:00:00Z",
});
const files = [
  "HANDOFF.md",
  "decisions.md",
  "outreach/cold-outreach-kit.md",
  "research/s1a.md",
  "roadmap.html",
].map(f);

describe("docs page", () => {
  it("opens the last one read, else the first pin, else the handoff, else the first file", () => {
    expect(defaultDoc({ files, pins: ["roadmap.html"] }, "decisions.md")).toBe("decisions.md");
    expect(defaultDoc({ files, pins: ["roadmap.html"] }, "gone.md")).toBe("roadmap.html");
    expect(defaultDoc({ files, pins: [] }, null)).toBe("HANDOFF.md");
    expect(defaultDoc({ files: [f("b.md"), f("a.md")], pins: [] }, null)).toBe("b.md");
    expect(defaultDoc({ files: [], pins: [] }, null)).toBeNull();
  });

  it("groups by folder with the top level first", () => {
    expect(groupDocs(files).map((g) => [g.folder, g.files.length])).toEqual([
      ["", 3],
      ["outreach", 1],
      ["research", 1],
    ]);
  });

  it("names a document by its file and finds a link written from the project's root", () => {
    expect(docName("outreach/cold-outreach-kit.md")).toBe("cold-outreach-kit");
    expect(docName("roadmap.html")).toBe("roadmap");
    const have = new Set(files.map((x) => x.path));
    expect(findDoc("docs/decisions.md", have)).toBe("decisions.md");
    expect(findDoc("decisions.md", have)).toBe("decisions.md");
    expect(findDoc("docs/missing.md", have)).toBeNull();
  });
});
