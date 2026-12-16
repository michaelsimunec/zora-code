// Ship: the checks, the commit, the push, and the deploy the change needs, for the folder the
// active tab works in. A folder uses its own scripts, its own remote, and a deploy it defines in
// .zora-code.json. The dialog lists the steps before anything runs, and holds the switch for doing
// all of it whenever a session ends.
import { useEffect, useRef, useState } from "preact/hooks";
import { api, type ShipView } from "./api";
import { Icon } from "./icons";

export function ShipDialog({ dir, autoShip, onClose, onShipped, onNote, onAuto }: { dir: string; autoShip: boolean; onClose: () => void; onShipped: (id: number) => void; onNote: (t: string) => void; onAuto: (on: boolean) => void }) {
  const [view, setView] = useState<ShipView | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [allowLarge, setAllowLarge] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    api
      .shipPlan(dir)
      .then((r) => {
        setView(r);
        setMessage(r.message.trim());
        setTimeout(() => box.current?.focus(), 0);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, [dir]);

  const go = async () => {
    if (busy || !view) return;
    setBusy(true);
    try {
      const r = await api.ship({ directory: dir, confirmed: true, message, cols: 120, rows: 34, allow_large: allowLarge });
      onClose();
      onShipped(r.session.id);
      onNote(r.steps.deploy ? `Shipping ${view.steps.where}, deploy included` : `Shipping ${view.steps.where}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  const s = view?.steps;
  const held = Boolean(view?.guard?.held);
  const size = (n: number) => (n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const files = view?.git?.changed ?? [];
  const steps: { text: string; title?: string }[] = [];
  if (s) {
    steps.push(s.checks ? { text: "Checks", title: s.checks } : { text: "No checks in this folder", title: "Add test, typecheck, or lint scripts, or a .zora-code.json" });
    if (s.commit) steps.push({ text: `Commit ${files.length} changed ${files.length === 1 ? "file" : "files"}`, title: files.map((f) => f.path).join("\n") });
    else steps.push({ text: "Nothing to commit" });
    steps.push(s.push ? { text: `Push to ${s.push.name}`, title: s.push.command } : { text: "No remote, so nothing is pushed" });
    if (s.deploy) steps.push({ text: `Deploy: ${s.deploy.name}`, title: s.deploy.command });
  }

  return (
    <div class="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div class="dialog wide" role="dialog" aria-modal="true" aria-labelledby="zc-ship-title">
        <h2 id="zc-ship-title">Ship {view ? view.steps.where : ""}</h2>
        {!view && !error && <p>Reading what changed</p>}
        {view && s && (
          <>
            <p>
              In order, stopping at the first failure. {view.git?.branch ? `On ${view.git.branch}` : "No branch"}
              {view.ahead > 0 ? `, ${view.ahead} ${view.ahead === 1 ? "commit" : "commits"} to push` : ""}
.
            </p>
            <ul class="dialog-list">
              {steps.map((x) => (
                <li key={x.text} title={x.title ?? ""}>
                  {x.text}
                </li>
              ))}
            </ul>
            {held && view && (
              <div class="note warn">
                <Icon name="alert" size={14} />
                <span>
                  Ship is holding, in case these new files were not meant to go in: {view.guard.reasons.join("; ")}. Largest:{" "}
                  {view.guard.largest
                    .slice(0, 5)
                    .map((f) => `${f.path} (${size(f.bytes)})`)
                    .join(", ")}
                  . Add them to .gitignore or move them out of the folder, or commit them anyway below.
                </span>
              </div>
            )}
            {held && (
              <label class="check">
                <input id="zc-ship-allow-large" type="checkbox" checked={allowLarge} onChange={(e) => setAllowLarge((e.target as HTMLInputElement).checked)} />
                Commit these files anyway
              </label>
            )}
            <label class="sr" for="zc-ship-message">
              The commit message
            </label>
            <textarea id="zc-ship-message" ref={box} class="handoff-text" rows={6} value={message} disabled={busy || !s.commit} onInput={(e) => setMessage((e.target as HTMLTextAreaElement).value)} />
            <label class="check">
              <input id="zc-ship-auto" type="checkbox" checked={autoShip} onChange={(e) => onAuto((e.target as HTMLInputElement).checked)} />
              Ship by itself whenever a Claude Code session ends
            </label>
            {autoShip && (
              <div class="note">
                <Icon name="alert" size={14} />
                <span>Every session that ends with changes runs these steps for its own folder: the checks, the commit, the push, and any deploy that folder defines. Turn it off before trying something you do not want pushed.</span>
              </div>
            )}
          </>
        )}
        {error && <div class="note warn">{error}</div>}
        <div class="pop-foot">
          <button class="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button class="btn primary" disabled={!view || busy || (held && !allowLarge)} onClick={() => void go()}>
            {busy ? "Starting" : s?.deploy ? "Ship it" : "Run it"}
          </button>
        </div>
      </div>
    </div>
  );
}
