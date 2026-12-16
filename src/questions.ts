// The Questions page: every open question the assistant holds for the user, in one list they can go
// through with a tap each. The backend's question rows are turned here into one shape (what is
// asked, the quick answers, and how an answer is sent). answerCalls says which backend route an
// answer takes over HTTP: the memory path for memory questions and each module's own tool for its
// cards. A trade idea is only linked, because it is taken in the assistant after seeing its details.

export interface QuestionRow {
  id: number;
  kind: string;
  payload: Record<string, unknown>;
  created_at?: string;
}

export type AnswerRoute = "memory" | "suggestion" | "habit" | "money" | "business" | "task" | "tidy" | "link";

export interface QuestionChoice {
  label: string;
  value: string;
  /** The choice that says no; drawn quieter than the others. */
  quiet?: boolean;
}

/** An open task whose work is a decision or an answer, and what the page knows about it. */
export interface DecisionTask {
  id: number;
  project: string | null;
  due_at: string | null;
  overdue: boolean;
  /** The questions.md numbers its title names, and whether each still has an open card. */
  refs: { qid: string; open: boolean }[];
  /** A Home recommendation that cites it: a session that talks the decision through. */
  session: { title: string; directory: string; prompt: string } | null;
}

export interface QuestionView {
  /** Unique across questions and tasks, for keys and for Later. */
  key: string;
  task: DecisionTask | null;
  /** The first row's id; `ids` holds every row one answer settles (the audit repeats itself). */
  id: number;
  ids: number[];
  kind: string;
  /** Where it comes from, as the assistant names it: Memory, Projects, Businesses, Money, Habits, Markets. */
  group: string;
  /** The assistant's space it is answered in, for "open in the assistant" links. */
  space: string;
  title: string;
  detail: string;
  choices: QuestionChoice[];
  route: AnswerRoute;
  /** A business question's picks: several allowed, and a note box for what they miss. */
  options: string[];
  multi: boolean;
  /** A subscription card with no amount on its receipt asks for one before Add. */
  needs_amount: boolean;
  created_at: string | null;
}

export interface Answer {
  id: number;
  /** A task's project, where an answer is written into decisions.md. */
  project?: string | null;
  /** A task's title, which leads the decision line or the note. */
  title?: string;
  ids?: number[];
  route: AnswerRoute;
  choice?: string;
  picks?: string[];
  note?: string;
  amount?: number;
}

/** SQLite's "2026-09-28 05:00:00" is UTC; as ISO so the page can say how long it has waited. */
function utc(v: string | undefined): string | null {
  if (!v) return null;
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(v) ? `${v.replace(" ", "T")}Z` : v;
}

const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const words = (v: unknown) => s(v).replaceAll("_", " ");

const MEMORY_KINDS = new Set(["entity_link", "entity_create", "category", "contradiction", "merge", "duplicate", "orphan", "tag_merge", "confirm"]);

/** The groups in the order the page shows them: what unblocks work first, the tidy ups last. */
export const GROUP_ORDER = ["Decisions", "Businesses", "Projects", "Habits", "Money", "Memory", "Markets", "Other"];

