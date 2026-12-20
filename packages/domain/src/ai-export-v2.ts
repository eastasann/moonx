import {
  formatCheckName,
  formatInputMoney,
  formatInputNumber,
  formatInputPercent,
  formatIsoDate,
  formatIsoDateTime,
  i18n,
} from "@moonx/i18n";
import {
  AI_EXPORT_FORMAT,
  AI_FORMAT_VERSION_V2,
  AI_PASTE_MAX_CHARS,
  AI_REPLY_FORMAT,
  type AiExportItem,
  type AiExportJsonV2,
  type AiExportQuestionV2,
  type AiReference,
  type AiReplyV2,
  type CheckResult,
  type Confidence,
  type CostCategory,
  type EconomicsField,
  type ExecutionType,
  type Fau,
  type FauState,
  type KeyMetrics,
  type PlanTableRow,
  TEXT_LIMITS,
  type TemplateQuestion,
  type TemplateSection,
} from "@moonx/schemas";
import {
  type AiScope,
  type AiScopeProblem,
  aiLabels,
  escapeStructure,
  field,
  fileNamePart,
  headerValue,
  isInScope,
  keyNumbers,
  oneLine,
  quote,
  tableCell,
} from "./ai-export";
import {
  type AiField,
  executionFields,
  formatFieldValue,
  formatNumberValue,
  rowFields,
} from "./ai-fields";
import type { AiRowKind } from "./ai-ids";
import { keyMetricOf } from "./economics";
import { hasText } from "./fau";
import { formatMetric } from "./pitch";
import { isQuestionShown } from "./validation";

// The export of 24 for a validation or plan (design-spec 6.6, `moonx-export` v2): the
// app's instructions, the template version's prompt, and everything the scope can
// import (questions, rows, numbers, tables, execution items) with what each holds, so an
// AI given this one file can complete the validation or plan. A self-analysis keeps the
// first version (ai-export.ts).

/** The sections of 13, by which a validation export is scoped (design-spec 6.6). */
export const VALIDATION_SCOPE_KEYS = [
  "01",
  "02",
  "03",
  "04",
  "05",
  "06-08",
  "09",
  "10",
] as const;

/** The template section a validation's scope section holds questions of, if any. */
const QUESTION_SECTION: Record<string, string | undefined> = {
  "01": "01",
  "02": "02",
  "04": "04",
  "06-08": "08",
  "10": "10",
};

/** 13's section of a validation template section's questions. */
export const scopeKeyOfQuestionSection = (sectionKey: string) =>
  sectionKey === "08" ? "06-08" : sectionKey;

/** One row as the export writes it. */
export interface AiExportV2Row {
  kind: AiRowKind;
  shortId: string;
  /** 13's section (`03`, `04`, `05`, `09`) or the plan item's number (`23`). */
  section: string;
  /** The heading's text: a topic, a name, a statement, a title. */
  title: string;
  /** The row's values by their API names. */
  values: Readonly<Record<string, unknown>>;
  /** Cost rows. */
  category?: CostCategory;
  inputMode?: "amount" | "percent_of_price";
  /** Execution items. */
  executionType?: ExecutionType;
  /** Cost rows: F/A/U as 17 shows it. */
  fau?: FauShown;
  /** Cost rows, competitors and assumptions: research log IDs and URLs as written. */
  evidence?: readonly string[];
}

/** An item's F/A/U as its screen shows it. */
export interface FauShown {
  fau: Fau | null;
  confidence: Confidence | null;
  state: FauState;
}

/** One number of 18 as the export writes it. */
export interface AiExportV2Number {
  field: EconomicsField;
  shortId: string;
  value: number | null;
  fau: FauShown;
  evidence: readonly string[];
}

/** One answer as the v2 export reads it. */
export interface AiExportV2Answer {
  text: string | null;
  /** Validation answers. */
  fau?: FauShown;
  /** Validation answers: research log IDs and URLs as written. */
  evidence?: readonly string[];
  /** A plan's table sub-item. */
  rows?: readonly PlanTableRow[] | null;
}

/** What a plan's Reference holds besides its key numbers: the validation it builds on. */
export interface PlanReferenceV2 {
  answers: readonly { id: string; title: string; text: string }[];
  competitors: readonly string[];
  researchLog: readonly string[];
  costRows: readonly string[];
  assumptions: readonly string[];
  risks: readonly string[];
}

/** What {@link buildAiExportV2} writes. */
export interface AiExportV2Input {
  kind: "validation" | "business_plan";
  /** Every section of the pinned template version, in order. */
  sections: readonly TemplateSection[];
  scope: AiScope;
  answers: ReadonlyMap<string, AiExportV2Answer>;
  /** The key metrics each validation question uses (its `reference`), by question ID. */
  questionMetrics: ReadonlyMap<string, readonly string[]>;
  /** Every row of the validation or plan not deleted, in its screen's order. */
  rows: readonly AiExportV2Row[];
  /** A validation's numbers of 18, in 18's order; none for a plan. */
  numbers: readonly AiExportV2Number[];
  keyMetrics: KeyMetrics;
  /** A validation's six checks; none for a plan. */
  checks: readonly CheckResult[];
  /** The template version's prompt for an AI (`aiPrompt`). */
  prompt: string;
  templateVersion: number;
  currency: string;
  ideaName: string;
  planName: string | null;
  exportedAt: Date;
  timeZone: string;
  includeEmpty: boolean;
  includeExamples: boolean;
  /** Null leaves the Reference's values out; the instructions keep the formulas. */
  reference: { plan: PlanReferenceV2 | null } | null;
}

