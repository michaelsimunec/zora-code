import { describe, expect, it } from "vitest";
import { answerCalls, describe as describeQ, qRefs, questionViews, taskViews, type QuestionRow } from "./questions.js";

const row = (id: number, kind: string, payload: Record<string, unknown>, created_at = "2026-09-28 05:00:00"): QuestionRow => ({ id, kind, payload, created_at });

describe("questionViews", () => {
  it("turns each kind into a question with its answers and its route", () => {
    const v = questionViews([
      row(1, "merge", { a: "Trail Log", b: "Trail-Log" }),
      row(4, "project_question", { project: "recipe-box", qid: "Q25", title: "The home page mockup", text: "Six things", options: ["A", "B"], multi: true }),
      row(5, "new_kind", {}),
      row(6, "task_proposal", { project: "x", title: "Check the importer", why: "It crashed once" }),
      row(7, "category", { text: "a note", suggestions: [] }),
    ]);
    expect(v.map((q) => q.group)).toEqual(["Projects", "Projects", "Memory", "Memory", "Other"]);
    const by = (id: number) => v.find((q) => q.id === id)!;
    expect(by(1)).toMatchObject({ route: "memory", title: 'Merge "Trail Log" into "Trail-Log"?' });
    expect(by(1).choices.map((c) => c.value)).toEqual(["yes", "no"]);
    expect(by(4)).toMatchObject({ route: "project", options: ["A", "B"], multi: true, title: "The home page mockup", detail: "Six things\nProject: recipe-box" });
    expect(by(5).route).toBe("link");
    expect(by(6)).toMatchObject({ route: "suggestion", title: 'Add the task "Check the importer"?' });
    // A tag question with nothing to pick is answered in the assistant.
    expect(by(7).route).toBe("link");
    expect(by(1).created_at).toBe("2026-09-28T05:00:00Z");
  });

  it("folds rows that ask the same thing into one answer", () => {
    const p = { name: "United States", predicate: "capital", object: "Washington" };
    const v = questionViews([row(10, "confirm", p), row(11, "confirm", p)]);
    expect(v).toHaveLength(1);
    expect(v[0]!.ids).toEqual([10, 11]);
  });

  it("names an unknown kind rather than dropping it", () => {
    expect(describeQ(row(9, "new_kind", {}))).toMatchObject({ group: "Other", route: "link", title: "new kind" });
  });
});

describe("answerCalls", () => {
  it("answers every folded memory row through the memory path", () => {
    expect(answerCalls({ id: 10, ids: [10, 11], route: "memory", choice: "yes" })).toEqual([
      { path: "/questions/10/answer", body: { choice: "yes" } },
      { path: "/questions/11/answer", body: { choice: "yes" } },
    ]);
  });

  it("sends a proposal or a project question to its tool", () => {
    expect(answerCalls({ id: 6, route: "suggestion", choice: "accept" })).toEqual([{ path: "/tools/projects.answer_suggestion", body: { input: { question_id: 6, accept: true } } }]);
    expect(answerCalls({ id: 6, route: "suggestion", choice: "reject" })[0]!.body).toEqual({ input: { question_id: 6, accept: false } });
    expect(answerCalls({ id: 4, route: "project", picks: ["A"], note: "  and more " })[0]).toEqual({
      path: "/tools/projects.answer_question",
      body: { input: { question_id: 4, picks: ["A"], note: "and more", decision: false } },
    });
  });

  it("refuses an empty answer and anything answered only in the assistant", () => {
    expect(() => answerCalls({ id: 4, route: "project", picks: [], note: " " })).toThrow();
    expect(() => answerCalls({ id: 5, route: "link" })).toThrow();
    expect(() => answerCalls({ id: 1, route: "memory" })).toThrow();
  });
});

describe("decision tasks", () => {
  const NOW = new Date("2026-09-28T12:00:00Z");
  const task = (id: number, title: string, over: Record<string, unknown> = {}) => ({ id, title, status: "open", due_at: "2026-09-23T13:00:00.000Z", project_id: "recipe-box", ...over });
  const card = row(71, "project_question", { project: "recipe-box", qid: "Q25", title: "Mockup" });

  it("reads the question numbers a title names", () => {
    expect(qRefs("Answer Q14 to Q19 in questions.md")).toEqual(["Q14", "Q15", "Q16", "Q17", "Q18", "Q19"]);
    expect(qRefs("Answer Q20-Q23 and Q25")).toEqual(["Q20", "Q21", "Q22", "Q23", "Q25"]);
    expect(qRefs("Pick the SaaS product name")).toEqual([]);
  });

  it("keeps only tasks that ask for a decision, overdue first", () => {
    const v = taskViews(
      [task(1, "List 20 people"), task(2, "Pick the SaaS product name", { due_at: null }), task(3, "Answer Q14 to Q19 in questions.md"), task(4, "Decide: internal or client offer?", { project_id: null, due_at: null })],
      [card],
      [{ title: "Answer Q14 to Q19", directory: "/x", prompt: "Walk me through", task_ids: [3] }],
      NOW,
    );
    expect(v.map((q) => q.id)).toEqual([3, 2, 4]);
    expect(v[0]).toMatchObject({ key: "t:3", group: "Decisions", route: "task" });
    expect(v[0]!.task).toMatchObject({ overdue: true, session: { prompt: "Walk me through" } });
    expect(v[0]!.detail).toContain("Q14 to Q19 are already answered");
  });

  it("says which named questions are still open", () => {
    const v = taskViews([task(5, "Answer Q24 and Q25")], [card], [], NOW);
    expect(v[0]!.task!.refs).toEqual([{ qid: "Q24", open: false }, { qid: "Q25", open: true }]);
    expect(v[0]!.detail).toContain("Still open in questions.md: Q25");
  });

  it("closes a task, and records an answer in decisions.md or as a note first", () => {
    expect(answerCalls({ id: 3, route: "task", choice: "done" })).toEqual([{ path: "/tools/tasks.complete", body: { input: { id: 3 } } }]);
    expect(answerCalls({ id: 2, route: "task", choice: "answer", note: "Relay", project: "recipe-box", title: "Pick the name" })).toEqual([
      { path: "/tools/projects.decide", body: { input: { slug: "recipe-box", text: "Pick the name: Relay" } } },
      { path: "/tools/tasks.complete", body: { input: { id: 2 } } },
    ]);
    expect(answerCalls({ id: 4, route: "task", choice: "answer", note: "Internal", project: null, title: "Decide" })[0]).toEqual({
      path: "/notes",
      body: { title: "Decision: Decide", body: "Internal", kind: "decision", from: "zora-code" },
    });
    expect(() => answerCalls({ id: 4, route: "task", choice: "answer", note: " " })).toThrow();
  });
});
