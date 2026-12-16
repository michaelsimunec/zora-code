/// <reference lib="dom" />
// The bridge the page sees as window.nativeShell (ui/shell.ts). It only places, steers and hides the
// Claude panes and hears their state; it gives the page nothing of Node or of the panes' contents.
import { contextBridge, ipcRenderer } from "electron";

type Rect = { x: number; y: number; width: number; height: number };

contextBridge.exposeInMainWorld("nativeShell", {
  show: (id: string, rect: Rect) => ipcRenderer.send("pane:show", id, rect),
  hide: () => ipcRenderer.send("pane:hide"),
  nav: (id: string, action: string) => ipcRenderer.send("pane:nav", id, action),
  close: (id: string) => ipcRenderer.send("pane:close", id),
  compose: (id: string, text: string) => ipcRenderer.send("pane:compose", id, text),
  onState: (cb: (s: unknown) => void) => {
    const h = (_e: unknown, s: unknown) => cb(s);
    ipcRenderer.on("pane:state", h);
    return () => ipcRenderer.removeListener("pane:state", h);
  },
});

// A shortcut pressed in a pane arrives here and reaches the page as its own key.
ipcRenderer.on("shell:key", (_e, k: { key: string; code: string; shift: boolean; alt?: boolean }) => {
  window.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: k.key,
      code: k.code,
      metaKey: true,
      shiftKey: k.shift,
      altKey: k.alt === true,
      bubbles: true,
      cancelable: true,
    }),
  );
});
