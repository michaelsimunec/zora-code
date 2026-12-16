import { describe, expect, it } from "vitest";
import { dueLabel } from "./backend-card";

describe("the Zora card's due labels", () => {
  const now = new Date(2026, 8, 11, 14, 0);
  it("names today, tomorrow, the weekday, then the date", () => {
    expect(dueLabel(null, now)).toBeNull();
    expect(dueLabel(new Date(2026, 8, 11, 17, 0).toISOString(), now)?.text).toMatch(/^Today /);
    expect(dueLabel(new Date(2026, 8, 12, 9, 0).toISOString(), now)?.text).toBe("Tomorrow");
    expect(dueLabel(new Date(2026, 8, 14, 9, 0).toISOString(), now)?.late).toBe(false);
    expect(dueLabel(new Date(2026, 9, 2, 9, 0).toISOString(), now)?.text).not.toMatch(/Today|Tomorrow/);
  });
  it("marks what has passed", () => {
    expect(dueLabel(new Date(2026, 8, 9, 9, 0).toISOString(), now)).toEqual({ text: "Overdue", late: true });
    expect(dueLabel(new Date(2026, 8, 11, 9, 0).toISOString(), now)?.late).toBe(true);
    expect(dueLabel(new Date(2026, 8, 11, 13, 30).toISOString(), now)?.late).toBe(false);
  });
});
