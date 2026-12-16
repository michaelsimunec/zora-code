// One word and one colour for where a session stands, shared by the sidebar row and the title bar
// so the two never disagree. Colour is a mark (the row's icon and a dot), never a wash, and the
// words always sit beside it: in the row's tooltip and in the title bar's pill.

export type Tone = "accent" | "warn" | "up" | "muted";

export interface Status {
  key: "working" | "asking" | "done" | "ready" | "shell" | "connecting" | "trouble" | "ended";
  text: string;
  tone: Tone;
}

export interface StatusInput {
  kind: "claude" | "shell";
  link: "connecting" | "live" | "reconnecting" | "taken" | "ended";
  detail?: string | undefined;
  activity: "working" | "idle" | null;
  task: string | null;
  attention: boolean;
  asking?: boolean;
}

/**
 * Working is blue, a question on screen is amber, a turn that finished while the user was elsewhere
 * is green until they look, and a session that is simply ready is quiet.
 */
export function statusOf(t: StatusInput): Status {
  if (t.link === "connecting") return { key: "connecting", text: "Connecting", tone: "muted" };
  if (t.link === "reconnecting") return { key: "trouble", text: "Reconnecting", tone: "warn" };
  if (t.link === "taken") return { key: "trouble", text: "Open in another window", tone: "warn" };
  if (t.link === "ended") return { key: "ended", text: `Ended${t.detail ? ` · ${t.detail}` : ""}`, tone: "muted" };
  if (t.kind === "shell") return { key: "shell", text: "Shell", tone: "muted" };
  if (t.activity === "working") return { key: "working", text: t.task ? `Working · ${t.task}` : "Working", tone: "accent" };
  if (t.asking) return { key: "asking", text: "Asking you something", tone: "warn" };
  if (t.attention) return { key: "done", text: "Finished · not seen yet", tone: "up" };
  return { key: "ready", text: "Waiting for you", tone: "muted" };
}
