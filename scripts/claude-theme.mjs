// Claude Code's "Zora light" and "Zora dark" themes, generated from the app's tokens. Claude Code's
// token names are from its docs ("Create a custom theme", code.claude.com/docs/en/terminal-config);
// every value here is a token or a mix of two, never a hand-copied colour, so the themes follow the
// palette as it changes. Claude's own
// accent (`claude`, the orange of its spinner and mascot) is left to Claude.

/** `--name: value;` pairs from the first block of CSS matching `selector`. */
export function readBlock(css, selector) {
  const at = css.indexOf(`${selector} {`);
  if (at < 0) return {};
  const body = css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
  const out = {};
  for (const m of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) out[`--${m[1]}`] = m[2].trim();
  return out;
}

/** The light and dark token sets: tokens.css, then Zora Code's additions, then the dark set on top. */
export function tokenSets(tokensCss, codeCss) {
  const light = { ...readBlock(tokensCss, ":root"), ...readBlock(codeCss, ":root") };
  const dark = { ...light, ...readBlock(codeCss, ':root[data-theme="dark"]') };
  return { light, dark };
}

function hex(tokens, name, seen = new Set()) {
  const v = tokens[name];
  if (v === undefined) throw new Error(`token ${name} is not defined`);
  const ref = /^var\((--[\w-]+)\)$/.exec(v);
  if (ref) {
    if (seen.has(name)) throw new Error(`token ${name} refers to itself`);
    seen.add(name);
    return hex(tokens, ref[1], seen);
  }
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v);
  if (!m) throw new Error(`token ${name} is not a hex colour: ${v}`);
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return `#${h.toLowerCase()}`;
}

/** `a` blended toward `b` by `t` (0 is all a, 1 is all b). */
export function mix(a, b, t) {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `#${x.map((c, i) => Math.round(c + (y[i] - c) * t).toString(16).padStart(2, "0")).join("")}`;
}

// Claude token: a Zora token, or [token, token, weight] for a mix. Shimmers are the lighter
// highlight in the spinner animation, so they blend toward white (--on-accent) in both themes.
const MAP = {
  text: "--text-strong",
  inverseText: "--on-accent",
  inactive: "--text-muted",
  inactiveShimmer: ["--text-muted", "--on-accent", 0.35],
  subtle: "--line",
  suggestion: "--accent-text",
  permission: "--accent",
  permissionShimmer: ["--accent", "--on-accent", 0.35],
  remember: "--code-violet",
  success: "--up",
  error: "--down",
  warning: "--warn",
  warningShimmer: ["--warn", "--on-accent", 0.35],
  merged: "--code-violet",
  promptBorder: ["--line", "--surface", 0.3],
  promptBorderShimmer: ["--line", "--on-accent", 0.35],
  planMode: "--code-teal",
  autoAccept: "--code-violet",
  bashBorder: "--code-rose",
  ide: "--accent-text",
  diffAdded: "--up-soft",
  diffRemoved: "--down-soft",
  diffAddedDimmed: ["--up-soft", "--surface", 0.5],
  diffRemovedDimmed: ["--down-soft", "--surface", 0.5],
  diffAddedWord: ["--up-soft", "--up", 0.28],
  diffRemovedWord: ["--down-soft", "--down", 0.28],
  userMessageBackground: ["--raised", "--surface", 0.35],
  userMessageBackgroundHover: "--accent-soft",
  bashMessageBackgroundColor: ["--surface", "--code-rose", 0.08],
  memoryBackgroundColor: ["--surface", "--code-violet", 0.08],
  selectionBg: ["--surface", "--accent", 0.22],
  rate_limit_fill: "--accent",
  rate_limit_empty: "--hairline",
  briefLabelYou: "--accent-text",
  briefLabelClaude: "--text-strong",
};

export function claudeTheme(tokens, name) {
  const overrides = {};
  for (const [token, expr] of Object.entries(MAP)) {
    overrides[token] = Array.isArray(expr) ? mix(hex(tokens, expr[0]), hex(tokens, expr[1]), expr[2]) : hex(tokens, expr);
  }
  return { name: `Zora ${name}`, base: name, overrides };
}
