// Who may use the service: the request must come to 127.0.0.1 on the service's port, carry the
// per-boot token (cookie, ?token=, or the x-zora-token header), and, when a browser sends an Origin,
// it must be the app's own. This keeps other pages and other users of the machine out.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { uptime } from "node:os";
import { dirname } from "node:path";

export const COOKIE = "zora_code";

function header(req: IncomingMessage, name: string): string {
  const h = req.headers[name];
  return String(Array.isArray(h) ? h[0] : (h ?? "")).trim();
}

export function cookieValue(req: IncomingMessage, name: string): string | null {
  for (const part of header(req, "cookie").split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return null;
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export type LocalVerdict = { ok: true; via: "cookie" | "query" | "header" } | { ok: false; reason: string };

export function localCheck(req: IncomingMessage, token: string, port: number): LocalVerdict {
  // A browser page on another origin, and DNS rebinding (a foreign Host), are refused first.
  if (header(req, "host") !== `127.0.0.1:${port}`) return { ok: false, reason: "host" };
  const origin = header(req, "origin");
  if (origin && origin !== `http://127.0.0.1:${port}`) return { ok: false, reason: "origin" };
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const q = url.searchParams.get("token");
  if (q && same(q, token)) return { ok: true, via: "query" };
  const h = header(req, "x-zora-token");
  if (h && same(h, token)) return { ok: true, via: "header" };
  const c = cookieValue(req, COOKIE);
  if (c && same(c, token)) return { ok: true, via: "cookie" };
  return { ok: false, reason: "token" };
}

export function setCookieHeader(token: string): string {
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict`;
}

/**
 * The per-boot token: kept for as long as the machine has been up, so a service restart (a rebuild,
 * a crash) does not strand an open page, and replaced after a reboot. Mode 600.
 */
export function loadOrCreateToken(file: string, now = Date.now()): { token: string; fresh: boolean } {
  const bootedAt = now - uptime() * 1000;
  if (existsSync(file)) {
    try {
      const st = statSync(file);
      const t = readFileSync(file, "utf8").trim();
      if (t.length >= 32 && st.mtimeMs >= bootedAt) {
        if ((st.mode & 0o077) !== 0) chmodSync(file, 0o600);
        return { token: t, fresh: false };
      }
    } catch {
      /* unreadable: make a new one */
    }
  }
  const token = randomBytes(32).toString("base64url");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${token}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
  return { token, fresh: true };
}
