import { formatInputMoney, formatInputNumber, i18n, LOCALE } from "@moonx/i18n";
import {
  type AiRowKind,
  type CostCategory,
  canReduceSchema,
  competitorTypeSchema,
  confidenceSchema,
  costCategorySchema,
  dateInputSchema,
  type EconomicsField,
  EXECUTION_COLUMNS,
  type ExecutionType,
  economicsValueSchemas,
  executionTypeSchema,
  type Fau,
  launchTimingSchema,
  longTextSchema,
  moneySchema,
  requiredLongTextSchema,
  requiredShortTextSchema,
  shortTextSchema,
  sourceTypeSchema,
  supportsCheckSchema,
  TEXT_LIMITS,
  urlSchema,
} from "@moonx/schemas";
import { readAmount } from "./ai-import";

// The fields of the rows and numbers the v2 export writes and 25 reads back (design-spec
// 6.6・6.7): their labels, how a value is written, and how a reply's text is read. The
// labels are the app's own, so an AI and the user see the same names.

/** How a field's value is written and read. */
export type AiFieldKind =
  | "short"
  | "long"
  | "date"
  | "url"
  | "money"
  /** A variable cost row's amount: a % of the price when it ends in "%" (design-spec 6.7). */
  | "cost_amount"
  | "choice"
  | "choices";

/** One field of a row as the export writes it. */
export interface AiField {
  /** The API's name for it (V6, V8, V10, V14, P9), or `category`, `type`, `amount`. */
  key: string;
  label: () => string;
  kind: AiFieldKind;
  /** The values of a choice and their labels. */
  options?: readonly string[];
  optionLabel?: (value: string) => string;
  /** False: written for the AI to read, but an import drops it ("Ignored"). */
  importable: boolean;
  /** A new row needs it. */
  required?: boolean;
  /** Other labels a reply may use for it: what 22 shows it as, by execution type. */
  aliases?: () => string[];
}

const t = (key: string, options?: Record<string, unknown>) =>
  i18n.t(key as never, options as never) as unknown as string;

const choice = (
  key: string,
  label: string,
  schema: { options: readonly string[] },
  group: string,
  importable = true,
): AiField => ({
  key,
  label: () => t(label),
  kind: "choice",
  options: schema.options,
  optionLabel: (value) => t(`${group}.${value}`),
  importable,
});

const text = (
  key: string,
  label: string,
  kind: "short" | "long",
  required = false,
): AiField => ({
  key,
  label: () => t(label),
  kind,
  importable: true,
  required,
});

/** The cost row's table as a reply names it (`**Category:** Startup`). */
export const costCategoryLabel = (category: CostCategory) =>
  t(`ai:v2.category.${category}`);

/** An execution item's type as a reply names it (`**Type:** Milestone`). */
export const executionTypeLabel = (type: ExecutionType) =>
  t(`ai:v2.executionType.${type}`);

/** The labels 22 shows `column` with, one per execution type that has it. */
const labelsOf22 = (column: "title" | "dueDate"): string[] =>
  executionTypeSchema.options.flatMap((type) =>
    column === "title" || EXECUTION_COLUMNS[type].includes(column)
      ? [t(`plans:execution.field.${type}.${column}`)]
      : [],
  );

const EXECUTION_FIELDS: Record<string, AiField> = {
  dueDate: {
    key: "dueDate",
    label: () => t("ai:v2.field.due"),
    kind: "date",
    importable: true,
    aliases: () => labelsOf22("dueDate"),
  },
  goal: text("goal", "plans:execution.field.milestone.goal", "long"),
  exitCondition: text(
    "exitCondition",
    "plans:execution.field.milestone.exitCondition",
    "long",
  ),
  launchTiming: choice(
    "launchTiming",
    "plans:execution.field.launch.launchTiming",
    launchTimingSchema,
    "common:launchTiming",
  ),
  actions: text("actions", "plans:execution.field.launch.actions", "long"),
  completionCriteria: text(
    "completionCriteria",
    "plans:execution.field.launch.completionCriteria",
    "long",
  ),
  kpiArea: text("kpiArea", "plans:execution.field.kpi.kpiArea", "short"),
  kpiTarget: text("kpiTarget", "plans:execution.field.kpi.kpiTarget", "short"),
  kpiReviewFrequency: text(
    "kpiReviewFrequency",
    "plans:execution.field.kpi.kpiReviewFrequency",
    "short",
  ),
  whyItMatters: text(
    "whyItMatters",
    "plans:execution.field.open_question.whyItMatters",
    "long",
  ),
  answer: text("answer", "plans:execution.field.open_question.answer", "long"),
};

