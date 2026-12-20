import type { AiRowKind, EconomicsField } from "@moonx/schemas";

// The IDs the export of 24 gives rows and numbers, which an AI copies into its reply
// (design-spec 6.6). They live only in the export and on 25 ②: 25 turns them back into
// UUIDs before X3, which never reads them (SDD 5.10).

export type { AiRowKind };

/** The rows an import adds or updates, and the prefix of their IDs. */
export const ROW_PREFIXES = {
  research_log_entry: "RL",
  competitor: "CP",
  assumption: "AS",
  risk: "RK",
  cost_item: "CO",
  execution_item: "EX",
} as const satisfies Record<AiRowKind, string>;

const KIND_OF_PREFIX = new Map<string, AiRowKind>(
  Object.entries(ROW_PREFIXES).map(([kind, prefix]) => [
    prefix,
    kind as AiRowKind,
  ]),
);

/** The prefix of a number's ID: `NU.SELLING_PRICE`. */
export const NUMBER_PREFIX = "NU";

/** How many hex digits of a UUID an ID starts with, and how many when 8 do not tell rows apart. */
const SHORT_DIGITS = 8;
const LONG_DIGITS = 12;

const hexOf = (uuid: string) => uuid.replaceAll("-", "").toUpperCase();

/** One row as its ID is made: a cost row of the template has its key. */
export interface IdentifiedRow {
  id: string;
  /** A cost row's template key (`initial.permits`); null for any other row. */
  templateKey?: string | null;
}

/**
 * The export's ID of each of `rows`, all of one `kind` in the validation or plan, by
 * UUID (design-spec 6.6): `{prefix}.{first 8 hex digits}`, or 12 for the whole kind when
 * two rows share their first 8. A cost row of the template is `CO.` and its key
 * (`CO.INITIAL.PERMITS`), unless two rows hold that key, which then take the UUID form.
 * X1 and X2 both call this, on every row of the kind rather than those in a scope, so
 * the IDs of an export are those 25 matches against.
 */
export function rowShortIds(
  kind: AiRowKind,
  rows: readonly IdentifiedRow[],
): Map<string, string> {
  const prefix = ROW_PREFIXES[kind];
  const heads = new Map<string, number>();
  for (const row of rows) {
    const head = hexOf(row.id).slice(0, SHORT_DIGITS);
    heads.set(head, (heads.get(head) ?? 0) + 1);
  }
  const digits = [...heads.values()].some((count) => count > 1)
    ? LONG_DIGITS
    : SHORT_DIGITS;
  const keys = new Map<string, number>();
  for (const row of rows) {
    if (row.templateKey != null) {
      keys.set(row.templateKey, (keys.get(row.templateKey) ?? 0) + 1);
    }
  }
  return new Map(
    rows.map((row) => {
      const key = row.templateKey;
      if (kind === "cost_item" && key != null && keys.get(key) === 1) {
        return [row.id, `${prefix}.${key.toUpperCase()}`];
      }
      return [row.id, `${prefix}.${hexOf(row.id).slice(0, digits)}`];
    }),
  );
}

/** The export's ID of a number of 18: `NU.SELLING_PRICE`. */
export const numberShortId = (field: EconomicsField) =>
  `${NUMBER_PREFIX}.${field.toUpperCase()}`;

/** What an ID of a reply names, before it is matched against the target (25 ②). */
export type ParsedAiId =
  /** A row the export listed: the hex digits its UUID starts with. */
  | { kind: "row"; rowKind: AiRowKind; hex: string }
  /** A cost row of the template by its key (`CO.INITIAL.PERMITS`), upper case. */
  | { kind: "cost_template"; key: string }
  /** A row to add: `NEW_1` within its kind. */
  | { kind: "new"; rowKind: AiRowKind; ref: string }
  /** A number of 18, by its field key in lower case. */
  | { kind: "number"; field: string }
  /** Anything else: a question or sub-item ID, or none the app gives. */
  | { kind: "question"; key: string };

const NEW_REF = /^NEW_\d+$/u;
const HEX = /^[0-9A-F]+$/u;

/**
 * What the upper-cased `id` of a reply names (design-spec 6.7 ②). The prefixes are the
 * export's; an ID without one of them is a question ID for the target to look up.
 */
export function parseAiId(id: string): ParsedAiId {
  const dot = id.indexOf(".");
  const prefix = dot === -1 ? id : id.slice(0, dot);
  const rest = dot === -1 ? "" : id.slice(dot + 1);
  if (prefix === NUMBER_PREFIX && rest !== "") {
    return { kind: "number", field: rest.toLowerCase() };
  }
  const rowKind = KIND_OF_PREFIX.get(prefix);
  if (rowKind === undefined || rest === "")
    return { kind: "question", key: id };
  if (NEW_REF.test(rest)) return { kind: "new", rowKind, ref: rest };
  if (HEX.test(rest) && rest.length >= SHORT_DIGITS) {
    return { kind: "row", rowKind, hex: rest };
  }
  if (rowKind === "cost_item") return { kind: "cost_template", key: rest };
  return { kind: "question", key: id };
}

/**
 * The rows of `rows` whose UUID starts with `hex` (design-spec 6.7 ②): by the start
 * rather than the length, so an ID still names its row after rows added since the export
 * made the IDs of its kind longer.
 */
export const rowsStartingWith = <T extends { id: string }>(
  rows: readonly T[],
  hex: string,
): T[] => rows.filter((row) => hexOf(row.id).startsWith(hex));
