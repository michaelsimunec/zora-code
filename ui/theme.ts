// The terminal's colours, all from the app's tokens (tokens.css and tokens-code.css with its dark
// set), read at runtime, so a colour change in the palette reaches the terminal without touching
// this file. The sixteen ANSI colours map onto the app's status and accent colours; the bright variants are blends of them, tuned per theme to read on its ground.
import type { ITheme } from "@xterm/xterm";

export type ThemeName = "light" | "dark";

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** `a` blended toward `b` by `t`; both hex. */
export function mix(a: string, b: string, t: number): string {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `#${x.map((c, i) => Math.round(c + ((y[i] as number) - c) * t).toString(16).padStart(2, "0")).join("")}`;
}

/** Builds the theme from a token reader; exported for the tests. */
export function themeFrom(v: (name: string) => string, name: ThemeName): ITheme {
  const surface = v("--surface");
  const white = v("--on-accent");
  const dark = name === "dark";
  // Bright variants: lighter in the dark theme, a touch deeper in the light one.
  const bright = (c: string) => (dark ? mix(c, white, 0.25) : mix(c, v("--text-strong"), 0.12));
  const base = { red: v("--down"), green: v("--up"), yellow: v("--warn"), blue: v("--accent"), magenta: v("--code-violet"), cyan: v("--code-teal") };
  const accent = v("--accent");
  return {
    background: surface,
    foreground: v("--text-strong"),
    cursor: accent,
    cursorAccent: surface,
    selectionBackground: mix(surface, accent, dark ? 0.35 : 0.2),
    selectionInactiveBackground: mix(surface, accent, dark ? 0.18 : 0.1),
    scrollbarSliderBackground: mix(surface, v("--text-strong"), 0.12),
    scrollbarSliderHoverBackground: mix(surface, v("--text-strong"), 0.2),
    scrollbarSliderActiveBackground: mix(surface, v("--text-strong"), 0.28),
    black: dark ? v("--raised") : v("--text-strong"),
    ...base,
    white: dark ? v("--text") : v("--text-muted"),
    brightBlack: dark ? mix(v("--text-muted"), surface, 0.2) : v("--text-muted"),
    brightRed: bright(base.red),
    brightGreen: bright(base.green),
    brightYellow: bright(base.yellow),
    brightBlue: bright(base.blue),
    brightMagenta: bright(base.magenta),
    brightCyan: bright(base.cyan),
    brightWhite: dark ? v("--text-strong") : v("--line"),
  };
}

export function terminalTheme(name: ThemeName): ITheme {
  return themeFrom(cssVar, name);
}

export function monoFont(): string {
  // Chrome has no ui-monospace and SF Mono is not installed system-wide on macOS, so the stack
  // lands on Menlo there.
  return cssVar("--font-mono") || 'ui-monospace, "SF Mono", Menlo, monospace';
}
