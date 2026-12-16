// Home: what the sheet shows when no tab is open, and from the sidebar at any time. The order down
// the page: the start controls first, because they are right almost every time and must not sit under content
// whose height changes; then the detached sessions, which run out; then the sessions Claude
// recommends; then what ran recently. Provenance is one line on the section and never a badge on a
// card, there is no confidence anywhere, and a newer set waits to be asked for rather than swapping
// itself in while it is being read.
import { useEffect, useRef, useState } from "preact/hooks";
import {
  api,
  type AppState,
  type Folder,
  type HomeRecs,
  type Projects,
  type Recommendation,
  type ResumeEntry,
  type SessionView,
} from "./api";
import { clock, minutesLeft, relTime } from "./claude";
import { domainAt, NO_HUE, type Hue } from "./domain";
import { cleanTitle, displayTitle, niceName } from "./groups";
import { Icon } from "./icons";
import { load, save } from "./prefs";
import { PanelToggle } from "./sheet";
import type { StartChoice } from "./start";

/** How long Later puts a card away for. */
export const LATER_MS = 3 * 60 * 60_000;

/** A card put away with Later, kept whole so it comes back even if a newer set dropped it. */
export interface LaterEntry {
  r: Recommendation;
  until: number;
}

/**
 * What the list shows at `now`: the set without the cards passed or still put away, with any card
 * whose Later has run out and that the set no longer holds back on top. Also how many are away, and
 * the entries worth keeping (a returned card is forgotten a day after it came back).
 */
export function laterView(
  set: Recommendation[],
  later: LaterEntry[],
  passed: string[],
  now: number,
): { cards: Recommendation[]; away: number; keep: LaterEntry[] } {
  const away = later.filter((l) => l.until > now);
  const asleep = new Set(away.map((l) => l.r.title));
  const inSet = new Set(set.map((r) => r.title));
  const back = later
    .filter((l) => l.until <= now && !inSet.has(l.r.title) && !passed.includes(l.r.title))
    .map((l) => l.r);
  const cards = [...back, ...set.filter((r) => !passed.includes(r.title) && !asleep.has(r.title))];
  return { cards, away: away.length, keep: later.filter((l) => l.until > now - 86_400_000) };
}

const EFFORT: Record<Recommendation["effort"], string> = {
  quick: "Quick",
  focused: "An hour",
  deep: "Deep work",
};

export function greeting(now = new Date()): string {
  const h = now.getHours();
  return h < 5
    ? "Working late"
    : h < 12
      ? "Good morning"
      : h < 18
        ? "Good afternoon"
        : "Good evening";
}

/** Which project or folder a card belongs to, with what the backend knows about it. */
export interface RecPlace {
  label: string;
  letter: string;
  sub: string;
  /** The domain's name and hue, or null for a card with none, which stays neutral (C14). */
  domain: Hue | null;
}

export function placeOf(r: Recommendation, projects: Projects | null, folders: Folder[] = []): RecPlace {
  const z = projects?.projects.find(
    (x) => r.directory === x.dir || r.directory.startsWith(`${x.dir}/`),
  );
  const label = z ? z.title : niceName(r.folder_label);
  const bits: string[] = [];
  if (z) {
    if (z.status) bits.push(z.status);
    if (z.open_tasks) bits.push(`${z.open_tasks} open ${z.open_tasks === 1 ? "task" : "tasks"}`);
    if (z.last_activity_at) bits.push(`worked on ${relTime(z.last_activity_at)}`);
  } else bits.push(r.directory.replace(/^\/Users\/[^/]+/, "~"));
  return {
    label,
    letter: (/[A-Za-z0-9]/.exec(label)?.[0] ?? "?").toUpperCase(),
    sub: bits.join(" · "),
    domain: domainAt(r.directory, projects, folders),
  };
}

