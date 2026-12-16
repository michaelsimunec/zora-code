// The composer, docked in the sheet under the terminal. Enter sends what is typed to the
// session as one message (a bracketed paste, then Enter) and Shift+Enter adds a line; "/" opens a
// palette of Claude Code's commands and the skills this folder can run; "@" opens a picker over the
// folder's files; a pasted screenshot is saved to Application Support and its path inserted; a file
// dropped from Finder goes in by its own path (found by Spotlight) or, failing that, as a copy.
// Up and Down walk this tab's history when the box is empty. Typing straight into the terminal
// keeps working; the composer is a convenience, never the only way in.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { api } from "./api";
import type { Tab } from "./app";
import { atToken, quotePath, rankCommands, rankFiles, slashQuery, type Command } from "./fuzzy";
import { Icon } from "./icons";
import { load, save } from "./prefs";

type Picker = { kind: "slash"; items: Command[] } | { kind: "at"; items: string[]; start: number } | null;

const paletteCache = new Map<string, Promise<Command[]>>();
const filesCache = new Map<string, { at: number; p: Promise<string[]> }>();

function paletteFor(dir: string): Promise<Command[]> {
  let p = paletteCache.get(dir);
  if (!p) {
    p = api
      .palette(dir)
      .then((r) => r.items)
      .catch(() => []);
    paletteCache.set(dir, p);
  }
  return p;
}

function filesFor(dir: string): Promise<string[]> {
  const hit = filesCache.get(dir);
  if (hit && Date.now() - hit.at < 20_000) return hit.p;
  const p = api
    .files(dir)
    .then((r) => r.files)
    .catch(() => []);
  filesCache.set(dir, { at: Date.now(), p });
  return p;
}

export interface ComposerProps {
  tab: Tab;
  draft: string;
  focusKey: number;
  oneMessage: boolean;
  onOneMessage: (v: boolean) => void;
  onDraft: (text: string) => void;
  onSend: (text: string) => void;
  onNote: (text: string) => void;
  /** Registers the handler for files dropped anywhere over the session, not only on this box. */
  onDropHere: (handler: (files: File[]) => void) => void;
}

