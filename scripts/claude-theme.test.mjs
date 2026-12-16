import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { claudeTheme, mix, readBlock, tokenSets } from "./claude-theme.mjs";

const root = join(import.meta.dirname, "..");
const sets = tokenSets(readFileSync(join(root, "ui", "tokens.css"), "utf8"), readFileSync(join(root, "ui", "tokens-code.css"), "utf8"));

describe("Claude Code's themes", () => {
  it("come from the app's own tokens, light and dark", () => {
    const light = claudeTheme(sets.light, "light");
    const dark = claudeTheme(sets.dark, "dark");
    expect(light).toMatchObject({ name: "Zora light", base: "light" });
    expect(light.overrides.permission).toBe(sets.light["--accent"]);
    expect(light.overrides.diffAdded).toBe(sets.light["--up-soft"]);
    expect(dark.overrides.text).toBe(sets.dark["--text-strong"]);
    expect(dark.overrides.permission).toBe(sets.dark["--accent"]);
    expect(dark.overrides.permission).not.toBe(light.overrides.permission);
    for (const t of [light, dark]) for (const v of Object.values(t.overrides)) expect(v).toMatch(/^#[0-9a-f]{6}$/);
    expect(light.overrides.claude).toBeUndefined();
  });

  it("follow a colour change", () => {
    const changed = { ...sets.light, "--accent": "#ff0000" };
    expect(claudeTheme(changed, "light").overrides.permission).toBe("#ff0000");
  });

  it("read blocks, resolve var() and mix", () => {
    expect(readBlock(":root {\n  --a: #fff;\n  --b: var(--a);\n}", ":root")).toEqual({ "--a": "#fff", "--b": "var(--a)" });
    expect(claudeTheme({ ...sets.light, "--accent": "var(--down)" }, "light").overrides.permission).toBe(sets.light["--down"]);
    expect(mix("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(() => claudeTheme({ ...sets.light, "--up": "rgb(1 2 3)" }, "light")).toThrow(/hex/);
  });
});
