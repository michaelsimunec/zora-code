import { mkdtempSync, readFileSync, statSync, utimesSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { localCheck, loadOrCreateToken, setCookieHeader } from "./auth.js";

const TOKEN = "t".repeat(43);
const req = (headers: Record<string, string>, url = "/state") => ({ headers, url }) as unknown as IncomingMessage;
const HOST = { host: "127.0.0.1:4710" };

describe("local mode checks", () => {
  it("accepts the token from the query, the header, or the cookie", () => {
    expect(localCheck(req(HOST, `/?token=${TOKEN}`), TOKEN, 4710)).toEqual({ ok: true, via: "query" });
    expect(localCheck(req({ ...HOST, "x-zora-token": TOKEN }), TOKEN, 4710)).toEqual({ ok: true, via: "header" });
    expect(localCheck(req({ ...HOST, cookie: `other=1; zora_code=${TOKEN}` }), TOKEN, 4710)).toEqual({ ok: true, via: "cookie" });
    expect(localCheck(req({ ...HOST, origin: "http://127.0.0.1:4710", cookie: `zora_code=${TOKEN}` }), TOKEN, 4710).ok).toBe(true);
  });

  it("refuses no token, a wrong token, another origin, and a foreign host", () => {
    expect(localCheck(req(HOST), TOKEN, 4710)).toEqual({ ok: false, reason: "token" });
    expect(localCheck(req({ ...HOST, "x-zora-token": "x".repeat(43) }), TOKEN, 4710)).toEqual({ ok: false, reason: "token" });
    expect(localCheck(req({ ...HOST, "x-zora-token": "short" }), TOKEN, 4710)).toEqual({ ok: false, reason: "token" });
    expect(localCheck(req({ ...HOST, origin: "http://127.0.0.1:8080", cookie: `zora_code=${TOKEN}` }), TOKEN, 4710)).toEqual({ ok: false, reason: "origin" });
    expect(localCheck(req({ ...HOST, origin: "https://evil.example", "x-zora-token": TOKEN }), TOKEN, 4710)).toEqual({ ok: false, reason: "origin" });
    expect(localCheck(req({ host: "localhost:4710", "x-zora-token": TOKEN }), TOKEN, 4710)).toEqual({ ok: false, reason: "host" });
    expect(localCheck(req({ host: "rebind.example:4710", "x-zora-token": TOKEN }), TOKEN, 4710)).toEqual({ ok: false, reason: "host" });
  });

  it("sets a strict, script-proof cookie", () => {
    expect(setCookieHeader(TOKEN)).toBe(`zora_code=${TOKEN}; Path=/; HttpOnly; SameSite=Strict`);
  });

  it("keeps the token for this boot at mode 600 and replaces one from before the boot", () => {
    const dir = mkdtempSync(join(tmpdir(), "zc-token-"));
    const file = join(dir, "token");
    const a = loadOrCreateToken(file);
    expect(a.fresh).toBe(true);
    expect(a.token.length).toBeGreaterThanOrEqual(43);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(file, "utf8").trim()).toBe(a.token);
    expect(loadOrCreateToken(file)).toEqual({ token: a.token, fresh: false });
    const old = new Date("2001-01-01T00:00:00Z");
    utimesSync(file, old, old);
    const b = loadOrCreateToken(file);
    expect(b.fresh).toBe(true);
    expect(b.token).not.toBe(a.token);
  });
});