/** What X1 answers for a validation or plan (SDD 5.10). */
export interface AiExportV2Result {
  markdown: string;
  json: AiExportJsonV2;
  fileBaseName: string;
  questionCount: number;
  itemCount: number;
  allEmpty: boolean;
}

const t = (key: string, options?: Record<string, unknown>) =>
  i18n.t(key as never, options as never) as unknown as string;

// ---- Scope ----

/**
 * The scope's sections of a validation (13's keys) or plan (item numbers), in order, or
 * why it has none an export can hold (SDD 5.10 X1).
 */
export function scopeKeysV2(
  input: Pick<AiExportV2Input, "kind" | "sections" | "scope">,
): { keys: string[] } | { problem: AiScopeProblem } {
  const { kind, sections, scope } = input;
  if (kind === "validation") {
    if (scope.kind === "items" || scope.kind === "part") {
      return { problem: { kind: "unknown" } };
    }
    if (
      scope.kind === "sections" &&
      scope.keys.some(
        (key) => !(VALIDATION_SCOPE_KEYS as readonly string[]).includes(key),
      )
    ) {
      return { problem: { kind: "unknown" } };
    }
    return {
      keys: VALIDATION_SCOPE_KEYS.filter(
        (key) => scope.kind === "all" || scope.keys.includes(key),
      ),
    };
  }
  const wanted =
    scope.kind === "items"
      ? scope.itemNos.map((no) => String(no).padStart(2, "0"))
      : [];
  if (
    scope.kind === "sections" ||
    wanted.some((key) => !sections.some((section) => section.key === key))
  ) {
    return { problem: { kind: "unknown" } };
  }
  return {
    keys: sections
      .filter((section) => isInScope(scope, section.key, sections))
      .map((section) => section.key),
  };
}

// ---- What a section holds ----

const isTextQuestion = (question: TemplateQuestion) =>
  question.answerType === "long_text" ||
  question.answerType === "short_text" ||
  question.answerType === "choice";

/** The questions of `key`'s section the export writes: text, choice and table, hidden ones too. */
function sectionQuestions(
  input: AiExportV2Input,
  key: string,
): TemplateQuestion[] {
  const sectionKey = input.kind === "validation" ? QUESTION_SECTION[key] : key;
  if (sectionKey === undefined) return [];
  const section = input.sections.find((s) => s.key === sectionKey);
  return (section?.questions ?? []).filter(
    (question) =>
      isTextQuestion(question) ||
      (input.kind === "business_plan" && question.answerType === "table"),
  );
}

/** The rows of `key`'s section, in the order of the kinds then their screens. */
function sectionRows(input: AiExportV2Input, key: string): AiExportV2Row[] {
  return input.rows.filter((row) => row.section === key);
}

/** A section's heading: 13's name, or the plan item's number and name. */
function sectionTitle(input: AiExportV2Input, key: string): string {
  if (input.kind === "validation") {
    // 13 names 01, 02 and 10 by the template, the others by their own (design-spec 6.1).
    const section =
      key === "01" || key === "02" || key === "10"
        ? input.sections.find((s) => s.key === key)
        : undefined;
    return section === undefined
      ? t(`validation:sections.${key}`)
      : `${key} ${oneLine(section.title)}`;
  }
  const section = input.sections.find((s) => s.key === key);
  return `${key} ${oneLine(section?.title ?? "")}`;
}

// ---- Values ----

const isEmptyAnswer = (
  question: TemplateQuestion,
  answer: AiExportV2Answer | undefined,
) =>
  question.answerType === "table"
    ? (answer?.rows?.length ?? 0) === 0
    : !hasText(answer?.text ?? null);

/** F/A/U as 11 and 17 show it: an Assumption with its confidence. */
function fauText(fau: FauShown | undefined): string | null {
  if (fau === undefined || fau.state === "empty") return null;
  const state = t(`common:fauState.${fau.state}`);
  return fau.state === "assumption" && fau.confidence !== null
    ? t("ai:fauWithConfidence", {
        fau: state,
        confidence: t(`common:confidence.${fau.confidence}`),
      })
    : state;
}

const maxLengthOf = (question: TemplateQuestion) =>
  question.answerType === "long_text" ? TEXT_LIMITS.long : TEXT_LIMITS.short;

/** "V.02.OCEAN is Red or Mixed" for a question its display condition may hide. */
function shownWhen(question: TemplateQuestion): string | null {
  const condition = question.displayCondition;
  if (condition === null || Object.keys(condition).length === 0) return null;
  return Object.entries(condition)
    .map(([key, values]) =>
      t("ai:v2.shownWhen", {
        key,
        values: values.join(t("ai:v2.orValues")),
      }),
    )
    .join("; ");
}

const usesNumbers = (question: TemplateQuestion, input: AiExportV2Input) =>
  (input.questionMetrics.get(question.key) ?? []).map((key) =>
    t("ai:v2.usesNumber", {
      label: t(`common:metric.${key}`),
      value: formatMetric(
        key,
        keyMetricOf(input.keyMetrics, key),
        input.currency,
      ),
    }),
  );

