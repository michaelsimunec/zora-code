// Invented data for the mock backend: one made-up developer's side projects, tasks, goals, calendar
// and open questions. Nothing here is real. Dates are set relative to the moment the app starts, so
// the demo always has something due today, something overdue and something later this week.
import type { BackendProject, CalendarEvent, Task, TodaySnapshot } from "../backend.js";
import type { QuestionRow } from "../questions.js";

const DAY = 86_400_000;

/** An ISO time `days` from `now` at the given local hour. */
function at(now: Date, days: number, hour: number): string {
  const d = new Date(now.getTime() + days * DAY);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}

export interface DemoProject extends BackendProject {
  slug: string;
  title: string;
  about: string;
  milestones: string[];
}

export const DEMO_PROJECTS: DemoProject[] = [
  {
    slug: "recipe-box",
    title: "Recipe Box",
    about: "A small web app that saves recipes from any page and scales the ingredients.",
    status: "building",
    milestones: ["Import a recipe from a link", "Scale servings up and down", "Share a recipe as a link"],
  },
  {
    slug: "trail-log",
    title: "Trail Log",
    about: "A phone-friendly log of hikes: distance, climb, photos and a map of each route.",
    status: "planning",
    milestones: ["Pick the database", "Record a hike from a GPX file", "Show the route on a map"],
  },
  {
    slug: "budget-cli",
    title: "Budget CLI",
    about: "A command-line tool that reads a bank CSV export and sorts spending into categories.",
    status: "maintenance",
    milestones: ["Read three bank CSV formats", "Category rules in a config file"],
  },
];

export function demoTasks(now: Date): Task[] {
  return [
    { id: 101, title: "Fix the ingredient parser for fractions like 1 1/2", status: "open", due_at: at(now, -1, 17), priority: "high", tags: ["personal-projects"], project_id: "recipe-box" },
    { id: 102, title: "Add a serving-size slider to the recipe page", status: "open", due_at: at(now, 0, 18), priority: "normal", tags: ["personal-projects"], project_id: "recipe-box" },
    { id: 103, title: "Decide on SQLite or Postgres for Trail Log?", status: "open", due_at: at(now, 1, 12), priority: "high", tags: ["personal-projects"], project_id: "trail-log" },
    { id: 104, title: "Write the GPX import with two sample files", status: "open", due_at: at(now, 3, 17), priority: "normal", tags: ["personal-projects"], project_id: "trail-log" },
    { id: 105, title: "Support the semicolon CSV format", status: "open", due_at: at(now, 4, 17), priority: "low", tags: ["work"], project_id: "budget-cli" },
    { id: 106, title: "Renew the domain for the recipe site", status: "open", due_at: at(now, 2, 9), priority: "normal", tags: ["admin"], project_id: null },
  ];
}

export function demoToday(): TodaySnapshot {
  return {
    goals: [
      { number: 1, title: "Ship one feature a week", measure: "features shipped", week: { actual: 1, target: 1, status: "on_track" } },
      { number: 2, title: "Write about what I build", measure: "posts", week: { actual: 0, target: 1, status: "behind" } },
    ],
    morning: { status: "done", one_thing: "Get fraction parsing right in Recipe Box", list: ["Parser fix", "Pick the Trail Log database"] },
    waiting_on: null,
    habits: [
      { name: "Walk", done_today: true, this_week: 3, target: 5 },
      { name: "Read", done_today: false, this_week: 2, target: 5 },
    ],
  };
}

export function demoCalendar(now: Date): CalendarEvent[] {
  return [
    { id: 1, title: "Pairing session on the parser", start: at(now, 0, 10) },
    { id: 2, title: "Lunch", start: at(now, 0, 12) },
    { id: 3, title: "Code review for Budget CLI", start: at(now, 0, 16) },
    { id: 4, title: "Trail Log planning call", start: at(now, 1, 11) },
  ];
}

export function demoQuestions(now: Date): QuestionRow[] {
  const created = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * 3600_000).toISOString();
  return [
    {
      id: 201,
      kind: "task_proposal",
      payload: { title: "Add a test for recipes with no ingredients list", why: "The importer crashed on one such page last week.", project: "recipe-box" },
      created_at: created(5),
    },
    {
      id: 202,
      kind: "project_question",
      payload: { qid: "Q3", title: "Which map library should Trail Log use?", text: "Which map library should Trail Log use?", why: "The route view is the next milestone after the database.", project: "trail-log", options: ["Leaflet", "MapLibre", "Decide after the GPX import"], multi: false },
      created_at: created(20),
    },
    {
      id: 203,
      kind: "entity_create",
      payload: { name: "GPX", kind: "topic" },
      created_at: created(30),
    },
  ];
}

/**
 * Home's recommended sessions for the demo, written ahead in the shape `claude -p` answers with, so
 * Home looks the way it does in normal use without calling Claude. Folder ids are the demo projects'.
 */
export function demoRecommendations(): unknown {
  return {
    recommendations: [
      {
        title: "Fix the fraction parsing in the ingredient parser",
        why: "It was due yesterday and it is high priority. Scaling servings, the next milestone, depends on it.",
        folder_id: "project:recipe-box",
        prompt: 'Let\'s fix task #101: the ingredient parser should read fractions like "1 1/2" and "3/4 cup". Read the parser and its tests first, add failing tests for the cases, then fix it.',
        task_ids: [101],
        effort: "focused",
      },
      {
        title: "Write up SQLite or Postgres for Trail Log",
        why: "The decision is due tomorrow and blocks the GPX import. A short comparison is enough to decide.",
        folder_id: "project:trail-log",
        prompt: "Let's settle task #103. Read plan.md, then write docs/database.md comparing SQLite and Postgres for this app (one user, a phone, routes with a few thousand points), and end with a recommendation.",
        task_ids: [103],
        effort: "quick",
      },
      {
        title: "Add the serving-size slider",
        why: "Due today, and it is the visible half of the scaling milestone once the parser is fixed.",
        folder_id: "project:recipe-box",
        prompt: "Let's work on task #102: a serving-size slider on the recipe page that scales every ingredient. Tell me how you would build it before you start.",
        task_ids: [102],
        effort: "focused",
      },
      {
        title: "Support the semicolon CSV format in Budget CLI",
        why: "Low priority, but a quick win for this week's goal of shipping one feature.",
        folder_id: "project:budget-cli",
        prompt: "Let's work on task #105: read bank exports that use semicolons as the separator and commas for decimals. Add a sample file and a test first.",
        task_ids: [105],
        effort: "quick",
      },
    ],
  };
}
