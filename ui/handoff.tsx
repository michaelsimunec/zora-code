// The handoff button's editor: the drafted paragraph, editable, then one dated line under
// "## Session log" in the folder's HANDOFF.md and, when ticked, the same text as a note in the
// backend ("Session handoff" and the date).
import { useEffect, useRef, useState } from "preact/hooks";
import { api } from "./api";

export function HandoffDialog({ sessionId, onClose, onNote }: { sessionId: number; onClose: () => void; onNote: (t: string) => void }) {
  const [text, setText] = useState<string | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [toBackend, setToBackend] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    api
      .handoffDraft(sessionId)
      .then((r) => {
        setText(r.draft);
        setFile(r.file);
        setTimeout(() => box.current?.focus(), 0);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, [sessionId]);

  const submit = async () => {
    if (!text?.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.handoff(text, toBackend, sessionId);
      onClose();
      onNote(r.note.ok ? "Added to the Session log and saved in the backend" : r.note.skipped ? "Added to the Session log" : `Added to the Session log; not saved in the backend: ${r.note.error}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <div class="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div class="dialog wide" role="dialog" aria-modal="true" aria-labelledby="zc-handoff-title">
        <h2 id="zc-handoff-title">Write the handoff</h2>
        <p>
          One paragraph for the next session. It goes in as a dated line under "Session log" at the end of <code>{file ?? "HANDOFF.md"}</code> in this session's folder.
        </p>
        <label class="sr" for="zc-handoff-text">
          The handoff paragraph
        </label>
        <textarea
          id="zc-handoff-text"
          ref={box}
          class="handoff-text"
          rows={7}
          value={text ?? ""}
          placeholder={text === null && !error ? "Drafting from the timeline and the diff" : ""}
          disabled={text === null || busy}
          onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void submit();
            }
          }}
        />
        <label class="check">
          <input id="zc-handoff-backend" type="checkbox" checked={toBackend} onChange={(e) => setToBackend((e.target as HTMLInputElement).checked)} />
          Also save it in the backend as a session handoff note
        </label>
        {error && <div class="note warn">{error}</div>}
        <div class="pop-foot">
          <button class="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button class="btn primary" disabled={!text?.trim() || busy || !file} onClick={() => void submit()} title="⌘Enter">
            {busy ? "Adding" : "Add to the Session log"}
          </button>
        </div>
      </div>
    </div>
  );
}