/** A table cell as 21 shows it, a Name column masked as "Founder 1", "Founder 2" … */
function cellOf(
  row: PlanTableRow,
  index: number,
  column: { key: string; type: "text" | "number" | "percent" | "money" },
  currency: string,
): string | null {
  if (column.key === "name") {
    return t("ai:v2.tableName", { n: index + 1 });
  }
  const value = row[column.key];
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string") return value;
  switch (column.type) {
    case "money":
      return formatInputMoney(value, currency);
    case "percent":
      return formatInputPercent(value);
    default:
      return formatInputNumber(value);
  }
}

// ---- Markdown blocks ----

const quoteOr = (value: string | null) => quote(value ?? aiLabels().empty);

function questionBlock(
  question: TemplateQuestion,
  input: AiExportV2Input,
): string {
  const labels = aiLabels();
  const answer = input.answers.get(question.key);
  const parts = [
    `### [${question.key}] ${oneLine(question.title)}`,
    field(labels.question, escapeStructure(question.prompt)),
  ];
  if (input.includeExamples && hasText(question.example)) {
    parts.push(field(labels.example, escapeStructure(question.example ?? "")));
  }
  if (input.includeExamples && hasText(question.hint)) {
    parts.push(
      field(t("ai:v2.field.hint"), escapeStructure(question.hint ?? "")),
    );
  }
  if (question.options?.kind === "choice") {
    parts.push(
      field(
        labels.choices,
        question.options.choices.map(oneLine).join(t("ai:choiceSeparator")),
      ),
    );
  }
  const condition = shownWhen(question);
  if (condition !== null)
    parts.push(field(t("ai:v2.field.shownWhen"), condition));
  const uses = usesNumbers(question, input);
  if (uses.length > 0) {
    parts.push(field(t("ai:v2.field.usesNumbers"), uses.join(", ")));
  }
  if (question.answerType === "table" && question.options?.kind === "table") {
    const { columns } = question.options;
    parts.push(
      field(
        t("ai:v2.field.columns"),
        columns.map((column) => oneLine(column.label)).join(", "),
      ),
    );
    const rows = answer?.rows ?? [];
    parts.push(
      rows.length === 0
        ? quote(labels.empty)
        : [
            `| ${columns.map((column) => tableCell(column.label)).join(" | ")} |`,
            `| ${columns.map(() => "---").join(" | ")} |`,
            ...rows.map(
              (row, index) =>
                `| ${columns
                  .map((column) =>
                    tableCell(cellOf(row, index, column, input.currency)),
                  )
                  .join(" | ")} |`,
            ),
          ].join("\n"),
    );
    return parts.join("\n");
  }
  parts.push(
    field(t("ai:v2.field.maxLength"), formatInputNumber(maxLengthOf(question))),
    field(labels.currentAnswer),
    quoteOr(hasText(answer?.text ?? null) ? (answer?.text ?? null) : null),
  );
  if (input.kind === "validation" && question.hasFau) {
    const fau = fauText(answer?.fau);
    if (fau !== null) parts.push(field(labels.fau, fau));
    const evidence = answer?.evidence ?? [];
    if (evidence.length > 0) {
      parts.push(field(labels.evidence, evidence.join("; ")));
    }
  }
  return parts.join("\n");
}

const fieldsOfRow = (row: AiExportV2Row): AiField[] =>
  row.kind === "execution_item"
    ? executionFields(row.executionType ?? "next_action")
    : rowFields(row.kind).filter((item) => item.importable);

/** The value of `item` in `row` as written, or null for none. */
function rowValue(
  row: AiExportV2Row,
  item: AiField,
  currency: string,
): string | null {
  if (item.key === "category") {
    return row.category === undefined
      ? null
      : formatFieldValue(item, row.category, currency);
  }
  if (item.key === "type") {
    return row.executionType === undefined
      ? null
      : formatFieldValue(item, row.executionType, currency);
  }
  if (item.key === "amount") {
    const value =
      row.inputMode === "percent_of_price"
        ? row.values.percent
        : row.values.amount;
    return formatFieldValue(item, value, currency, row.inputMode);
  }
  return formatFieldValue(item, row.values[item.key], currency);
}

function rowBlock(row: AiExportV2Row, input: AiExportV2Input): string {
  const labels = aiLabels();
  const parts = [`### [${row.shortId}] ${oneLine(row.title)}`];
  for (const item of fieldsOfRow(row)) {
    const value = rowValue(row, item, input.currency);
    if (value === null && !input.includeEmpty && !item.required) continue;
    if (item.kind === "long") {
      parts.push(field(item.label()), quoteOr(value));
    } else {
      parts.push(field(item.label(), oneLine(value ?? labels.empty)));
    }
  }
  if (row.kind === "cost_item") {
    parts.push(
      field(
        t("ai:v2.field.rule"),
        t(
          row.category === "variable"
            ? "ai:v2.amountRule.variable"
            : "ai:v2.amountRule.amount",
          { currency: input.currency },
        ),
      ),
    );
    const fau = fauText(row.fau);
    if (fau !== null) parts.push(field(labels.fau, fau));
  }
  if ((row.evidence?.length ?? 0) > 0) {
    parts.push(field(labels.evidence, (row.evidence ?? []).join("; ")));
  }
  return parts.join("\n");
}

