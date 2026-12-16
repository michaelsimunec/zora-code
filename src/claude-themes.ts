// The app's palette for Claude Code's own interface: two custom themes (docs: "Create a custom
// theme", code.claude.com/docs/en/terminal-config) generated from the app's tokens by the build into
// public/claude-themes and installed into ~/.claude/themes, where Claude Code looks for them. Only
// the service's own two files are written, and only when missing or different; Claude Code's global theme setting is never touched. A
// session asks for one with --settings '{"theme":"custom:zora-light"}'.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface ClaudeThemes {
  light: string;
  dark: string;
  installed: boolean;
  error?: string;
}

const FILES = { light: "zora-light", dark: "zora-dark" } as const;

export function installClaudeThemes(home: string, srcDir: string): ClaudeThemes {
  try {
    const dest = join(home, ".claude", "themes");
    mkdirSync(dest, { recursive: true });
    for (const slug of Object.values(FILES)) {
      const src = readFileSync(join(srcDir, `${slug}.json`), "utf8");
      JSON.parse(src); // a broken file never reaches Claude Code
      const target = join(dest, `${slug}.json`);
      if (!existsSync(target) || readFileSync(target, "utf8") !== src) writeFileSync(target, src);
    }
    return { light: `custom:${FILES.light}`, dark: `custom:${FILES.dark}`, installed: true };
  } catch (err) {
    // Claude Code's built-in palettes are the fallback.
    return { light: "light", dark: "dark", installed: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** A theme value Claude Code accepts: a built-in preset, auto, or a custom theme's slug. */
export function isClaudeTheme(v: string): boolean {
  return /^(auto|dark|light|dark-daltonized|light-daltonized|dark-ansi|light-ansi|custom:[a-z0-9][a-z0-9-]{0,63})$/.test(v);
}
