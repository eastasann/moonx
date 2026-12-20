import {
  formatInputMoney,
  formatInputNumber,
  formatInputPercent,
  i18n,
} from "@moonx/i18n";
import {
  type ClassificationInput,
  type Confidence,
  type CostCategory,
  countChars,
  type EconomicsField,
  type ExecutionType,
  type Fau,
  type FauState,
  type ImportAnswerV2,
  type ImportApplyV2,
  type ImportContext,
  type ImportEvidence,
  type ImportNumberV2,
  type ImportRowV2,
  moneySchema,
  type PlanTableRow,
  rateSchema,
  TEXT_LIMITS,
  tableNumberCellSchema,
  tableTextCellSchema,
} from "@moonx/schemas";
import { scopeKeyOfQuestionSection } from "./ai-export-v2";
import {
  type AiField,
  type AiFieldKind,
  type EvidenceReading,
  executionFields,
  fieldByLabel,
  formatFieldValue,
  formatNumberValue,
  isEmptyText,
  labelKey,
  readableFields,
  readEvidence,
  readFau,
  readFieldValue,
  readNumberValue,
  readPercent,
  rowFields,
} from "./ai-fields";
import { type AiRowKind, parseAiId, rowsStartingWith } from "./ai-ids";
import { readAmount, readChoice } from "./ai-import";
import {
  type ImportTargetV2,
  isShownAfterImport,
  type MatchedBlockV2,
  rowsOfKind,
  sectionOfRow,
  textsAfter,
} from "./ai-import-v2";
import { hasText } from "./fau";

// 25 ③ for a validation or plan (design-spec 6.7 ③): each block's change as a draft the
// user edits, held against what the target holds now, with the F/A/U and evidence it
// leaves; and the body of X3 for those to apply. X3 checks all of it again.

/** Why the AI's F/A/U is not taken as it is (design-spec 6.7 ③). */
export type FauNote =
  /** A Fact with no evidence to count: left Unclassified. */
  | "no_evidence"
  | "needs_confidence"
  | "unknown_with_value"
  | "unreadable"
  /** The content changes and the AI gave no F/A/U. */
  | "none_from_ai";

/** One change on ③, as edited. */
export interface DraftV2 {
  target: ImportTargetV2;
  /** "Apply this change": on at first. */
  apply: boolean;
  /** A question's answer as typed; undefined when the block gives none. */
  text?: string;
  /** A table's cells as typed, a row each by column key; the Name column left out. */
  table?: Record<string, string>[];
  /** A row's or number's fields as typed, by key (`amount`, `category`, `value` …). */
  fields: Record<string, string>;
  /** The labels of the fields the block gave that the import drops. */
  ignored: string[];
  /** The F/A/U chosen: the AI's at first. Null sends none. */
  classification: { fau: Fau; confidence: Confidence | null } | null;
  /** Whether the user chose the F/A/U on ③ (then no note of the AI's applies). */
  chosen: boolean;
  /** Why the AI's F/A/U is not taken, as read. */
  fauNote: FauNote | null;
  /** The block gave F/A/U to something without it. */
  ignoredFau: boolean;
  evidence: EvidenceReading[];
}

/** The labels an export writes for the AI to read only: dropped without a word. */
const EXPORT_ONLY = () =>
  new Set(
    [
      "ai:field.question",
      "ai:field.example",
      "ai:v2.field.hint",
      "ai:field.choices",
      "ai:v2.field.maxLength",
      "ai:v2.field.shownWhen",
      "ai:v2.field.usesNumbers",
      "ai:v2.field.columns",
      "ai:v2.field.rule",
      "ai:field.currentAnswer",
    ].map((key) => labelKey(i18n.t(key as never) as unknown as string)),
  );

const t = (key: string, options?: Record<string, unknown>) =>
  i18n.t(key as never, options as never) as unknown as string;

type Question = ImportContext["questions"][number];
type Rows = NonNullable<ImportContext["rows"]>;

/** Whether the place `target` names has F/A/U. */
function hasFau(context: ImportContext, target: ImportTargetV2): boolean {
  switch (target.kind) {
    case "question":
      return (
        context.questions.find((q) => q.questionKey === target.questionKey)
          ?.hasFau ?? false
      );
    case "number":
      return true;
    case "row":
    case "new":
      return target.rowKind === "cost_item";
  }
}

/** Whether the place `target` names takes evidence (design-spec 6.0.3). */
const takesEvidence = (context: ImportContext, target: ImportTargetV2) =>
  hasFau(context, target) ||
  ((target.kind === "row" || target.kind === "new") &&
    (target.rowKind === "competitor" || target.rowKind === "assumption"));

const fieldsOf = (kind: AiRowKind, executionType?: string): AiField[] =>
  kind === "execution_item"
    ? executionType === undefined
      ? readableFields(kind)
      : executionFields(executionType as ExecutionType)
    : rowFields(kind);

/**
 * ③'s first draft of what `matched` writes (design-spec 6.7 ③): its fields by key, the
 * ones the import drops named, and the AI's F/A/U and evidence as read, or why its F/A/U
 * is not taken.
 */
