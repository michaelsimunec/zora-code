import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// The build's reader, so the test sees exactly the tokens the page does.
import { tokenSets } from "../scripts/claude-theme.mjs";
import { mix, themeFrom } from "./theme";

const root = join(import.meta.dirname, "..");
const sets = tokenSets(readFileSync(join(root, "ui", "tokens.css"), "utf8"), readFileSync(join(root, "ui", "tokens-code.css"), "utf8")) as Record<"light" | "dark", Record<string, string>>;
const reader = (set: Record<string, string>) => (n: string) => {
  const v = set[n] ?? "";
  const ref = /^var\((--[\w-]+)\)$/.exec(v);
  return ref ? (set[ref[1] as string] ?? "") : v;
};

describe("terminal colours", () => {
  it("come from the tokens in both themes", () => {
    for (const name of ["light", "dark"] as const) {
      const t = themeFrom(reader(sets[name]), name);
      expect(t.background).toBe(sets[name]["--surface"]);
      expect(t.red).toBe(sets[name]["--down"]);
      expect(t.blue).toBe(sets[name]["--accent"]);
      for (const k of ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white", "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite"] as const) expect(t[k]).toMatch(/^#[0-9a-f]{6}$/);
    }
  });
  it("blends", () => {
    expect(mix("#000000", "#ffffff", 0.25)).toBe("#404040");
  });
});
