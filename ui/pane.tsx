// A Claude pane on the sheet (L11): a title bar of its own and an empty host the native shell draws
// claude.ai or Claude Design over. The terminal sheet stays laid out underneath, so Claude Code's
// screen is never resized by a switch. While something covers the sheet (a popover, a dialog, the
// floating sidebar) the pane is hidden, because a native view always draws above the page.
import { useEffect, useRef } from "preact/hooks";
import { Icon } from "./icons";
import { PanelToggle } from "./sheet";
import { PANE_KIND, paneTitle, shortUrl, nativeShell, type PaneKind, type PaneState } from "./shell";

export function PaneSheet(p: {
  id: string;
  kind: PaneKind;
  state: PaneState | null;
  covered: boolean;
  sidebar: boolean;
  onShowSidebar: () => void;
  panel: boolean;
  onTogglePanel: () => void;
  onClose: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = host.current;
    if (!el || !nativeShell) return;
    if (p.covered) {
      nativeShell.hide();
      return;
    }
    let last = "";
    const place = () => {
      const r = el.getBoundingClientRect();
      const rect = { x: r.left, y: r.top, width: r.width, height: r.height };
      const key = JSON.stringify(rect);
      if (key === last) return;
      last = key;
      nativeShell?.show(p.id, rect);
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    ro.observe(document.body);
    // The sidebar and panel slide; a light check catches a move that does not change the size.
    const t = setInterval(place, 250);
    window.addEventListener("resize", place);
    return () => {
      ro.disconnect();
      clearInterval(t);
      window.removeEventListener("resize", place);
      nativeShell?.hide();
    };
  }, [p.id, p.covered]);

  const info = PANE_KIND[p.kind];
  const title = paneTitle(p.id);
  const st = p.state;
  const nav = (a: "back" | "forward" | "reload" | "home" | "outside") => nativeShell?.nav(p.id, a);
  return (
    <section class="sheet pane-sheet" aria-label={title}>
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
        <h1>{title}</h1>
        <span class="state-pill" role="status">
          {st?.loading ? <span class="spin" /> : <span class="dot" />}
          {st?.loading ? "Loading" : st?.title || info.sub}
        </span>
        <span class="grow" />
        {st?.url && (
          <span class="where" title={st.url}>
            {shortUrl(st.url)}
          </span>
        )}
        <button
          class="icon-btn"
          aria-label="Back"
          title="Back"
          disabled={!st?.canBack}
          onClick={() => nav("back")}
        >
          <Icon name="arrowLeft" />
        </button>
        <button
          class="icon-btn"
          aria-label="Forward"
          title="Forward"
          disabled={!st?.canForward}
          onClick={() => nav("forward")}
        >
          <Icon name="arrowRight" />
        </button>
        <button class="icon-btn" aria-label="Reload" title="Reload" onClick={() => nav("reload")}>
          <Icon name="reattach" />
        </button>
        <button
          class="icon-btn"
          aria-label={p.kind === "chat" ? "New chat" : "Design home"}
          title={p.kind === "chat" ? "New chat" : "Design home"}
          onClick={() => nav("home")}
        >
          <Icon name="plus" />
        </button>
        <button
          class="icon-btn"
          aria-label="Open in the browser"
          title="Open this page in the default browser"
          onClick={() => nav("outside")}
        >
          <Icon name="external" />
        </button>
        {!p.panel && <PanelToggle open={p.panel} onToggle={p.onTogglePanel} />}
      </div>
      <div class="pane-host" ref={host}>
        {p.covered && (
          <div class="pane-covered">
            {title} is behind what is open. Close it to see the page again.
          </div>
        )}
      </div>
    </section>
  );
}
