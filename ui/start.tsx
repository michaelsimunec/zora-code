// The start popover (Cmd+T or +): what to run and how. Claude Code or a shell, the folder, and for
// Claude Code the model, the permission mode, and whether to start fresh, continue the folder's last
// conversation, or resume one from Claude Code's own list. The last choices are remembered.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { api, type Folder, type Kind, type ResumeEntry } from "./api";
import { relTime } from "./claude";
import { Icon } from "./icons";
import { load, save } from "./prefs";

export interface StartChoice {
  kind: Kind;
  directory: string;
  model: string;
  permission_mode: string;
  how: "new" | "continue" | "resume";
  resume_id?: string;
}

const MODELS = [
  ["default", "Default"],
  ["sonnet", "Sonnet"],
  ["opus", "Opus"],
  ["fable", "Fable"],
] as const;
const MODES = [
  ["default", "Default"],
  ["plan", "Plan"],
  ["acceptEdits", "Accept edits"],
  ["bypassPermissions", "Bypass"],
] as const;

function Seg<T extends string>({ value, options, onChange, large }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; large?: boolean }) {
  return (
    <div class={large ? "seg lg" : "seg"} role="group">
      {options.map(([v, label]) => (
        <button type="button" aria-pressed={v === value} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function StartPopover({ folders, initial, onStart, onClose }: { folders: Folder[]; initial?: Partial<StartChoice>; onStart: (c: StartChoice) => void; onClose: () => void }) {
  const saved = load<Partial<StartChoice>>("zc.start", {});
  const firstDir = folders[0]?.path ?? "";
  const [kind, setKind] = useState<Kind>(initial?.kind ?? saved.kind ?? "claude");
  const [directory, setDirectory] = useState<string>(initial?.directory ?? (folders.some((f) => f.path === saved.directory) ? (saved.directory as string) : firstDir));
  const [model, setModel] = useState<string>(saved.model ?? "default");
  const [mode, setMode] = useState<string>(saved.permission_mode === "bypassPermissions" ? "default" : (saved.permission_mode ?? "default"));
  const [how, setHow] = useState<StartChoice["how"]>(initial?.how ?? "new");
  const [resumeId, setResumeId] = useState<string | undefined>(initial?.resume_id);
  const [list, setList] = useState<ResumeEntry[] | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setList(null);
    if (kind !== "claude" || !directory) return;
    let live = true;
    api
      .resumeList(directory)
      .then((r) => live && setList(r.sessions))
      .catch(() => live && setList([]));
    return () => {
      live = false;
    };
  }, [kind, directory]);

  useEffect(() => {
    const first = box.current?.querySelector<HTMLElement>("button[aria-pressed='true']");
    first?.focus();
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node) && !(e.target as HTMLElement).closest(".sb-new, .closed-list")) onClose();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  const latest = list?.[0];
  const canStart = Boolean(directory) && (kind === "shell" || how !== "resume" || Boolean(resumeId));
  const choice = useMemo<StartChoice>(
    () => ({ kind, directory, model, permission_mode: mode, how, ...(how === "resume" && resumeId ? { resume_id: resumeId } : {}) }),
    [kind, directory, model, mode, how, resumeId],
  );

  const go = () => {
    if (!canStart) return;
    save("zc.start", { kind, directory, model, permission_mode: mode });
    onStart(choice);
  };

  return (
    <div
      class="popover"
      ref={box}
      role="dialog"
      aria-label="New session"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onClose();
        } else if (e.key === "Enter" && !(e.target instanceof HTMLSelectElement)) {
          e.preventDefault();
          go();
        }
      }}
    >
      <div class="pop-head">
        <span class="eyebrow">New session</span>
        <button class="icon-btn sm" aria-label="Close" onClick={onClose}>
          <Icon name="x" size={14} />
        </button>
      </div>
      <Seg
        large
        value={kind}
        onChange={setKind}
        options={[
          ["claude", "Claude Code"],
          ["shell", "Shell"],
        ]}
      />
      <div class="field">
        <label for="zc-folder">Folder</label>
        <select id="zc-folder" class="select" value={directory} onChange={(e) => setDirectory((e.target as HTMLSelectElement).value)}>
          {folders.map((f) => (
            <option value={f.path}>{f.label}</option>
          ))}
        </select>
      </div>
      {kind === "claude" && (
        <>
          <div class="field">
            <span class="label">Model</span>
            <Seg value={model} onChange={setModel} options={MODELS} />
          </div>
          <div class="field">
            <span class="label">Permissions</span>
            <Seg value={mode} onChange={setMode} options={MODES} />
          </div>
          {mode === "bypassPermissions" && (
            <div class="note warn">
              <Icon name="alert" size={14} />
              <span>Bypass skips every permission prompt: Claude Code runs commands and edits files without asking.</span>
            </div>
          )}
          <div class="field">
            <span class="label">Start</span>
            <Seg
              value={how}
              onChange={setHow}
              options={[
                ["new", "New"],
                ["continue", "Continue"],
                ["resume", "Resume"],
              ]}
            />
          </div>
          {how === "continue" && (
            <div class="note">{latest ? <span>Continues “{latest.title ?? latest.first_prompt ?? "the last conversation"}” from {relTime(latest.last_at)}.</span> : <span>{list ? "No conversation in this folder yet; this starts a new one." : "Looking for the last conversation"}</span>}</div>
          )}
          {how === "resume" && (
            <div class="resume-list" role="listbox" aria-label="Conversations in this folder">
              {list === null && <div class="sb-empty">Reading Claude Code's sessions</div>}
              {list?.length === 0 && <div class="sb-empty">No conversations in this folder yet.</div>}
              {list?.map((e) => (
                <button type="button" class="resume-item" aria-pressed={e.id === resumeId} onClick={() => setResumeId(e.id)} onDblClick={() => (setResumeId(e.id), onStart({ ...choice, resume_id: e.id }))}>
                  <span class="t">{e.title ?? e.first_prompt}</span>
                  <span class="s">
                    <span class="p">{e.title ? e.first_prompt : ""}</span>
                    <span>{relTime(e.last_at)}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
      <div class="pop-foot">
        <button class="btn ghost" onClick={onClose}>
          Cancel
        </button>
        <button class="btn primary" disabled={!canStart} onClick={go}>
          Start <span class="kbd">↵</span>
        </button>
      </div>
    </div>
  );
}
