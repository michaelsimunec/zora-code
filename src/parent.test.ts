import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { whenParentGoes } from "./parent.js";

describe("whenParentGoes", () => {
  it("calls back once when the parent's pipe closes, and not before", async () => {
    const pipe = new PassThrough();
    let calls = 0;
    whenParentGoes(pipe, () => calls++);
    pipe.write("anything the parent sends is ignored");
    await new Promise((r) => setImmediate(r));
    expect(calls).toBe(0);
    pipe.end();
    await new Promise((r) => setImmediate(r));
    pipe.destroy();
    await new Promise((r) => setImmediate(r));
    expect(calls).toBe(1);
  });
});