export function draftOf(
  matched: MatchedBlockV2,
  context: ImportContext,
): DraftV2 | null {
  const { block, target } = matched;
  if (target === null) return null;
  const labels = {
    fau: labelKey(t("ai:field.fau")),
    evidence: labelKey(t("ai:field.evidence")),
    value: labelKey(t("ai:v2.field.value")),
  };
  const exportOnly = EXPORT_ONLY();
  const draft: DraftV2 = {
    target,
    apply: true,
    fields: {},
    ignored: [],
    classification: null,
    chosen: false,
    fauNote: null,
    ignoredFau: false,
    evidence: [],
  };
  let fauText: string | null = null;
  const evidence: string[] = [];
  const rowKind =
    target.kind === "row" || target.kind === "new" ? target.rowKind : null;
  const typeField =
    rowKind === "execution_item"
      ? block.fields.find(
          (field) => labelKey(field.label) === labelKey(t("ai:v2.field.type")),
        )
      : undefined;
  const typeOfRow =
    target.kind === "row" && rowKind === "execution_item"
      ? context.rows?.executionItems.find((row) => row.id === target.rowId)
          ?.type
      : typeField === undefined
        ? undefined
        : ((
            readFieldValue(
              executionFields("milestone")[0] as AiField,
              typeField.value,
              {
                currency: null,
              },
            ) as { kind: string; value?: unknown }
          ).value as string | undefined);
  const known = rowKind === null ? [] : fieldsOf(rowKind, typeOfRow);
  for (const { label, value } of block.fields) {
    const key = labelKey(label);
    if (key === labels.fau) {
      fauText = value;
      continue;
    }
    if (key === labels.evidence) {
      evidence.push(value);
      continue;
    }
    if (exportOnly.has(key)) continue;
    if (target.kind === "number" && key === labels.value) {
      draft.fields.value = value;
      continue;
    }
    const field = rowKind === null ? undefined : fieldByLabel(known, label);
    if (field === undefined || !field.importable) {
      // A field of another type of execution item is dropped as unknown too.
      draft.ignored.push(label.trim());
      continue;
    }
    if (field.key === "type" && target.kind === "row") continue;
    if (
      field.key === "name" &&
      target.kind === "row" &&
      target.rowKind === "cost_item"
    ) {
      // A saved cost row keeps its name (only a new row takes one, 6.7 ③): the AI's copy
      // of it goes unsaid, another name is Ignored.
      const name = context.rows?.costItems.find(
        (row) => row.id === target.rowId,
      )?.name;
      if (value.trim() !== (name ?? "").trim())
        draft.ignored.push(label.trim());
      continue;
    }
    draft.fields[field.key] = value;
  }
  if (target.kind === "number" && block.value !== undefined) {
    draft.fields.value = block.value === null ? "" : String(block.value);
  }
  // ③'s inputs show what the import saves: amounts as the app writes them ("₱24,000",
  // "15%"), an "(empty)" as an empty field. A value that does not read stays as typed.
  const currency = currencyOf(context);
  for (const [key, typed] of Object.entries(draft.fields)) {
    if (isEmptyText(typed)) {
      draft.fields[key] = "";
      continue;
    }
    if (target.kind === "number" && key === "value") {
      const reading = readNumberValue(
        target.field as EconomicsField,
        typed,
        currency,
      );
      if (reading.kind === "value" && typeof reading.value === "number") {
        draft.fields.value =
          formatNumberValue(
            target.field as EconomicsField,
            reading.value,
            currency,
          ) ?? typed;
      }
      continue;
    }
    const field = known.find((item) => item.key === key);
    if (
      (field?.kind === "money" || field?.kind === "cost_amount") &&
      !typed.trim().endsWith("%")
    ) {
      const reading = readAmount(typed, currency);
      if (reading.kind === "value") {
        draft.fields[key] = formatInputMoney(reading.value, currency);
      }
    }
  }
  if (target.kind === "question") {
    const question = context.questions.find(
      (q) => q.questionKey === target.questionKey,
    );
    if (question?.answerType === "table" && block.table !== null) {
      Object.assign(draft, tableDraft(question, block.table));
    } else if (block.body !== undefined) {
      draft.text = block.body;
    }
  }
  if (!hasFau(context, target)) {
    draft.ignoredFau = fauText !== null;
  } else if (fauText !== null) {
    const reading = readFau(fauText);
    if (reading.kind === "unreadable") {
      draft.fauNote = "unreadable";
    } else if (reading.fau === "assumption" && reading.confidence === null) {
      draft.fauNote = "needs_confidence";
    } else {
      draft.classification = {
        fau: reading.fau,
        confidence: reading.fau === "assumption" ? reading.confidence : null,
      };
    }
  } else {
    draft.fauNote = "none_from_ai";
  }
  if (takesEvidence(context, target)) {
    draft.evidence = readEvidence(evidence);
  } else if (evidence.length > 0) {
    draft.ignored.push(t("ai:field.evidence"));
  }
  return draft;
}

/** A table block's cells by the question's column keys, Name and unknown columns aside. */
function tableDraft(
  question: Question,
  table: { columns: string[]; rows: string[][] },
): Pick<DraftV2, "table" | "ignored"> {
  const columns =
    question.options?.kind === "table" ? question.options.columns : [];
  const ignored: string[] = [];
  const keyOf = table.columns.map((label) => {
    const column = columns.find((c) => labelKey(c.label) === labelKey(label));
    if (column === undefined) {
      if (label.trim() !== "") ignored.push(label.trim());
      return null;
    }
    return column.key === "name" ? null : column.key;
  });
  return {
    ignored,
    table: table.rows.map((cells) => {
      const row: Record<string, string> = {};
      keyOf.forEach((key, index) => {
        if (key !== null) row[key] = cells[index] ?? "";
      });
      return row;
    }),
  };
}