/**
 * The fields of an execution item of `type`, as the export writes them: its type, title
 * and its own columns but the assignee, status and a KPI's actual, which people decide
 * (design-spec 6.6).
 */
export function executionFields(type: ExecutionType): AiField[] {
  return [
    {
      key: "type",
      label: () => t("ai:v2.field.type"),
      kind: "choice",
      options: executionTypeSchema.options,
      optionLabel: (value) => executionTypeLabel(value as ExecutionType),
      importable: true,
      required: true,
    },
    {
      key: "title",
      label: () => t("ai:v2.field.title"),
      kind: "short",
      importable: true,
      required: true,
      aliases: () => labelsOf22("title"),
    },
    ...EXECUTION_COLUMNS[type].flatMap((column) => {
      const field = EXECUTION_FIELDS[column];
      return field === undefined ? [] : [field];
    }),
  ];
}

/** The fields an execution item may have, whatever its type: to read a reply by. */
const anyExecutionFields = (): AiField[] => [
  ...executionFields("milestone").slice(0, 2),
  ...Object.values(EXECUTION_FIELDS),
];

/** The fields of each kind of row but execution items (see {@link executionFields}). */
export function rowFields(
  kind: Exclude<AiRowKind, "execution_item">,
): AiField[] {
  switch (kind) {
    case "research_log_entry":
      return [
        {
          key: "observedOn",
          label: () => t("validation:research.field.date"),
          kind: "date",
          importable: true,
        },
        text("topic", "validation:research.field.topic", "short", true),
        choice(
          "sourceType",
          "validation:research.field.sourceType",
          sourceTypeSchema,
          "common:sourceType",
        ),
        {
          key: "sourceUrl",
          label: () => t("validation:research.field.sourceUrl"),
          kind: "url",
          importable: true,
        },
        {
          ...choice(
            "supportsChecks",
            "validation:research.field.supports",
            supportsCheckSchema,
            "common:supportsCheck",
          ),
          kind: "choices",
        },
        text("observation", "validation:research.field.observation", "long"),
        text("supportsNote", "validation:research.field.supportsNote", "long"),
      ];
    case "competitor":
      return [
        text("name", "validation:competitors.field.name", "short", true),
        choice(
          "type",
          "validation:competitors.field.type",
          competitorTypeSchema,
          "common:competitorType",
        ),
        text(
          "targetCustomer",
          "validation:competitors.field.targetCustomer",
          "long",
        ),
        text("offering", "validation:competitors.field.offering", "long"),
        {
          key: "typicalPrice",
          label: () => t("validation:competitors.field.typicalPrice"),
          kind: "money",
          importable: true,
        },
        text("priceNote", "validation:competitors.field.priceNote", "short"),
        text("strength", "validation:competitors.field.strength", "long"),
        text("weakness", "validation:competitors.field.weakness", "long"),
        text("whyChosen", "validation:competitors.field.whyChosen", "long"),
        text("whySurvive", "validation:competitors.field.whySurvive", "long"),
      ];
    case "assumption":
      return [
        text(
          "statement",
          "validation:assumptions.field.statement.assumptions",
          "long",
          true,
        ),
        text("whyBelieve", "validation:assumptions.field.whyBelieve", "long"),
        text(
          "evidenceNote",
          "validation:assumptions.field.evidenceNote",
          "long",
        ),
        choice(
          "confidence",
          "validation:assumptions.field.confidence",
          confidenceSchema,
          "common:confidence",
        ),
        text(
          "disproveCondition",
          "validation:assumptions.field.disproveCondition",
          "long",
        ),
        text("nextCheck", "validation:assumptions.field.nextCheck", "long"),
      ];
    case "risk":
      return [
        text(
          "statement",
          "validation:assumptions.field.statement.risks",
          "long",
          true,
        ),
        choice(
          "probability",
          "validation:assumptions.field.probability",
          confidenceSchema,
          "common:confidence",
        ),
        choice(
          "impact",
          "validation:assumptions.field.impact",
          confidenceSchema,
          "common:confidence",
        ),
        text("whyMatters", "validation:assumptions.field.whyMatters", "long"),
        text("mitigation", "validation:assumptions.field.mitigation", "long"),
        text(
          "howToValidate",
          "validation:assumptions.field.howToValidate",
          "long",
        ),
      ];
    case "cost_item":
      return [
        {
          key: "category",
          label: () => t("ai:v2.field.category"),
          kind: "choice",
          options: costCategorySchema.options,
          optionLabel: (value) => costCategoryLabel(value as CostCategory),
          importable: true,
          required: true,
        },
        {
          key: "name",
          label: () => t("ai:v2.field.name"),
          kind: "short",
          importable: true,
          required: true,
        },
        {
          key: "amount",
          label: () => t("validation:costs.field.amount"),
          kind: "cost_amount",
          importable: true,
        },
        {
          ...text("whyNeeded", "validation:costs.field.whyNeeded", "long"),
          importable: false,
        },
        choice(
          "canReduce",
          "validation:costs.field.canReduce",
          canReduceSchema,
          "validation:costs.canReduce",
          false,
        ),
        {
          ...text("notes", "validation:costs.field.notes", "long"),
          importable: false,
        },
      ];
  }
}

