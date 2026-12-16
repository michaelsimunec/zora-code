import { describe, expect, it } from "vitest";
import type { Question } from "./api";
import { QUESTION_LATER_MS, visibleQuestions } from "./questions";

const q = (id: number): Question => ({ key: `q:${id}`, task: null, id, ids: [id], kind: "confirm", group: "Memory", space: "memory", title: `Q${id}`, detail: "", choices: [], route: "memory", options: [], multi: false, needs_amount: false, created_at: null });

describe("visibleQuestions", () => {
  it("hides a question set aside until its time is up", () => {
    const now = 1_800_000_000_000;
    const later = { "q:2": now + QUESTION_LATER_MS };
    expect(visibleQuestions([q(1), q(2)], later, now)).toMatchObject({ away: 1, shown: [{ id: 1 }] });
    expect(visibleQuestions([q(1), q(2)], later, now + QUESTION_LATER_MS).shown).toHaveLength(2);
  });
});