// ---- Review ----

/** One field of a row on ③: what it holds now and what is typed. */
export interface ReviewedField {
  key: string;
  label: string;
  /** How ③ takes it: a text, a date, a URL, an amount, a choice or choices. */
  kind: AiFieldKind;
  /** A choice's values and their labels, in the app's order. */
  options: { value: string; label: string }[] | null;
  required: boolean;
  /** As the row shows it now; null for none. */
  current: string | null;
  typed: string;
  /** The value X3 gets; undefined while it does not read. */
  value: unknown;
  changed: boolean;
  error: string | null;
}

/** Evidence of a change as ③ shows it and X3 gets it. */
export interface ReviewedEvidence {
  /** Those X3 attaches: not attached already. */
  added: ImportEvidence[];
  /** Tag texts: a log's topic (new ones marked), a URL. */
  tags: { text: string; isNew: boolean }[];
  /** "Evidence not found: {ID}". */
  notFound: string[];
  /** Evidence attached now that counts (research logs not deleted, URLs). */
  kept: number;
}

/** A change held against its target now (design-spec 6.7 ③). */
export interface ReviewedV2 {
  draft: DraftV2;
  /** 13's section or the plan item it is listed under. */
  section: string;
  kind: "question" | "table" | "row" | "new" | "number";
  /** "01 · WHO", "05 · Rent", "06–08 · Price": how ③ and ④ name it. */
  label: string;
  /**
   * A row's own title, as its card heads it: a research log's topic, a competitor's or
   * cost row's name, a statement, an execution item's title. The label elsewhere.
   */
  title: string;
  /** A cost row's table: its card's kind under its name ("Startup"). */
  category: CostCategory | null;
  /** A question's answer now, a number now. */
  current: string | null;
  /** A question's text to write: null clears, undefined keeps. */
  text: string | null | undefined;
  /** A table's rows to write. */
  rows?: PlanTableRow[];
  /** A table: rows now and rows replied. */
  rowCounts?: { now: number; replied: number };
  /** A row's fields that the block gives. */
  fields: ReviewedField[];
  /** A number's value to write: null clears, undefined keeps. */
  value: number | null | undefined;
  isChanged: boolean;
  /** Why it cannot be applied as it is: a field that does not fit, a hidden question. */
  errors: string[];
  /** X3 would refuse it outright: it cannot be checked (a table with fewer rows). */
  isBlocked: boolean;
  /** The F/A/U it leaves, as 11 shows states; null for a target without F/A/U. */
  fauState: FauState | null;
  confidence: Confidence | null;
  fauNote: FauNote | null;
  evidence: ReviewedEvidence;
  /** What X3 is sent for its F/A/U: undefined sends none. */
  classification: ClassificationInput | undefined;
}

const sameText = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? null) === (b ?? null);

/** A validation's or plan's currency, which X2 always gives them (SDD 5.10). */
export function currencyOf(context: ImportContext): string {
  const { currency } = context.target;
  if (currency === null) {
    throw new Error(`No currency for the ${context.target.type}`);
  }
  return currency;
}

const textValue = (typed: string) =>
  typed.trim() === "" || isEmptyText(typed) ? null : typed.trim();

/**
 * The title ② names a matched block by after its ID, as for a question ("[V.01.WHO] WHO",
 * design-spec 6.7 ②): the question's, the number's, the row's, or a new row's own
 * (its topic, name, statement or title). Null for a block on no place.
 */
export function blockTitle(
  matched: MatchedBlockV2,
  context: ImportContext,
): string | null {
  const { target } = matched;
  if (target === null) return null;
  switch (target.kind) {
    case "question":
      return (
        context.questions.find((q) => q.questionKey === target.questionKey)
          ?.title ?? null
      );
    case "number":
      return t(`common:economicsField.${target.field}`);
    case "row": {
      const row =
        context.rows === null
          ? undefined
          : findRow(context.rows, target.rowKind, target.rowId);
      const title = row?.topic ?? row?.name ?? row?.statement ?? row?.title;
      return typeof title === "string" ? title : null;
    }
    case "new": {
      const fields = draftOf(matched, context)?.fields ?? {};
      return textValue(
        fields.topic ?? fields.name ?? fields.statement ?? fields.title ?? "",
      );
    }
  }
}

function reviewQuestion(
  question: Question,
  draft: DraftV2,
  texts: Map<string, { text: string | null }>,
): Pick<
  ReviewedV2,
  | "text"
  | "current"
  | "errors"
  | "isChanged"
  | "rows"
  | "rowCounts"
  | "isBlocked"
