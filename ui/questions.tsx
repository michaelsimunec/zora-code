// Questions: every open question the backend holds for the user on one page, answered with a tap,
// plus the Claude Code sessions stopped on a question of their own. Each question is a title, a line
// or two of context, and its answers as buttons. Waiting on the user is amber everywhere in the app,
// so the amber is the count in the sidebar and the dot on a waiting session; the cards themselves
// stay calm, because a page of amber edges would be a wash and say nothing.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { api, type Question, type QuestionAnswer } from "./api";
import { relTime } from "./claude";
import { Icon } from "./icons";
import { load, save } from "./prefs";
import { PanelToggle } from "./sheet";

/** How long Later puts a question away for, as on Home. */
export const QUESTION_LATER_MS = 3 * 60 * 60_000;

type Later = Record<string, number>;

/** The key a question is put away under, unique across tasks and cards. */
const keyOf = (q: Question) => q.key;

/** The questions to show at `now`, and how many are put away. */
export function visibleQuestions(list: Question[], later: Later, now: number): { shown: Question[]; away: number } {
  const shown = list.filter((q) => !((later[keyOf(q)] ?? 0) > now));
  return { shown, away: list.length - shown.length };
}

export interface QuestionsFeed {
  list: Question[] | null;
  assistantUrl: string;
  error: string | null;
  reload: () => void;
  /** Takes a question off the list at once, before the agent has answered. */
  drop: (q: Question) => void;
}

/**
 * The backend's open questions, read now, again within half a second of any backend event (an
 * answer given elsewhere, a new card, a task done), and every two minutes as a fallback.
 */
