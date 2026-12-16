// Small per-browser preferences (theme, font size, sidebar, open tabs, start choices). Storage can
// be unavailable; the app then simply starts from its defaults.

export function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}

export function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode or full: not worth interrupting anything */
  }
}