> {
  const errors: string[] = [];
  // Hidden by the answers the import leaves (02 OCEAN): left out, and no check puts it
  // back while it stays hidden (design-spec 6.7 ③).
  if (!isShownAfterImport(question, texts)) {
    return {
      current: question.current.text,
      text: draft.text === undefined ? undefined : textValue(draft.text),
      errors: [t("ai:import.match.hidden")],
      isChanged: true,
      isBlocked: true,
      rows: undefined,
      rowCounts: undefined,
    };
  }
  if (question.answerType === "table") {
    return { ...reviewTable(question, draft), current: null, text: undefined };
  }
  let text: string | null | undefined;
  if (draft.text !== undefined) {
    const value = textValue(draft.text);
    if (question.options?.kind === "choice") {
      const choice =
        value === null ? null : readChoice(value, question.options.choices);
      text = value === null ? null : (choice ?? value);
      if (value !== null && choice === null) {
        errors.push(
          t("ai:import.review.choice", {
            choices: question.options.choices.join(", "),
          }),
        );
      }
    } else {
      text = value;
      const max =
        question.answerType === "short_text"
          ? TEXT_LIMITS.short
          : TEXT_LIMITS.long;
      if (value !== null && countChars(value) > max) {
        errors.push(t("ai:v2.read.tooLong", { max }));
      }
    }
  }
  return {
    current: question.current.text,
    text,
    errors,
    isChanged: text !== undefined && !sameText(text, question.current.text),
    isBlocked: false,
  };
}

/** A cell typed for a column of `type`, as P5 takes it. */
function cellValue(
  typed: string,
  type: "text" | "number" | "percent" | "money",
  currency: string | null,
): { value: string | number | null; error: string | null } {
  if (typed.trim() === "" || isEmptyText(typed))
    return { value: null, error: null };
  if (type === "text") {
    const parsed = tableTextCellSchema.safeParse(typed.trim());
    return parsed.success
      ? { value: parsed.data ?? null, error: null }
      : { value: typed, error: parsed.error.issues[0]?.message ?? null };
  }
  const number =
    type === "percent"
      ? readPercent(typed)
      : (() => {
          const reading = readAmount(typed, type === "money" ? currency : null);
          return reading.kind === "value" ? reading.value : null;
        })();
  if (number === null) return { value: typed, error: t("ai:v2.read.number") };
  const rule =
    type === "percent"
      ? rateSchema
      : type === "money"
        ? moneySchema
        : tableNumberCellSchema;
  const parsed = rule.safeParse(number);
  return parsed.success
    ? { value: number, error: null }
    : { value: number, error: parsed.error.issues[0]?.message ?? null };
}

function reviewTable(
  question: Question,
  draft: DraftV2,
): Pick<
  ReviewedV2,
  "errors" | "isChanged" | "rows" | "rowCounts" | "isBlocked"
> {
  const columns =
    question.options?.kind === "table" ? question.options.columns : [];
  const now = question.current.rows ?? [];
  const typed = draft.table ?? [];
  const errors: string[] = [];
  if (typed.length < now.length) {
    return {
      errors: [
        t("ai:v2.read.fewerRows", { replied: typed.length, now: now.length }),
      ],
      isChanged: true,
      rows: [],
      rowCounts: { now: now.length, replied: typed.length },
      isBlocked: true,
    };
  }
  const rows = typed.map((cells, index): PlanTableRow => {
    // A row there now keeps what the reply does not give: Name, removed columns.
    const row: PlanTableRow = { ...(now[index] ?? {}) };
    for (const column of columns) {
      if (column.key === "name") {
        if (now[index] === undefined) row.name = null;
        continue;
      }
      const cell = cells[column.key];
      if (cell === undefined) {
        if (now[index] === undefined) row[column.key] = null;
        continue;
      }
      const { value, error } = cellValue(cell, column.type, null);
      row[column.key] = value;
      if (error !== null) errors.push(`${column.label}: ${error}`);
    }
    return row;
  });
  return {
    errors,
    isChanged: JSON.stringify(rows) !== JSON.stringify(now),
    rows,
    rowCounts: { now: now.length, replied: typed.length },
    isBlocked: false,
  };
}

/** A row of X2 by kind and ID. */
function findRow(rows: Rows, kind: AiRowKind, id: string) {
  return rowsOfKind(rows, kind).find((row) => row.id === id) as
    | (Record<string, unknown> & { id: string; shortId: string })
    | undefined;
}

/** A field's value as the row shows it now. */
function currentOf(
  row: Record<string, unknown> | undefined,
  field: AiField,
  currency: string,
): string | null {
  if (row === undefined) return null;
  if (field.key === "amount") {
    const mode = row.inputMode as "amount" | "percent_of_price";
    return formatFieldValue(
      field,
      mode === "percent_of_price" ? row.percent : row.amount,
      currency,
      mode,
    );
  }
  return formatFieldValue(field, row[field.key], currency);
}

/** Whether a read value is the one there now. */
function sameValue(
  field: AiField,
  value: unknown,
  row: Record<string, unknown> | undefined,
) {
  if (row === undefined) return false;
  if (field.key === "amount") {
    const read = value as { amount?: number; percent?: number } | null;
    if (read === null) {
      return (
        (row.inputMode === "percent_of_price" ? row.percent : row.amount) ===
        null
      );
    }
    return read.percent !== undefined
      ? row.inputMode === "percent_of_price" && row.percent === read.percent
      : row.inputMode === "amount" && row.amount === read.amount;
  }
  const now = row[field.key] ?? null;
  if (Array.isArray(value) && Array.isArray(now)) {
    return [...value].sort().join(",") === [...now].sort().join(",");
  }
  return (value ?? null) === now;
}