/** The fields of `kind` a reply's labels are read against. */
export const readableFields = (kind: AiRowKind): AiField[] =>
  kind === "execution_item" ? anyExecutionFields() : rowFields(kind);

/** A label as compared: lower case, spaces made one, a trailing colon or "?" dropped. */
export const labelKey = (label: string) =>
  label
    .trim()
    .replace(/[:?]+$/u, "")
    .replace(/\s+/gu, " ")
    // "T−30" and "Days 31–90" as typed with a hyphen.
    .replace(/[\u2010-\u2015\u2212]/gu, "-")
    .toLocaleLowerCase(LOCALE);

/**
 * The field of `fields` a reply's label names, or undefined. Besides the export's own
 * label, an execution item's field answers to the label 22 shows for it ("Deadline",
 * "Milestone"), as an AI that saw the app may use either.
 */
export function fieldByLabel(
  fields: readonly AiField[],
  label: string,
): AiField | undefined {
  const wanted = labelKey(label);
  return (
    fields.find((field) => labelKey(field.label()) === wanted) ??
    fields.find((field) =>
      (field.aliases?.() ?? []).some((alias) => labelKey(alias) === wanted),
    )
  );
}

// ---- Writing values ----

/** A value of a row as the export writes it; null when it has none. */
export function formatFieldValue(
  field: AiField,
  value: unknown,
  currency: string,
  inputMode?: "amount" | "percent_of_price",
): string | null {
  if (value === null || value === undefined || value === "") return null;
  switch (field.kind) {
    case "money":
      return typeof value === "number"
        ? formatInputMoney(value, currency)
        : null;
    case "cost_amount":
      if (typeof value !== "number") return null;
      return inputMode === "percent_of_price"
        ? `${formatInputNumber(Math.round(value * 1_000_000) / 10_000)}%`
        : formatInputMoney(value, currency);
    case "choice":
      return field.optionLabel?.(String(value)) ?? String(value);
    case "choices":
      return Array.isArray(value) && value.length > 0
        ? value
            .map((item) => field.optionLabel?.(String(item)) ?? String(item))
            .join(", ")
        : null;
    default:
      return String(value);
  }
}

// ---- Reading values ----

/** What a reply's text for a field reads as. */
export type FieldReading =
  | { kind: "value"; value: unknown }
  /** `(empty)` or blank: the field is cleared. */
  | { kind: "empty" }
  /** It does not fit the field; ③ shows why under it until it is fixed. */
  | { kind: "error"; text: string; message: string };

const EMPTY = new Set(["", "(empty)", "empty", "none", "n/a", "-", "—"]);

/** Whether a reply's text says the field holds nothing. */
export const isEmptyText = (text: string) =>
  EMPTY.has(text.trim().toLocaleLowerCase(LOCALE)) ||
  text.trim() === i18n.t("ai:empty");

/** A schema of packages/schemas, as far as reading a value needs it. */
interface Rule {
  safeParse(value: unknown): { error?: { issues: { message: string }[] } };
}

const issueOf = (schema: Rule, value: unknown) =>
  schema.safeParse(value).error?.issues[0]?.message ?? null;

/** The option of `field` that `text` names by its label or its value, in any case. */
function readOption(field: AiField, text: string): string | null {
  const wanted = labelKey(text);
  return (
    field.options?.find(
      (option) =>
        labelKey(option) === wanted ||
        labelKey(option.replaceAll("_", " ")) === wanted ||
        labelKey(field.optionLabel?.(option) ?? option) === wanted,
    ) ?? null
  );
}