function numberBlock(number: AiExportV2Number, input: AiExportV2Input): string {
  const labels = aiLabels();
  const parts = [
    `### [${number.shortId}] ${t(`common:economicsField.${number.field}`)}`,
    field(
      t("ai:v2.field.value"),
      formatNumberValue(number.field, number.value, input.currency) ??
        labels.empty,
    ),
    field(
      t("ai:v2.field.rule"),
      t(`ai:v2.numberRule.${number.field}`, { currency: input.currency }),
    ),
  ];
  const fau = fauText(number.fau);
  if (fau !== null) parts.push(field(labels.fau, fau));
  if (number.evidence.length > 0) {
    parts.push(field(labels.evidence, number.evidence.join("; ")));
  }
  return parts.join("\n");
}

// ---- What the scope holds ----

/** One thing the export writes, in its section, with whether it is empty. */
type Entry =
  | { kind: "question"; question: TemplateQuestion; empty: boolean }
  | { kind: "row"; row: AiExportV2Row; empty: boolean }
  | { kind: "number"; number: AiExportV2Number; empty: boolean };

const rowIsEmpty = (row: AiExportV2Row, currency: string) =>
  fieldsOfRow(row).every(
    (item) =>
      item.key === "category" ||
      item.key === "type" ||
      item.required === true ||
      rowValue(row, item, currency) === null,
  );

/** What `key`'s section writes: its rows and numbers, then its questions (06–08: numbers, then 08). */
function sectionEntries(input: AiExportV2Input, key: string): Entry[] {
  const questions = sectionQuestions(input, key).map(
    (question): Entry => ({
      kind: "question",
      question,
      empty: isEmptyAnswer(question, input.answers.get(question.key)),
    }),
  );
  const rows = sectionRows(input, key).map(
    (row): Entry => ({
      kind: "row",
      row,
      empty: rowIsEmpty(row, input.currency),
    }),
  );
  if (input.kind === "business_plan") {
    // A plan item's sub-items in their order; its execution items under their view.
    return sectionQuestionsWithExecution(input, key, questions, rows);
  }
  const numbers =
    key === "06-08"
      ? input.numbers.map(
          (number): Entry => ({
            kind: "number",
            number,
            empty: number.value === null && number.fau?.state !== "unknown",
          }),
        )
      : [];
  return [...rows, ...numbers, ...questions];
}

function sectionQuestionsWithExecution(
  input: AiExportV2Input,
  key: string,
  questions: Entry[],
  rows: Entry[],
): Entry[] {
  const section = input.sections.find((s) => s.key === key);
  const hasView = section?.questions.some(
    (question) => question.answerType === "execution_view",
  );
  return hasView === true ? [...questions, ...rows] : questions;
}

/** Whether an entry is still to be filled, for the instructions' count. */
const kept = (entry: Entry, input: AiExportV2Input) =>
  input.includeEmpty || !entry.empty;

// ---- Instructions ----

function validationNow(input: AiExportV2Input, entries: readonly Entry[]) {
  let empty = 0;
  let unclassified = 0;
  let noEvidence = 0;
  const texts = new Map(
    [...input.answers].map(([key, answer]) => [key, { text: answer.text }]),
  );
  for (const entry of entries) {
    if (entry.kind === "question") {
      if (!isQuestionShown(entry.question, texts)) continue;
      const fau = input.answers.get(entry.question.key)?.fau;
      if (entry.empty) empty += 1;
      if (!entry.question.hasFau) continue;
      if (fau?.state === "unclassified") unclassified += 1;
      if (fau?.state === "fact_no_evidence") noEvidence += 1;
    } else if (entry.kind === "number") {
      if (entry.empty) empty += 1;
      if (entry.number.fau?.state === "unclassified") unclassified += 1;
      if (entry.number.fau?.state === "fact_no_evidence") noEvidence += 1;
    } else if (entry.row.kind === "cost_item") {
      const state = entry.row.fau?.state;
      if (state === "empty") empty += 1;
      if (state === "unclassified") unclassified += 1;
      if (state === "fact_no_evidence") noEvidence += 1;
    }
  }
  return t("ai:v2.instructions.validationNow", {
    empty,
    unclassified,
    noEvidence,
    checks: input.checks
      .map(
        (check) =>
          `${formatCheckName(check.key, check.params)} ${t(`common:checkState.${check.state}`)}`,
      )
      .join(", "),
  });
}

function checkLines(checks: readonly CheckResult[]): string {
  return checks
    .map((check, index) => {
      const name = formatCheckName(check.key, check.params);
      const p = check.params;
      const line = {
        competitors: () =>
          t("ai:v2.instructions.checkCompetitors", {
            name,
            min: p.min,
            max: p.max,
          }),
        local_price: () =>
          t("ai:v2.instructions.checkLocalPrice", {
            name,
            priced: p.pricedCompetitors,
            logs: p.researchLogs,
          }),
        costs: () => t("ai:v2.instructions.checkCosts", { name }),
        break_even: () => t("ai:v2.instructions.checkBreakEven", { name }),
        permits: () =>
          t("ai:v2.instructions.checkPermits", { name, logs: p.researchLogs }),
        demand_signal: () =>
          t("ai:v2.instructions.checkDemand", { name, logs: p.researchLogs }),
      }[check.key]();
      return `${index + 1}. ${line}`;
    })
    .join("\n");
}

