import { describe, expect, it } from "vitest";
import { inline, linkTarget, parseMarkdown, slug } from "./markdown";

describe("markdown blocks", () => {
  it("reads headings with anchors, paragraphs, rules, and quotes", () => {
    const b = parseMarkdown(
      "# Talkset: the plan\n\nOne line\nruns on.  \nBroken.\n\n---\n\n> quoted\n> more",
    );
    expect(b[0]).toMatchObject({ t: "h", level: 1, id: "talkset-the-plan" });
    expect(b[1]).toEqual({
      t: "p",
      c: [{ t: "text", v: "One line runs on." }, { t: "br" }, { t: "text", v: "Broken." }],
    });
    expect(b[2]).toEqual({ t: "hr" });
    expect(b[3]).toEqual({ t: "quote", c: [{ t: "p", c: [{ t: "text", v: "quoted more" }] }] });
  });

  it("reads fenced code as text, untouched", () => {
    const b = parseMarkdown("```ts\nconst a = `<b>` ** 2;\n\n# not a heading\n```\nafter");
    expect(b[0]).toEqual({ t: "code", lang: "ts", v: "const a = `<b>` ** 2;\n\n# not a heading" });
    expect(b[1]).toMatchObject({ t: "p" });
  });

  it("reads nested lists, ordered lists with their start, and task boxes", () => {
    const b = parseMarkdown(
      "- one\n  - inner\n- [x] done\n- [ ] open\n\n3. three\n4. four\n   carried on",
    );
    expect(b[0]).toMatchObject({
      t: "list",
      ordered: false,
      items: [
        {
          task: null,
          c: [
            { t: "p" },
            { t: "list", items: [{ c: [{ t: "p", c: [{ t: "text", v: "inner" }] }] }] },
          ],
        },
        { task: true },
        { task: false },
      ],
    });
    expect(b[1]).toMatchObject({
      t: "list",
      ordered: true,
      start: 3,
      items: [{}, { c: [{ t: "p", c: [{ t: "text", v: "four carried on" }] }] }],
    });
    expect(b).toHaveLength(2);
  });

  it("keeps a list together across blank lines between its items", () => {
    const b = parseMarkdown("1. a\n\n2. b\n\nText");
    expect(b[0]).toMatchObject({ t: "list", items: [{}, {}] });
    expect(b[1]).toMatchObject({ t: "p" });
  });

  it("reads tables with alignment, escaped pipes, and pipes inside code", () => {
    const b = parseMarkdown("| Name | Cost |\n|:--|--:|\n| a \\| b | `x|y` |\n| short |");
    expect(b[0]).toMatchObject({ t: "table", align: ["left", "right"] });
    const t = b[0] as Extract<(typeof b)[number], { t: "table" }>;
    expect(t.rows[0]).toEqual([[{ t: "text", v: "a | b" }], [{ t: "code", v: "x|y" }]]);
    expect(t.rows[1]).toEqual([[{ t: "text", v: "short" }], []]);
  });

  it("shows raw HTML as text", () => {
    expect(parseMarkdown("<script>alert(1)</script>")).toEqual([
      { t: "p", c: [{ t: "text", v: "<script>alert(1)</script>" }] },
    ]);
  });
});

describe("markdown inline", () => {
  it("reads code, emphasis, strike, and links", () => {
    expect(inline("**bold** and *it* and ~~gone~~ and `a*b*`")).toEqual([
      { t: "strong", c: [{ t: "text", v: "bold" }] },
      { t: "text", v: " and " },
      { t: "em", c: [{ t: "text", v: "it" }] },
      { t: "text", v: " and " },
      { t: "del", c: [{ t: "text", v: "gone" }] },
      { t: "text", v: " and " },
      { t: "code", v: "a*b*" },
    ]);
    expect(inline('[the plan](https://claude.ai/x "t")')).toEqual([
      { t: "link", href: "https://claude.ai/x", c: [{ t: "text", v: "the plan" }] },
    ]);
  });

  it("leaves snake_case, a lone star, and escapes alone", () => {
    expect(inline("snake_case_name and 2 * 3 and \\*not\\*")).toEqual([
      { t: "text", v: "snake_case_name and 2 * 3 and *not*" },
    ]);
  });

  it("links bare and angle URLs, leaving the sentence's punctuation out", () => {
    expect(inline("See https://example.com/page (or <https://a.b/c>).")).toEqual([
      { t: "text", v: "See " },
      {
        t: "link",
        href: "https://example.com/page",
        c: [{ t: "text", v: "https://example.com/page" }],
      },
      { t: "text", v: " (or " },
      { t: "link", href: "https://a.b/c", c: [{ t: "text", v: "https://a.b/c" }] },
      { t: "text", v: ")." },
    ]);
  });

  it("names anchors like GitHub", () => {
    expect(slug("Decision 4: Pricing, the floor")).toBe("decision-4-pricing-the-floor");
  });
});

describe("link targets", () => {
  it("sends web links out, anchors to a heading, and documents to the page", () => {
    expect(linkTarget("https://claude.ai/x", "HANDOFF.md")).toEqual({
      kind: "web",
      url: "https://claude.ai/x",
    });
    expect(linkTarget("#open", "HANDOFF.md")).toEqual({ kind: "anchor", id: "open" });
    expect(linkTarget("research/s1a.md#top", "HANDOFF.md")).toEqual({
      kind: "doc",
      path: "research/s1a.md",
      hash: "top",
    });
    expect(linkTarget("../decisions.md", "research/s1a.md")).toEqual({
      kind: "doc",
      path: "decisions.md",
      hash: "",
    });
    expect(linkTarget("../docs/roadmap.html", "HANDOFF.md")).toEqual({
      kind: "doc",
      path: "roadmap.html",
      hash: "",
    });
    expect(linkTarget("/docs/roadmap.html", "research/s1a.md")).toEqual({
      kind: "doc",
      path: "roadmap.html",
      hash: "",
    });
  });

  it("goes nowhere outside docs/ or for other schemes", () => {
    expect(linkTarget("../README.md", "HANDOFF.md")).toEqual({ kind: "none" });
    expect(linkTarget("../../etc/passwd", "HANDOFF.md")).toEqual({ kind: "none" });
    expect(linkTarget("javascript:alert(1)", "HANDOFF.md")).toEqual({ kind: "none" });
    expect(linkTarget("file:///etc/passwd", "HANDOFF.md")).toEqual({ kind: "none" });
  });
});
