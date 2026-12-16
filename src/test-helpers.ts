// Fakes shared by the tests: a PTY that records what it is given, and a socket sink.
import type { PtyLike, Sink } from "./sessions.js";

export class FakePty implements PtyLike {
  static next = 1000;
  readonly pid = FakePty.next++;
  written: string[] = [];
  killed = false;
  size: [number, number] = [0, 0];
  private dataCb: ((d: string) => void) | null = null;
  private exitCb: ((e: { exitCode: number }) => void) | null = null;
  constructor(
    readonly file: string,
    readonly args: string[],
    readonly cwd: string,
  ) {}
  write(d: string): void {
    this.written.push(d);
  }
  resize(cols: number, rows: number): void {
    this.size = [cols, rows];
  }
  kill(): void {
    this.killed = true;
  }
  onData(cb: (d: string) => void): void {
    this.dataCb = cb;
  }
  onExit(cb: (e: { exitCode: number }) => void): void {
    this.exitCb = cb;
  }
  emit(d: string): void {
    this.dataCb?.(d);
  }
  exit(code: number): void {
    this.exitCb?.({ exitCode: code });
  }
}

export class FakeSink implements Sink {
  sent: Record<string, unknown>[] = [];
  closed: [number, string] | null = null;
  send(o: Record<string, unknown>): void {
    this.sent.push(o);
  }
  close(code: number, reason: string): void {
    this.closed = [code, reason];
  }
  of(t: string): Record<string, unknown>[] {
    return this.sent.filter((m) => m["t"] === t);
  }
}