/** One card: its rank, what it does, where it runs, why now, and the message it starts with. */
function RecCard({
  r,
  n,
  place,
  assistantUrl,
  onStart,
  onPass,
  onLater,
}: {
  r: Recommendation;
  n: number;
  place: RecPlace;
  assistantUrl: string;
  onStart: (r: Recommendation, prompt: string) => void;
  onPass: (r: Recommendation) => void;
  onLater: (r: Recommendation) => void;
}) {
  const [prompt, setPrompt] = useState(r.prompt);
  const [open, setOpen] = useState(false);
  useEffect(() => setPrompt(r.prompt), [r.prompt]);
  return (
    <article
      class="rec"
      data-domain={place.domain ? "" : undefined}
      style={place.domain ? { "--rec-hue": place.domain.color } : undefined}
    >
      <div class="rec-top">
        <span class="rec-n" title={`Press ${n} to start this one`}>
          {n}
        </span>
        <h3>{r.title}</h3>
        <span class="rec-effort" title="Roughly how big a sitting this is">
          {EFFORT[r.effort]}
        </span>
      </div>
      <div class="rec-place" title={r.directory}>
        <span class="tile" style={{ background: place.domain?.color ?? NO_HUE }}>
          {place.letter}
        </span>
        <span class="rec-place-t">
          <b>
            <span class="rec-label">{place.label}</span>
            {place.domain && <span class="rec-domain">{place.domain.name}</span>}
          </b>
          <span class="muted">{place.sub}</span>
        </span>
      </div>
      {r.why && <p class="rec-why">{r.why}</p>}
      {r.task_ids.length > 0 && (
        <div class="rec-tasks">
          {r.task_ids.map((t) => (
            <button
              key={t}
              class="link-btn"
              title={assistantUrl ? "Open the tasks in the assistant" : "A task in the backend"}
              onClick={() =>
                assistantUrl && window.open(`${assistantUrl}/tasks`, "_blank", "noopener,noreferrer")
              }
            >
              task #{t}
            </button>
          ))}
        </div>
      )}
      <textarea
        class="rec-prompt"
        data-open={open ? "" : undefined}
        value={prompt}
        aria-label="The first message this session starts with"
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onInput={(e) => setPrompt((e.target as HTMLTextAreaElement).value)}
      />
      <div class="rec-actions">
        <button
          class="btn primary sm"
          onClick={() => onStart(r, prompt)}
          title={`Start Claude Code in ${place.label} with this message in the composer, unsent`}
        >
          <Icon name="claude" size={13} />
          Start
        </button>
        <button
          class="btn ghost sm"
          onClick={() => void navigator.clipboard.writeText(prompt)}
          title="Copy the message"
        >
          <Icon name="copy" size={12} />
          Copy
        </button>
        <span class="grow" />
        <button
          class="btn ghost sm"
          onClick={() => onLater(r)}
          title="Not now; it comes back in three hours, even if a newer set leaves it out"
        >
          <Icon name="history" size={12} />
          Later
        </button>
        <button
          class="btn ghost sm"
          onClick={() => onPass(r)}
          title="Not this one; it stays away until a new set is asked for"
        >
          <Icon name="x" size={12} />
          Not this
        </button>
      </div>
    </article>
  );
}

function Skeletons() {
  return (
    <div class="recs" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <div class="rec skel" key={i}>
          <div class="skel-line w60" />
          <div class="skel-line w40" />
          <div class="skel-block" />
          <div class="skel-line w30" />
        </div>
      ))}
    </div>
  );
}

