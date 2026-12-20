import { ChevronDown, ChevronRight, TriangleAlert } from "lucide-react";
import { type ReactNode, useId } from "react";
import { Link as AriaLink } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { IconSlot } from "../internal/IconSlot";
import * as styles from "./ImportReview.css";

// 25 ③ and ④ for a validation or plan (design-spec 6.7, s25-review.html and
// s25-result.html): what a screen puts together from the changes of one import.

export interface ImportGroupProps {
  /** The Checkbox that checks the group's changes at once. */
  select?: ReactNode;
  /** "01 Customer & Problem". */
  title: string;
  /** "10 changes", "3 new · 1 updated", monospaced beside the title. */
  count: string;
  /** At the end of the head (on a phone, under it): "5 Fact · 3 Assumption". */
  summary?: ReactNode;
  isExpanded: boolean;
  onExpandedChange: (isExpanded: boolean) => void;
  children: ReactNode;
}

/**
 * One section (an item of a plan) of ③: a head that checks and folds the changes under
 * it, their counts and what they hold.
 */
export function ImportGroup({
  select,
  title,
  count,
  summary,
  isExpanded,
  onExpandedChange,
  children,
}: ImportGroupProps) {
  const bodyId = useId();
  return (
    <section className={styles.group} aria-label={title}>
      <div className={styles.groupHead}>
        {select}
        <button
          type="button"
          className={styles.groupToggle}
          aria-expanded={isExpanded}
          aria-controls={bodyId}
          onClick={() => onExpandedChange(!isExpanded)}
        >
          {isExpanded ? (
            <ChevronDown aria-hidden size={16} />
          ) : (
            <ChevronRight aria-hidden size={16} />
          )}
          <h2 className={styles.groupTitle}>{title}</h2>
          <span className={styles.count}>{count}</span>
        </button>
        {summary !== undefined && (
          <span className={styles.groupSummary}>{summary}</span>
        )}
      </div>
      <div id={bodyId} className={styles.groupBody} hidden={!isExpanded}>
        {isExpanded && children}
      </div>
    </section>
  );
}

/** The parts of a section's head after its count, each apart ("OCEAN: Mixed …", "8 Fact"). */
export function ImportSummaryParts({ children }: { children: ReactNode }) {
  return <span className={styles.summaryParts}>{children}</span>;
}

/** Text in the color of what needs the user ("2 need evidence"). */
export function ImportNotice({ children }: { children: ReactNode }) {
  return <span className={styles.notice}>{children}</span>;
}

/**
 * A warning under a change, its icon before amber text: a Fact the AI gave no evidence,
 * a research log unchecked that others cited (s25-review .warnline).
 */
export function ImportWarning({ children }: { children: ReactNode }) {
  return (
    <p className={styles.warning}>
      <span className={styles.warningIcon} aria-hidden="true">
        <IconSlot size="S">
          <TriangleAlert />
        </IconSlot>
      </span>
      <span>{children}</span>
    </p>
  );
}

/** "NEW" (a row the import adds) or "Updated" (one it changes). */
export function ImportMark({ kind }: { kind: "new" | "updated" }) {
  const { t } = useTranslation(["components"]);
  return (
    <span className={`${styles.mark} ${kind === "new" ? styles.markNew : ""}`}>
      {t(`components:importReview.${kind}`)}
    </span>
  );
}

export interface ImportCardProps {
  select?: ReactNode;
  /** The mark before the title. */
  mark?: ReactNode;
  /** A question's code before its question ("01 · PROOF"), in small monospace. */
  code?: string;
  /** A research log's topic, a competitor's name, a statement, a title. */
  title: ReactNode;
  /** At the head's end: a table's "1 updated · 1 new row". */
  end?: ReactNode;
  children?: ReactNode;
}

/** One row of ③ the import adds or changes: its head, then its fields. */
export function ImportCard({
  select,
  mark,
  code,
  title,
  end,
  children,
}: ImportCardProps) {
  return (
    <article className={styles.card}>
      <div className={styles.cardHead}>
        {select}
        {mark}
        <h3 className={styles.cardTitle}>
          {code !== undefined && (
            <span className={styles.cardCode}>{code}</span>
          )}
          {title}
        </h3>
        {end !== undefined && <span className={styles.cardEnd}>{end}</span>}
      </div>
      {children !== undefined && (
        <div className={styles.cardBody}>{children}</div>
      )}
    </article>
  );
}

/** A row's fields as label and value, the values one under the other on a phone. */
export function ImportFields({ children }: { children: ReactNode }) {
  return <div className={styles.fields}>{children}</div>;
}

export interface ImportFieldProps {
  label: string;
  /** For an updated row: what the field holds now, struck through before "→". */
  before?: string | null;
  children: ReactNode;
}

