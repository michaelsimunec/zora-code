// Zora Code: Claude Code terminals in a browser tab on this machine, over a loopback WebSocket.
// The service listens on 127.0.0.1 only and prints an address with a per-boot token; every request
// and socket must carry it. Sessions run in the user's own login environment, minus
// CLAUDE_CODE_OAUTH_TOKEN. The assistant behind the panel is the HTTP backend when BACKEND_URL is
// set, and the built-in mock backend (invented data) when it is not.
import { chmodSync, existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as pty from "node-pty";
import { loadOrCreateToken } from "./auth.js";
import type { Backend } from "./backend.js";
import { HttpBackend } from "./backend-http.js";
import { installClaudeThemes } from "./claude-themes.js";
import { loadConfig } from "./config.js";
import { localSessionEnv, resolveLoginEnv, which } from "./env.js";
import { Folders } from "./folders.js";
import { log } from "./http.js";
import { createLocalServer } from "./local.js";
import { MockBackend } from "./mock/backend.js";
import { whenParentGoes } from "./parent.js";
import { ensureDemoWorkspace } from "./mock/workspace.js";
import { claudeArgs, SessionManager, type Spawner } from "./sessions.js";
import { openStore } from "./store.js";
import { firstPromptOf } from "./transcripts.js";

const spawn: Spawner = (file, args, o) => pty.spawn(file, args, { name: "xterm-256color", cols: o.cols, rows: o.rows, cwd: o.cwd, env: o.env });

/**
 * node-pty 1.1.0's macOS prebuilds can ship `spawn-helper` without the execute bit once installed
 * through pnpm (every spawn then fails with "posix_spawnp failed"). Restore it at start; Linux has
 * no helper, so this does nothing there.
 */
function ensureSpawnHelper(): void {
  try {
    const root = dirname(createRequire(import.meta.url).resolve("node-pty/package.json"));
    const helper = join(root, "prebuilds", `${process.platform}-${process.arch}`, "spawn-helper");
    if (existsSync(helper) && (statSync(helper).mode & 0o111) === 0) {
      chmodSync(helper, 0o755);
      log({ helper }, "node-pty spawn-helper made executable");
    }
  } catch (err) {
    log({ err: String(err) }, "could not check node-pty's spawn-helper");
  }
}

async function main(): Promise<void> {
  const cfg = loadConfig();
  const here = dirname(fileURLToPath(import.meta.url));
  ensureSpawnHelper();

  // The assistant behind the panel: a real backend over HTTP, or the mock with its demo folders.
  let backend: Backend;
  if (cfg.backendUrl) backend = new HttpBackend(cfg.backendUrl, cfg.backendToken);
  else {
    ensureDemoWorkspace(cfg.dataDir, cfg.projectsDir);
    backend = new MockBackend();
  }

  const { token } = loadOrCreateToken(join(cfg.dataDir, "token"));
  const store = openStore(cfg.dbPath);
  const folders = new Folders(join(cfg.dataDir, "folders.json"));

  const login = await resolveLoginEnv({ home: cfg.home, shell: process.env["SHELL"], fallback: process.env });
  if (login.source === "fallback") log({ error: login.error }, "login shell environment not resolved; using the service's own");
  const sessionEnv = localSessionEnv(login.env);
  const shell = sessionEnv["SHELL"] && /\/(zsh|bash|fish)$/.test(sessionEnv["SHELL"]) ? sessionEnv["SHELL"] : "/bin/zsh";
  const claudeBin = (): string | null => {
    if (cfg.claudeBinExplicit) return existsSync(cfg.claudeBin) ? cfg.claudeBin : null;
    return which("claude", sessionEnv["PATH"]) ?? (existsSync(cfg.claudeBin) ? cfg.claudeBin : null);
  };

  const manager = new SessionManager({
    spawn,
    store,
    log,
    detachMs: cfg.detachMs,
    softCap: cfg.softCap,
    hardCap: cfg.hardCap,
    scrollbackMax: cfg.scrollbackMax,
    firstPrompt: (dir, id) => firstPromptOf(cfg.home, dir, id),
    launch: (spec) => {
      // A quick action runs its script in zsh (the script is written for it), then stays a shell.
      if (spec.kind === "shell" && spec.command) return { file: "/bin/zsh", args: ["-l", "-i", "-c", spec.command], env: sessionEnv, claudeSessionId: null };
      if (spec.kind === "shell") return { file: shell, args: ["-l"], env: sessionEnv, claudeSessionId: null };
      const { args, claudeSessionId } = claudeArgs(spec);
      return { file: claudeBin() ?? cfg.claudeBin, args, env: sessionEnv, claudeSessionId };
    },
  });
  const claudeThemes = installClaudeThemes(cfg.home, join(here, "..", "public", "claude-themes"));
  if (!claudeThemes.installed) log({ error: claudeThemes.error }, "Claude Code themes not installed; the built-in palettes stand in");
  let stopping = false;
  const server = createLocalServer({
    cfg,
    manager,
    store,
    folders,
    token,
    claudeBin,
    publicDir: join(here, "..", "public"),
    envSource: () => login.source,
    claudeThemes,
    backend,
    stopping: () => stopping,
  });
  shutdown(() => {
    stopping = true;
    manager.endAll("service restart");
  }, server);
  server.listen(cfg.port, cfg.host, () => {
    log({ port: cfg.port, backend: backend.mock ? "mock" : cfg.backendUrl, claude: claudeBin(), shell, folders: folders.list().length }, "listening");
    // The one address to open: the token becomes a cookie and leaves the address bar.
    process.stdout.write(`\nZora Code is running. Open:\n  http://127.0.0.1:${cfg.port}/?token=${token}\n\n`);
  });
}

function shutdown(end: () => void | Promise<void>, server: { close(cb: () => void): unknown }): void {
  const stop = () => {
    setTimeout(() => process.exit(0), 4000).unref();
    void Promise.resolve(end()).finally(() => server.close(() => process.exit(0)));
  };
  for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, stop);
  // Started by the desktop window: stop when its pipe on stdin closes (src/parent.ts).
  if (process.env["ZORA_CODE_PARENT"] === "stdin") whenParentGoes(process.stdin, stop);
}

main().catch((err: unknown) => {
  log({ err: err instanceof Error ? (err.stack ?? err.message) : String(err) }, "failed to start");
  process.exit(1);
});
