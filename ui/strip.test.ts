import { describe, expect, it } from "vitest";
import { afterClose, moved, opened, parseKey, pruned, stripKeys, type StripKey } from "./strip";

describe("stripKeys", () => {
  it("puts Home first, then what is open in the order it was opened", () => {
    expect(stripKeys(["t:7", "p:chat", "t:3"], [3, 7], ["chat"])).toEqual(["home", "t:7", "p:chat", "t:3"]);
  });
  it("leaves out what has closed and adds an open session the order has not seen at the end", () => {
    expect(stripKeys(["t:7", "p:design", "t:9"], [7, 4], [])).toEqual(["home", "t:7", "t:4"]);
  });
  it("shows only Home when nothing is open", () => {
    expect(stripKeys([], [], [])).toEqual(["home"]);
  });
  it("never repeats a key, and never takes Home from the saved order", () => {
    expect(stripKeys(["home", "t:1", "t:1"], [1], [])).toEqual(["home", "t:1"]);
  });
});

describe("opened and pruned", () => {
  it("adds a newly opened tab at the end and leaves one already there in place", () => {
    expect(opened(["t:1", "t:2"], "p:chat")).toEqual(["t:1", "t:2", "p:chat"]);
    expect(opened(["t:1", "t:2"], "t:1")).toEqual(["t:1", "t:2"]);
    expect(opened(["t:1"], "home")).toEqual(["t:1"]);
  });
  it("drops the keys that are no longer open", () => {
    expect(pruned(["t:1", "p:chat", "t:2", "p:chat-2"], [2], ["chat"])).toEqual(["p:chat", "t:2"]);
  });
});

describe("afterClose", () => {
  const keys: StripKey[] = ["home", "t:1", "p:chat", "t:2"];
  it("moves to the right neighbour when the active tab closes", () => {
    expect(afterClose(keys, "t:1", "t:1")).toBe("p:chat");
  });
  it("moves to the left neighbour when the last tab closes", () => {
    expect(afterClose(keys, "t:2", "t:2")).toBe("p:chat");
  });
  it("falls back to Home when the only tab closes", () => {
    expect(afterClose(["home", "t:5"], "t:5", "t:5")).toBe("home");
  });
  it("keeps the active tab when another one closes", () => {
    expect(afterClose(keys, "t:2", "t:1")).toBe("t:2");
    expect(afterClose(keys, "home", "p:chat")).toBe("home");
  });
  it("never closes Home", () => {
    expect(afterClose(keys, "home", "home")).toBe("home");
  });
});

describe("parseKey", () => {
  it("reads each kind of key", () => {
    expect(parseKey("home")).toEqual({ kind: "home" });
    expect(parseKey("t:12")).toEqual({ kind: "tab", id: 12 });
    expect(parseKey("p:chat-2")).toEqual({ kind: "pane", id: "chat-2" });
  });
});

describe("moved", () => {
  const shown: StripKey[] = ["home", "t:1", "p:chat", "t:2", "t:3"];
  const order = ["t:1", "p:chat", "t:2", "t:3"];
  it("drops a tab on the left or right half of another", () => {
    expect(moved(order, shown, "t:3", "t:1", "before")).toEqual(["t:3", "t:1", "p:chat", "t:2"]);
    expect(moved(order, shown, "t:1", "t:2", "after")).toEqual(["p:chat", "t:2", "t:1", "t:3"]);
    expect(moved(order, shown, "t:1", "t:3", "after")).toEqual(["p:chat", "t:2", "t:3", "t:1"]);
  });
  it("changes nothing when a tab lands where it already is", () => {
    expect(moved(order, shown, "t:2", "t:2", "before")).toEqual(order);
    expect(moved(order, shown, "t:2", "p:chat", "after")).toEqual(order);
    expect(moved(order, shown, "t:2", "t:3", "before")).toEqual(order);
  });
  it("never moves Home and puts a drop on Home first after it", () => {
    expect(moved(order, shown, "home", "t:2", "after")).toEqual(order);
    expect(moved(order, shown, "t:3", "home", "before")).toEqual(["t:3", "t:1", "p:chat", "t:2"]);
    expect(moved(order, shown, "t:3", "home", "after")).toEqual(["t:3", "t:1", "p:chat", "t:2"]);
  });
  it("keeps a tab the saved order had not seen, and the keys the strip does not show", () => {
    expect(moved(["t:1", "t:9"], ["home", "t:1", "t:4"], "t:4", "t:1", "before")).toEqual(["t:4", "t:1", "t:9"]);
  });
  it("comes back through stripKeys in the new order", () => {
    const next = moved(order, shown, "t:3", "p:chat", "before");
    expect(stripKeys(next, [1, 2, 3], ["chat"])).toEqual(["home", "t:1", "t:3", "p:chat", "t:2"]);
  });
});
