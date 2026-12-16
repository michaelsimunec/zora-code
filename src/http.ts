// Small HTTP helpers: JSON replies, a capped JSON body reader, the log line,
// and the socket sink over `ws`.
import type { IncomingMessage, ServerResponse } from "node:http";
import type { WebSocket } from "ws";
import type { Sink } from "./sessions.js";

export function log(o: Record<string, unknown>, msg: string): void {
  process.stdout.write(`${JSON.stringify({ level: 30, time: new Date().toISOString(), service: "zora-term", ...o, msg })}\n`);
}

export function json(res: ServerResponse, code: number, body: unknown): void {
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

export class BodyError extends Error {}

export function readJson(req: IncomingMessage, max = 256 * 1024): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let n = 0;
    req.on("data", (c: Buffer) => {
      n += c.length;
      if (n > max) {
        reject(new BodyError("body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!n) return resolve({});
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
        if (typeof v !== "object" || v === null || Array.isArray(v)) return reject(new BodyError("expected a JSON object"));
        resolve(v as Record<string, unknown>);
      } catch {
        reject(new BodyError("invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

/** A raw request body, capped (pasted images and dropped files). */
export function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let n = 0;
    req.on("data", (c: Buffer) => {
      n += c.length;
      if (n > max) {
        reject(new BodyError(`the file is over ${Math.round(max / 1024 / 1024)} MB`));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

export function wsSink(ws: WebSocket): Sink {
  return {
    send(o) {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(o));
    },
    close(code, reason) {
      if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) ws.close(code, reason);
    },
  };
}

/** Parses one client frame: { t: "in" | "resize" | "end" | "ping", ... }. */
export function parseFrame(raw: unknown): { t?: string; d?: string; cols?: number; rows?: number } | null {
  try {
    const m = JSON.parse(String(raw)) as unknown;
    return typeof m === "object" && m !== null ? (m as { t?: string }) : null;
  } catch {
    return null;
  }
}