/** Whether an execution item of a milestone, launch or KPI has its content and date. */
export function isExecutionRowFilled(
  type: ExecutionType,
  values: Readonly<Record<string, unknown>>,
): boolean {
  const has = (key: string) => {
    const value = values[key];
    return typeof value === "string" ? value.trim() !== "" : value != null;
  };
  switch (type) {
    case "milestone":
      return has("goal") && has("exitCondition") && has("dueDate");
    case "launch":
      return has("actions") && has("completionCriteria") && has("dueDate");
    case "kpi":
      return has("kpiTarget") && has("kpiReviewFrequency");
    default:
      return true;
  }
}

function planNow(input: AiExportV2Input, keys: readonly string[]): string {
  let answered = 0;
  let total = 0;
  const texts = new Map(
    [...input.answers].map(([key, answer]) => [
      key,
      { text: answer.text, rows: answer.rows ?? null },
    ]),
  );
  for (const key of keys) {
    const section = input.sections.find((s) => s.key === key);
    for (const question of section?.questions ?? []) {
      if (question.answerType === "linked_metric") continue;
      if (!isQuestionShown(question, texts)) continue;
      total += 1;
      const answer = input.answers.get(question.key);
      const done =
        question.answerType === "table"
          ? (answer?.rows?.length ?? 0) > 0
          : question.answerType === "execution_view"
            ? input.rows.some(
                (row) =>
                  question.options?.kind === "execution_view" &&
                  row.executionType === question.options.executionType,
              )
            : hasText(answer?.text ?? null);
      if (done) answered += 1;
    }
  }
  const rows = input.rows.filter(
    (row) =>
      row.kind === "execution_item" &&
      keys.includes(row.section) &&
      !isExecutionRowFilled(row.executionType ?? "next_action", row.values),
  ).length;
  return t("ai:v2.instructions.planNow", { answered, total, rows });
}

function instructions(
  input: AiExportV2Input,
  keys: readonly string[],
  entries: readonly Entry[],
): string {
  const h = (key: string) => `## ${t(`ai:v2.heading.${key}`)}`;
  const parts: string[] = [];
  if (input.kind === "validation") {
    parts.push(
      t("ai:v2.instructions.validationRole", { idea: input.ideaName }),
      h("complete"),
      t("ai:v2.instructions.validationComplete"),
      h("now"),
      validationNow(input, entries),
      h("research"),
      t("ai:v2.instructions.research"),
      h("fau"),
      t("ai:v2.instructions.fau"),
      h("order"),
      t("ai:v2.instructions.order"),
      h("formulas"),
      t("ai:v2.instructions.formulas"),
      h("checks"),
      checkLines(input.checks),
      h("changes"),
      t("ai:v2.instructions.validationChanges"),
    );
  } else {
    parts.push(
      t("ai:v2.instructions.planRole", {
        idea: input.ideaName,
        plan: input.planName ?? "",
      }),
      h("complete"),
      t("ai:v2.instructions.planComplete"),
      h("now"),
      planNow(input, keys),
      h("changes"),
      t("ai:v2.instructions.planChanges"),
    );
  }
  parts.push(
    h("language"),
    t("ai:v2.instructions.language"),
    h("reply"),
    t("ai:v2.instructions.reply", { max: AI_PASTE_MAX_CHARS }),
  );
  return parts.join("\n\n");
}

// ---- Reference ----

function referenceOf(input: AiExportV2Input): AiReference {
  const plan = input.reference?.plan ?? null;
  return {
    keyNumbers: keyNumbers(input.keyMetrics, input.currency),
    ...(input.kind === "validation"
      ? {
          checks: input.checks.map((check) => ({
            name: formatCheckName(check.key, check.params),
            state: t(`common:checkState.${check.state}`),
          })),
        }
      : {}),
    ...(plan === null
      ? {}
      : {
          validation: {
            answers: plan.answers.map((answer) => ({ ...answer })),
            competitors: [...plan.competitors],
            researchLog: [...plan.researchLog],
            costRows: [...plan.costRows],
            assumptions: [...plan.assumptions],
            risks: [...plan.risks],
          },
        }),
  };
}

function referenceMarkdown(input: AiExportV2Input): string {
  const reference = referenceOf(input);
  const parts = [
    `## ${t("ai:reference.keyNumbers")}`,
    Object.values(reference.keyNumbers)
      .map(({ label, value }) => `- ${label}: ${value}`)
      .join("\n"),
  ];
  if (reference.checks !== undefined) {
    parts.push(
      `## ${t("ai:reference.checks")}`,
      reference.checks
        .map(({ name, state }) => `- ${name}: ${state}`)
        .join("\n"),
    );
  }
  const plan = reference.validation ?? null;
  if (plan !== null) {
    const list = (heading: string, items: readonly string[]) => {
      if (items.length > 0) {
        parts.push(
          `## ${heading}`,
          items.map((item) => `- ${oneLine(item)}`).join("\n"),
        );
      }
    };
    if (plan.answers.length > 0) {
      parts.push(
        `## ${t("ai:v2.reference.answers")}`,
        plan.answers
          .map(
            (answer) =>
              `### ${answer.id} ${oneLine(answer.title)}\n${quote(answer.text)}`,
          )
          .join("\n\n"),
      );
    }
    list(t("ai:reference.competitors"), plan.competitors);
    list(t("ai:reference.researchLog"), plan.researchLog);
    list(t("ai:v2.reference.costRows"), plan.costRows);
    list(t("ai:reference.assumptions"), plan.assumptions);
    list(t("ai:reference.risks"), plan.risks);
  }
  return parts.join("\n\n");
}