/**
 * A rate written as a percent ("6%", "6 %", "6.5%") as a 0 to 1 rate with at most four
 * decimal places (design-spec 6.0.8), or null when it is not one.
 */
export function readPercent(text: string): number | null {
  const match = /^(-?\d+(?:\.\d+)?)\s*%$/u.exec(text.trim());
  if (match === null) return null;
  const percent = Number(match[1]);
  return Math.round(percent * 100) / 10_000;
}

/**
 * Reads `text`, the value a reply gives `field` (design-spec 6.7): `(empty)` clears it,
 * a choice is read by its label or value in any case, several by commas or semicolons,
 * an amount as 25 reads amounts, and a variable cost row's amount ending in "%" as a
 * % of the price. A value that does not fit is kept as written with why, for ③.
 */
export function readFieldValue(
  field: AiField,
  text: string,
  options: { currency: string | null; category?: CostCategory | null },
): FieldReading {
  if (isEmptyText(text)) {
    return field.required
      ? error(text, t("ai:v2.read.required"))
      : { kind: "empty" };
  }
  const value = text.trim();
  switch (field.kind) {
    case "short":
    case "long": {
      const schema =
        field.kind === "short"
          ? field.required
            ? requiredShortTextSchema
            : shortTextSchema
          : field.required
            ? requiredLongTextSchema
            : longTextSchema;
      const issue = issueOf(schema, value);
      return issue === null ? { kind: "value", value } : error(value, issue);
    }
    case "date": {
      const issue = issueOf(dateInputSchema, value);
      return issue === null
        ? { kind: "value", value }
        : error(value, t("ai:v2.read.date"));
    }
    case "url": {
      const issue = issueOf(urlSchema, value);
      return issue === null ? { kind: "value", value } : error(value, issue);
    }
    case "money": {
      const reading = readAmount(value, options.currency);
      if (reading.kind !== "value") {
        return error(value, t("ai:import.review.unreadableAmount"));
      }
      const issue = issueOf(moneySchema, reading.value);
      return issue === null
        ? { kind: "value", value: reading.value }
        : error(value, issue);
    }
    case "cost_amount": {
      const percent = readPercent(value);
      if (percent !== null) {
        if (options.category !== "variable") {
          return error(value, t("ai:v2.read.amountOnly"));
        }
        return percent < 0 || percent > 1
          ? error(value, t("ai:v2.read.percentRange"))
          : { kind: "value", value: { percent } };
      }
      const reading = readAmount(value, options.currency);
      if (reading.kind !== "value") {
        return error(value, t("ai:import.review.unreadableAmount"));
      }
      const issue = issueOf(moneySchema, reading.value);
      return issue === null
        ? { kind: "value", value: { amount: reading.value } }
        : error(value, issue);
    }
    case "choice": {
      const option = readOption(field, value);
      return option === null
        ? error(
            value,
            t("ai:import.review.choice", {
              choices: (field.options ?? [])
                .map((item) => field.optionLabel?.(item) ?? item)
                .join(", "),
            }),
          )
        : { kind: "value", value: option };
    }
    case "choices": {
      const parts = value
        .split(/[,;]/u)
        .map((part) => part.trim())
        .filter((part) => part !== "");
      const read = parts.map((part) => readOption(field, part));
      if (read.some((option) => option === null)) {
        return error(
          value,
          t("ai:import.review.choice", {
            choices: (field.options ?? [])
              .map((item) => field.optionLabel?.(item) ?? item)
              .join(", "),
          }),
        );
      }
      return { kind: "value", value: [...new Set(read as string[])] };
    }
  }
}

const error = (text: string, message: string): FieldReading => ({
  kind: "error",
  text,
  message,
});

// ---- Numbers of 18 ----

/** A number as the export writes it: the price with its currency, the margin as a percent. */
export function formatNumberValue(
  field: EconomicsField,
  value: number | null,
  currency: string,
): string | null {
  if (value === null) return null;
  if (field === "selling_price") return formatInputMoney(value, currency);
  if (field === "target_margin") {
    return `${formatInputNumber(Math.round(value * 1_000_000) / 10_000)}%`;
  }
  return formatInputNumber(value);
}

/**
 * Reads a reply's value of a number of 18 (design-spec 6.7): the price as an amount, the
 * target margin as a percent ("15%"; a bare number is read as a percent too, as 18 takes
 * it), the others as numbers; then the rule of 6.0.8.
 */
