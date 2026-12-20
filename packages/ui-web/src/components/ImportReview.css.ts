import { vars } from "@moonx/ui-tokens";
import { style } from "@vanilla-extract/css";
import { narrowQuery } from "../styles/helpers";

// 25 ③ and ④ of a validation or plan (s25-review.html, s25-result.html): a section's
// group, a row's card with its fields, the table of costs and numbers, and the marks
// and evidence tags they share.

/** A section's group: its head row, then its changes under it. */
export const group = style({
  minWidth: 0,
  borderBlockEnd: `${vars.borderWidth.hairline} solid ${vars.color.border.hairline}`,
  paddingBlock: vars.space[200],
});

export const groupHead = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space[200],
  minWidth: 0,
  "@media": { [narrowQuery]: { flexWrap: "wrap" } },
});

export const groupToggle = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space[100],
  flex: "1 1 auto",
  minWidth: 0,
  // On a phone the title and its counts wrap beside the check rather than below it.
  "@media": {
    [narrowQuery]: {
      flex: "1 1 0%",
      flexWrap: "wrap",
      columnGap: vars.space[100],
    },
  },
  padding: 0,
  border: "none",
  background: "none",
  color: vars.color.text.primary,
  font: "inherit",
  textAlign: "start",
  cursor: "pointer",
  selectors: {
    "&:focus-visible": {
      outline: `${vars.borderWidth.focusRing} solid ${vars.color.border.focus}`,
      outlineOffset: vars.borderWidth.focusRing,
    },
  },
});

export const groupTitle = style({
  ...vars.typography.heading4,
  margin: 0,
});

/** The counts beside the title, monospaced and small (design-spec 6.7 ③). */
export const count = style({
  fontFamily: vars.font.family.mono,
  fontSize: vars.typography.labelSm.fontSize,
  color: vars.color.text.secondary,
});

export const groupSummary = style({
  ...vars.typography.labelSm,
  color: vars.color.text.secondary,
  marginInlineStart: "auto",
  textAlign: "end",
  "@media": {
    [narrowQuery]: {
      flexBasis: "100%",
      marginInlineStart: 0,
      textAlign: "start",
    },
  },
});

export const notice = style({ color: vars.color.notice.fg });

export const warning = style({
  ...vars.typography.bodySm,
  display: "flex",
  alignItems: "flex-start",
  gap: vars.space[75],
  margin: 0,
  color: vars.color.notice.fg,
});

/** The icon on the first line of the text beside it. */
export const warningIcon = style({
  display: "inline-flex",
  flexShrink: 0,
  minHeight: vars.typography.bodySm.lineHeight,
  alignItems: "center",
});

export const groupBody = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space[200],
  paddingBlockStart: vars.space[200],
});

/** A row's card: its head, then its fields as label and input. */
export const card = style({
  minWidth: 0,
  background: vars.color.surface.raised,
  border: `${vars.borderWidth.hairline} solid ${vars.color.border.hairline}`,
  borderRadius: vars.radius.card,
});

export const cardHead = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space[200],
  padding: vars.space[200],
  borderBlockEnd: `${vars.borderWidth.hairline} solid ${vars.color.border.hairline}`,
});

export const cardTitle = style({
  ...vars.typography.labelEmphasis,
  margin: 0,
  minWidth: 0,
  overflowWrap: "anywhere",
});

/** "01 · PROOF" before a question: as the mark, in small monospace (s25-review .code). */
export const cardCode = style({
  fontFamily: vars.font.family.mono,
  fontSize: vars.typography.labelSm.fontSize,
  fontWeight: vars.typography.labelSm.fontWeight,
  color: vars.color.text.secondary,
  marginInlineEnd: vars.space[100],
  whiteSpace: "nowrap",
});

export const cardBody = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space[200],
  padding: vars.space[200],
});

export const fields = style({
  display: "grid",
  gridTemplateColumns: "minmax(8rem, 12rem) minmax(0, 1fr)",
  alignItems: "center",
  gap: `${vars.space[200]} ${vars.space[200]}`,
  "@media": { [narrowQuery]: { gridTemplateColumns: "minmax(0, 1fr)" } },
});

export const fieldLabel = style({
  ...vars.typography.labelSm,
  color: vars.color.text.secondary,
});

export const fieldValue = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space[100],
  minWidth: 0,
  flexWrap: "wrap",
});

/** A value that goes: struck through before the arrow (design-spec 6.7 ③). */
export const struck = style({
  textDecoration: "line-through",
  color: vars.color.text.secondary,
});

/** "NEW" in a hairline frame, "Updated" without one, both monospaced. */
export const mark = style({
  fontFamily: vars.font.family.mono,
  fontSize: vars.typography.labelSm.fontSize,
  color: vars.color.text.secondary,
  paddingInline: vars.space[50],
  borderRadius: vars.radius.chip,
});

export const markNew = style({
  border: `${vars.borderWidth.hairline} solid ${vars.color.border.default}`,
});

/** The table of costs and numbers: a row's name and kind, then its values. */
export const table = style({
  width: "100%",
  borderCollapse: "collapse",
  background: vars.color.surface.raised,
  border: `${vars.borderWidth.hairline} solid ${vars.color.border.hairline}`,
  borderRadius: vars.radius.card,
  "@media": { [narrowQuery]: { display: "block" } },
});

