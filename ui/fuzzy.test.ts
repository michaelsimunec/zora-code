import { describe, expect, it } from "vitest";
import { atToken, fuzzyScore, quotePath, rankCommands, rankFiles, slashQuery, type Command } from "./fuzzy";

const files = ["ui/parts.tsx", "src/local.ts", "docs/specs/app.md", "ui/sheet.tsx", "README.md", "web/lib/spaces.ts", "skills/research-brief/SKILL.md"];
const cmd = (name: string, summary = ""): Command => ({ name, args: "", summary, kind: "command", source: "Claude Code" });

describe("the composer's pickers", () => {
  it("scores subsequences and refuses the rest", () => {
    expect(fuzzyScore("prt", "parts.tsx")).not.toBeNull();
    expect(fuzzyScore("xyz", "parts.tsx")).toBeNull();
    expect(fuzzyScore("par", "parts.tsx") as number).toBeGreaterThan(fuzzyScore("pts", "parts.tsx") as number);
  });

  it("ranks a match in the file's own name first", () => {
    expect(rankFiles(files, "sheet")[0]).toBe("ui/sheet.tsx");
    expect(rankFiles(files, "spapp")[0]).toBe("docs/specs/app.md");
    expect(rankFiles(files, "local")[0]).toBe("src/local.ts");
    expect(rankFiles(files, "")[0]).toBe("README.md");
    expect(rankFiles(files, "qqq")).toEqual([]);
  });

  it("ranks commands by name, then by what they do", () => {
    const items = [cmd("/compact", "Free up context"), cmd("/clear", "Start a new conversation"), cmd("/research-brief", "A short research brief"), cmd("/context", "Visualize context usage")];
    expect(rankCommands(items, "c").map((c) => c.name)).toEqual(["/compact", "/clear", "/context", "/research-brief"]);
    expect(rankCommands(items, "brief").map((c) => c.name)).toEqual(["/research-brief"]);
    expect(rankCommands(items, "conversation").map((c) => c.name)).toEqual(["/clear"]);
  });

  it("finds the / and @ being typed", () => {
    expect(slashQuery("/rese", 5)).toBe("rese");
    expect(slashQuery("/", 1)).toBe("");
    expect(slashQuery("/compact now", 12)).toBeNull();
    expect(slashQuery("hello /x", 8)).toBeNull();
    expect(atToken("read @apps/te", 13)).toEqual({ start: 5, query: "apps/te" });
    expect(atToken("@", 1)).toEqual({ start: 0, query: "" });
    expect(atToken("mail me@host", 12)).toBeNull();
    expect(quotePath("/Users/u/Library/Application Support/Zora Code/pastes/a.png")).toBe('"/Users/u/Library/Application Support/Zora Code/pastes/a.png"');
    expect(quotePath("docs/a.md")).toBe("docs/a.md");
  });
});