export function useQuestions(open: boolean): QuestionsFeed {
  const [list, setList] = useState<Question[] | null>(null);
  const [assistantUrl, setAssistantUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    void api
      .questions()
      .then((r) => {
        setList(r.questions);
        setAssistantUrl(r.assistant_url);
        setError(null);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(() => {
    reload();
    const t = setInterval(() => !document.hidden && reload(), open ? 60_000 : 120_000);
    return () => clearInterval(t);
  }, [open, reload]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let es: EventSource | null = null;
    try {
      es = new EventSource("/backend/events");
      es.addEventListener("backend", () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(reload, 400);
      });
    } catch {
      /* no stream: the two minute read still keeps it current */
    }
    return () => {
      es?.close();
      if (timer) clearTimeout(timer);
    };
  }, [reload]);
  const drop = useCallback((q: Question) => setList((l) => l?.filter((x) => x.key !== q.key) ?? l), []);
  return { list, assistantUrl, error, reload, drop };
}

export interface AskingSession {
  id: number;
  title: string;
  folder: string;
}

function openOutside(url: string) {
  window.open(url, "_blank", "noopener,noreferrer");
}

function Detail({ text }: { text: string }) {
  const [full, setFull] = useState(false);
  if (!text) return null;
  // A business question can run to eighteen lines; three and a Show all keep the card answerable.
  const long = text.length > 260 || text.split("\n").length > 3;
  return (
    <div class="q-detail">
      <p data-clamp={long && !full ? "" : undefined}>{text}</p>
      {long && (
        <button class="link-btn" onClick={() => setFull((f) => !f)} aria-expanded={full}>
          {full ? "Show less" : "Show all"}
        </button>
      )}
    </div>
  );
}

function QuestionCard({
  q,
  focused,
  assistantUrl,
  onFocus,
  onAnswer,
  onLater,
  onTalk,
}: {
  q: Question;
  focused: boolean;
  assistantUrl: string;
  onFocus: () => void;
  onAnswer: (q: Question, a: Omit<QuestionAnswer, "id" | "ids" | "route">) => void;
  onLater: (q: Question) => void;
  onTalk: (s: NonNullable<Question["task"]>["session"] & object) => void;
}) {
  const [picks, setPicks] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [amount, setAmount] = useState("");
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: "nearest" });
  }, [focused]);
  const toggle = (o: string) =>
    setPicks((cur) => (cur.includes(o) ? cur.filter((x) => x !== o) : q.multi ? [...cur, o] : [o]));
  const amountOk = !q.needs_amount || Number(amount) > 0;
  const choose = (value: string) => {
    if (q.route === "money" && value === "accept" && !amountOk) return;
    onAnswer(q, {
      choice: value,
      ...(q.route === "money" && value === "accept" && amount ? { amount: Number(amount) } : {}),
    });
  };
  const open = q.space && assistantUrl ? `${assistantUrl}/${q.space}` : "";
  const t = q.task;
  // Every number the task names is answered in the file: it only needs closing.
  const settled = Boolean(t && t.refs.length && t.refs.every((r) => !r.open));

  return (
    <article
      ref={ref}
      class="q-card"
      data-focused={focused ? "" : undefined}
      tabIndex={-1}
      onClick={onFocus}
      onFocusCapture={onFocus}
    >
      <div class="q-top">
        <h3>{q.title}</h3>
        {t?.due_at ? (
          <span class={t.overdue ? "q-age late" : "q-age"}>
            {t.overdue ? "Overdue since " : "Due "}
            {new Date(t.due_at).toLocaleDateString([], { month: "short", day: "numeric" })}
          </span>
        ) : (
          q.created_at && <span class="q-age">{relTime(q.created_at)}</span>
        )}
      </div>
      {t?.project && (
        <div class="q-where">{t.project.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase())}</div>
      )}
      <Detail text={q.detail} />

      {q.route === "business" && (
        <>
          {q.options.length > 0 && (
            <div class="q-opts" role="group" aria-label={q.multi ? "Pick any" : "Pick one"}>
              {q.options.map((o) => (
                <button
                  key={o}
                  class="q-opt"
                  aria-pressed={picks.includes(o)}
                  onClick={() => toggle(o)}
                >
                  {picks.includes(o) && <Icon name="check" size={12} />}
                  {o}
                </button>
              ))}
            </div>
          )}
          <textarea
            class="q-note"
            rows={2}
            value={note}
            placeholder={q.options.length ? "Anything the picks miss (optional)" : "Your answer"}
            aria-label="Your answer in your words"
            onInput={(e) => setNote((e.target as HTMLTextAreaElement).value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && (picks.length || note.trim()))
                onAnswer(q, { picks, note });
            }}
          />
        </>
      )}
      {t && !settled && (
        <textarea
          class="q-note"
          rows={2}
          value={note}
          placeholder={t.project ? "Your answer; it goes into the project's decisions.md" : "Your answer; it is kept as a note in the backend"}
          aria-label="Your answer in your words"
          onInput={(e) => setNote((e.target as HTMLTextAreaElement).value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && note.trim())
              onAnswer(q, { choice: "answer", note, project: t.project, title: q.title });
          }}
        />
      )}
      {q.route === "money" && q.needs_amount && (
        <label class="q-amount">
          <span class="muted">Amount</span>
          <input
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            value={amount}
            placeholder="0.00"
            onInput={(e) => setAmount((e.target as HTMLInputElement).value)}
          />
          <span class="muted">the receipt had none</span>
        </label>
      )}

      <div class="q-actions">
        {t ? (
          settled ? (
            <button class="btn primary sm" onClick={() => onAnswer(q, { choice: "done" })} title={focused ? "Press 1" : undefined}>
              <Icon name="check" size={12} />
              Mark the task done
            </button>
          ) : (
            <>
              <button
                class="btn primary sm"
                disabled={!note.trim()}
                onClick={() => onAnswer(q, { choice: "answer", note, project: t.project, title: q.title })}
                title="Records the answer and completes the task  ⌘↩"
              >
                <Icon name="send" size={12} />
                Answer and close
              </button>
              {t.session && (
                <button
                  class="btn sm"
                  onClick={() => t.session && onTalk(t.session)}
                  title={`Start "${t.session.title}" in Claude Code, its message in the composer, unsent`}
                >
                  <Icon name="claude" size={12} />
                  Talk it through
                </button>
              )}
              <button class="btn ghost sm" onClick={() => onAnswer(q, { choice: "done" })} title="Already decided; complete the task">
                Done
              </button>
            </>
          )
        ) : q.route === "business" ? (
          <button
            class="btn primary sm"
            disabled={!picks.length && !note.trim()}
            onClick={() => onAnswer(q, { picks, note })}
            title="Written under Answered in the folder's questions.md  ⌘↩"
          >
            <Icon name="send" size={12} />
            Answer
          </button>
        ) : q.route === "link" ? (
          <button class="btn sm" disabled={!open} onClick={() => openOutside(open)}>
            <Icon name="external" size={12} />
            Answer in the assistant
          </button>
        ) : (
          q.choices.map((c, i) => (
            <button
              key={c.value}
              class={c.quiet ? "btn ghost sm" : "btn sm"}
              disabled={q.route === "money" && c.value === "accept" && !amountOk}
              onClick={() => choose(c.value)}
              title={focused && i < 9 ? `Press ${i + 1}` : undefined}
            >
              {focused && i < 9 && <span class="kbd">{i + 1}</span>}
              {c.label}
            </button>
          ))
        )}
        <span class="grow" />
        {open && q.route !== "link" && !t && (
          <button class="btn ghost sm" onClick={() => openOutside(open)} title="Open where it is answered in the assistant">
            <Icon name="external" size={12} />
          </button>
        )}
        <button class="btn ghost sm" onClick={() => onLater(q)} title="Not now; back in three hours  (L)">
          <Icon name="history" size={12} />
          Later
        </button>
      </div>
    </article>
  );
}