/**
 * ③'s table of costs or numbers (s25-review .tbl): fixed columns, so a long name or tag
 * wraps or is cut in its own column rather than widening the table past the page.
 */
export const valuesTable = style({ tableLayout: "fixed" });

/** The widths of its columns: the check, then row, current, imported and F/A/U; the rest is evidence. */
export const valuesColumn = [
  style({ width: "2.75rem" }),
  style({ width: "22%" }),
  style({ width: "10%" }),
  style({ width: "16%" }),
  style({ width: "25%" }),
] as const;

/** A plan's table: no check per row, the row's number or NEW, then its columns. */
export const rowsColumn = [
  style({ width: 0, padding: 0 }),
  style({ width: "3.5rem" }),
] as const;

/** At a card's head's end: a table's counts (s25-review-plan). */
export const cardEnd = style({
  ...vars.typography.labelSm,
  color: vars.color.text.secondary,
  marginInlineStart: "auto",
  whiteSpace: "nowrap",
});

/** Several parts of a section's head, apart from each other (s25-review .mix). */
export const summaryParts = style({
  display: "inline-flex",
  flexWrap: "wrap",
  justifyContent: "flex-end",
  columnGap: vars.space[200],
  "@media": { [narrowQuery]: { justifyContent: "flex-start" } },
});

export const tableHeadRow = style({
  "@media": { [narrowQuery]: { display: "none" } },
});

export const th = style({
  ...vars.typography.labelSm,
  color: vars.color.text.secondary,
  textAlign: "start",
  padding: vars.space[200],
  borderBlockEnd: `${vars.borderWidth.hairline} solid ${vars.color.border.hairline}`,
});

export const tr = style({
  borderBlockEnd: `${vars.borderWidth.hairline} solid ${vars.color.border.hairline}`,
  "@media": {
    [narrowQuery]: {
      display: "grid",
      gridTemplateColumns: "auto minmax(0, 1fr)",
      gap: vars.space[100],
      padding: vars.space[200],
    },
  },
});

export const td = style({
  padding: vars.space[200],
  verticalAlign: "middle",
  "@media": {
    [narrowQuery]: {
      display: "flex",
      gap: vars.space[100],
      alignItems: "center",
      padding: 0,
      gridColumn: "2",
    },
  },
});

export const tdSelect = style({
  "@media": { [narrowQuery]: { gridColumn: "1", gridRow: "1 / span 6" } },
});

/** On a phone, a value's column name goes before it. */
export const cellLabel = style({
  display: "none",
  "@media": {
    [narrowQuery]: {
      display: "inline",
      ...vars.typography.labelSm,
      color: vars.color.text.secondary,
    },
  },
});

export const tags = style({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: vars.space[100],
});

export const tag = style({
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space[75],
  maxWidth: "18rem",
  paddingInline: vars.space[100],
  borderRadius: vars.radius.pill,
  border: `${vars.borderWidth.hairline} solid ${vars.color.border.hairline}`,
  ...vars.typography.labelSm,
  color: vars.color.text.primary,
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
});

/** ④'s two columns: Checks (Items) on the left, the rest on the right. */
export const result = style({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
  gap: vars.space[400],
  alignItems: "start",
  "@media": { [narrowQuery]: { gridTemplateColumns: "minmax(0, 1fr)" } },
});

export const resultList = style({
  display: "flex",
  flexDirection: "column",
  margin: 0,
  padding: 0,
  listStyle: "none",
});

export const resultRow = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space[200],
  paddingBlock: vars.space[200],
  borderBlockEnd: `${vars.borderWidth.hairline} solid ${vars.color.border.hairline}`,
  "@media": { [narrowQuery]: { flexWrap: "wrap" } },
});

export const resultText = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space[50],
  flex: "1 1 auto",
  minWidth: 0,
});

export const resultEnd = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space[100],
  marginInlineStart: "auto",
  ...vars.typography.labelSm,
  "@media": { [narrowQuery]: { flexBasis: "100%", marginInlineStart: 0 } },
});

/** A row of ④ that opens what it names: the whole row, its arrow at the end. */
export const resultLink = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space[200],
  flex: "1 1 auto",
  minWidth: 0,
  color: "inherit",
  textDecoration: "none",
  cursor: "pointer",
  outline: "none",
  "@media": { [narrowQuery]: { flexWrap: "wrap" } },
  selectors: {
    "&[data-hovered]": { color: vars.color.text.primary },
    "&[data-focus-visible]": {
      outline: `${vars.borderWidth.focusRing} solid ${vars.color.border.focus}`,
      outlineOffset: vars.borderWidth.focusRing,
    },
  },
});

export const resultArrow = style({
  display: "inline-flex",
  flexShrink: 0,
  color: vars.color.text.secondary,
});

/** A count at a row's end ("10 updated"), monospaced as ③'s counts (s25-result). */
export const resultEndNumeric = style({
  fontFamily: vars.font.family.mono,
  fontWeight: vars.typography.body.fontWeight,
  color: vars.color.text.secondary,
});

/** The line under a row's title: what it names, the reason of a check. */
export const resultDetail = style({
  ...vars.typography.caption,
  color: vars.color.text.secondary,
  overflowWrap: "anywhere",
});
