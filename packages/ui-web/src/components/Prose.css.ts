import { vars } from "@moonx/ui-tokens";
import { fallbackVar, globalStyle, style } from "@vanilla-extract/css";
import { typography } from "../styles/helpers";
import { textMeasure } from "./typography.css";

/**
 * The text runs as wide as the block around it lets a Text run (a public page's section
 * measure), and its parts stand apart by space alone: no rule between the sections, so
 * the headings and their runs of text carry the order.
 */
export const prose = style({
  display: "flow-root",
  maxWidth: fallbackVar(textMeasure, "none"),
  color: vars.color.text.primary,
});

const run = {
  ...typography("body"),
  margin: 0,
  marginBlockStart: vars.space["300"],
  overflowWrap: "break-word",
} as const;

export const paragraph = style(run);

export const list = style({
  ...run,
  paddingInlineStart: vars.space["400"],
  listStyleType: "disc",
});

export const item = style({
  selectors: {
    "& + &": { marginBlockStart: vars.space["100"] },
    "&::marker": { color: vars.color.text.secondary },
  },
});

/** A section's heading: the widest space above it, the narrowest under it. */
export const sectionHeading = style({ marginBlockStart: vars.space["700"] });

/** A question or a part inside a section. */
export const partHeading = style({ marginBlockStart: vars.space["500"] });

globalStyle(`${sectionHeading} + *`, { marginBlockStart: vars.space["200"] });
globalStyle(`${partHeading} + *`, { marginBlockStart: vars.space["100"] });
globalStyle(`${prose} > :first-child`, { marginBlockStart: 0 });

/** A run-in label ("Your account.") in the headings' weight. */
export const strong = style({
  fontWeight: vars.typography.heading4.fontWeight,
});