export function Composer(p: ComposerProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [picker, setPicker] = useState<Picker>(null);
  const [sel, setSel] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [drop, setDrop] = useState(false);
  const histKey = `zc.hist.${p.tab.id}`;
  const history = useRef<string[]>(load(histKey, []));
  const histAt = useRef(-1);

  useEffect(() => {
    history.current = load(histKey, []);
    histAt.current = -1;
    setPicker(null);
  }, [p.tab.id]);

  const grow = () => {
    const t = ref.current;
    if (!t) return;
    t.style.height = "auto";
    t.style.height = `${Math.min(t.scrollHeight, window.innerHeight * 0.3)}px`;
  };
  useEffect(grow, [p.draft, p.tab.id]);
  useEffect(() => {
    if (p.focusKey) ref.current?.focus();
  }, [p.focusKey]);

  // What the caret sits on decides which picker shows.
  const refreshPicker = async (text: string, caret: number) => {
    const slash = p.tab.kind === "claude" ? slashQuery(text, caret) : null;
    if (slash !== null && dismissed !== text) {
      const items = rankCommands(await paletteFor(p.tab.directory), slash);
      setPicker(items.length ? { kind: "slash", items } : null);
      setSel(0);
      return;
    }
    const at = atToken(text, caret);
    if (at && dismissed !== text) {
      const items = rankFiles(await filesFor(p.tab.directory), at.query);
      setPicker(items.length ? { kind: "at", items, start: at.start } : null);
      setSel(0);
      return;
    }
    setPicker(null);
  };

  const setText = (text: string, caret?: number) => {
    p.onDraft(text);
    requestAnimationFrame(() => {
      const t = ref.current;
      if (!t) return;
      const c = caret ?? text.length;
      t.focus();
      t.setSelectionRange(c, c);
      void refreshPicker(text, c);
    });
  };

  const insertAtCaret = (insert: string) => {
    const t = ref.current;
    const text = p.draft;
    const a = t?.selectionStart ?? text.length;
    const b = t?.selectionEnd ?? text.length;
    const before = text.slice(0, a);
    const pad = before && !/\s$/.test(before) ? " " : "";
    const next = `${before}${pad}${insert} ${text.slice(b)}`;
    setText(next, (before + pad + insert).length + 1);
  };

  const choose = (i: number) => {
    if (!picker) return;
    if (picker.kind === "slash") {
      const c = picker.items[i];
      if (c) setText(`${c.name} `);
    } else {
      const f = picker.items[i];
      if (!f) return;
      const caret = ref.current?.selectionStart ?? p.draft.length;
      const text = `${p.draft.slice(0, picker.start)}@${quotePath(f)} ${p.draft.slice(caret)}`;
      setText(text, picker.start + f.length + 2 + (quotePath(f) !== f ? 2 : 0));
    }
    setPicker(null);
  };

  const send = () => {
    const text = p.draft.replace(/\s+$/, "");
    if (!text || busy) return;
    const h = history.current.filter((x) => x !== text);
    h.push(text);
    history.current = h.slice(-100);
    save(histKey, history.current);
    histAt.current = -1;
    setPicker(null);
    p.onSend(text);
  };

  const attach = async (files: File[], how: "paste" | "drop") => {
    for (const f of files) {
      try {
        if (how === "paste") {
          setBusy("Saving the image");
          insertAtCaret(quotePath((await api.upload("pastes", f)).path));
        } else {
          setBusy(`Finding ${f.name}`);
          const found = (await api.locate(f)).path;
          if (found) insertAtCaret(quotePath(found));
          else {
            setBusy(`Saving a copy of ${f.name}`);
            insertAtCaret(quotePath((await api.upload(f.type.startsWith("image/") ? "pastes" : "drops", f, f.name)).path));
          }
        }
      } catch (err) {
        p.onNote(err instanceof Error ? err.message : "Could not attach the file");
      }
    }
    setBusy(null);
  };

  // Files dropped anywhere over the session, not only on this box.
  useEffect(() => {
    p.onDropHere((files) => void attach(files, "drop"));
  }, [p.onDropHere, p.draft]);

  const ended = p.tab.link === "ended";
  const count = useMemo(() => p.draft.length, [p.draft]);

  return (
    <div
      class="dock"
      data-drop={drop ? "" : undefined}
      onDragOver={(e) => {
        if (e.dataTransfer?.types.includes("Files")) {
          e.preventDefault();
          setDrop(true);
        }
      }}
      onDragLeave={() => setDrop(false)}
      onDrop={(e) => {
        setDrop(false);
        const files = [...(e.dataTransfer?.files ?? [])];
        if (!files.length) return;
        e.preventDefault();
        void attach(files, "drop");
      }}
    >
      {picker && (
        <div class="picker" role="listbox" aria-label={picker.kind === "slash" ? "Commands and skills" : "Files in this folder"}>
          <div class="picker-h">
            <span class="eyebrow">{picker.kind === "slash" ? "Commands and skills" : "Files"}</span>
            <span class="meta">↑↓ to move · Tab or ↵ to insert · Esc to close</span>
          </div>
          <div class="picker-list">
            {picker.kind === "slash"
              ? picker.items.map((c, i) => (
                  <button type="button" role="option" aria-selected={i === sel} class="pick-row" key={c.name} onMouseDown={(e) => (e.preventDefault(), choose(i))} onMouseEnter={() => setSel(i)}>
                    <span class="pick-name">
                      {c.name}
                      {c.args && <span class="muted"> {c.args}</span>}
                    </span>
                    <span class="pick-sum">{c.summary}</span>
                    <span class={c.source === "Claude Code" ? "tag" : "tag own"}>{c.source === "Claude Code" ? c.kind : c.source}</span>
                  </button>
                ))
              : picker.items.map((f, i) => (
                  <button type="button" role="option" aria-selected={i === sel} class="pick-row" key={f} onMouseDown={(e) => (e.preventDefault(), choose(i))} onMouseEnter={() => setSel(i)}>
                    <Icon name="file" size={13} />
                    <span class="pick-name">{f.slice(f.lastIndexOf("/") + 1)}</span>
                    <span class="pick-sum">{f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : ""}</span>
                  </button>
                ))}
          </div>
        </div>
      )}
      <label class="sr" for={`composer-${p.tab.id}`}>
        Message
      </label>
      <textarea
        id={`composer-${p.tab.id}`}
        ref={ref}
        rows={1}
        value={p.draft}
        disabled={ended}
        placeholder={ended ? "This session has ended" : p.tab.kind === "claude" ? "Message Claude Code · / for commands · @ for files" : "Type a command · @ for files"}
        onInput={(e) => {
          const t = e.target as HTMLTextAreaElement;
          histAt.current = -1;
          p.onDraft(t.value);
          void refreshPicker(t.value, t.selectionStart);
        }}
        onClick={(e) => void refreshPicker(p.draft, (e.target as HTMLTextAreaElement).selectionStart)}
        onPaste={(e) => {
          const images = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
          if (!images.length) return;
          e.preventDefault();
          void attach(images, "paste");
        }}
        onKeyDown={(e) => {
          if (e.isComposing) return;
          if (picker) {
            const n = picker.items.length;
            if (e.key === "ArrowDown") return (e.preventDefault(), setSel((s) => (s + 1) % n));
            if (e.key === "ArrowUp") return (e.preventDefault(), setSel((s) => (s - 1 + n) % n));
            if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) return (e.preventDefault(), choose(sel));
            if (e.key === "Escape") return (e.preventDefault(), setDismissed(p.draft), setPicker(null));
          }
          const t = e.target as HTMLTextAreaElement;
          // History: only while the box is empty, or while stepping through it.
          if ((e.key === "ArrowUp" || e.key === "ArrowDown") && (p.draft === "" || histAt.current >= 0) && !e.shiftKey && t.selectionStart === t.selectionEnd) {
            const h = history.current;
            if (!h.length) return;
            e.preventDefault();
            let i = histAt.current < 0 ? h.length : histAt.current;
            i = e.key === "ArrowUp" ? Math.max(0, i - 1) : i + 1;
            if (i >= h.length) {
              histAt.current = -1;
              p.onDraft("");
            } else {
              histAt.current = i;
              p.onDraft(h[i] as string);
            }
            return;
          }
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            send();
          }
        }}
      />
      <div class="dock-side">
        <div class="dock-meta">
          {busy ? (
            <span class="meta">{busy}</span>
          ) : (
            <>
              {count > 0 && <span class="meta">{count.toLocaleString()}</span>}
              <button type="button" class="mini-toggle" aria-pressed={p.oneMessage} onClick={() => p.onOneMessage(!p.oneMessage)} title={p.oneMessage ? "Sent as one message (a paste, then Enter). Click to send each line on its own." : "Each line is sent on its own. Click to send as one message."}>
                {p.oneMessage ? "One message" : "Line by line"}
              </button>
            </>
          )}
        </div>
        <button class="send" disabled={ended || !p.draft.trim() || Boolean(busy)} onClick={send} title="Send  ↵">
          Send <Icon name="send" size={13} />
        </button>
      </div>
    </div>
  );
}
