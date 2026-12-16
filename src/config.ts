// The service's settings, from the environment. It only ever listens on 127.0.0.1; every request
// needs the per-boot token, and the one browser origin allowed is the app's own.
import { homedir } from "node:os";
import { join } from "node:path";

export interface Config {
  port: number;
  host: string;
  /** What the page calls this machine. */
  label: string;
  detachMs: number;
  home: string;
  /** Token, folders.json, sessions.db, settings, pastes and saved screens live here. */
  dataDir: string;
  dbPath: string;
  /** Where claude lives when the login shell cannot say (ZORA_CODE_CLAUDE_BIN overrides both). */
  claudeBin: string;
  claudeBinExplicit: boolean;
  /** The backend's address; empty means the built-in mock backend. */
  backendUrl: string;
  /** A bearer token for the backend, when it asks for one. */
  backendToken: string;
  /** The folder holding one sub-folder per backend project (README.md, tasks.md, plan.md). */
  projectsDir: string;
  scrollbackMax: number;
  softCap: number;
  /** Refused past this even when asked to go over the soft cap. */
  hardCap: number;
}

type Env = Record<string, string | undefined>;

export function loadConfig(env: Env = process.env): Config {
  const home = env["HOME"] ?? homedir();
  const dataDir = env["ZORA_CODE_DATA"] ?? join(home, ".zora-code");
  const backendUrl = (env["BACKEND_URL"] ?? "").trim().replace(/\/$/, "");
  return {
    port: Number(env["ZORA_CODE_PORT"] ?? 4710),
    host: "127.0.0.1",
    label: env["ZORA_CODE_LABEL"] ?? "This machine",
    detachMs: Math.max(1, Number(env["ZORA_CODE_DETACH_MINUTES"] ?? 30)) * 60_000,
    home,
    dataDir,
    dbPath: join(dataDir, "sessions.db"),
    claudeBin: env["ZORA_CODE_CLAUDE_BIN"] ?? join(home, ".local", "bin", "claude"),
    claudeBinExplicit: Boolean(env["ZORA_CODE_CLAUDE_BIN"]),
    backendUrl,
    backendToken: (env["BACKEND_TOKEN"] ?? "").trim(),
    // The mock backend's projects live in the demo workspace it creates.
    projectsDir: env["PROJECTS_DIR"] ?? join(dataDir, backendUrl ? "projects" : join("demo", "projects")),
    scrollbackMax: 256 * 1024,
    softCap: 4,
    hardCap: 8,
  };
}