function memoryQuestion(q: QuestionRow): Pick<QuestionView, "title" | "detail" | "choices"> {
  const p = q.payload;
  switch (q.kind) {
    case "entity_link": {
      const c = (p["candidates"] as { id: number; name: string }[] | undefined) ?? [];
      return {
        title: `Who or what is "${s(p["mention"])}"?`,
        detail: "",
        choices: [...c.map((x) => ({ label: x.name, value: String(x.id) })), { label: "None of them", value: "none", quiet: true }],
      };
    }
    case "entity_create":
      return {
        title: `Is "${s(p["name"])}" a ${s(p["kind"])} worth remembering?`,
        detail: "",
        choices: [
          { label: "Yes", value: "yes" },
          { label: "No", value: "no", quiet: true },
        ],
      };
    case "category":
      return {
        title: "Which tag fits this?",
        detail: s(p["text"]),
        choices: ((p["suggestions"] as string[] | undefined) ?? []).map((x) => ({ label: words(x), value: x })),
      };
    case "contradiction": {
      const old = ((p["old"] as { object: string }[] | undefined) ?? []).map((o) => o.object).join(", ");
      return {
        title: `${words(p["predicate"])}: "${old}" or "${s(p["new"])}"?`,
        detail: "",
        choices: [
          { label: `Keep "${old}"`, value: "old" },
          { label: `Use "${s(p["new"])}"`, value: "new" },
        ],
      };
    }
    case "merge":
      return {
        title: `Merge "${s(p["a"])}" into "${s(p["b"])}"?`,
        detail: "",
        choices: [
          { label: "Yes, the same", value: "yes" },
          { label: "No", value: "no", quiet: true },
        ],
      };
    case "duplicate":
      return {
        title: `Are "${s(p["a"])}" and "${s(p["b"])}" the same ${s(p["kind"]) || "thing"}?`,
        detail: "",
        choices: [
          { label: `Yes, merge into ${s(p["b"])}`, value: "yes" },
          { label: "No, keep both", value: "no", quiet: true },
        ],
      };
    case "orphan":
      return {
        title: `Keep "${s(p["name"])}"?`,
        detail: `A ${s(p["kind"])} with nothing linked to it for 30 days.`,
        choices: [
          { label: "Keep", value: "keep" },
          { label: "Archive", value: "archive" },
          { label: "Skip for now", value: "skip", quiet: true },
        ],
      };
    case "tag_merge":
      return {
        title: `The tag "${s(p["tag"])}" was used once in 90 days.`,
        detail: "",
        choices: [...(p["into"] ? [{ label: `Merge into ${s(p["into"])}`, value: s(p["into"]) }] : []), { label: "Keep it", value: "keep" }],
      };
    default:
      // confirm
      return {
        title: `Still true? ${s(p["name"])}: ${words(p["predicate"])} ${s(p["object"])}`,
        detail: "",
        choices: [
          { label: "Yes", value: "yes" },
          { label: "No longer", value: "retire" },
          { label: "Skip", value: "skip", quiet: true },
        ],
      };
  }
}

const ACCEPT = (yes: string, no: string): QuestionChoice[] => [
  { label: yes, value: "accept" },
  { label: no, value: "reject", quiet: true },
];

/** One row as the page shows it. */
export function describe(q: QuestionRow): Omit<QuestionView, "ids"> {
  const p = q.payload;
  const base = { key: `q:${q.id}`, task: null, id: q.id, kind: q.kind, options: [] as string[], multi: false, needs_amount: false, created_at: utc(q.created_at) };
  if (MEMORY_KINDS.has(q.kind)) {
    const m = memoryQuestion(q);
    // A tag question with no suggestions has nothing to tap; it is answered in Memory.
    return { ...base, ...m, group: "Memory", space: "memory", route: m.choices.length ? "memory" : "link" };
  }
  switch (q.kind) {
    case "task_proposal":
      return {
        ...base,
        group: "Projects",
        space: "projects",
        title: `Add the task "${s(p["title"])}"?`,
        detail: [s(p["why"]), p["project"] ? `Project: ${s(p["project"])}` : ""].filter(Boolean).join("\n"),
        choices: ACCEPT("Add task", "No"),
        route: "suggestion",
      };
    case "habit_proposal":
      return {
        ...base,
        group: "Habits",
        space: "habits",
        title: `Track "${s(p["name"])}" as a habit?`,
        detail: [s(p["why"]), p["cadence"] ? `${words(p["cadence"])}${p["target_per_week"] ? `, ${s(p["target_per_week"])} a week` : ""}` : ""].filter(Boolean).join("\n"),
        choices: ACCEPT("Start it", "No"),
        route: "habit",
      };
    case "subscription": {
      const amount = typeof p["amount"] === "number" ? `${(p["amount"] as number).toFixed(2)} ${s(p["currency"])}`.trim() : "";
      const deadline = p["kind"] === "deadline";
      return {
        ...base,
        group: "Money",
        space: "money",
        title: deadline ? `Track the deadline "${s(p["name"] || p["merchant"])}"?` : `Add ${s(p["merchant"] || p["name"])} as a subscription?`,
        detail: [s(p["name"]) !== s(p["merchant"]) && !deadline ? s(p["name"]) : "", [amount, words(p["cadence"]), p["next_date"] ? `next ${s(p["next_date"])}` : ""].filter(Boolean).join(", ")].filter(Boolean).join("\n"),
        choices: ACCEPT("Add", "Ignore"),
        route: "money",
        needs_amount: !deadline && typeof p["amount"] !== "number",
      };
    }
    case "project_question":
      return {
        ...base,
        group: "Businesses",
        space: "businesses",
        title: s(p["title"]) || `Question ${s(p["qid"])}`,
        detail: [s(p["text"]) !== s(p["title"]) ? s(p["text"]) : "", p["why"] ? `Why: ${s(p["why"])}` : "", p["project"] ? `Business: ${s(p["project"])}` : ""].filter(Boolean).join("\n"),
        choices: [],
        route: "business",
        options: ((p["options"] as string[] | undefined) ?? []).filter((o) => typeof o === "string" && o.trim()),
        multi: p["multi"] === true,
      };
    case "tidy_confirm":
      return {
        ...base,
        group: "Decisions",
        space: "tasks",
        title: `Looks done: ${s(p["title"])}`,
        detail: [s(p["evidence"]) || s(p["reason"]), p["project"] ? `Project: ${s(p["project"])}` : ""].filter(Boolean).join("\n"),
        choices: ACCEPT("Close it", "Keep it open"),
        route: "tidy",
      };
    case "trade_idea":
      return {
        ...base,
        group: "Markets",
        space: "markets",
        title: `Trade idea: ${s(p["direction"])} ${s(p["symbol"])}`.trim(),
        detail: `${p["setup"] ? `A ${words(p["setup"])} setup. ` : ""}Its stop, target and horizon are in Markets, where it is taken.`,
        choices: [],
        route: "link",
      };
    default:
      return { ...base, group: "Other", space: "", title: words(q.kind), detail: "", choices: [], route: "link" };
  }
}

