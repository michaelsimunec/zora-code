// Pieces shared across the app: the terminal's search bar, dialogs, the rename box, the toast.
// The layout itself is in sidebar.tsx, sheet.tsx, and panel.tsx; the state is in app.tsx.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon } from "./icons";
import type { SearchState, TermView } from "./term";

export function SearchBar({ view, onClose }: { view: TermView; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<SearchState>({ index: -1, count: 0 });
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    return () => view.clearSearch();
  }, [view]);
  const find = (dir: "next" | "prev", query = q) => view.search(query, dir, setRes);
  return (
    <div class="search" role="search">
      <Icon name="search" size={14} />
      <input
        ref={ref}
        value={q}
        placeholder="Find in the terminal"
        aria-label="Find in the terminal"
        onInput={(e) => {
          const v = (e.target as HTMLInputElement).value;
          setQ(v);
          find("next", v);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") find(e.shiftKey ? "prev" : "next");
          if (e.key === "Escape") onClose();
        }}
      />
      <span class="count">{q ? (res.count ? `${res.index + 1} of ${res.count}` : "No matches") : ""}</span>
      <button class="icon-btn sm" aria-label="Previous match" onClick={() => find("prev")}>
        <Icon name="chevronUp" size={14} />
      </button>
      <button class="icon-btn sm" aria-label="Next match" onClick={() => find("next")}>
        <Icon name="chevronDown" size={14} />
      </button>
      <button class="icon-btn sm" aria-label="Close search" onClick={onClose}>
        <Icon name="x" size={14} />
      </button>
    </div>
  );
}

export interface DialogSpec {
  title: string;
  body: string;
  /** Named things the action touches, listed under the text (the command it runs). */
  list?: string[] | undefined;
  confirm?: string | undefined;
  cancel: string;
  danger?: boolean;
  onConfirm?: () => void | Promise<void>;
}

export function Dialog({ spec, onClose }: { spec: DialogSpec; onClose: () => void }) {
  const ok = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    (ok.current ?? cancel.current)?.focus();
  }, []);
  const confirm = () => {
    onClose();
    void spec.onConfirm?.();
  };
  return (
    <div
      class="scrim"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="zc-dialog-title">
        <h2 id="zc-dialog-title">{spec.title}</h2>
        <p>{spec.body}</p>
        {spec.list?.length ? (
          <ul class="dialog-list">
            {spec.list.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        ) : null}
        <div class="pop-foot">
          <button class="btn ghost" ref={cancel} onClick={onClose}>
            {spec.cancel}
          </button>
          {spec.confirm && (
            <button class={spec.danger ? "btn danger" : "btn primary"} ref={ok} onClick={confirm}>
              {spec.confirm}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function Toast({ text }: { text: string }) {
  return (
    <div class="toast" role="status">
      {text}
    </div>
  );
}

/**
 * The inline rename box, in the sidebar and in the title bar. It holds its own text: the sidebar
 * and the title bar redraw every few seconds (the poll, and Claude's activity while it works), and
 * an input bound to the tab's title was put back to that title on each redraw, so typing into a
 * running session lost the words. It finishes once: Enter or leaving saves, Escape cancels, and a
 * name left as it was saves nothing (a save would stop the automatic title for no reason).
 */
export function RenameInput({ value, onDone }: { value: string; onDone: (v: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const born = useRef(0);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    const t = v?.replace(/\s+/g, " ").trim() ?? "";
    onDone(t && t !== value ? t : null);
  };
  // Focused before the next paint (an effect would wait for it, and the first key typed would go
  // to the terminal).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    born.current = Date.now();
    el.value = value;
    el.focus();
    el.select();
  }, []);
  return (
    <input
      ref={ref}
      class="rename"
      placeholder="Name this session"
      aria-label="Session name"
      maxLength={80}
      onClick={(e) => e.stopPropagation()}
      onDblClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          finish((e.target as HTMLInputElement).value);
        }
        if (e.key === "Escape") {
          e.preventDefault();
          finish(null);
        }
      }}
      onBlur={(e) => {
        const el = e.target as HTMLInputElement;
        // A terminal that takes the focus back as its tab comes forward (the double-click's first
        // click) does not end the rename; the box takes it again, words kept.
        if (Date.now() - born.current < 500 && document.hasFocus()) {
          requestAnimationFrame(() => !done.current && el.isConnected && el.focus());
          return;
        }
        finish(el.value);
      }}
    />
  );
}