export function HomeSheet(p: {
  state: AppState;
  recent: ResumeEntry[];
  detached: SessionView[];
  projects: Projects | null;
  sidebar: boolean;
  panel: boolean;
  onTogglePanel: () => void;
  onShowSidebar: () => void;
  onStart: (c: StartChoice) => void;
  onChoose: (c: Partial<StartChoice>) => void;
  onReattach: (s: SessionView) => void;
  onStartRec: (r: Recommendation, prompt: string) => void;
}) {
  const [recs, setRecs] = useState<HomeRecs | null>(null);
  const [waiting, setWaiting] = useState<HomeRecs | null>(null);
  const [failed, setFailed] = useState(false);
  const [passed, setPassed] = useState<string[]>(() => load("zc.home.passed", [] as string[]));
  const passedRef = useRef(passed);
  passedRef.current = passed;
  const shownRef = useRef<HomeRecs | null>(null);
  shownRef.current = recs;

  const read = (refresh = false) =>
    void api
      .home(refresh, passedRef.current)
      .then((r) => {
        setFailed(false);
        const cur = shownRef.current;
        // A newer set never swaps itself in while this one is being read (research 17).
        if (
          !refresh &&
          cur &&
          cur.recommendations.length &&
          r.at !== cur.at &&
          r.source === "claude"
        )
          setWaiting(r);
        else {
          setRecs(r);
          setWaiting(null);
        }
      })
      .catch(() => setFailed(true));
  useEffect(() => {
    read();
  }, []);
  useEffect(() => {
    const t = setInterval(() => !document.hidden && read(), recs?.refreshing ? 4000 : 5 * 60_000);
    return () => clearInterval(t);
  }, [recs?.refreshing]);

  const [later, setLater] = useState<LaterEntry[]>(() => load("zc.home.later", [] as LaterEntry[]));
  const [now, setNow] = useState(Date.now());
  // A put away card comes back on its own, so the list looks again every minute.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const view = laterView(recs?.recommendations ?? [], later, passed, now);
  const cards = view.cards;
  const keepLater = (next: LaterEntry[]) => {
    setLater(next);
    save("zc.home.later", next);
  };
  const drop = (r: Recommendation) => view.keep.filter((l) => l.r.title !== r.title);
  const pass = (r: Recommendation) => {
    const next = [r.title, ...passed].slice(0, 20);
    setPassed(next);
    save("zc.home.passed", next);
    keepLater(drop(r));
  };
  const putAway = (r: Recommendation) => {
    const t = Date.now();
    setNow(t);
    keepLater([...drop(r), { r, until: t + LATER_MS }]);
  };
  const bringBack = () => {
    const t = Date.now();
    setNow(t);
    keepLater(view.keep.map((l) => (l.until > t ? { ...l, until: t } : l)));
  };
  const startRec = (r: Recommendation, prompt: string) => {
    if (later.some((l) => l.r.title === r.title)) keepLater(drop(r));
    p.onStartRec(r, prompt);
  };

  // The digits start a session and R asks for a new set (research 24), while nothing is being typed.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable))
        return;
      if (/^[1-5]$/.test(e.key)) {
        const r = cards[Number(e.key) - 1];
        if (r) {
          e.preventDefault();
          startRec(r, r.prompt);
        }
      } else if (e.key.toLowerCase() === "r" && !recs?.refreshing) {
        e.preventDefault();
        read(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cards, recs?.refreshing, later]);

  const dir = p.state.folders[0]?.path ?? p.state.home;
  const base = { directory: dir, model: "default", permission_mode: "default" };
  const folderName = dir.split("/").pop() ?? dir;
  const assistantUrl = recs?.assistant_url ?? "";
  const from = recs?.backend_ok
    ? "your open tasks and this week's goals"
    : "the last tasks and goals the backend sent";
  const provenance = !recs
    ? "Reading your tasks"
    : recs.source === "claude"
      ? `Picked by Claude at ${recs.at ? clock(recs.at) : ""} from ${from}`
      : recs.refreshing
        ? "From your tasks, while Claude reads them"
        : "From your tasks, in the order they are due";

  return (
    <section class="sheet home-sheet" aria-label="Home">
      <div class="titlebar">
        {!p.sidebar && (
          <button
            class="icon-btn"
            aria-label="Show the sidebar (⌘B)"
            title="Show the sidebar  ⌘B"
            onClick={p.onShowSidebar}
          >
            <Icon name="sidebar" />
          </button>
        )}
        <h1>Home</h1>
        <span class="grow" />
        <span class="where">
          {new Date().toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })}
        </span>
        {!p.panel && <PanelToggle open={p.panel} onToggle={p.onTogglePanel} />}
      </div>
      <div class="home">
        <div class="home-inner">
          <div class="home-start">
            <button class="btn" onClick={() => p.onStart({ ...base, kind: "claude", how: "new" })}>
              <Icon name="claude" />
              New Claude Code
            </button>
            <button class="btn" onClick={() => p.onStart({ ...base, kind: "shell", how: "new" })}>
              <Icon name="shell" />
              New shell
            </button>
            <button class="btn ghost" onClick={() => p.onChoose({})}>
              More options <span class="kbd">⌘T</span>
            </button>
            <span class="muted home-in" title={dir}>
              in {folderName}
            </span>
          </div>

          {p.detached.length > 0 && (
            <div class="home-sec">
              <span class="eyebrow">Detached</span>
              {p.detached.map((s) => (
                <button class="gh" key={s.id} onClick={() => p.onReattach(s)}>
                  <Icon name={s.kind === "claude" ? "claude" : "shell"} size={14} />
                  <span class="gname">
                    <b>{displayTitle(s.title, s.folder, s.kind)}</b>
                    <span>
                      {s.state === "running" ? (
                        "Open in another window"
                      ) : (
                        <span
                          class="home-ends"
                          data-soon={minutesLeft(s.detach_until) < 5 ? "" : undefined}
                        >
                          Ends in {minutesLeft(s.detach_until)} min
                        </span>
                      )}
                    </span>
                  </span>
                  <span class="meta">Reattach</span>
                </button>
              ))}
            </div>
          )}

          <div class="home-recs">
            <div class="home-recs-h">
              <h2>Recommended sessions</h2>
              <span class="grow" />
              <button
                class="btn ghost sm"
                aria-label="Ask Claude for a new set"
                title="Ask Claude for a new set  (R)"
                disabled={Boolean(recs?.refreshing)}
                onClick={() => read(true)}
              >
                {recs?.refreshing ? <span class="spin" /> : <Icon name="refresh" size={13} />}
                {recs?.refreshing ? "Reading" : "New set"}
              </button>
            </div>
            <div class="home-prov">{provenance}</div>

            {failed && <div class="note warn">The service did not answer.</div>}
            {recs?.error && recs.source !== "claude" && (
              <div class="note warn">
                <Icon name="alert" size={14} />
                <span>
                  Claude could not be asked ({recs.error}), so these come straight from your tasks.
                </span>
                <button class="link-btn" onClick={() => read(true)}>
                  Try again
                </button>
              </div>
            )}
            {recs && !recs.backend_ok && (
              <div class="muted home-small">
                The backend was out of reach when these were picked{recs.at ? ` at ${clock(recs.at)}` : ""}
                , so the tasks and goals behind them are from the last read.
              </div>
            )}
            {waiting && (
              <div class="note">
                <span>A newer set is ready.</span>
                <button
                  class="link-btn"
                  onClick={() => {
                    setRecs(waiting);
                    setWaiting(null);
                  }}
                >
                  Show it
                </button>
              </div>
            )}

            {!recs && <Skeletons />}
            {view.away > 0 && (
              <div class="muted home-small">
                {view.away === 1 ? "One set aside" : `${view.away} set aside`} for later.{" "}
                <button class="link-btn" onClick={bringBack}>
                  Show {view.away === 1 ? "it" : "them"} now
                </button>
              </div>
            )}
            {recs && cards.length === 0 && (
              <div class="muted home-small">
                {view.away
                  ? "The rest are set aside for later."
                  : recs.recommendations.length
                    ? "Nothing left in this set. Ask for a new one."
                    : "No open tasks this week, so there is nothing to suggest."}
              </div>
            )}
            {cards.length > 0 && (
              <div class="recs">
                {cards.slice(0, 5).map((r, i) => (
                  <RecCard
                    key={`${r.title}-${i}`}
                    r={r}
                    n={i + 1}
                    place={placeOf(r, p.projects, p.state.folders)}
                    assistantUrl={assistantUrl}
                    onStart={startRec}
                    onPass={pass}
                    onLater={putAway}
                  />
                ))}
              </div>
            )}
          </div>

          {p.recent.length > 0 && (
            <div class="home-sec">
              <span class="eyebrow">Recent conversations here</span>
              {p.recent.map((e) => (
                <button
                  class="gh"
                  key={e.id}
                  onClick={() =>
                    p.onStart({ ...base, kind: "claude", how: "resume", resume_id: e.id })
                  }
                  title={e.first_prompt ?? ""}
                >
                  <Icon name="history" size={14} />
                  <span class="gname">
                    <b>{cleanTitle(e.title ?? e.first_prompt ?? "") || "Untitled conversation"}</b>
                    <span>{e.title ? cleanTitle(e.first_prompt ?? "") : ""}</span>
                  </span>
                  <span class="meta">{relTime(e.last_at)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
