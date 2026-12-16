import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DOMAIN_HUE } from "./domain";
import { greeting, LATER_MS, laterView, placeOf } from "./home";
import type { Projects, Recommendation } from "./api";

const rec = (over: Partial<Recommendation> = {}): Recommendation => ({
  title: "Answer the three open questions",
  why: "Due tomorrow",
  folder_id: "project:recipe-box",
  directory: "/home/u/projects/recipe-box",
  folder_label: "Recipe Box",
  prompt: "Open questions.md",
  task_ids: [101],
  effort: "focused",
  ...over,
});

const projects = {
  projects: [
    {
      slug: "recipe-box",
      title: "Recipe Box",
      dir: "/home/u/projects/recipe-box",
      status: "active",
      open_tasks: 12,
      tasks: [],
      milestones: [],
      suggestions: null,
      research_files: null,
      last_activity_at: new Date(Date.now() - 3600_000).toISOString(),
    },
  ],
  backend_ok: true,
  local: [],
  at: "",
} as unknown as Projects;

describe("placeOf", () => {
  it("names the backend project and what the backend knows about it", () => {
    const p = placeOf(rec(), projects);
    expect(p.label).toBe("Recipe Box");
    expect(p.letter).toBe("R");
    expect(p.sub).toContain("12 open tasks");
    expect(p.sub).toContain("active");
    expect(p.sub).toMatch(/worked on/);
  });
  it("falls back to the folder's name and its path", () => {
    expect(
      placeOf(rec({ directory: "/Users/u/code/thing", folder_id: "folder:1", folder_label: "thing" }), projects),
    ).toMatchObject({ label: "Thing", sub: "~/code/thing" });
  });
  it("colours a card by its project's domain, and leaves one with none neutral", () => {
    const withDomain = {
      ...projects,
      projects: projects.projects.map((z) => ({ ...z, domain: "work" as const })),
    };
    expect(placeOf(rec(), withDomain).domain).toEqual(DOMAIN_HUE.work);
    expect(placeOf(rec(), projects).domain).toBeNull();
  });
  it("colours a card in a listed folder by the domain set for that folder", () => {
    const r = rec({ directory: "/home/u/code/site/src", folder_id: "folder:1", folder_label: "site" });
    const folders = [{ path: "/home/u/code/site", label: "site", domain: "learning" as const }];
    expect(placeOf(r, projects, folders).domain).toEqual(DOMAIN_HUE.learning);
    expect(placeOf(r, projects).domain).toBeNull();
  });
});

describe("DOMAIN_HUE", () => {
  it("names only tokens that are defined, in light and dark", () => {
    const css = readFileSync(
      join(new URL(".", import.meta.url).pathname, "./tokens.css"),
      "utf8",
    );
    for (const { color } of Object.values(DOMAIN_HUE)) {
      const name = /var\((--[a-z-]+)\)/.exec(color)?.[1] ?? "";
      expect(css.match(new RegExp(`^\\s*${name}:`, "gm"))?.length ?? 0).toBeGreaterThanOrEqual(2);
    }
  });
});

describe("greeting", () => {
  it("follows the clock", () => {
    expect(greeting(new Date(2026, 8, 22, 2))).toBe("Working late");
    expect(greeting(new Date(2026, 8, 22, 9))).toBe("Good morning");
    expect(greeting(new Date(2026, 8, 22, 14))).toBe("Good afternoon");
    expect(greeting(new Date(2026, 8, 22, 21))).toBe("Good evening");
  });
});

describe("laterView", () => {
  const rec = (title: string): Recommendation => ({
    title,
    why: "",
    folder_id: "f",
    directory: "/x",
    folder_label: "x",
    prompt: "",
    task_ids: [],
    effort: "quick",
  });
  const NOW = 1_800_000_000_000;
  const set = [rec("A"), rec("B"), rec("C")];

  it("hides a card put away until its time is up", () => {
    const later = [{ r: rec("B"), until: NOW + LATER_MS }];
    const v = laterView(set, later, [], NOW);
    expect(v.cards.map((r) => r.title)).toEqual(["A", "C"]);
    expect(v.away).toBe(1);
    expect(laterView(set, later, [], NOW + LATER_MS).cards.map((r) => r.title)).toEqual([
      "A",
      "B",
      "C",
    ]);
  });

  it("brings a card back on top when a newer set dropped it, unless it was passed", () => {
    const later = [{ r: rec("Z"), until: NOW - 1 }];
    expect(laterView(set, later, [], NOW).cards.map((r) => r.title)).toEqual(["Z", "A", "B", "C"]);
    expect(laterView(set, later, ["Z"], NOW).cards.map((r) => r.title)).toEqual(["A", "B", "C"]);
  });

  it("forgets a returned card a day after it came back", () => {
    const later = [
      { r: rec("Z"), until: NOW - 2 * 86_400_000 },
      { r: rec("Y"), until: NOW - 60_000 },
    ];
    expect(laterView(set, later, [], NOW).keep.map((l) => l.r.title)).toEqual(["Y"]);
  });
});
