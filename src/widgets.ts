// The panel's widgets from the backend: Today (goals, the check-in, habits) and Calendar. Each reads
// one fixed backend call, never one the page names, so a widget can only read. The last good answer
// per widget is kept, so a slow or absent backend leaves the widget showing what it last had.
import { whyUnreachable, type Backend } from "./backend.js";

export type WidgetId = "today" | "calendar";

/** Local midnight today, as the calendar reads its start. */
export function localMidnight(now: Date): string {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
}

const READS: Record<WidgetId, (b: Backend, now: Date) => Promise<unknown>> = {
  today: (b) => b.today(),
  // Today and tomorrow.
  calendar: (b, now) => b.calendar(localMidnight(now), 2),
};

export const WIDGETS = Object.keys(READS) as WidgetId[];

export interface WidgetRead {
  ok: boolean;
  at: string;
  last_ok_at: string | null;
  error: string | null;
  data: unknown;
}

export class WidgetReader {
  private last = new Map<WidgetId, WidgetRead>();

  constructor(private readonly backend: Backend) {}

  async read(w: WidgetId, now = new Date()): Promise<WidgetRead> {
    const at = now.toISOString();
    try {
      const r = { ok: true, at, last_ok_at: at, error: null, data: await READS[w](this.backend, now) };
      this.last.set(w, r);
      return r;
    } catch (err) {
      const prev = this.last.get(w);
      return { ok: false, at, last_ok_at: prev?.last_ok_at ?? null, error: whyUnreachable(err), data: prev?.data ?? null };
    }
  }
}