/**
 * Every open row as one list, grouped in GROUP_ORDER and oldest first inside a group, with rows
 * that ask the same thing folded into one.
 */
export function questionViews(rows: QuestionRow[]): QuestionView[] {
  const byKey = new Map<string, QuestionView>();
  for (const r of rows) {
    const v = describe(r);
    const fold = `${v.kind}\u0000${v.title}\u0000${v.detail}\u0000${v.choices.map((c) => c.value).join(",")}`;
    const seen = byKey.get(fold);
    if (seen) seen.ids.push(r.id);
    else byKey.set(fold, { ...v, ids: [r.id] });
  }
  const rank = (g: string) => {
    const i = GROUP_ORDER.indexOf(g);
    return i < 0 ? GROUP_ORDER.length : i;
  };
  return [...byKey.values()].sort((a, b) => rank(a.group) - rank(b.group) || a.id - b.id);
}

/** A task title that asks for a decision or an answer rather than for work. */
export const DECISION_TITLE = /^(answer|pick|decide|choose|confirm|approve|settle)\b|\?\s*$|\bQ\d+\b/i;

/** The questions.md numbers a title names: "Q14 to Q19", "Q20-Q23", "Q5 and Q7", "Q25". */
export function qRefs(title: string): string[] {
  const out: string[] = [];
  const range = /\bQ(\d+)\s*(?:to|-|–|through)\s*Q?(\d+)\b/gi;
  let rest = title;
  for (const m of title.matchAll(range)) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (b >= a && b - a < 40) for (let n = a; n <= b; n++) out.push(`Q${n}`);
    rest = rest.replace(m[0], " ");
  }
  for (const m of rest.matchAll(/\bQ(\d+)\b/gi)) out.push(`Q${Number(m[1])}`);
  return [...new Set(out)];
}

export interface TaskRow {
  id: number;
  title: string;
  status: string;
  due_at: string | null;
  priority?: string;
  project_id: string | null;
}

export interface SessionHint {
  title: string;
  directory: string;
  prompt: string;
  task_ids: number[];
}

/**
 * The open tasks that are decisions, as questions. A task naming questions.md numbers checks them
 * against the open project question cards: when none is still open the answers are in the file
 * and the task only needs closing, so it does not sit overdue after the answers were written.
 */