// ---- How to reply ----

/** The kinds of rows a validation's section takes, in 13's order. */
const VALIDATION_ROW_KINDS: readonly {
  kind: Exclude<AiRowKind, "execution_item">;
  key: string;
}[] = [
  { kind: "research_log_entry", key: "03" },
  { kind: "competitor", key: "04" },
  { kind: "cost_item", key: "05" },
  { kind: "assumption", key: "09" },
  { kind: "risk", key: "09" },
];

/** How a value of `item` is written, as the field list states it (design-spec 6.6). */
function fieldRule(item: AiField, currency: string): string {
  // Quoted: an option's own name may hold a slash ("Google Maps / Reviews").
  const options = () =>
    (item.options ?? [])
      .map((option) => `"${item.optionLabel?.(option) ?? option}"`)
      .join(", ");
  const rule = (key: string, values: Record<string, unknown> = {}) =>
    t(`ai:v2.fieldGuide.rule.${key}`, values);
  switch (item.kind) {
    case "short":
      return rule("text", { max: TEXT_LIMITS.short });
    case "long":
      return rule("text", { max: TEXT_LIMITS.long });
    case "date":
      return rule("date");
    case "url":
      return rule("url");
    case "money":
      return rule("money", { currency });
    case "cost_amount":
      return rule("costAmount", { currency });
    case "choice":
      return rule("choice", { choices: options() });
    case "choices":
      return rule("choices", { choices: options() });
  }
}

/**
 * The fields each kind of row in the scope takes (design-spec 6.6「欄ごとの決まり」): an
 * AI adds rows of a kind the validation or plan has none of yet, so their fields are not
 * in Current state. A validation's research log is listed whatever the scope, as a new
 * entry is the evidence of anything (6.6「範囲」); a plan's execution items by the types its
 * items in the scope show.
 */
function fieldGuide(input: AiExportV2Input, keys: readonly string[]): string {
  const labels = aiLabels();
  const lines = (fields: readonly AiField[], extra: string[]) =>
    [
      ...fields.map(
        (item) =>
          `- **${item.label()}:** ${
            item.required === true
              ? t("ai:v2.fieldGuide.required", {
                  rule: fieldRule(item, input.currency),
                })
              : fieldRule(item, input.currency)
          }`,
      ),
      ...extra,
    ].join("\n");
  const fau = `- **${labels.fau}:** ${t("ai:v2.fieldGuide.rule.fau")}`;
  const evidence = `- **${labels.evidence}:** ${t("ai:v2.fieldGuide.rule.evidence")}`;
  const groups: string[] = [];
  if (input.kind === "validation") {
    for (const { kind, key } of VALIDATION_ROW_KINDS) {
      if (kind !== "research_log_entry" && !keys.includes(key)) continue;
      const fields = rowFields(kind).filter((item) => item.importable);
      const extra =
        kind === "cost_item"
          ? [fau, evidence]
          : kind === "competitor" || kind === "assumption"
            ? [evidence]
            : [];
      groups.push(
        `### ${t(`ai:v2.fieldGuide.kind.${kind}`)}\n${lines(fields, extra)}`,
      );
    }
  } else {
    const types = input.sections
      .filter((section) => keys.includes(section.key))
      .flatMap((section) => section.questions)
      .flatMap((question) =>
        question.options?.kind === "execution_view"
          ? [question.options.executionType]
          : [],
      );
    for (const type of new Set(types)) {
      groups.push(
        `### ${t("ai:v2.fieldGuide.kind.execution_item", {
          type: t(`ai:v2.executionType.${type}`),
        })}\n${lines(executionFields(type), [])}`,
      );
    }
  }
  if (groups.length === 0) return "";
  return [
    `## ${t("ai:v2.heading.fields")}`,
    t("ai:v2.fieldGuide.lead"),
    ...groups,
  ].join("\n\n");
}

