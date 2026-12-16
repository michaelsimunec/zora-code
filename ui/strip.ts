// The tab strip's order and its closing rules, kept apart from the component so they can be tested.
// A key names one tab of the strip: "home", "t:<session id>", or "p:<pane id>".

export type StripKey = "home" | `t:${number}` | `p:${string}`;

export const tabKey = (id: number): StripKey => `t:${id}`;
export const paneKey = (id: string): StripKey => `p:${id}`;

export function parseKey(k: StripKey): { kind: "home" } | { kind: "tab"; id: number } | { kind: "pane"; id: string } {
  if (k === "home") return { kind: "home" };
  if (k.startsWith("t:")) return { kind: "tab", id: Number(k.slice(2)) };
  return { kind: "pane", id: k.slice(2) };
}

/**
 * The strip in the order things were opened: Home first, then every key in `order` that is still
 * open, then any open session the order has not seen yet (a tab restored after a reload).
 */
export function stripKeys(order: readonly string[], tabIds: readonly number[], paneIds: readonly string[]): StripKey[] {
  const open = new Set<string>([...tabIds.map(tabKey), ...paneIds.map(paneKey)]);
  const out: StripKey[] = ["home"];
  const seen = new Set<string>(["home"]);
  for (const k of order) {
    if (!open.has(k) || seen.has(k)) continue;
    seen.add(k);
    out.push(k as StripKey);
  }
  for (const id of tabIds) {
    const k = tabKey(id);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(k);
    }
  }
  return out;
}

/** The order with a newly opened key added at the end; unchanged when it is already there. */
export function opened(order: readonly string[], k: StripKey): string[] {
  if (k === "home" || order.includes(k)) return [...order];
  return [...order, k];
}

/** The order without the keys that are no longer open, so it does not grow for ever. */
export function pruned(order: readonly string[], tabIds: readonly number[], paneIds: readonly string[]): string[] {
  const open = new Set<string>([...tabIds.map(tabKey), ...paneIds.map(paneKey)]);
  return order.filter((k) => open.has(k));
}

/**
 * The order after `from` is dragged onto `to` and dropped on its left or right half. It starts from
 * the strip as shown, so a tab the saved order had not seen yet keeps its place, and keeps the keys
 * the strip does not show (a session without a tab) after them. Home never moves and nothing lands
 * before it; a drop on Home goes to the first place after it.
 */
export function moved(order: readonly string[], keys: readonly StripKey[], from: StripKey, to: StripKey, side: "before" | "after"): string[] {
  const shown = keys.filter((k) => k !== "home") as string[];
  const all = [...shown, ...order.filter((k) => k !== "home" && !shown.includes(k))];
  if (from === "home" || from === to || !all.includes(from)) return all;
  const rest = all.filter((k) => k !== from);
  let at = to === "home" ? 0 : rest.indexOf(to);
  if (at < 0) return all;
  if (to !== "home" && side === "after") at += 1;
  rest.splice(at, 0, from);
  return rest;
}

/**
 * What is active after `closed` leaves the strip. Closing a tab that is not active changes
 * nothing; closing the active one moves to its right neighbour, else its left one, else Home.
 * Home itself never closes.
 */
export function afterClose(keys: readonly StripKey[], active: StripKey, closed: StripKey): StripKey {
  if (closed === "home") return active;
  if (closed !== active) return active;
  const i = keys.indexOf(closed);
  if (i < 0) return active;
  return keys[i + 1] ?? keys[i - 1] ?? "home";
}