function reviewRow(
  context: ImportContext,
  draft: DraftV2,
): Pick<ReviewedV2, "fields" | "errors" | "isChanged"> & {
  category: CostCategory | null;
  executionType: ExecutionType | null;
} {
  const target = draft.target as Extract<
    ImportTargetV2,
    { kind: "row" | "new" }
  >;
  const currency = currencyOf(context);
  const row =
    target.kind === "row" && context.rows !== null
      ? findRow(context.rows, target.rowKind, target.rowId)
      : undefined;
  const errors: string[] = [];
  const isNew = target.kind === "new";
  // A new row's table and type come from its fields; a row there keeps its own.
  const read = (key: string, field: AiField) =>
    readFieldValue(field, draft.fields[key] ?? "", { currency });
  let category = (row?.category as CostCategory | undefined) ?? null;
  let executionType = (row?.type as ExecutionType | undefined) ?? null;
  if (isNew && target.rowKind === "cost_item") {
    const field = rowFields("cost_item")[0] as AiField;
    const reading = read("category", field);
    category =
      reading.kind === "value" ? (reading.value as CostCategory) : null;
    if (category === null) errors.push(t("ai:v2.read.needsCategory"));
  }
  if (isNew && target.rowKind === "execution_item") {
    const field = executionFields("milestone")[0] as AiField;
    const reading = read("type", field);
    executionType =
      reading.kind === "value" ? (reading.value as ExecutionType) : null;
    if (executionType === null) errors.push(t("ai:v2.read.needsType"));
  }
  const known = fieldsOf(target.rowKind, executionType ?? undefined).filter(
    (field) =>
      field.importable && field.key !== "category" && field.key !== "type",
  );
  const fields: ReviewedField[] = [];
  const shape = (field: AiField) => ({
    key: field.key,
    label: field.label(),
    kind: field.kind,
    options:
      field.options === undefined
        ? null
        : field.options.map((value) => ({
            value,
            label: field.optionLabel?.(value) ?? value,
          })),
    required: field.required === true,
  });
  // A new row's card shows every field, those the reply leaves out too (6.7 ③); the title
  // field comes first, as the card is headed by it.
  const ordered = isNew
    ? [
        ...known.filter((field) => field.required),
        ...known.filter((field) => !field.required),
      ]
    : known;
  for (const field of ordered) {
    const typed = draft.fields[field.key];
    if (typed === undefined) {
      if (isNew) {
        const error = field.required ? t("ai:v2.read.required") : null;
        fields.push({
          ...shape(field),
          current: null,
          typed: "",
          value: field.kind === "choices" ? [] : null,
          changed: true,
          error,
        });
        if (error !== null) errors.push(error);
      }
      continue;
    }
    const reading = readFieldValue(field, typed, { currency, category });
    // An empty list of choices is none (`supportsChecks: []`), as the row holds it.
    const none = field.kind === "choices" ? [] : null;
    const value =
      reading.kind === "value"
        ? reading.value
        : reading.kind === "empty"
          ? none
          : undefined;
    const error = reading.kind === "error" ? reading.message : null;
    if (error !== null) errors.push(error);
    fields.push({
      ...shape(field),
      current: currentOf(row, field, currency),
      typed,
      value,
      changed: isNew || !sameValue(field, value, row),
      error,
    });
  }
  return {
    fields,
    errors,
    isChanged: isNew || fields.some((field) => field.changed),
    category,
    executionType,
  };
}

