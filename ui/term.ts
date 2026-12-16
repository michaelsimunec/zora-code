// One terminal per session: an xterm.js Terminal (WebGL renderer, 10,000 lines, search, links,
// Unicode 11 widths) joined to the session's socket. The socket replays the scrollback on every
// attach, so a reconnect resets the screen first. Claude Code's own signals (the OSC 0 title for
// working or waiting, OSC 52 clipboard writes, the DEC 2031 colour scheme reports it asks for)
// are read here and passed up.
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal } from "@xterm/xterm";
import type { Kind, SessionView } from "./api";
import { activityOf, taskOf, type Activity } from "./claude";
import { monoFont, terminalTheme, type ThemeName } from "./theme";

export type Link = "connecting" | "live" | "reconnecting" | "taken" | "ended";

export interface TermEvents {
  link(link: Link, detail?: string): void;
  activity(activity: Activity | null, task: string | null): void;
  title(title: string): void;
  size(cols: number, rows: number): void;
  session(view: SessionView): void;
  bell(): void;
  /** The median keystroke echo in ms (the input latency figure), when it changes. */
  echo?(ms: number): void;
}

export interface SearchState {
  index: number;
  count: number;
}

const openLink = (e: MouseEvent, uri: string) => {
  // Cmd+click, as in Terminal.app and VS Code, so a plain click never leaves the page by accident.
  if (e.metaKey && /^https?:\/\//.test(uri)) window.open(uri, "_blank", "noopener,noreferrer");
};

function b64decode(s: string): string {
  const bin = atob(s);
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export class TermView {
  readonly host: HTMLDivElement;
  readonly term: Terminal;
  private readonly fitter = new FitAddon();
  private readonly searcher = new SearchAddon({ highlightLimit: 2000 });
  private webgl: WebglAddon | null = null;
  private ws: WebSocket | null = null;
  private closedByUs = false;
  private retry = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private schemeReports = false;
  private resizeObserver: ResizeObserver | null = null;
  private currentTheme: ThemeName;
  private fitQueued = false;
  private readonly wantWebgl: boolean;
  link: Link = "connecting";
  activity: Activity | null = null;
  private lastOut = 0;

  constructor(
    readonly id: number,
    readonly kind: Kind,
    private readonly events: TermEvents,
    opts: { fontSize: number; theme: ThemeName; renderer?: "webgl" | "dom" },
  ) {
    this.wantWebgl = opts.renderer !== "dom";
    this.host = document.createElement("div");
    this.host.className = "term-host";
    this.term = new Terminal({
      allowProposedApi: true,
      fontFamily: monoFont(),
      fontSize: opts.fontSize,
      lineHeight: 1.2,
      scrollback: 10_000,
      cursorBlink: true,
      cursorInactiveStyle: "outline",
      macOptionIsMeta: true,
      macOptionClickForcesSelection: true,
      rightClickSelectsWord: true,
      drawBoldTextInBrightColors: false,
      theme: terminalTheme(opts.theme),
      linkHandler: { activate: openLink, allowNonHttpProtocols: false },
    });
    this.currentTheme = opts.theme;
  }

  mount(parent: HTMLElement): void {
    parent.appendChild(this.host);
    const t = this.term;
    t.loadAddon(this.fitter);
    t.loadAddon(this.searcher);
    t.loadAddon(new WebLinksAddon(openLink));
    t.loadAddon(new Unicode11Addon());
    t.unicode.activeVersion = "11";
    t.open(this.host);
    if (this.wantWebgl) this.enableWebgl();
    t.onData((d) => {
      // The echo timer: one printable key at a time, from the key to its echo parsed on screen.
      if (d.length === 1 && d >= " " && d !== "\x7f" && (!this.echoKey || performance.now() - this.echoKey.at > 1000)) this.echoKey = { ch: d, at: performance.now() };
      this.send({ t: "in", d });
    });
    t.onBinary((d) => this.send({ t: "in", d }));
    t.onResize(({ cols, rows }) => {
      this.send({ t: "resize", cols, rows });
      this.events.size(cols, rows);
    });
    t.onTitleChange((title) => {
      const a = activityOf(title);
      if (a) {
        this.activity = a;
        this.events.activity(a, taskOf(title));
      }
    });
    t.onBell(() => this.events.bell());
    // OSC 52: a program copying to the clipboard ("c;<base64>"); reading it back is refused.
    t.parser.registerOscHandler(52, (data) => {
      const [, payload] = data.split(";", 2);
      if (payload && payload !== "?") void navigator.clipboard.writeText(b64decode(payload)).catch(() => undefined);
      return true;
    });
    // DEC 2031: Claude Code asks to hear about light and dark changes; CSI ? 996 n asks for it now.
    t.parser.registerCsiHandler({ prefix: "?", final: "h" }, (params) => {
      if (params.includes(2031)) {
        this.schemeReports = true;
        this.reportScheme();
      }
      return false;
    });
    t.parser.registerCsiHandler({ prefix: "?", final: "l" }, (params) => {
      if (params.includes(2031)) this.schemeReports = false;
      return false;
    });
    t.parser.registerCsiHandler({ prefix: "?", final: "n" }, (params) => {
      if (params[0] !== 996) return false;
      this.reportScheme(true);
      return true;
    });
    t.attachCustomKeyEventHandler((e) => this.keys(e));
    this.resizeObserver = new ResizeObserver(() => this.queueFit());
    this.resizeObserver.observe(this.host);
  }

  private enableWebgl(): void {
    try {
      const w = new WebglAddon();
      w.onContextLoss(() => {
        w.dispose();
        this.webgl = null;
      });
      this.term.loadAddon(w);
      this.webgl = w;
    } catch {
      this.webgl = null; // the DOM renderer carries on
    }
  }

  get renderer(): "webgl" | "dom" {
    return this.webgl ? "webgl" : "dom";
  }

  private reportScheme(force = false): void {
    if (!this.schemeReports && !force) return;
    this.send({ t: "in", d: this.currentTheme === "dark" ? "\x1b[?997;1n" : "\x1b[?997;2n" });
  }

  /** Terminal-level keys macOS users expect that xterm does not map on its own. */
  private keys(e: KeyboardEvent): boolean {
    if (e.type !== "keydown") return true;
    // Shift+Enter is a new line in Claude Code's prompt (ESC CR, as /terminal-setup binds it).
    if (e.key === "Enter" && e.shiftKey && !e.metaKey && !e.ctrlKey && this.kind === "claude") {
      this.send({ t: "in", d: "\x1b\r" });
      e.preventDefault();
      return false;
    }
    if (e.metaKey && !e.ctrlKey && !e.altKey) {
      const map: Record<string, string> = { ArrowLeft: "\x01", ArrowRight: "\x05", Backspace: "\x15" };
      const d = map[e.key];
      if (d) {
        this.send({ t: "in", d });
        e.preventDefault();
        return false;
      }
      // Every other Cmd combination belongs to the app or the browser, never the program.
      return false;
    }
    return true;
  }

  connect(): void {
    this.closedByUs = false;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.setLink(this.retry ? "reconnecting" : "connecting");
    const ws = new WebSocket(`ws://${location.host}/ws?session=${this.id}`);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
    };
    ws.onmessage = (ev) => {
      let m: { t?: string; d?: string; replay?: boolean; reason?: string; title?: string; session?: SessionView };
      try {
        m = JSON.parse(String(ev.data)) as typeof m;
      } catch {
        return;
      }
      if (m.t === "out" && typeof m.d === "string") {
        this.lastOut = Date.now();
        if (m.replay) this.term.reset();
        const key = !m.replay && this.echoKey && m.d.includes(this.echoKey.ch) ? this.echoKey : null;
        if (key) this.echoKey = null;
        this.term.write(m.d, key ? () => this.echoed(performance.now() - key.at) : undefined);
      } else if (m.t === "state") {
        this.setLink("live");
        if (m.session) this.events.session(m.session);
        this.fit();
        this.send({ t: "resize", cols: this.term.cols, rows: this.term.rows });
        if (this.kind === "claude") setTimeout(() => this.send({ t: "repaint" }), 120);
      } else if (m.t === "title" && m.title) this.events.title(m.title);
      else if (m.t === "exit") this.setLink("ended", m.reason ?? "ended");
      else if (m.t === "taken") this.setLink("taken");
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.closedByUs || this.link === "ended" || this.link === "taken") return;
      if (ev.code === 4004) return this.setLink("ended", "the session is gone");
      // The service restarting, or the machine waking: try again with a short backoff.
      this.retry += 1;
      this.setLink("reconnecting");
      this.retryTimer = setTimeout(() => this.connect(), Math.min(5000, 400 * 2 ** Math.min(this.retry, 4)));
    };
  }

  private echoKey: { ch: string; at: number } | null = null;
  private echoes: number[] = [];

  private echoed(ms: number): void {
    this.echoes.push(ms);
    if (this.echoes.length > 40) this.echoes.shift();
    const sorted = [...this.echoes].sort((a, b) => a - b);
    const mid = sorted[Math.floor(sorted.length / 2)] ?? ms;
    this.events.echo?.(Math.round(mid * 10) / 10);
  }

  /** The echo samples so far (for the measurement in docs/verified.md). */
  echoSamples(): number[] {
    return [...this.echoes];
  }

  private setLink(link: Link, detail?: string): void {
    this.link = link;
    this.events.link(link, detail);
  }

  send(o: Record<string, unknown>): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(o));
  }

  /** Types text into the session as if pasted (bracketed when the program asked for it). */
  paste(text: string): void {
    this.term.paste(text);
  }

  /**
   * Resolves once the program has drawn nothing for `quietMs` (or after `maxMs`): after a paste,
   * Claude Code redraws its prompt (and reads an image it recognises) before an Enter will submit.
   */
  settle(quietMs = 200, maxMs = 4000): Promise<void> {
    const t0 = Date.now();
    return new Promise((resolve) => {
      const tick = () => {
        const now = Date.now();
        if (now - this.lastOut >= quietMs || now - t0 >= maxMs) resolve();
        else setTimeout(tick, 40);
      };
      setTimeout(tick, quietMs);
    });
  }

  interrupt(): void {
    this.send({ t: "in", d: "\x03" });
  }

  private queueFit(): void {
    if (this.fitQueued) return;
    this.fitQueued = true;
    requestAnimationFrame(() => {
      this.fitQueued = false;
      this.fit();
    });
  }

  fit(): void {
    if (!this.host.isConnected || this.host.clientWidth === 0) return;
    try {
      this.fitter.fit();
    } catch {
      /* not measurable yet */
    }
  }

  show(active: boolean): void {
    this.host.toggleAttribute("data-active", active);
    if (active) {
      this.queueFit();
      requestAnimationFrame(() => this.term.focus());
    }
  }

  focus(): void {
    this.term.focus();
  }

  setFontSize(px: number): void {
    this.term.options.fontSize = px;
    this.fit();
  }

  setTheme(name: ThemeName): void {
    this.currentTheme = name;
    this.term.options.theme = terminalTheme(name);
    this.reportScheme();
  }

  hasSelection(): boolean {
    return this.term.hasSelection();
  }

  selection(): string {
    return this.term.getSelection();
  }

  selectAll(): void {
    this.term.selectAll();
  }

  clear(): void {
    this.term.clear();
  }

  /** The visible screen as text, trailing blanks trimmed. */
  screenText(): string {
    const b = this.term.buffer.active;
    const out: string[] = [];
    for (let i = b.viewportY; i < b.viewportY + this.term.rows; i++) out.push(b.getLine(i)?.translateToString(true) ?? "");
    return out.join("\n").replace(/\s+$/, "");
  }

  /**
   * True while Claude Code shows a question on screen (a permission prompt, the folder trust
   * question, a picker): an Enter from the composer would answer it, so the composer waits.
   */
  asking(): boolean {
    if (this.kind !== "claude") return false;
    return /Do you want to |Is this a project you trust|Do you trust the files|Enter to confirm|Esc to cancel/.test(this.screenText());
  }

  search(query: string, dir: "next" | "prev", onResult: (s: SearchState) => void): void {
    const d = this.searcher.onDidChangeResults((r) => {
      d.dispose();
      onResult({ index: r.resultIndex, count: r.resultCount });
    });
    const opts = {
      caseSensitive: false,
      decorations: { matchOverviewRuler: "#3470e4", activeMatchColorOverviewRuler: "#3470e4", matchBackground: "#3470e433", activeMatchBackground: "#3470e480" },
    };
    const found = dir === "next" ? this.searcher.findNext(query, opts) : this.searcher.findPrevious(query, opts);
    if (!found || !query) {
      d.dispose();
      onResult({ index: -1, count: 0 });
    }
  }

  clearSearch(): void {
    this.searcher.clearDecorations();
    this.term.clearSelection();
  }

  /** Closes the socket: the session keeps running in the service for its detach window. */
  detach(): void {
    this.closedByUs = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.ws?.close(1000, "tab closed");
    this.ws = null;
  }

  dispose(): void {
    this.detach();
    this.resizeObserver?.disconnect();
    this.term.dispose();
    this.host.remove();
  }
}
