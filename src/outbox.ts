// What is waiting to reach the backend: the handoff notes and project log lines written when a
// session ends. They are kept in a file in the data folder, retried every few minutes and at start,
// and shown in the page while any are waiting, so nothing is lost while the backend is down.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Backend } from "./backend.js";

export interface OutboxItem {
  id: string;
  kind: "note" | "project_log";
  at: string;
  tries: number;
  last_error: string | null;
  title?: string;
  text: string;
  slug?: string;
}

export class Outbox {
  private items: OutboxItem[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private sending = false;

  constructor(
    private readonly file: string,
    private readonly backend: Backend,
    private readonly log: (o: Record<string, unknown>, msg: string) => void = () => undefined,
  ) {
    try {
      if (existsSync(file)) this.items = JSON.parse(readFileSync(file, "utf8")) as OutboxItem[];
    } catch {
      /* a damaged file only loses what had not been sent */
    }
  }

  private save(): void {
    try {
      writeFileSync(this.file, `${JSON.stringify(this.items, null, 2)}\n`, { mode: 0o600 });
    } catch (err) {
      this.log({ err: String(err) }, "outbox not saved");
    }
  }

  add(item: Omit<OutboxItem, "id" | "at" | "tries" | "last_error">): void {
    this.items.push({ id: `${Date.now()}-${this.items.length}`, at: new Date().toISOString(), tries: 0, last_error: null, ...item });
    // Keep the file from growing without end if the backend stays out of reach for a long time.
    if (this.items.length > 200) this.items = this.items.slice(-200);
    this.save();
    void this.flush();
  }

  pending(): { count: number; oldest: string | null; last_error: string | null } {
    const first = this.items[0];
    return { count: this.items.length, oldest: first?.at ?? null, last_error: this.items.map((i) => i.last_error).filter(Boolean).pop() ?? null };
  }

  async flush(): Promise<{ sent: number; left: number }> {
    if (this.sending || this.items.length === 0) return { sent: 0, left: this.items.length };
    this.sending = true;
    let sent = 0;
    try {
      for (const item of [...this.items]) {
        try {
          if (item.kind === "note") await this.backend.addNote(item.title ?? "Session handoff", item.text);
          else await this.backend.projectLog(item.slug as string, item.text);
          this.items = this.items.filter((i) => i.id !== item.id);
          sent += 1;
          this.save();
        } catch (err) {
          item.tries += 1;
          item.last_error = err instanceof Error ? err.message : String(err);
          this.save();
          break; // the backend is out of reach: the rest waits for the next try.
        }
      }
    } finally {
      this.sending = false;
    }
    if (sent) this.log({ sent, left: this.items.length }, "handoff notes reached the backend");
    return { sent, left: this.items.length };
  }

  start(everyMs = 5 * 60_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.flush(), everyMs);
    this.timer.unref?.();
    void this.flush();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