/** Evidence of the change resolved against the target and the reply's new research logs. */
function reviewEvidence(
  context: ImportContext,
  draft: DraftV2,
  newLogs: ReadonlyMap<string, { topic: string; apply: boolean }>,
): ReviewedEvidence {
  const target = draft.target;
  const attached = attachedEvidence(context, target);
  const kept = attached.filter(
    (piece) => piece.kind === "url" || piece.researchLog?.deleted === false,
  ).length;
  const added: ImportEvidence[] = [];
  const tags: { text: string; isNew: boolean }[] = [];
  const notFound: string[] = [];
  const logs = context.rows?.researchLog ?? [];
  // A piece the AI listed twice is attached and shown once, as M2 would have it.
  const seen = new Set<string>();
  const once = (key: string) => {
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  for (const piece of draft.evidence) {
    if (piece.kind === "unknown") {
      notFound.push(piece.text);
      continue;
    }
    if (piece.kind === "url") {
      if (!once(`url:${piece.url}`)) continue;
      if (!attached.some((a) => a.kind === "url" && a.url === piece.url)) {
        added.push({ url: piece.url, note: piece.note });
      }
      tags.push({ text: shortUrl(piece.url), isNew: false });
      continue;
    }
    const id = parseAiId(piece.id);
    if (id.kind === "new" && id.rowKind === "research_log_entry") {
      const log = newLogs.get(id.ref);
      if (log === undefined) {
        notFound.push(piece.id);
      } else if (log.apply && once(`new:${id.ref}`)) {
        added.push({ newResearchLog: id.ref });
        tags.push({ text: log.topic, isNew: true });
      }
      continue;
    }
    // A log by the start of its UUID, at least as many digits as the export writes.
    const [log, ...others] =
      id.kind === "row" && id.rowKind === "research_log_entry"
        ? rowsStartingWith(logs, id.hex)
        : [];
    if (log === undefined || others.length > 0) {
      notFound.push(piece.id);
      continue;
    }
    if (!once(`log:${log.id}`)) continue;
    if (!attached.some((a) => a.researchLog?.id === log.id)) {
      added.push({ researchLogId: log.id });
    }
    tags.push({ text: log.topic, isNew: false });
  }
  return { added, tags, notFound, kept };
}

/** The evidence attached to the place `target` names now. */
function attachedEvidence(context: ImportContext, target: ImportTargetV2) {
  if (target.kind === "question") {
    return (
      context.questions.find((q) => q.questionKey === target.questionKey)
        ?.current.classification?.evidence ?? []
    );
  }
  if (target.kind === "number") {
    return (
      context.numbers?.find((n) => n.fieldKey === target.field)?.classification
        .evidence ?? []
    );
  }
  if (target.kind === "new" || context.rows === null) return [];
  if (target.rowKind === "cost_item") {
    return (
      context.rows.costItems.find((row) => row.id === target.rowId)
        ?.classification.evidence ?? []
    );
  }
  if (target.rowKind === "competitor") {
    return (
      context.rows.competitors.find((row) => row.id === target.rowId)
        ?.evidence ?? []
    );
  }
  if (target.rowKind === "assumption") {
    return (
      context.rows.assumptions.find((row) => row.id === target.rowId)
        ?.evidence ?? []
    );
  }
  return [];
}

/** A URL as a tag shows it: no scheme or "www.", the middle cut when long (design-spec 6.7 ③). */
export function shortUrl(url: string): string {
  const bare = url.replace(/^https?:\/\//iu, "").replace(/^www\./iu, "");
  if (bare.length <= 40) return bare;
  const [host = "", ...path] = bare.split("/");
  const last = path.at(-1) ?? "";
  return `${host}/…/${last}`.slice(0, 60);
}

/** The F/A/U a change leaves and what X3 is sent for it (design-spec 6.7 ③). */
function reviewFau(
  draft: DraftV2,
  has: boolean,
  facts: {
    hasValue: boolean;
    isChanged: boolean;
    evidence: number;
    current: {
      fau: Fau | null;
      confidence: Confidence | null;
      state: FauState;
    } | null;
  },
): Pick<ReviewedV2, "fauState" | "confidence" | "fauNote" | "classification"> {
  if (!has) {
    return {
      fauState: null,
      confidence: null,
      fauNote: null,
      classification: undefined,
    };
  }
  const chosen = draft.classification;
  if (chosen === null) {
    const note = draft.chosen ? null : draft.fauNote;
    if (note === "none_from_ai" && !facts.isChanged) {
      // Nothing changes: the item keeps its F/A/U.
      return {
        fauState:
          facts.current?.state ?? (facts.hasValue ? "unclassified" : "empty"),
        confidence: facts.current?.confidence ?? null,
        fauNote: null,
        classification: undefined,
      };
    }
    return {
      fauState: facts.hasValue ? "unclassified" : "empty",
      confidence: null,
      fauNote: note,
      // A changed value goes Unclassified on its own; one that stays needs the null.
      classification: facts.isChanged ? undefined : { fau: null },
    };
  }
  if (chosen.fau === "fact" && facts.evidence === 0) {
    return {
      fauState: facts.hasValue ? "unclassified" : "empty",
      confidence: null,
      fauNote: "no_evidence",
      classification: facts.isChanged ? undefined : { fau: null },
    };
  }
  // A number or cost row that is Unknown has no value; a text answer may say what is not
  // known (design-spec 6.0.3).
  const holdsAmount =
    draft.target.kind === "number" ||
    (draft.target.kind === "row" && draft.target.rowKind === "cost_item") ||
    (draft.target.kind === "new" && draft.target.rowKind === "cost_item");
  if (
    chosen.fau === "unknown" &&
    facts.hasValue &&
    holdsAmount &&
    !draft.chosen
  ) {
    return {
      fauState: "unclassified",
      confidence: null,
      fauNote: "unknown_with_value",
      classification: facts.isChanged ? undefined : { fau: null },
    };
  }
  if (!facts.hasValue && chosen.fau !== "unknown") {
    return {
      fauState: "empty",
      confidence: null,
      fauNote: null,
      classification: undefined,
    };
  }
  return {
    fauState: chosen.fau,
    confidence: chosen.confidence,
    fauNote: null,
    classification: { fau: chosen.fau, confidence: chosen.confidence },
  };
}

const sameClassification = (
  sent: ClassificationInput | undefined,
  current: { fau: Fau | null; confidence: Confidence | null } | null,
) =>
  sent === undefined ||
  ((sent.fau ?? null) === (current?.fau ?? null) &&
    (sent.confidence ?? null) === (current?.confidence ?? null));

/**
 * Every draft held against `context` (design-spec 6.7 ③): what each writes, whether it
 * changes anything, what keeps it from being applied, and the F/A/U and evidence it
 * leaves. Display conditions are decided on the answers the checked drafts write.
 */
export function reviewDrafts(
  context: ImportContext,
  drafts: readonly DraftV2[],
): ReviewedV2[] {
  const currency = currencyOf(context);
  const newLogs = new Map(
    drafts.flatMap((draft) =>
      draft.target.kind === "new" &&
      draft.target.rowKind === "research_log_entry"
        ? [
            [
              draft.target.ref,
              {
                topic: textValue(draft.fields.topic ?? "") ?? draft.target.ref,
                apply: draft.apply,
              },
            ] as const,
          ]
        : [],
    ),
  );
  const applied: MatchedBlockV2[] = drafts.flatMap((draft) =>
    draft.apply && draft.target.kind === "question" && draft.text !== undefined
      ? [
          {
            status: "matched" as const,
            target: draft.target,
            block: {
              index: 0,
              id: null,
              fields: [],
              body: draft.text,
              table: null,
            },
          },
        ]
      : [],
  );
  const texts = textsAfter(context, applied);
  return drafts.map((draft): ReviewedV2 => {
    const { target } = draft;
    const evidence = reviewEvidence(context, draft, newLogs);
    const count = evidence.kept + evidence.added.length;
    if (target.kind === "question") {
      const question = context.questions.find(
        (q) => q.questionKey === target.questionKey,
      );
      if (question === undefined) {
        // The template lost it since ② (a migration): it stays, with why, and is not
        // applied (design-spec 6.7 ③).
        return {
          draft,
          section: "",
          kind: "question",
          label: target.questionKey,
          title: target.questionKey,
          category: null,
          current: null,
          text: undefined,
          fields: [],
          value: undefined,
          errors: [t("ai:import.review.gone")],
          isBlocked: true,
          fauState: null,
          confidence: null,
          fauNote: null,
          classification: undefined,
          evidence,
          isChanged: true,
        };
      }
      const reviewed = reviewQuestion(question, draft, texts);
      const after =
        reviewed.text === undefined ? question.current.text : reviewed.text;
      const current = question.current.classification;
      const fau = reviewFau(draft, question.hasFau, {
        hasValue: hasText(after),
        isChanged: reviewed.isChanged,
        evidence: count,
        current,
      });
      const section =
        context.target.type === "validation"
          ? scopeKeyOfQuestionSection(question.sectionKey)
          : question.sectionKey;
      return {
        draft,
        section,
        kind: question.answerType === "table" ? "table" : "question",
        // A plan's sub-item and table are named by their item (design-spec 6.7 ④).
        label: t("ai:import.review.code", {
          section: question.sectionKey,
          title:
            context.target.type === "business_plan"
              ? (context.sections.find((s) => s.key === question.sectionKey)
                  ?.title ?? question.title)
              : question.title,
        }),
        title: question.title,
        category: null,
        value: undefined,
        fields: [],
        ...reviewed,
        ...fau,
        evidence,
        isChanged:
          reviewed.isChanged ||
          evidence.added.length > 0 ||
          !sameClassification(fau.classification, current),
      };
    }
    if (target.kind === "number") {
      const number = context.numbers?.find((n) => n.fieldKey === target.field);
      const typed = draft.fields.value;
      const reading =
        typed === undefined
          ? undefined
          : readNumberValue(target.field as EconomicsField, typed, currency);
      const value =
        reading === undefined
          ? undefined
          : reading.kind === "value"
            ? (reading.value as number)
            : reading.kind === "empty"
              ? null
              : undefined;
      const changed = value !== undefined && value !== (number?.value ?? null);
      const after = value === undefined ? (number?.value ?? null) : value;
      const current = number?.classification ?? null;
      const fau = reviewFau(draft, true, {
        hasValue: after !== null,
        isChanged: changed,
        evidence: count,
        current,
      });
      return {
        draft,
        section: "06-08",
        kind: "number",
        label: t("ai:v2.review.rowLabel", {
          section: "06–08",
          title: t(`common:economicsField.${target.field}`),
        }),
        title: t(`common:economicsField.${target.field}`),
        category: null,
        current: formatNumberValue(
          target.field as EconomicsField,
          number?.value ?? null,
          currency,
        ),
        text: undefined,
        fields: [],
        value,
        errors: reading?.kind === "error" ? [reading.message] : [],
        isBlocked: false,
        ...fau,
        evidence,
        isChanged:
          changed ||
          evidence.added.length > 0 ||
          !sameClassification(fau.classification, current),
      };
    }
    const rowKind = target.rowKind;
    const row =
      target.kind === "row" && context.rows !== null
        ? findRow(context.rows, rowKind, target.rowId)
        : undefined;
    const reviewed = reviewRow(context, draft);
    const amount = reviewed.fields.find((field) => field.key === "amount");
    const hasValue =
      amount === undefined
        ? row !== undefined &&
          ((row.inputMode === "percent_of_price" ? row.percent : row.amount) ??
            null) !== null
        : amount.value !== null && amount.value !== undefined;
    const current =
      rowKind === "cost_item" && row !== undefined
        ? (row.classification as {
            fau: Fau | null;
            confidence: Confidence | null;
            state: FauState;
          })
        : null;
    const fau = reviewFau(draft, rowKind === "cost_item", {
      hasValue,
      isChanged: amount?.changed ?? false,
      evidence: count,
      current,
    });
    const section =
      sectionOfRow(context, rowKind, reviewed.executionType) ?? "";
    const title =
      target.kind === "new"
        ? (textValue(
            draft.fields.topic ??
              draft.fields.name ??
              draft.fields.statement ??
              draft.fields.title ??
              "",
          ) ?? target.ref)
        : String(
            row?.topic ??
              row?.name ??
              row?.statement ??
              row?.title ??
              row?.shortId ??
              "",
          );
    return {
      draft,
      section,
      kind: target.kind === "new" ? "new" : "row",
      label: t("ai:v2.review.rowLabel", { section, title }),
      title,
      category: rowKind === "cost_item" ? reviewed.category : null,
      current: null,
      text: undefined,
      value: undefined,
      fields: reviewed.fields,
      errors: reviewed.errors,
      isBlocked: false,
      ...fau,
      evidence,
      isChanged:
        reviewed.isChanged ||
        evidence.added.length > 0 ||
        !sameClassification(fau.classification, current),
    };
  });
}

/** Whether a reviewed change can be applied as it is. */
export const isApplicable = (reviewed: ReviewedV2) =>
  !reviewed.isBlocked && reviewed.errors.length === 0;

/** The changes X3 gets: checked, changing something, applicable. */
export const toApply = (reviewed: readonly ReviewedV2[]) =>
  reviewed.filter(
    (item) => item.draft.apply && item.isChanged && !item.isBlocked,
  );

/**
 * The body of X3 for `reviewed` (SDD 5.10 ImportApplyV2): each change with the version
 * ③ read it at, rows by their UUIDs (X3 reads no export ID).
 */
export function applyBody(
  context: ImportContext,
  reviewed: readonly ReviewedV2[],
): ImportApplyV2 {
  const answers: ImportAnswerV2[] = [];
  const rows: ImportRowV2[] = [];
  const numbers: ImportNumberV2[] = [];
  for (const item of toApply(reviewed)) {
    const { target } = item.draft;
    const evidence =
      item.evidence.added.length > 0 ? { evidence: item.evidence.added } : {};
    const classification =
      item.classification === undefined
        ? {}
        : { classification: item.classification };
    if (target.kind === "question") {
      const question = context.questions.find(
        (q) => q.questionKey === target.questionKey,
      ) as Question;
      answers.push({
        questionKey: question.questionKey,
        ...(item.kind === "table"
          ? { rows: item.rows ?? [] }
          : item.text === undefined
            ? {}
            : { text: item.text }),
        ...classification,
        ...evidence,
        baseLockVersion: question.current.lockVersion,
      });
      continue;
    }
    if (target.kind === "number") {
      const number = context.numbers?.find((n) => n.fieldKey === target.field);
      numbers.push({
        field: target.field as EconomicsField,
        value: item.value === undefined ? (number?.value ?? null) : item.value,
        ...classification,
        ...evidence,
        baseLockVersion: number?.lockVersion ?? 0,
      });
      continue;
    }
    const row =
      target.kind === "new" || context.rows === null
        ? undefined
        : findRow(context.rows, target.rowKind, target.rowId);
    const fields: Record<string, unknown> = {};
    for (const field of item.fields) {
      if (!field.changed || field.value === undefined) continue;
      if (field.key === "amount") {
        const read = field.value as {
          amount?: number;
          percent?: number;
        } | null;
        if (read === null) {
          // Cleared: the value the row's mode shows becomes Empty (V8).
          if (row?.inputMode === "percent_of_price") fields.percent = null;
          else fields.amount = null;
        } else if (read.percent !== undefined) {
          fields.inputMode = "percent_of_price";
          fields.percent = read.percent;
        } else {
          fields.inputMode = "amount";
          fields.amount = read.amount;
        }
        continue;
      }
      fields[field.key] = field.value;
    }
    if (target.kind === "new") {
      const category =
        target.rowKind === "cost_item"
          ? (
              readFieldValue(
                rowFields("cost_item")[0] as AiField,
                item.draft.fields.category ?? "",
                { currency: null },
              ) as { value?: unknown }
            ).value
          : undefined;
      const executionType =
        target.rowKind === "execution_item"
          ? (
              readFieldValue(
                executionFields("milestone")[0] as AiField,
                item.draft.fields.type ?? "",
                { currency: null },
              ) as { value?: unknown }
            ).value
          : undefined;
      rows.push({
        kind: target.rowKind,
        newRef: target.ref,
        ...(category === undefined
          ? {}
          : { category: category as CostCategory }),
        ...(executionType === undefined
          ? {}
          : { executionType: executionType as ExecutionType }),
        fields,
        ...classification,
        ...evidence,
      });
      continue;
    }
    rows.push({
      kind: target.rowKind,
      id: target.rowId,
      baseLockVersion: (row?.lockVersion as number | undefined) ?? 0,
      fields,
      ...classification,
      ...evidence,
    });
  }
  return {
    version: 2,
    target: {
      type: context.target.type as "validation" | "business_plan",
      id: context.target.id,
    },
    answers,
    rows,
    numbers,
  };
}

/** A cell as a table's input shows it: numbers grouped, a rate as a percent. */
export function cellText(
  value: string | number | null | undefined,
  type: "text" | "number" | "percent" | "money",
  currency: string,
): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (type === "money") return formatInputMoney(value, currency);
  if (type === "percent") return formatInputPercent(value);
  return formatInputNumber(value);
}
