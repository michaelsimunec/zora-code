import { describe, expect, it } from "vitest";
import { localSessionEnv, parseEnvDump } from "./env.js";

describe("session environments", () => {
  it("reads env -0 output after the marker, ignoring what the shell printed first", () => {
    const out = "welcome banner\n__ZORA_CODE_ENV__PATH=/opt/homebrew/bin:/usr/bin\0HOME=/Users/sam\0MULTI=a=b\0";
    expect(parseEnvDump(out)).toEqual({ PATH: "/opt/homebrew/bin:/usr/bin", HOME: "/Users/sam", MULTI: "a=b" });
    expect(parseEnvDump("no marker")).toBeNull();
  });

  it("gives a session the login environment without the subscription token, a parent Claude's variables, or the service's own", () => {
    const env = localSessionEnv({
      PATH: "/Users/sam/.nvm/bin:/usr/bin",
      GITHUB_TOKEN: "kept, it is the user's own shell",
      CLAUDE_CODE_OAUTH_TOKEN: "never",
      CLAUDECODE: "1",
      CLAUDE_CODE_SESSION_ID: "x",
      CLAUDE_CODE_MAX_OUTPUT_TOKENS: "8000",
      TERM_PROGRAM: "Apple_Terminal",
      ZORA_CODE_PORT: "4710",
      BACKEND_TOKEN: "never",
    });
    expect(env["PATH"]).toBe("/Users/sam/.nvm/bin:/usr/bin");
    expect(env["GITHUB_TOKEN"]).toBeDefined();
    expect(env["CLAUDE_CODE_MAX_OUTPUT_TOKENS"]).toBe("8000");
    for (const k of ["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "ZORA_CODE_PORT", "BACKEND_TOKEN"]) expect(env[k]).toBeUndefined();
    // The parent terminal's TERM_PROGRAM is dropped and Zora Code's own mark put in its place.
    expect(env).toMatchObject({ TERM: "xterm-256color", COLORTERM: "truecolor", LANG: "en_US.UTF-8", TERM_PROGRAM: "ZoraCode" });
  });
});
