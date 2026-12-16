// The environment a session's process starts with: the user's normal login shell environment,
// resolved once from a clean `zsh -l -i`, minus CLAUDE_CODE_OAUTH_TOKEN, the variables a parent
// Claude Code session or terminal would leak into it, and the service's own settings.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";

type Env = Record<string, string>;

/** Set by a running Claude Code for its children; a session started under one must not inherit them. */
const PARENT_ONLY = [
  "CLAUDECODE",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  "CLAUDE_CODE_BRIDGE_SESSION_ID",
  "CLAUDE_CODE_EXECPATH",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_PID",
  "CLAUDE_EFFORT",
  "TERM_PROGRAM",
  "TERM_PROGRAM_VERSION",
  "TERM_SESSION_ID",
];

function clean(src: Record<string, string | undefined>): Env {
  const out: Env = {};
  for (const [k, v] of Object.entries(src)) if (v !== undefined) out[k] = v;
  return out;
}

function withTerminal(env: Env): Env {
  env["TERM"] = "xterm-256color";
  env["COLORTERM"] = "truecolor";
  // Marks the session as Zora Code's, so hooks can tell its sessions from a plain terminal's.
  env["TERM_PROGRAM"] = "ZoraCode";
  env["LANG"] = env["LANG"] ?? "en_US.UTF-8";
  return env;
}

/** The login environment minus the parent-only variables and the service's own. */
export function localSessionEnv(login: Env): Env {
  const env: Env = { ...login };
  for (const k of PARENT_ONLY) delete env[k];
  for (const k of Object.keys(env)) if (/^(ZORA_CODE_|BACKEND_)/.test(k)) delete env[k];
  return withTerminal(env);
}

const MARK = "__ZORA_CODE_ENV__";

/** Parses `env -0` output that follows the marker; exported for the tests. */
export function parseEnvDump(out: string): Env | null {
  const at = out.indexOf(MARK);
  if (at < 0) return null;
  const env: Env = {};
  for (const pair of out.slice(at + MARK.length).split("\0")) {
    const eq = pair.indexOf("=");
    if (eq > 0) env[pair.slice(0, eq)] = pair.slice(eq + 1);
  }
  return Object.keys(env).length ? env : null;
}

/**
 * The user's login shell environment, as a fresh Terminal window would have it: `zsh -l -i` from a
 * clean base (HOME, USER, SHELL, a system PATH), so nothing from the service's own parent leaks
 * in. Falls back to the service's environment when the shell does not answer within the timeout.
 */
export function resolveLoginEnv(opts: { home: string; shell?: string | undefined; timeoutMs?: number; fallback: Record<string, string | undefined> }): Promise<{ env: Env; source: "login-shell" | "fallback"; error?: string }> {
  const shell = opts.shell && existsSync(opts.shell) ? opts.shell : "/bin/zsh";
  const user = opts.fallback["USER"] ?? opts.home.split("/").pop() ?? "";
  const base: Env = {
    HOME: opts.home,
    USER: user,
    LOGNAME: user,
    SHELL: shell,
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
    TERM: "xterm-256color",
    LANG: opts.fallback["LANG"] ?? "en_US.UTF-8",
  };
  if (opts.fallback["TMPDIR"]) base["TMPDIR"] = opts.fallback["TMPDIR"];
  return new Promise((resolve) => {
    execFile(
      shell,
      ["-l", "-i", "-c", `printf '%s' '${MARK}'; /usr/bin/env -0`],
      { env: base, cwd: opts.home, timeout: opts.timeoutMs ?? 10_000, maxBuffer: 4 * 1024 * 1024, encoding: "utf8" },
      (err, stdout) => {
        const parsed = parseEnvDump(stdout ?? "");
        if (parsed) return resolve({ env: parsed, source: "login-shell" });
        resolve({ env: clean(opts.fallback), source: "fallback", error: err ? String(err.message ?? err) : "no marker in the shell output" });
      },
    );
  });
}

/** The first executable called `name` on a PATH string. */
export function which(name: string, path: string | undefined): string | null {
  for (const dir of (path ?? "").split(delimiter)) {
    if (!dir) continue;
    const p = join(dir, name);
    if (existsSync(p)) return p;
  }
  return null;
}
