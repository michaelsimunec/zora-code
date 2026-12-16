import { describe, expect, it } from "vitest";
import type { Folder, Projects, SessionView } from "./api";
import { DOMAIN_HUE } from "./domain";
import { buildGroups, cleanTitle, displayTitle, niceName, ownTitle, placeOf, shortTitle } from "./groups";
import { placeOf as homePlace } from "./home";

const folders: Folder[] = [
  { path: "/home/u/code/budget-cli", label: "budget-cli" },
  { path: "/home/u/code/notes", label: "notes" },
];
const projects: Projects = {
  projects: [
    { slug: "recipe-box", title: "Recipe Box with a meal planner", dir: "/home/u/projects/recipe-box", status: "active", open_tasks: 4, tasks: [], milestones: [], suggestions: 3, research_files: 1, last_activity_at: null, domain: "work" },
    { slug: "trail-log", title: "Trail Log", dir: "/home/u/projects/trail-log", status: "active", open_tasks: 0, tasks: [], milestones: [], suggestions: 0, research_files: 0, last_activity_at: null },
  ],
  backend_ok: true,
  local: [{ path: "/home/u/code/budget-cli", label: "budget-cli", branch: "main" }],
  at: "",
};
const s = (id: number, directory: string, started_at: string, kind: "claude" | "shell" = "claude"): SessionView => ({ id, kind, directory, folder: directory.split("/").pop() ?? "", title: "", state: "running", started_at, detach_until: null, pid: 1, cols: 80, rows: 24, args: [], claude_session_id: null, last_output_at: started_at, replayed: 0 });

describe("sidebar groups", () => {
  it("places a session under its backend project, its local folder, or nowhere", () => {
    expect(placeOf("/home/u/projects/recipe-box/docs", folders, projects)).toMatchObject({ key: "project:recipe-box", kind: "project", label: "Recipe Box" });
    expect(placeOf("/home/u/code/budget-cli/src", folders, projects)).toMatchObject({ key: "folder:/home/u/code/budget-cli", kind: "local", branch: "main" });
    expect(placeOf("/tmp/x", folders, projects).kind).toBe("other");
  });

  it("groups open tabs before detached ones, newest first, and lists the rest as not open", () => {
    const sessions = [s(1, "/home/u/projects/recipe-box", "2026-09-11T10:00:00Z"), s(2, "/home/u/code/budget-cli", "2026-09-11T09:00:00Z"), s(3, "/home/u/code/budget-cli", "2026-09-11T11:00:00Z", "shell")];
    const { groups, closed } = buildGroups({ sessions, openIds: [3, 1], folders, projects, lastByDir: { "/home/u/code/notes": "2026-09-10T12:00:00Z" } });
    expect(groups.map((g) => g.key)).toEqual(["folder:/home/u/code/budget-cli", "project:recipe-box"]);
    expect(groups[0]?.items).toEqual([
      { id: 3, open: true },
      { id: 2, open: false },
    ]);
    expect(closed.map((c) => c.key)).toEqual(["project:trail-log", "folder:/home/u/code/notes"]);
    expect(closed[0]?.sub).toBe("Active · no open tasks");
    expect(closed[0]?.archived).toBe(false);
    expect(closed[1]).toMatchObject({ sub: "Local folder", last: "2026-09-10T12:00:00Z" });
  });

  it("shortens titles and names sessions without their folder", () => {
    expect(shortTitle("Recipe Box with a meal planner")).toBe("Recipe Box");
    expect(displayTitle("notes: Build the sidebar", "notes", "claude")).toBe("Build the sidebar");
    expect(displayTitle("notes", "notes", "claude")).toBe("New conversation");
    expect(displayTitle("notes", "notes", "shell")).toBe("Shell");
  });

  it("writes folder names and session titles the way a person would", () => {
    expect(niceName("budget-cli")).toBe("Budget CLI");
    expect(niceName("trail-log-for-the-api")).toBe("Trail Log for the API");
    expect(niceName("claude_code_via_mcp")).toBe("Claude Code via MCP");
    expect(niceName("Notes")).toBe("Notes");
    expect(niceName("Meal plan for the week")).toBe("Meal plan for the week");
    expect(placeOf("/home/u/code/budget-cli", folders, projects).label).toBe("Budget CLI");
    expect(placeOf("/tmp/some-scratch-dir", folders, projects).label).toBe("Some Scratch Dir");
    // A pasted block's tags, whole or cut off by the title's length, are not a name.
    expect(cleanTitle('<pasted_content id="632c"> You\'re picking up th…')).toBe("You're picking up th…");
    expect(cleanTitle('Read this <pasted_content id="3f9f…')).toBe("Read this");
    expect(displayTitle('notes: <pasted_content id="632c"> you\'re picking up', "notes", "claude")).toBe("You're picking up");
    expect(displayTitle('notes: <pasted_content id="632c…', "notes", "claude")).toBe("New conversation");
    expect(ownTitle("notes", "notes")).toBe("");
    expect(ownTitle("notes: fix the header", "notes")).toBe("Fix the header");
  });

  it("gives a place the same domain colour in the sidebar as on Home, and a plain folder none", () => {
    const withDomain: Folder[] = [{ ...folders[0]!, domain: "personal-projects" }, folders[1]!];
    const sessions = [s(1, "/home/u/projects/recipe-box", "2026-09-11T10:00:00Z"), s(2, "/home/u/code/budget-cli", "2026-09-11T09:00:00Z")];
    const { groups, closed } = buildGroups({ sessions, openIds: [1, 2], folders: withDomain, projects, lastByDir: {} });
    const rec = { title: "t", why: "", folder_id: "project:recipe-box", directory: "/home/u/projects/recipe-box", folder_label: "", prompt: "p", task_ids: [], effort: "quick" as const };
    expect(groups.find((g) => g.key === "project:recipe-box")?.hue).toEqual(DOMAIN_HUE.work);
    expect(homePlace(rec, projects).domain).toEqual(DOMAIN_HUE.work);
    expect(groups.find((g) => g.key === "folder:/home/u/code/budget-cli")?.hue).toEqual(DOMAIN_HUE["personal-projects"]);
    expect(homePlace({ ...rec, directory: "/home/u/code/budget-cli", folder_id: "folder:0" }, projects, withDomain).domain).toEqual(DOMAIN_HUE["personal-projects"]);
    expect(closed.find((c) => c.key === "project:trail-log")?.hue).toBeNull();
    expect(closed.find((c) => c.key === "folder:/home/u/code/notes")?.hue).toBeNull();
  });
});

describe("the title bar's folder", () => {
  it("keeps the start and the end of a long path", async () => {
    const { shortPath } = await import("./sheet");
    expect(shortPath("/home/u/code/notes", "/home/u")).toBe("~/code/notes");
    expect(shortPath("/home/u/code/clients/a-very-long-folder-name-for-a-recipe-box-with-a-planner", "/home/u")).toBe("~/code/…/a-very-long-folder-name-for-a-recipe-box-with-a-planner");
  });
  it("lists a folder that is a project's own folder once, as the project", () => {
    const both: Folder[] = [...folders, { path: "/home/u/projects/trail-log", label: "Trail Log" }];
    const { closed } = buildGroups({ sessions: [], openIds: [], folders: both, projects, lastByDir: {} });
    expect(closed.filter((c) => c.dir === "/home/u/projects/trail-log").map((c) => c.key)).toEqual(["project:trail-log"]);
  });
});
