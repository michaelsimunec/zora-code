import { describe, expect, it } from "vitest";
import { nextPaneId, normalizePanes, paneTitle, shortUrl } from "./shell";

describe("shortUrl", () => {
  it("shows the host and path only", () => {
    expect(shortUrl("https://claude.ai/new?x=1")).toBe("claude.ai/new");
    expect(shortUrl("https://claude.ai/")).toBe("claude.ai");
  });
  it("shortens a long path and leaves a non URL alone", () => {
    expect(shortUrl(`https://claude.ai/chat/${"a".repeat(80)}`).length).toBe(60);
    expect(shortUrl("about blank")).toBe("about blank");
  });
});

describe("paneTitle", () => {
  it("numbers every pane after the first of its kind", () => {
    expect(paneTitle("chat")).toBe("Chat");
    expect(paneTitle("chat-2")).toBe("Chat 2");
    expect(paneTitle("design")).toBe("Design");
  });
});

describe("normalizePanes", () => {
  it("keeps Chat and Design and drops what it does not know", () => {
    expect(normalizePanes(null).map((p) => p.id)).toEqual(["chat", "design"]);
    expect(
      normalizePanes([{ id: "chat-2" }, { id: "nope" }, { id: "chat-2" }]).map((p) => p.id),
    ).toEqual(["chat", "design", "chat-2"]);
  });
});

describe("nextPaneId", () => {
  it("numbers the next pane of that kind, and stops at ten", () => {
    expect(nextPaneId([], "chat")).toBe("chat");
    expect(nextPaneId([{ id: "chat", kind: "chat" }], "chat")).toBe("chat-2");
    expect(
      nextPaneId(
        [
          { id: "chat", kind: "chat" },
          { id: "chat-2", kind: "chat" },
        ],
        "chat",
      ),
    ).toBe("chat-3");
    const full = [
      { id: "chat", kind: "chat" as const },
      ...Array.from({ length: 9 }, (_, i) => ({ id: `chat-${i + 2}`, kind: "chat" as const })),
    ];
    expect(nextPaneId(full, "chat")).toBeNull();
  });
});
