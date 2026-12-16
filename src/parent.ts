// When the desktop window starts the service, the service must not outlive it, even if the window
// is killed without a chance to stop it. The window then sets ZORA_CODE_PARENT=stdin and keeps a
// pipe open on the service's stdin; the operating system closes that pipe when the window's process
// ends, however it ends, and the service shuts down. A plain `pnpm start` never sets it.
import type { Readable } from "node:stream";

/** Calls `gone` once when `input` closes; reading keeps the stream flowing so its end is seen. */
export function whenParentGoes(input: Readable, gone: () => void): void {
  let called = false;
  const once = () => {
    if (called) return;
    called = true;
    gone();
  };
  input.on("end", once);
  input.on("close", once);
  input.on("error", once);
  input.resume();
}