/** One field of an ImportFields: its label, then its value (an input or text). */
export function ImportField({ label, before, children }: ImportFieldProps) {
  return (
    <>
      <span className={styles.fieldLabel}>{label}</span>
      <span className={styles.fieldValue}>
        {before != null && before !== "" && (
          <>
            <span className={styles.struck}>{before}</span>
            <span aria-hidden>→</span>
          </>
        )}
        {children}
      </span>
    </>
  );
}

export interface ImportTableProps {
  "aria-label": string;
  /**
   * `values`: the costs or numbers of ③ (row, current, imported, F/A/U, evidence) in
   * fixed columns. `rows`: a plan's table, its columns sharing the card's width after the
   * row's number. @default "auto"
   */
  layout?: "auto" | "values" | "rows";
  columns: readonly { key: string; label: string }[];
  rows: readonly {
    id: string;
    select?: ReactNode;
    cells: Readonly<Record<string, ReactNode>>;
  }[];
}

/**
 * The table of costs and numbers in ③: each row checked on its own, its values
 * in columns, a value with its column's name on a phone.
 */
export function ImportTable({
  columns,
  rows,
  layout = "auto",
  ...props
}: ImportTableProps) {
  const widthOf = (index: number) =>
    layout === "values"
      ? (styles.valuesColumn[index] ?? "")
      : layout === "rows"
        ? (styles.rowsColumn[index] ?? "")
        : "";
  return (
    <table
      className={`${styles.table} ${layout === "auto" ? "" : styles.valuesTable}`}
      aria-label={props["aria-label"]}
    >
      <thead>
        <tr className={styles.tableHeadRow}>
          <th className={`${styles.th} ${widthOf(0)}`}>
            <span className={styles.cellLabel} />
          </th>
          {columns.map((column, index) => (
            <th
              key={column.key}
              scope="col"
              className={`${styles.th} ${widthOf(index + 1)}`}
            >
              {column.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id} className={styles.tr}>
            <td className={`${styles.td} ${styles.tdSelect}`}>{row.select}</td>
            {columns.map((column) => (
              <td key={column.key} className={styles.td}>
                <span className={styles.cellLabel}>{column.label}</span>
                {row.cells[column.key]}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Evidence as tags: a research log by its topic (a new one marked), a URL shortened. */
export function EvidenceTags({
  tags,
}: {
  tags: readonly { text: string; isNew: boolean }[];
}) {
  return (
    <span className={styles.tags}>
      {tags.map((tag, index) => (
        <span
          // A log may be cited twice; the place keeps the tags apart.
          // biome-ignore lint/suspicious/noArrayIndexKey: the list is rebuilt whole
          key={index}
          className={styles.tag}
          title={tag.text}
        >
          {tag.isNew && <ImportMark kind="new" />}
          {tag.text}
        </span>
      ))}
    </span>
  );
}

/** ④: Checks (or Items) beside what still needs the user and the sections. */
export function ImportResult({
  main,
  aside,
}: {
  main: ReactNode;
  aside: ReactNode;
}) {
  return (
    <div className={styles.result}>
      <div>{main}</div>
      <div>{aside}</div>
    </div>
  );
}

export interface ImportResultRowProps {
  /** The mark at the start: a MoonGlyph, a diamond, an icon. */
  mark?: ReactNode;
  title: ReactNode;
  detail?: ReactNode;
  /** At the end: before → after, a count. */
  end?: ReactNode;
  /** The end is a count ("10 updated"): small monospace, as ③'s counts. */
  isEndNumeric?: boolean;
  /** Where the row opens: the whole row is a link, an arrow at its end. */
  href?: string;
}

/** A list of ④'s rows. */
export function ImportResultList({ children }: { children: ReactNode }) {
  return <ul className={styles.resultList}>{children}</ul>;
}

/**
 * One row of ④ (design-spec 6.7 ④): a mark, what it is and why, and at the end a change
 * or a count; with `href`, the whole row opens the place to fix it.
 */
export function ImportResultRow({
  mark,
  title,
  detail,
  end,
  isEndNumeric = false,
  href,
}: ImportResultRowProps) {
  const body = (
    <>
      {mark}
      <span className={styles.resultText}>
        <span>{title}</span>
        {detail !== undefined && detail !== null && (
          <span className={styles.resultDetail}>{detail}</span>
        )}
      </span>
      {end !== undefined && (
        <span
          className={`${styles.resultEnd} ${isEndNumeric ? styles.resultEndNumeric : ""}`}
        >
          {end}
        </span>
      )}
      {href !== undefined && (
        <span className={styles.resultArrow} aria-hidden="true">
          <ChevronRight size={16} />
        </span>
      )}
    </>
  );
  return (
    <li className={styles.resultRow}>
      {href === undefined ? (
        body
      ) : (
        <AriaLink href={href} className={styles.resultLink}>
          {body}
        </AriaLink>
      )}
    </li>
  );
}