function replyMarkdown(input: AiExportV2Input): string {
  const labels = aiLabels();
  const example =
    input.kind === "validation"
      ? [
          "## [V.01.WHO]",
          `**${labels.fau}:** Fact`,
          `**${labels.evidence}:** RL.NEW_1; https://example.com/census (2020 census)`,
          "",
          t("ai:v2.reply.answerPlaceholder"),
          "",
          "## [RL.NEW_1]",
          `**${t("validation:research.field.date")}:** 2026-12-15`,
          `**${t("validation:research.field.topic")}:** Working population of the city`,
          `**${t("validation:research.field.sourceType")}:** ${t("common:sourceType.public_data")}`,
          `**${t("validation:research.field.sourceUrl")}:** https://example.com/census`,
          `**${t("validation:research.field.supports")}:** ${t("common:supportsCheck.demand_signal")}`,
          `**${t("validation:research.field.observation")}:**`,
          t("ai:v2.reply.observationPlaceholder"),
          "",
          "## [CO.NEW_1]",
          `**${t("ai:v2.field.category")}:** ${t("ai:v2.category.variable")}`,
          `**${t("ai:v2.field.name")}:** Packaging`,
          `**${t("validation:costs.field.amount")}:** 6%`,
          `**${labels.fau}:** Assumption (High)`,
          "",
          "## [NU.SELLING_PRICE]",
          `**${t("ai:v2.field.value")}:** 280`,
          `**${labels.fau}:** Assumption (Medium)`,
          `**${labels.evidence}:** RL.NEW_1`,
        ]
      : [
          // A table as the instructions ask: the rows there now in their places, new
          // ones at the end, the Name column left out (it is not imported).
          "## [P.11.1]",
          "| Role | Time |",
          "|---|---|",
          "| Operations lead | Full-time |",
          "| Kitchen lead | Part-time |",
          "",
          "## [EX.NEW_1]",
          `**${t("ai:v2.field.type")}:** ${t("ai:v2.executionType.milestone")}`,
          `**${t("ai:v2.field.title")}:** Sign the lease`,
          `**${t("plans:execution.field.milestone.goal")}:** A signed lease for the shop`,
          `**${t("plans:execution.field.milestone.exitCondition")}:** The lease is signed and paid`,
          `**${t("ai:v2.field.due")}:** 2027-02-15`,
        ];
  return [
    t("ai:v2.reply.markdown"),
    example.join("\n"),
    t("ai:v2.reply.json"),
  ].join("\n\n");
}

function replyExample(input: AiExportV2Input): AiReplyV2 {
  if (input.kind === "business_plan") {
    return {
      format: AI_REPLY_FORMAT,
      version: AI_FORMAT_VERSION_V2,
      tables: [
        {
          id: "P.11.1",
          rows: [{ Role: "Operations lead", Time: "Full-time" }],
        },
      ],
      rows: [
        {
          id: "EX.NEW_1",
          fields: {
            [t("ai:v2.field.type")]: t("ai:v2.executionType.milestone"),
            [t("ai:v2.field.title")]: "Sign the lease",
            [t("ai:v2.field.due")]: "2027-02-15",
          },
        },
      ],
    };
  }
  return {
    format: AI_REPLY_FORMAT,
    version: AI_FORMAT_VERSION_V2,
    answers: [
      {
        id: "V.01.WHO",
        text: t("ai:v2.reply.answerPlaceholder"),
        fau: "Fact",
        evidence: ["RL.NEW_1"],
      },
    ],
    rows: [
      {
        id: "RL.NEW_1",
        fields: {
          [t("validation:research.field.topic")]:
            "Working population of the city",
          [t("validation:research.field.sourceUrl")]:
            "https://example.com/census",
        },
      },
    ],
    numbers: [
      {
        id: "NU.SELLING_PRICE",
        value: 280,
        fau: "Assumption",
        confidence: "Medium",
      },
    ],
  };
}

// ---- JSON items ----

function questionJson(
  question: TemplateQuestion,
  input: AiExportV2Input,
): AiExportQuestionV2 {
  const answer = input.answers.get(question.key);
  const text = hasText(answer?.text ?? null) ? (answer?.text ?? null) : null;
  const table =
    question.answerType === "table" && question.options?.kind === "table"
      ? (() => {
          const { columns } = question.options;
          return {
            columns: columns.map((column) => column.label),
            rows: (answer?.rows ?? []).map((row, index) =>
              Object.fromEntries(
                columns.map((column) => [
                  column.label,
                  cellOf(row, index, column, input.currency),
                ]),
              ),
            ),
          };
        })()
      : undefined;
  return {
    id: question.key,
    section:
      input.kind === "validation"
        ? scopeKeyOfQuestionSection(question.sectionKey)
        : question.sectionKey,
    title: question.title,
    question: question.prompt,
    example:
      input.includeExamples && hasText(question.example)
        ? question.example
        : null,
    hint: input.includeExamples ? question.hint : null,
    answerType: question.answerType,
    ...(question.options?.kind === "choice"
      ? { choices: [...question.options.choices] }
      : {}),
    maxLength: maxLengthOf(question),
    shownWhen: shownWhen(question),
    usesNumbers: usesNumbers(question, input),
    ...(table === undefined ? {} : { table }),
    answer:
      input.kind === "validation" && question.hasFau
        ? {
            text,
            fau: fauText(answer?.fau),
            evidence: [...(answer?.evidence ?? [])],
          }
        : { text },
  };
}

function rowJson(row: AiExportV2Row, input: AiExportV2Input): AiExportItem {
  return {
    id: row.shortId,
    section: row.section,
    title: row.title,
    fields: Object.fromEntries(
      fieldsOfRow(row).map((item) => [
        item.label(),
        rowValue(row, item, input.currency),
      ]),
    ),
    fau: row.kind === "cost_item" ? fauText(row.fau) : null,
    evidence: [...(row.evidence ?? [])],
  };
}

