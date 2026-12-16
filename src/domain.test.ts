import { describe, expect, it } from "vitest";
import { asDomain, projectDomain } from "./domain.js";

describe("projectDomain", () => {
  it("takes the most common domain on the project's open tasks", () => {
    expect(projectDomain([["outreach", "work"], ["learning"], ["learning"]])).toBe("learning");
    expect(projectDomain([["Work"]])).toBe("work");
  });
  it("is a personal project when no task carries a domain", () => {
    expect(projectDomain([])).toBe("personal-projects");
    expect(projectDomain([["outreach"]])).toBe("personal-projects");
  });
  it("reads a calendar name as its tag", () => {
    expect(asDomain("Personal projects")).toBe("personal-projects");
    expect(asDomain("money")).toBeNull();
  });
});
