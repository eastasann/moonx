import type { ReactNode } from "react";
import { Heading } from "./Heading";
import { Link } from "./Link";
import * as styles from "./Prose.css";

/** A run of text inside a block: words, a run-in label, or a link inside the text. */
export type ProseInline =
  | { type: "text"; value: string }
  | { type: "strong"; children: ProseInline[] }
  | { type: "link"; href: string; children: ProseInline[] };

/**
 * One block of a page's text: a section's heading (2), a question or part inside it (3),
 * a paragraph, or a bulleted list whose items are each one run of text.
 */
export type ProseBlock =
  | { type: "heading"; level: 2 | 3; children: ProseInline[] }
  | { type: "paragraph"; children: ProseInline[] }
  | { type: "list"; items: ProseInline[][] };

export interface ProseProps {
  /** The text in reading order, under the page's level 1 title. */
  blocks: ProseBlock[];
}

// The text is fixed when the app is built, so a part's place is its identity.
const inlines = (parts: ProseInline[]) =>
  parts.map((part, index) => inline(part, `${index}`));

function inline(part: ProseInline, key: string): ReactNode {
  switch (part.type) {
    case "text":
      return part.value;
    case "strong":
      return (
        <strong key={key} className={styles.strong}>
          {inlines(part.children)}
        </strong>
      );
    case "link":
      return (
        <Link key={key} href={part.href} variant="secondary">
          {inlines(part.children)}
        </Link>
      );
  }
}

function block(part: ProseBlock, key: string): ReactNode {
  switch (part.type) {
    case "heading":
      return (
        <div
          key={key}
          className={
            part.level === 2 ? styles.sectionHeading : styles.partHeading
          }
        >
          <Heading level={part.level}>{inlines(part.children)}</Heading>
        </div>
      );
    case "paragraph":
      return (
        <p key={key} className={styles.paragraph}>
          {inlines(part.children)}
        </p>
      );
    case "list":
      return (
        <ul key={key} className={styles.list}>
          {part.items.map((item, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the text is fixed when the app is built
            <li key={index} className={styles.item}>
              {inlines(item)}
            </li>
          ))}
        </ul>
      );
  }
}

/**
 * A page read as text (29 Privacy Policy and 30 Support, design-spec 4.5): headings,
 * paragraphs and bulleted lists in the body face, links inside the text as `secondary`
 * Links. The blocks come from the page's Markdown, made when the app is built.
 */
export function Prose({ blocks }: ProseProps) {
  return (
    <div className={styles.prose}>
      {blocks.map((part, index) => block(part, `${index}`))}
    </div>
  );
}