export function readNumberValue(
  field: EconomicsField,
  input: string | number | null,
  currency: string | null,
): FieldReading {
  if (input === null) return { kind: "empty" };
  const text = String(input);
  if (isEmptyText(text)) return { kind: "empty" };
  let value: number | null;
  if (field === "target_margin") {
    value =
      readPercent(text) ??
      (() => {
        const bare = readAmount(text, null);
        return bare.kind === "value"
          ? Math.round(bare.value * 100) / 10_000
          : null;
      })();
  } else {
    const reading = readAmount(
      text,
      field === "selling_price" ? currency : null,
    );
    value = reading.kind === "value" ? reading.value : null;
  }
  if (value === null) return error(text.trim(), t("ai:v2.read.number"));
  const issue = issueOf(economicsValueSchemas[field], value);
  return issue === null ? { kind: "value", value } : error(text.trim(), issue);
}

// ---- F/A/U and evidence ----

/** F/A/U as a reply writes it. */
export type FauReading =
  | { kind: "fau"; fau: Fau; confidence: "low" | "medium" | "high" | null }
  /** "Couldn't read F/A/U" (design-spec 6.7 ③). */
  | { kind: "unreadable"; text: string };

/**
 * Reads "Fact", "Assumption (Medium)", "Assumption · High", "Unknown" in any case, with
 * the confidence separately when JSON gives it (design-spec 6.7). An Assumption without
 * a confidence reads with none: ③ leaves it Unclassified with why.
 */
export function readFau(
  text: string,
  confidenceText?: string | null,
): FauReading {
  const words = text
    .trim()
    .toLocaleLowerCase(LOCALE)
    .replace(/[()·:,]/gu, " ")
    .split(/\s+/u)
    .filter((word) => word !== "");
  const [head, ...rest] = words;
  const fau = (
    { fact: "fact", assumption: "assumption", unknown: "unknown" } as const
  )[head ?? ""];
  if (fau === undefined) return { kind: "unreadable", text: text.trim() };
  const named = [...rest, confidenceText?.toLocaleLowerCase(LOCALE) ?? ""]
    .map((word) => word.trim())
    .find((word) => word === "low" || word === "medium" || word === "high");
  if (fau !== "assumption") {
    return rest.length === 0 ||
      rest.every((word) => word === "confidence" || word === "")
      ? { kind: "fau", fau, confidence: null }
      : { kind: "unreadable", text: text.trim() };
  }
  return {
    kind: "fau",
    fau,
    confidence: (named as "low" | "medium" | "high" | undefined) ?? null,
  };
}

/** One piece of evidence as a reply writes it. */
export type EvidenceReading =
  /** A research log ID: one the export listed, or a new one of the reply. */
  | { kind: "log"; id: string }
  | { kind: "url"; url: string; note: string | null }
  /** Neither: ③ says "Evidence not found: …". */
  | { kind: "unknown"; text: string };

const LOG_ID = /^RL\.[0-9A-Z_]+$/iu;

/**
 * A URL's note as M2 keeps it: a short text, cut with "…" when the AI wrote more, so the
 * URL is still attached.
 */
function noteOf(note: string | undefined): string | null {
  const text = note?.trim() ?? "";
  if (text === "") return null;
  const chars = Array.from(text);
  return chars.length > TEXT_LIMITS.short
    ? `${chars.slice(0, TEXT_LIMITS.short - 1).join("")}…`
    : text;
}

/**
 * The pieces of a reply's evidence: `; `-separated research log IDs and URLs, a URL's
 * note in brackets after it (design-spec 6.6).
 */
export function readEvidence(pieces: readonly string[]): EvidenceReading[] {
  return pieces
    .flatMap((piece) => piece.split(/;\s*/u))
    .map((piece) => piece.trim())
    .filter((piece) => piece !== "" && !isEmptyText(piece))
    .map((piece): EvidenceReading => {
      if (LOG_ID.test(piece)) return { kind: "log", id: piece.toUpperCase() };
      // A note follows the URL after a space, so a URL's own parentheses stay in it.
      const match = /^(https?:\/\/\S+)(?:\s+\((.*)\))?$/iu.exec(piece);
      if (match !== null) {
        const url = match[1] ?? piece;
        return urlSchema.safeParse(url).success
          ? { kind: "url", url, note: noteOf(match[2]) }
          : { kind: "unknown", text: piece };
      }
      return { kind: "unknown", text: piece };
    });
}
