// A made up token (--s-5, which does not exist) drops the whole declaration it sits in, which once
// left the home page with no gutters at all. This fails the build instead.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const here = new URL(".", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(here, p), "utf8");
const defined = (css: string) =>
  new Set([...css.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)].map((m) => m[1] as string));

describe("the app's CSS", () => {
  it("uses only tokens that exist", () => {
    const styles = read("styles.css");
    const known = new Set([
      ...defined(read("tokens.css")),
      ...defined(read("tokens-code.css")),
      ...defined(styles),
    ]);
    const used = new Set([...styles.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1] as string));
    expect([...used].filter((t) => !known.has(t))).toEqual([]);
  });
});