function numberJson(
  number: AiExportV2Number,
  input: AiExportV2Input,
): AiExportItem {
  return {
    id: number.shortId,
    section: "06-08",
    title: t(`common:economicsField.${number.field}`),
    fields: {
      [t("ai:v2.field.value")]: formatNumberValue(
        number.field,
        number.value,
        input.currency,
      ),
      [t("ai:v2.field.rule")]: t(`ai:v2.numberRule.${number.field}`, {
        currency: input.currency,
      }),
    },
    fau: fauText(number.fau),
    evidence: [...number.evidence],
  };
}

// ---- The export ----

/** The idea of a validation export, "{idea} / {plan}" for a plan. */
const subjectName = (input: AiExportV2Input) =>
  input.kind === "business_plan"
    ? `${input.ideaName} / ${input.planName ?? ""}`
    : input.ideaName;

/**
 * The v2 export of 24 for the keys {@link scopeKeysV2} gave (design-spec 6.6, SDD 5.10
 * X1): the instructions, the prompt, every question (hidden ones with when they show),
 * row, number, table and execution item of the scope with what it holds, the Reference
 * and How to reply. Empty ones are left out unless `includeEmpty`; nothing is recorded.
 */
export function buildAiExportV2(
  input: AiExportV2Input,
  keys: readonly string[],
): AiExportV2Result {
  const labels = aiLabels();
  const bySection = keys.map((key) => ({
    key,
    entries: sectionEntries(input, key),
  }));
  const all = bySection.flatMap((section) => section.entries);
  const allEmpty = all.every((entry) => entry.empty);
  const prompt = hasText(input.prompt) ? input.prompt.trim() : null;
  const scope =
    input.scope.kind === "all"
      ? "all"
      : input.scope.kind === "part"
        ? `part:${input.scope.part}`
        : keys.join(",");
  const header = [
    `moonx-export v${AI_FORMAT_VERSION_V2}`,
    `kind: ${input.kind}`,
    `scope: ${scope}`,
    `idea: ${headerValue(subjectName(input))}`,
    `exported: ${formatIsoDateTime(input.exportedAt, { timeZone: input.timeZone })}`,
  ].join(" | ");
  const text = instructions(input, keys, all);
  const guide = fieldGuide(input, keys);

  const current = bySection.flatMap(({ key, entries }) => {
    const written = entries.filter((entry) => kept(entry, input));
    return [
      `## ${sectionTitle(input, key)}`,
      ...(written.length === 0
        ? [t("ai:v2.noRows")]
        : written.map((entry) =>
            entry.kind === "question"
              ? questionBlock(entry.question, input)
              : entry.kind === "row"
                ? rowBlock(entry.row, input)
                : numberBlock(entry.number, input),
          )),
    ];
  });
  const markdown = [
    `<!-- ${header} -->`,
    `# ${t("ai:v2.heading.instructions")}`,
    text,
    ...(prompt === null ? [] : [`# ${labels.prompt}`, escapeStructure(prompt)]),
    `# ${t("ai:v2.heading.currentState")}`,
    ...current,
    ...(input.reference === null
      ? []
      : [`# ${labels.reference}`, referenceMarkdown(input)]),
    `# ${labels.howToReply}`,
    replyMarkdown(input),
    ...(guide === "" ? [] : [guide]),
  ];

  const written = all.filter((entry) => kept(entry, input));
  const questions = written.flatMap((entry) =>
    entry.kind === "question" ? [questionJson(entry.question, input)] : [],
  );
  const rowsOf = (kind: AiRowKind) =>
    written.flatMap((entry) =>
      entry.kind === "row" && entry.row.kind === kind
        ? [rowJson(entry.row, input)]
        : [],
    );
  const json: AiExportJsonV2 = {
    format: AI_EXPORT_FORMAT,
    version: AI_FORMAT_VERSION_V2,
    exportedAt: formatIsoDateTime(
      input.exportedAt,
      { timeZone: input.timeZone },
      { seconds: true },
    ),
    kind: input.kind,
    scope:
      input.kind === "business_plan"
        ? {
            planName: input.planName ?? "",
            items:
              input.scope.kind === "items"
                ? keys.map((key) => Number(key))
                : null,
            part: input.scope.kind === "part" ? input.scope.part : null,
          }
        : {
            ideaName: input.ideaName,
            sections: input.scope.kind === "all" ? null : [...keys],
          },
    templateVersion: input.templateVersion,
    currency: input.currency,
    instructions: text,
    ...(prompt === null ? {} : { prompt }),
    questions,
    researchLog: rowsOf("research_log_entry"),
    competitors: rowsOf("competitor"),
    assumptions: rowsOf("assumption"),
    risks: rowsOf("risk"),
    costRows: rowsOf("cost_item"),
    numbers: written.flatMap((entry) =>
      entry.kind === "number" ? [numberJson(entry.number, input)] : [],
    ),
    executionItems: rowsOf("execution_item"),
    ...(input.reference === null ? {} : { reference: referenceOf(input) }),
    reply: {
      instructions: t("ai:v2.reply.json"),
      example: replyExample(input),
    },
  };

  return {
    markdown: `${markdown.join("\n\n")}\n`,
    json,
    fileBaseName: fileNamePart(
      `moonx-export-${input.kind}-${subjectName(input)}-${formatIsoDate(
        input.exportedAt,
        { timeZone: input.timeZone },
      )}`,
    ),
    questionCount: written.filter((entry) => entry.kind === "question").length,
    itemCount: all.length,
    allEmpty,
  };
}
