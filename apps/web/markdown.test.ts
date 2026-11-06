import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { markdownPages, toProseBlocks } from "./markdown";

const page = (name: string) =>
  readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "src", "content", name),
    "utf8",
  );

describe("toProseBlocks", () => {
  test("headings 2 and 3, paragraphs, bulleted lists, bold text and links", () => {
    expect(
      toProseBlocks(
        [
          "Last updated: 5 November 2026",
          "",
          "## What we keep",
          "",
          '**Your account.** Your email ("we").',
          "",
          "### Who can see it?",
          "",
          "- Google Cloud: runs the app.",
          "- See the [Privacy Policy](/privacy) or [Google](https://policies.google.com/privacy).",
        ].join("\n"),
        "privacy.md",
      ),
    ).toEqual([
      {
        type: "paragraph",
        children: [{ type: "text", value: "Last updated: 5 November 2026" }],
      },
      {
        type: "heading",
        level: 2,
        children: [{ type: "text", value: "What we keep" }],
      },
      {
        type: "paragraph",
        children: [
          {
            type: "strong",
            children: [{ type: "text", value: "Your account." }],
          },
          { type: "text", value: ' Your email ("we").' },
        ],
      },
      {
        type: "heading",
        level: 3,
        children: [{ type: "text", value: "Who can see it?" }],
      },
      {
        type: "list",
        items: [
          [{ type: "text", value: "Google Cloud: runs the app." }],
          [
            { type: "text", value: "See the " },
            {
              type: "link",
              href: "/privacy",
              children: [{ type: "text", value: "Privacy Policy" }],
            },
            { type: "text", value: " or " },
            {
              type: "link",
              href: "https://policies.google.com/privacy",
              children: [{ type: "text", value: "Google" }],
            },
            { type: "text", value: "." },
          ],
        ],
      },
    ]);
  });

  test.each([
    ["# Title", "a level 1 heading at line 1"],
    ["#### Deep", "a level 4 heading at line 1"],
    ["1. First", "an ordered list at line 1"],
    ["> Quoted", "blockquote at line 1"],
    ["Text\n\n---", "thematicBreak at line 3"],
    ["```\ncode\n```", "code at line 1"],
    ["<div>html</div>", "html at line 1"],
    ["An *emphasis*.", "emphasis at line 1"],
    ["A `code` span.", "inlineCode at line 1"],
    ["![A photo](/photo.png)", "image at line 1"],
    ["Two  \nlines", "break at line 1"],
    ["- One\n  - Nested", "a list item that is not one paragraph at line 1"],
    ["[Run](javascript:alert(1))", "a link to javascript:alert(1) at line 1"],
    ["[Page](privacy)", "a link to privacy at line 1"],
    ["[Other](//evil.example)", "a link to //evil.example at line 1"],
    ["[Plain](http://example.com)", "a link to http://example.com at line 1"],
    ['[Titled](/privacy "Title")', "a link to /privacy with a title at line 1"],
    ["[Slash](/\\evil.example)", "a link to /\\evil.example at line 1"],
    ["[Tab](/&#9;/evil.example)", "a link to /\t/evil.example at line 1"],
    ["[Break](/&#10;/evil.example)", "a link to /\n/evil.example at line 1"],
    ["[Space](</ /evil.example>)", "a link to / /evil.example at line 1"],
    [
      "### Question\n\n## Section",
      "a level 3 heading before any level 2 heading at line 1",
    ],
    ["[Ref][x]\n\n[x]: /privacy", "linkReference at line 1"],
  ])("refuses what Prose cannot show: %j", (markdown, reason) => {
    expect(() => toProseBlocks(markdown, "/repo/src/content/page.md")).toThrow(
      `page.md has Markdown that Prose cannot show: ${reason}`,
    );
  });

  test("29 and 30's text converts whole: every heading, each paragraph and list", () => {
    for (const name of ["privacy.md", "support.md"]) {
      const markdown = page(name);
      const blocks = toProseBlocks(markdown, name);
      const lines = markdown.split("\n");
      expect(blocks.filter((block) => block.type === "heading")).toHaveLength(
        lines.filter((line) => line.startsWith("#")).length,
      );
      expect(blocks.filter((block) => block.type === "list")).toHaveLength(
        lines.filter(
          (line, index) =>
            line.startsWith("- ") && !lines[index - 1]?.startsWith("- "),
        ).length,
      );
    }
  });
});

describe("markdownPages", () => {
  const transform = (code: string, id: string) => {
    const hook = markdownPages().transform;
    if (typeof hook !== "function") throw new Error("no transform hook");
    // The hook reads no plugin context.
    return hook.call(undefined as never, code, id);
  };

  test("a .md module exports its blocks; other modules pass", () => {
    expect(
      transform("## Title", "/repo/src/content/support.md?import"),
    ).toEqual({
      code: `export default ${JSON.stringify([
        {
          type: "heading",
          level: 2,
          children: [{ type: "text", value: "Title" }],
        },
      ])};`,
      map: null,
    });
    expect(transform("export {}", "/repo/src/routes/privacy.tsx")).toBe(
      undefined,
    );
    for (const query of ["raw", "url", "inline", "worker", "raw&import"]) {
      expect(
        transform("# Not ours", `/repo/src/content/support.md?${query}`),
      ).toBe(undefined);
    }
  });
});
