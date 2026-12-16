// Bundles the page (ui/) into public/ with esbuild: one script, one stylesheet (the tokens, the
// app's styles, xterm's), the Latin
// Inter files, and index.html with the bundle's hash for cache busting. Run by `pnpm build`.
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { claudeTheme, tokenSets } from "./claude-theme.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "public");
const require = createRequire(import.meta.url);
const dev = process.argv.includes("--dev");

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "fonts"), { recursive: true });

const inter = join(dirname(require.resolve("@fontsource-variable/inter/package.json")), "files");
for (const f of ["inter-latin-wght-normal.woff2", "inter-latin-ext-wght-normal.woff2"]) copyFileSync(join(inter, f), join(out, "fonts", f));

const result = await build({
  entryPoints: { app: join(root, "ui", "main.tsx") },
  bundle: true,
  outdir: out,
  format: "esm",
  target: ["chrome120", "safari17"],
  jsx: "automatic",
  jsxImportSource: "preact",
  minify: !dev,
  sourcemap: true,
  metafile: true,
  external: ["/fonts/*"],
  // A read-only hook for the acceptance scripts (window.__zc), only in `build:ui` dev builds.
  define: { __DEV__: dev ? "true" : "false" },
  logLevel: "warning",
  legalComments: "linked",
});

const hash = (file) => createHash("sha256").update(readFileSync(join(out, file))).digest("hex").slice(0, 10);
writeFileSync(
  join(out, "index.html"),
  `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Zora Code</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="preload" href="/fonts/inter-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/app.css?v=${hash("app.css")}">
<script src="/theme.js"></script>
</head>
<body>
<div id="app"></div>
<script type="module" src="/app.js?v=${hash("app.js")}"></script>
</body>
</html>
`,
);
// The saved theme is applied before the first paint (a file, since the page's CSP allows no inline script).
writeFileSync(join(out, "theme.js"), `try{if(localStorage.getItem("zc.theme")==="dark")document.documentElement.dataset.theme="dark"}catch(e){}\n`);
writeFileSync(
  join(out, "icon.svg"),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#3470e4"/><path d="M10 11h12l-12 10h12" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
);
// Claude Code's Zora themes from the same tokens (L2); the service installs them into ~/.claude/themes.
const sets = tokenSets(readFileSync(join(root, "ui", "tokens.css"), "utf8"), readFileSync(join(root, "ui", "tokens-code.css"), "utf8"));
mkdirSync(join(out, "claude-themes"), { recursive: true });
for (const name of ["light", "dark"]) writeFileSync(join(out, "claude-themes", `zora-${name}.json`), `${JSON.stringify(claudeTheme(sets[name], name), null, 2)}\n`);

const bytes = Object.values(result.metafile.outputs).reduce((n, o) => n + o.bytes, 0);
process.stdout.write(`ui built: ${Object.keys(result.metafile.outputs).length} files, ${Math.round(bytes / 1024)} KB\n`);
