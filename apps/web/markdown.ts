import { basename } from "node:path";
import type { ProseBlock, ProseInline } from "@moonx/ui-web";
import type { PhrasingContent, RootContent } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { Plugin } from "vite";

// The origin a path is resolved against to see whether it stays in the app.
const SELF = "https://app.invalid";

/**
 * Where a link in a page's text may lead: a path of this app, or a page elsewhere over
 * HTTPS. Anything else (a `javascript:` URL, a relative path, `//host`) fails the build.
 * A browser drops tabs and line breaks from a URL and reads `\` as `/`, so `/\host` and
 * `/<tab>/host` would leave the app too: no such character is allowed at all.
 */
function isAllowedLink(url: string): boolean {
  const leaves = [...url].some(
    (char) => char === "\\" || char.charCodeAt(0) <= 0x20 || char === "\u007f",
  );
  if (leaves) return false;
  if (url.startsWith("https://")) return URL.canParse(url);
  return url.startsWith("/") && new URL(url, SELF).origin === SELF;
}

class UnsupportedMarkdown extends Error {}

const at = (node: { position?: { start: { line: number } } }) =>
  node.position === undefined ? "" : ` at line ${node.position.start.line}`;

function inlines(nodes: PhrasingContent[]): ProseInline[] {
  return nodes.map((node): ProseInline => {
    switch (node.type) {
      case "text":
        return { type: "text", value: node.value };
      case "strong":
        return { type: "strong", children: inlines(node.children) };
      case "link":
        if (!isAllowedLink(node.url) || node.title != null) {
          throw new UnsupportedMarkdown(
            `a link to ${node.url}${node.title == null ? "" : " with a title"}${at(node)}`,
          );
        }
        return {
          type: "link",
          href: node.url,
          children: inlines(node.children),
        };
      default:
        throw new UnsupportedMarkdown(`${node.type}${at(node)}`);
    }
  });
}

function block(node: RootContent, hasSection: boolean): ProseBlock {
  // No level 1: the page's title is its own, from the catalog (SDD 9章「規約のページの本文」).
  // A level 3 belongs to a section: before any, the outline would skip from 1 to 3.
  if (node.type === "heading" && node.depth === 3 && !hasSection) {
    throw new UnsupportedMarkdown(
      `a level 3 heading before any level 2 heading${at(node)}`,
    );
  }
  if (node.type === "heading" && (node.depth === 2 || node.depth === 3)) {
    return {
      type: "heading",
      level: node.depth,
      children: inlines(node.children),
    };
  }
  if (node.type === "paragraph") {
    return { type: "paragraph", children: inlines(node.children) };
  }
  if (node.type === "list" && node.ordered !== true) {
    const items = node.children.map((item) => {
      const [only, ...rest] = item.children;
      if (only?.type !== "paragraph" || rest.length > 0) {
        throw new UnsupportedMarkdown(
          `a list item that is not one paragraph${at(item)}`,
        );
      }
      return inlines(only.children);
    });
    return { type: "list", items };
  }
  const what =
    node.type === "heading"
      ? `a level ${node.depth} heading`
      : node.type === "list"
        ? "an ordered list"
        : node.type;
  throw new UnsupportedMarkdown(`${what}${at(node)}`);
}

/**
 * The blocks `Prose` shows for a page's Markdown: headings of levels 2 and 3, paragraphs,
 * bulleted lists of one paragraph per item, bold text and links. Anything else fails, so
 * that no part of the text is dropped or shown other than written.
 *
 * @throws {Error} naming the first part `Prose` cannot show, and its line
 */
export function toProseBlocks(markdown: string, file: string): ProseBlock[] {
  try {
    const nodes = fromMarkdown(markdown).children;
    return nodes.map((node, index) =>
      block(
        node,
        nodes
          .slice(0, index)
          .some((before) => before.type === "heading" && before.depth === 2),
      ),
    );
  } catch (error) {
    if (!(error instanceof UnsupportedMarkdown)) throw error;
    throw new Error(
      `${basename(file)} has Markdown that Prose cannot show: ${error.message}`,
    );
  }
}

/**
 * Turns an imported `.md` file (29 and 30's text in `src/content/`) into a module whose
 * default export is its `Prose` blocks, in the build, the dev server and the tests: the
 * pages' HTML is written from them when the app is built (ADR-004), and no Markdown
 * parser reaches the browser.
 */
export function markdownPages(): Plugin {
  return {
    name: "moonx-markdown-pages",
    enforce: "pre",
    transform(code, id) {
      const [path = id, query = ""] = id.split("?");
      // Vite's own ways of importing a file (its text, its URL) stay Vite's.
      if (
        !path.endsWith(".md") ||
        /(^|&)(raw|url|inline|worker|sharedworker)(&|=|$)/.test(query)
      ) {
        return;
      }
      return {
        code: `export default ${JSON.stringify(toProseBlocks(code, path))};`,
        map: null,
      };
    },
  };
}