export function taskViews(tasks: TaskRow[], rows: QuestionRow[], recs: SessionHint[], now: Date): QuestionView[] {
  const openCards = new Set(
    rows.filter((r) => r.kind === "project_question").map((r) => `${s(r.payload["project"])}\u0000${s(r.payload["qid"]).toUpperCase()}`),
  );
  return tasks
    .filter((t) => (t.status === "open" || t.status === "snoozed") && DECISION_TITLE.test(t.title))
    .map((t) => {
      const refs = qRefs(t.title).map((qid) => ({ qid, open: openCards.has(`${t.project_id ?? ""}\u0000${qid}`) }));
      const rec = recs.find((r) => r.task_ids.includes(t.id));
      const overdue = t.due_at !== null && Date.parse(t.due_at) < now.getTime();
      const openRefs = refs.filter((r) => r.open).map((r) => r.qid);
      const detail = !refs.length
        ? ""
        : openRefs.length
          ? `Still open in questions.md: ${openRefs.join(", ")}, on this page under Businesses.`
          : `${refs.length === 1 ? refs[0]!.qid : `${refs[0]!.qid} to ${refs[refs.length - 1]!.qid}`} ${refs.length === 1 ? "is" : "are"} already answered in questions.md, so this task only needs closing.`;
      return {
        key: `t:${t.id}`,
        id: t.id,
        ids: [t.id],
        kind: "task",
        group: "Decisions",
        space: "tasks",
        title: t.title,
        detail,
        choices: [],
        route: "task" as const,
        options: [],
        multi: false,
        needs_amount: false,
        created_at: null,
        task: {
          id: t.id,
          project: t.project_id,
          due_at: t.due_at,
          overdue,
          refs,
          session: rec ? { title: rec.title, directory: rec.directory, prompt: rec.prompt } : null,
        },
      };
    })
    .sort((a, b) => Number(b.task.overdue) - Number(a.task.overdue) || (a.task.due_at ?? "9").localeCompare(b.task.due_at ?? "9"));
}

/** The backend calls an answer makes over HTTP: the path under /api/agent and its body. */
export function answerCalls(a: Answer): { path: string; body: unknown }[] {
  const ids = a.ids?.length ? a.ids : [a.id];
  const tool = (name: string, input: Record<string, unknown>) => ({ path: `/tools/${name}`, body: { input } });
  switch (a.route) {
    case "memory":
      if (!a.choice) throw new Error("pick an answer first");
      return ids.map((id) => ({ path: `/questions/${id}/answer`, body: { choice: a.choice } }));
    case "suggestion":
    case "habit":
      if (a.choice !== "accept" && a.choice !== "reject") throw new Error("accept or reject");
      return [tool(a.route === "habit" ? "habits.answer_proposal" : "projects.answer_suggestion", { question_id: a.id, accept: a.choice === "accept" })];
    case "tidy":
      if (a.choice !== "accept" && a.choice !== "reject") throw new Error("close or keep");
      return [tool("tidy.answer", { question_id: a.id, close: a.choice === "accept" })];
    case "money": {
      if (a.choice !== "accept" && a.choice !== "reject") throw new Error("add or ignore");
      const amount = a.choice === "accept" && typeof a.amount === "number" && Number.isFinite(a.amount) ? { amount: a.amount } : {};
      return [tool("money.answer_proposal", { question_id: a.id, accept: a.choice === "accept", ...amount })];
    }
    case "business": {
      const picks = (a.picks ?? []).filter((x) => x.trim()).slice(0, 8);
      const note = a.note?.trim().slice(0, 2000) ?? "";
      if (!picks.length && !note) throw new Error("pick an option or write an answer");
      return [tool("projects.answer_question", { question_id: a.id, ...(picks.length ? { picks } : {}), ...(note ? { note } : {}), decision: false })];
    }
    case "task": {
      const done = tool("tasks.complete", { id: a.id });
      if (a.choice === "done") return [done];
      const note = a.note?.trim() ?? "";
      if (!note) throw new Error("write the answer first");
      const line = `${a.title ? `${a.title}: ` : ""}${note}`;
      // A project's decision goes into its decisions.md; one with no project becomes a note.
      const record = a.project
        ? tool("projects.decide", { slug: a.project, text: line.slice(0, 1000) })
        : { path: "/notes", body: { title: `Decision: ${a.title ?? "a task"}`.slice(0, 200), body: note.slice(0, 4000), kind: "decision", from: "zora-code" } };
      return [record, done];
    }
    default:
      throw new Error("this one is answered in the assistant");
  }
}
