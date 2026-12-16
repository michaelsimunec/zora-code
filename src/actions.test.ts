import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ActionError, ActionRunner, actionScript, plainLines, tailBeforeMark, type ActionDef } from "./actions.js";
import { SessionManager } from "./sessions.js";
import { openStore } from "./store.js";
import { FakePty } from "./test-helpers.js";

function manager() {
  const ptys: FakePty[] = [];
  const m = new SessionManager({
    store: openStore(":memory:"),
    detachMs: 60_000,
    softCap: 1,
    hardCap: 8,
    scrollbackMax: 256 * 1024,
    spawn: (file, args, o) => {
      const p = new FakePty(file, args, o.cwd);
      ptys.push(p);
      return p;
    },
    launch: (spec) => (spec.command ? { file: "/bin/zsh", args: ["-l", "-i", "-c", spec.command], env: {}, claudeSessionId: null } : { file: "/bin/zsh", args: ["-l"], env: {}, claudeSessionId: null }),
  });
  return { m, ptys };
}

describe("quick actions", () => {
  it("run the command in zsh, show it, and report its exit code", async () => {
    const cmd = `echo "a 'quoted' word"; false`;
    const script = actionScript(cmd).replace("exec /bin/zsh -l", "true");
    const out = await new Promise<string>((resolve) => execFile("/bin/zsh", ["-f", "-c", script], (_e, stdout) => resolve(stdout)));
    const lines = plainLines(out);
    expect(lines[0]).toBe(`$ ${cmd}`);
    expect(lines).toContain("a 'quoted' word");
    expect(out).toContain("\x1b]7707;exit=1\x07");
    expect(tailBeforeMark(out)).toEqual([`$ ${cmd}`, "", "a 'quoted' word"]);
  });

  it("read output that redraws itself as its final state", () => {
    expect(plainLines("building 1/3\rbuilding 3/3\n")).toEqual(["building 3/3", ""]);
    expect(plainLines("a: running\nb: running\n\x1b[2A\x1b[2Ka: done\n\x1b[2Kb: done\n")).toEqual(["a: done", "b: done", ""]);
    expect(plainLines("keep\nold one\nold two\x1b[1F\x1b[J new\n")).toEqual(["keep", " new", ""]);
    expect(plainLines("\x1b]0;title\x07\x1b[32mok\x1b[0m\tend")).toEqual(["ok      end"]);
  });

  it("track the last run of each action from the tab's output", () => {
    const { m, ptys } = manager();
    const dir = mkdtempSync(join(tmpdir(), "zc-actions-"));
    const file = join(dir, "actions.json");
    const r = new ActionRunner(m, file);
    const test: ActionDef = { id: "test", label: "Tests", command: "pnpm -r test", confirm: null };
    const run = (o: { cols: number; rows: number }) => r.runCustom(test, "/home/u/app", o);
    m.start({ kind: "shell", directory: "/home/u/app", cols: 80, rows: 24 });
    // Past the soft cap of one: actions still open, up to the hard cap.
    const first = run({ cols: 100, rows: 30 });
    const pty = ptys[1] as FakePty;
    expect(pty.args.slice(0, 3)).toEqual(["-l", "-i", "-c"]);
    expect(pty.args[3]).toContain("pnpm -r test");
    expect(first.session.title).toBe("Tests");
    expect(() => run({ cols: 100, rows: 30 })).toThrow(ActionError);
    pty.emit("\x1b[1m$ pnpm -r test\x1b[0m\r\n\r\n Tests  68 passed (68)\r\n\x1b]7707;ex");
    expect(r.list("/home/u/app")["test"]?.exit).toBeNull();
    pty.emit("it=0\x07\r\nDone, exit 0.\r\n");
    const done = r.list("/home/u/app")["test"];
    expect(done?.exit).toBe(0);
    expect(done?.tail).toEqual(["$ pnpm -r test", "", " Tests  68 passed (68)"]);
    expect(JSON.parse(readFileSync(file, "utf8"))[0].exit).toBe(0);
    // Running it again replaces the finished tab.
    const second = run({ cols: 100, rows: 30 });
    expect(m.has(first.session.id)).toBe(false);
    expect(second.run.exit).toBeNull();
    // A closed tab leaves a stopped run.
    m.end(second.session.id, "closed");
    expect(r.list("/home/u/app")["test"]?.stopped).toBe(true);
    // Another folder keeps its own runs.
    expect(r.list("/home/u/other")["test"]).toBeUndefined();
    expect(new ActionRunner(m, file).list("/home/u/app")["test"]?.stopped).toBe(true);
    m.dispose();
  });
});