export function QuestionsSheet(p: {
  feed: QuestionsFeed;
  asking: AskingSession[];
  sidebar: boolean;
  panel: boolean;
  onShowSidebar: () => void;
  onTogglePanel: () => void;
  onOpenSession: (id: number) => void;
  onTalk: (s: { title: string; directory: string; prompt: string }) => void;
  onNote: (text: string) => void;
}) {
  const { feed } = p;
  const [later, setLater] = useState<Later>(() => load("zc.questions.later", {} as Later));
  const [now, setNow] = useState(Date.now());
  const [focus, setFocus] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const { shown, away } = visibleQuestions(feed.list ?? [], later, now);
  const cur = Math.min(focus, Math.max(0, shown.length - 1));

  const keepLater = (next: Later) => {
    // Only the questions still open are worth remembering.
    const open = new Set((feed.list ?? []).map(keyOf));
    const kept = Object.fromEntries(Object.entries(next).filter(([k]) => open.has(k) || !feed.list));
    setLater(kept);
    save("zc.questions.later", kept);
  };
  const putAway = (q: Question) => {
    const t = Date.now();
    setNow(t);
    keepLater({ ...later, [keyOf(q)]: t + QUESTION_LATER_MS });
  };
  const answer = (q: Question, a: Omit<QuestionAnswer, "id" | "ids" | "route">) => {
    setFailed(null);
    feed.drop(q);
    void api
      .answerQuestion({ id: q.id, ids: q.ids, route: q.route, ...a })
      .then(() => p.onNote(q.task ? "Done, and the task is closed" : "Answered"))
      .catch((e: unknown) => {
        setFailed(`${q.title}: ${e instanceof Error ? e.message : String(e)}`);
        feed.reload();
      });
  };

  // The keys, while nothing is being typed: J and K move, the digits answer, L sets aside, R reads again.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      const q = shown[cur];
      const k = e.key.toLowerCase();
      const last = shown.length - 1;
      if (k === "j" || e.key === "ArrowDown") setFocus((f) => Math.max(0, Math.min(Math.min(f, last) + 1, last)));
      else if (k === "k" || e.key === "ArrowUp") setFocus((f) => Math.max(Math.min(f, last) - 1, 0));
      else if (k === "l" && q) putAway(q);
      else if (k === "r") feed.reload();
      else if (e.key === "1" && q?.task && q.task.refs.length && q.task.refs.every((r) => !r.open)) answer(q, { choice: "done" });
      else if (/^[1-9]$/.test(e.key) && q && q.route !== "business" && q.route !== "link" && q.route !== "task") {
        const c = q.choices[Number(e.key) - 1];
        if (!c || (q.route === "money" && c.value === "accept" && q.needs_amount)) return;
        answer(q, { choice: c.value });
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown, cur, later]);

  const groups: { name: string; items: { q: Question; i: number }[] }[] = [];
  shown.forEach((q, i) => {
    const g = groups.find((x) => x.name === q.group);
    if (g) g.items.push({ q, i });
    else groups.push({ name: q.group, items: [{ q, i }] });
  });
  const total = shown.length + p.asking.length;

  return (
    <section class="sheet home-sheet" aria-label="Questions">
      <div class="titlebar">
        {!p.sidebar && (
          <button class="icon-btn" aria-label="Show the sidebar (⌘B)" title="Show the sidebar  ⌘B" onClick={p.onShowSidebar}>
            <Icon name="sidebar" />
          </button>
        )}
        <h1>Questions</h1>
        <span class="grow" />
        <span class="where">
          {feed.list === null ? "Reading Zora" : total ? `${total} waiting on you` : "Nothing waiting"}
        </span>
        {!p.panel && <PanelToggle open={p.panel} onToggle={p.onTogglePanel} />}
      </div>
      <div class="home">
        <div class="home-inner q-inner">
          <div class="home-prov">
            Decision tasks first, then the backend's cards. J and K move, the digits pick, L sets one aside for three hours.
          </div>
          {feed.error && (
            <div class="note warn">
              <Icon name="alert" size={14} />
              <span>The backend did not answer ({feed.error}).</span>
              <button class="link-btn" onClick={feed.reload}>
                Try again
              </button>
            </div>
          )}
          {failed && (
            <div class="note warn">
              <Icon name="alert" size={14} />
              <span>Not saved. {failed}</span>
            </div>
          )}

          {p.asking.length > 0 && (
            <div class="q-group">
              <h2>
                Claude Code sessions <span class="q-n">{p.asking.length}</span>
              </h2>
              {p.asking.map((s) => (
                <button class="q-session" key={s.id} onClick={() => p.onOpenSession(s.id)}>
                  <span class="dot warn" aria-hidden="true" />
                  <span class="q-session-t">
                    <b>{s.title}</b>
                    <span class="muted">{s.folder} · asking you something on screen</span>
                  </span>
                  <span class="btn sm">Open</span>
                </button>
              ))}
            </div>
          )}

          {groups.map((g) => (
            <div class="q-group" key={g.name}>
              <h2>
                {g.name} <span class="q-n">{g.items.length}</span>
              </h2>
              {g.items.map(({ q, i }) => (
                <QuestionCard
                  key={q.key}
                  q={q}
                  focused={i === cur}
                  assistantUrl={feed.assistantUrl}
                  onFocus={() => setFocus(i)}
                  onAnswer={answer}
                  onLater={putAway}
                  onTalk={p.onTalk}
                />
              ))}
            </div>
          ))}

          {feed.list !== null && total === 0 && (
            <div class="q-empty">
              <Icon name="check" size={18} />
              <span>{away ? "The rest are set aside for later." : "Nothing to answer. Zora and every session are clear."}</span>
            </div>
          )}
          {away > 0 && (
            <div class="muted home-small">
              {away === 1 ? "One set aside" : `${away} set aside`} for later.{" "}
              <button
                class="link-btn"
                onClick={() => {
                  setNow(Date.now());
                  keepLater({});
                }}
              >
                Show {away === 1 ? "it" : "them"} now
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
