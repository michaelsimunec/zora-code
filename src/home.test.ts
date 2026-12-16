import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  HomeRecommender,
  buildPrompt,
  fromTasks,
  inputHash,
  validate,
  type HomeInput,
} from "./home.js";

const input = (over: Partial<HomeInput> = {}): HomeInput => ({
  now: new Date("2026-09-22T13:00:00-04:00"),
  tasks: [
    {
      id: 7,
      title: "Pick the app name",
      due_at: "2026-09-25T13:00:00Z",
      priority: "normal",
      project_id: null,
    },
    {
      id: 3,
      title: "Start making progress on your goal",
      due_at: "2026-09-20T13:00:00Z",
      priority: "high",
      project_id: "recipe-box",
    },
  ],
  right_now: ["Goal 2: Recipe Box, 1 of 3 this week"],
  folders: [
    { id: "folder:0", label: "budget-cli", dir: "/home/u/code/budget-cli", about: "A local folder" },
    {
      id: "project:recipe-box",
      label: "Recipe Box",
      dir: "/home/u/projects/recipe-box",
      about: "A recipe app",
    },
  ],
  recent: [],
  passed: [],
  ...over,
});

describe("buildPrompt", () => {
  it("lists the folders by id, the tasks with their dates, and the backend's right now", () => {
    const p = buildPrompt(input());
    expect(p).toContain("- project:recipe-box: Recipe Box.");
    expect(p).toContain(
      "#3 Start making progress on your goal (overdue since 2026-09-20, high, project recipe-box)",
    );
    expect(p).toContain("Goal 2: Recipe Box");
  });
  it("says so when the backend did not answer", () => {
    expect(buildPrompt(input({ right_now: null }))).toContain("the backend did not answer");
  });
});

describe("inputHash", () => {
  it("ignores the clock and follows the tasks", () => {
    expect(inputHash(input())).toBe(inputHash(input({ now: new Date() })));
    expect(inputHash(input())).not.toBe(inputHash(input({ tasks: [] })));
  });
});

describe("validate", () => {
  it("keeps sessions in known folders and drops invented tasks", () => {
    const r = validate(
      {
        recommendations: [
          {
            title: "Name the product",
            why: "Due Friday",
            folder_id: "folder:0",
            prompt: "Help me pick a name",
            task_ids: [7, 99],
            effort: "quick",
          },
          {
            title: "Somewhere else",
            why: "",
            folder_id: "/etc",
            prompt: "x",
            task_ids: [],
            effort: "deep",
          },
          { title: "", why: "", folder_id: "folder:0", prompt: "x", task_ids: [], effort: "deep" },
        ],
      },
      input(),
    );
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({
      directory: "/home/u/code/budget-cli",
      task_ids: [7],
      effort: "quick",
    });
  });
  it("returns nothing for an answer of the wrong shape", () => {
    expect(validate("nope", input())).toEqual([]);
  });
});

describe("fromTasks", () => {
  it("puts the overdue high priority task first, in its project's folder", () => {
    const r = fromTasks(input());
    expect(r[0]?.task_ids).toEqual([3]);
    expect(r[0]?.directory).toBe("/home/u/projects/recipe-box");
    expect(r[1]?.directory).toBe("/home/u/code/budget-cli");
  });
});

describe("HomeRecommender", () => {
  const answer = {
    recommendations: [
      {
        title: "Name the product",
        why: "Due Friday",
        folder_id: "folder:0",
        prompt: "Help me pick a name",
        task_ids: [7],
        effort: "quick",
      },
    ],
  };

  it("shows the task stand-in first, then Claude's set once it lands, and keeps it on disk", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "home-")), "home.json");
    let calls = 0;
    const h = new HomeRecommender(file, async () => (calls++, answer));
    const first = h.current(input());
    expect(first.source).toBe("tasks");
    expect(first.refreshing).toBe(true);
    await h.settled();
    const second = h.current(input());
    expect(second.source).toBe("claude");
    expect(second.recommendations[0]?.title).toBe("Name the product");
    expect(calls).toBe(1);
    expect(JSON.parse(readFileSync(file, "utf8")).source).toBe("claude");
    // A new process reads the kept set without asking again.
    const again = new HomeRecommender(file, async () => (calls++, answer));
    expect(again.current(input()).source).toBe("claude");
    expect(calls).toBe(1);
  });

  it("asks again when the tasks change and the set is older than twenty minutes, or on Refresh", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "home-")), "home.json");
    let calls = 0;
    const h = new HomeRecommender(file, async () => (calls++, answer));
    h.current(input());
    await h.settled();
    h.current(input({ tasks: [], now: new Date("2026-09-22T13:10:00-04:00") }));
    await h.settled();
    expect(calls).toBe(1);
    h.current(input({ tasks: [], now: new Date("2026-09-22T13:30:00-04:00") }));
    await h.settled();
    expect(calls).toBe(2);
    h.current(input({ tasks: [], now: new Date("2026-09-22T13:31:00-04:00") }), true);
    await h.settled();
    expect(calls).toBe(3);
  });

  it("keeps the stand-in and rests ten minutes after a failure", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "home-")), "home.json");
    let calls = 0;
    const h = new HomeRecommender(file, async () => {
      calls++;
      throw new Error("not logged in");
    });
    h.current(input());
    await h.settled();
    const r = h.current(input({ now: new Date("2026-09-22T13:05:00-04:00") }));
    expect(r.source).toBe("tasks");
    expect(r.error).toBe("not logged in");
    expect(calls).toBe(1);
    h.current(input({ now: new Date("2026-09-22T13:11:00-04:00") }));
    await h.settled();
    expect(calls).toBe(2);
  });
});

describe("rightNowLines", () => {
  it("turns the goals snapshot into short lines", async () => {
    const { rightNowLines } = await import("./home.js");
    const l = rightNowLines({
      goals: [
        {
          number: 2,
          title: "Start a business",
          measure: "sessions",
          week: { actual: 1, target: 3, status: "behind" },
        },
      ],
      morning: { status: "answered", one_thing: "Name the app", list: ["a", "b"] },
      waiting_on: null,
      habits: [{ name: "Walk", done_today: false, this_week: 2, target: 5 }],
    });
    expect(l).toEqual([
      "Goal 2: Start a business (sessions); this week 1 of 3, behind",
      "Today's one thing: Name the app",
      "Today's list: a; b",
      "Habits not done today: Walk",
    ]);
    expect(rightNowLines({})).toEqual([]);
  });
});

describe("cards the user waved away", () => {
  it("are named in the prompt and kept out of the stand-in set", () => {
    const i = input({ passed: ["Pick the app name"] });
    expect(buildPrompt(i)).toContain("do not offer them again");
    expect(fromTasks(i).map((r) => r.title)).not.toContain("Pick the app name");
  });
});
