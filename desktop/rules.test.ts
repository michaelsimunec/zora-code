import { describe, expect, it } from "vitest";
import {
  allowedInPane,
  chromeUserAgent,
  composeUrl,
  forwardedKey,
  pagePermissionAllowed,
  paneId,
  permissionAllowed,
} from "./rules";

const key = (k: Partial<Parameters<typeof forwardedKey>[0]>) => ({
  type: "keyDown",
  key: "",
  code: "",
  meta: true,
  shift: false,
  control: false,
  alt: false,
  ...k,
});

describe("allowedInPane", () => {
  it("keeps Anthropic's sites in the pane", () => {
    for (const u of [
      "https://claude.ai/new",
      "https://claude.ai/design/p/1",
      "https://www.claude.com/product/design",
      "https://support.anthropic.com/x",
      "https://challenges.cloudflare.com/cdn-cgi/x",
    ])
      expect(allowedInPane(u)).toBe(true);
  });
  it("sends everything else out", () => {
    for (const u of [
      "http://claude.ai/new",
      "https://claude.ai.evil.com/",
      "https://evilclaude.ai/",
      "https://github.com/",
      "file:///etc/passwd",
      "not a url",
      "data:text/html,<p>x</p>",
      "blob:https://claude.ai/1234",
    ])
      expect(allowedInPane(u)).toBe(false);
    expect(allowedInPane("about:blank")).toBe(true);
  });
});

describe("pagePermissionAllowed", () => {
  const page = "http://127.0.0.1:4710";
  it("lets the app page notify and copy", () => {
    expect(pagePermissionAllowed("notifications", "http://127.0.0.1:4710/", page)).toBe(true);
    expect(pagePermissionAllowed("clipboard-sanitized-write", page, page)).toBe(true);
  });
  it("refuses other permissions and other origins", () => {
    expect(pagePermissionAllowed("media", page, page)).toBe(false);
    expect(pagePermissionAllowed("clipboard-read", page, page)).toBe(false);
    expect(pagePermissionAllowed("notifications", "http://127.0.0.1:4711", page)).toBe(false);
    expect(pagePermissionAllowed("notifications", "not a url", page)).toBe(false);
  });
});

describe("permissionAllowed", () => {
  it("lets claude.ai use the microphone and the clipboard", () => {
    expect(permissionAllowed("media", "https://claude.ai")).toBe(true);
    expect(permissionAllowed("clipboard-read", "https://claude.ai/")).toBe(true);
  });
  it("refuses other sites and other permissions", () => {
    expect(permissionAllowed("media", "https://claude.com")).toBe(false);
    expect(permissionAllowed("geolocation", "https://claude.ai")).toBe(false);
    expect(permissionAllowed("media", "https://claude.ai.evil.com")).toBe(false);
  });
});

describe("forwardedKey", () => {
  it("hands the app's shortcuts to the page", () => {
    expect(forwardedKey(key({ key: "t" }))).toBe(true);
    expect(forwardedKey(key({ key: "w" }))).toBe(true);
    expect(forwardedKey(key({ key: "3" }))).toBe(true);
    expect(forwardedKey(key({ key: "}", code: "BracketRight", shift: true }))).toBe(true);
    expect(forwardedKey(key({ key: "C", shift: true }))).toBe(true);
    expect(forwardedKey(key({ key: "H", shift: true }))).toBe(true);
    expect(forwardedKey(key({ key: "S", shift: true }))).toBe(true);
    expect(forwardedKey(key({ key: "∫", code: "KeyB", alt: true }))).toBe(true);
  });
  it("leaves editing keys and key ups to claude.ai", () => {
    expect(forwardedKey(key({ key: "c" }))).toBe(false);
    expect(forwardedKey(key({ key: "v" }))).toBe(false);
    expect(forwardedKey(key({ key: "z", shift: true }))).toBe(false);
    expect(forwardedKey(key({ key: "t", type: "keyUp" }))).toBe(false);
    expect(forwardedKey(key({ key: "t", meta: false, control: true }))).toBe(false);
    expect(forwardedKey(key({ key: "†", code: "KeyT", alt: true }))).toBe(false);
  });
});

describe("chromeUserAgent", () => {
  it("drops Electron and the app name", () => {
    const ua =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Zora Code/0.0.1 Chrome/152.0.7977.130 Electron/44.4.3 Safari/537.36";
    expect(chromeUserAgent(ua)).toBe(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.7977.130 Safari/537.36",
    );
  });
});

describe("paneId", () => {
  it("reads the kind and the number", () => {
    expect(paneId("chat")).toEqual({ kind: "chat", n: 1 });
    expect(paneId("chat-3")).toEqual({ kind: "chat", n: 3 });
    expect(paneId("design")).toEqual({ kind: "design", n: 1 });
  });
  it("refuses anything else", () => {
    for (const x of ["", "chat-1", "chat-0", "chat-99", "other", "chat/../x", "design-"])
      expect(paneId(x)).toBeNull();
  });
});

describe("composeUrl", () => {
  it("puts the text in claude.ai's box and caps its length", () => {
    expect(composeUrl("hello there & co")).toBe("https://claude.ai/new?q=hello%20there%20%26%20co");
    expect(composeUrl("x".repeat(9000)).length).toBeLessThan(6100);
    expect(allowedInPane(composeUrl("x"))).toBe(true);
  });
});
