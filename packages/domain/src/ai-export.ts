import {
  formatInputMoney,
  formatIsoDate,
  formatIsoDateTime,
  i18n,
} from "@moonx/i18n";
import {
  AI_EXPORT_FORMAT,
  AI_FORMAT_VERSION,
  AI_REPLY_FORMAT,
  type AiExportAnswer,
  type AiExportJson,
  type AiExportQuestion,
  type AiExportScope,
  type AiReply,
  type KeyMetrics,
  type TemplateKind,
  type TemplateQuestion,
  type TemplateSection,
} from "@moonx/schemas";
import { KEY_METRIC_KEYS, keyMetricOf } from "./economics";
import { hasText } from "./fau";
import { formatMetric } from "./pitch";
import { isQuestionShown } from "./validation";

// The export of 24 (design-spec 6.6): the questions of a scope with their answers, as
// Markdown and as the `moonx-export` JSON, for the user to hand to an AI. What 25 reads
// back is in ai-import.ts, which shares the headings and labels below.

/** The answer types an import can write (design-spec 6.7 ②). */
const IMPORTABLE_TYPES = new Set<TemplateQuestion["answerType"]>([
  "long_text",
  "short_text",
  "choice",
  "amount_with_reason",
]);

/**
 * Whether an import can write the answer of `question` in a template of `kind`: not
 * tables, numbers or execution items, and amounts only in a self-analysis, the one
 * whose answers hold an amount (V3 and P5 take none).
 */
export const isImportable = (
  question: Pick<TemplateQuestion, "answerType">,
  kind: TemplateKind,
) =>
  IMPORTABLE_TYPES.has(question.answerType) &&
  (question.answerType !== "amount_with_reason" || kind === "self_analysis");

/** What an export or import covers: the whole, sections, plan items or a plan part. */
export type AiScope =
  | { kind: "all" }
  | { kind: "sections"; keys: readonly string[] }
  | { kind: "items"; itemNos: readonly number[] }
  | { kind: "part"; part: "a" | "b" };

/** Whether `sectionKey` of a template of `sections` lies in `scope`. */
export const isInScope = (
  scope: AiScope,
  sectionKey: string,
  sections: readonly Pick<TemplateSection, "key" | "part">[],
) => {
  switch (scope.kind) {
    case "all":
      return true;
    case "sections":
      return scope.keys.includes(sectionKey);
    case "items":
      return scope.itemNos.includes(Number(sectionKey));
    case "part":
      return sections.find((s) => s.key === sectionKey)?.part === scope.part;
  }
};

/**
 * Why a scope cannot be exported: a key the template lacks, or no question to write. The
 * key itself is not kept: X1's refusal does not repeat what was sent (SDD 8.1).
 */
export type AiScopeProblem = { kind: "unknown" } | { kind: "empty" };

/**
 * The sections of `sections` that `scope` covers, in template order, or why it covers
 * none an export can hold: a section key or item number the template lacks, or no
 * question an import can write (SDD 5.10 X1 422 EMPTY_SCOPE).
 */
export function scopeSections(
  kind: TemplateKind,
  sections: readonly TemplateSection[],
  scope: AiScope,
): { sections: TemplateSection[] } | { problem: AiScopeProblem } {
  const wanted =
    scope.kind === "sections"
      ? scope.keys
      : scope.kind === "items"
        ? scope.itemNos.map((itemNo) => String(itemNo).padStart(2, "0"))
        : [];
  if (wanted.some((key) => !sections.some((s) => s.key === key))) {
    return { problem: { kind: "unknown" } };
  }
  const covered = sections.filter((section) =>
    isInScope(scope, section.key, sections),
  );
  if (
    !covered.some((section) =>
      section.questions.some((question) => isImportable(question, kind)),
    )
  ) {
    return { problem: { kind: "empty" } };
  }
  return { sections: covered };
}

/** One answer as the export reads it. */
export interface AiAnswerInput {
  /** The answer, or the reason of an amount-with-reason question. */
  text: string | null;
  amount: number | null;
}

/**
 * What {@link buildAiExport} writes: a self-analysis's template and answers. Validations
 * and plans have the v2 export (ai-export-v2.ts).
 */
export interface AiExportInput {
  kind: "self_analysis";
  /** Every section of the pinned template version, in order. */
  sections: readonly TemplateSection[];
  scope: AiScope;
  /** By question ID; a question without one is unanswered. */
  answers: ReadonlyMap<string, AiAnswerInput>;
  /** The template version's prompt for an AI. */
  prompt: string;
  templateVersion: number;
  /** The self-analysis's. */
  currency: string;
  /** The owner of the self-analysis, named in its file. */
  ownerName: string | null;
  exportedAt: Date;
  /** The caller's (`users.timezone`), which the times and the file's date are in. */
  timeZone: string;
  includeEmpty: boolean;
  includeExamples: boolean;
}

/** What X1 answers (SDD 5.10). */
export interface AiExportResult {
  markdown: string;
  json: AiExportJson;
  fileBaseName: string;
  questionCount: number;
  allEmpty: boolean;
}

/** The labels the export writes and the import reads back (packages/i18n `ai`). */
export const aiLabels = () => ({
  prompt: i18n.t("ai:heading.prompt"),
  questions: i18n.t("ai:heading.questions"),
  reference: i18n.t("ai:heading.reference"),
  howToReply: i18n.t("ai:heading.howToReply"),
  question: i18n.t("ai:field.question"),
  example: i18n.t("ai:field.example"),
  choices: i18n.t("ai:field.choices"),
  currentAnswer: i18n.t("ai:field.currentAnswer"),
  fau: i18n.t("ai:field.fau"),
  evidence: i18n.t("ai:field.evidence"),
  amount: i18n.t("ai:amount.amount"),
  reason: i18n.t("ai:amount.reason"),
  empty: i18n.t("ai:empty"),
});

/** `**Label:**`, the line a field of a question starts with. */
export const field = (label: string, value = "") =>
  value === "" ? `**${label}:**` : `**${label}:** ${value}`;

/**
 * Text written outside a quote, a heading or a list: a template's prompt, question or
 * example. A line that would read as a heading the import splits blocks at (`#`, `##`)
 * or as a code fence is escaped, so the export pasted back parses as it was written.
 */
export const escapeStructure = (text: string) =>
  text.replace(/^( {0,3})(#{1,2}(?=\s|$)|```|~~~)/gmu, "$1\\$2");

/**
 * Every line of `text` as a quote, an empty line as a bare `>`. Spaces are kept, so the
 * import reads back the text as it was.
 */
export const quote = (text: string) =>
  text
    .split("\n")
    .map((line) => (line === "" ? ">" : `> ${line}`))
    .join("\n");

/** One line: a value written in a heading, a list item or a table cell. */
export const oneLine = (text: string) => text.replace(/\s+/gu, " ").trim();

const isEmptyAnswer = (
  question: TemplateQuestion,
  answer: AiAnswerInput | undefined,
) =>
  question.answerType === "amount_with_reason"
    ? answer?.amount == null && !hasText(answer?.text ?? null)
    : !hasText(answer?.text ?? null);

/** The `> …` lines under Current answer (design-spec 6.6 規則). */
function currentAnswerLines(
  question: TemplateQuestion,
  answer: AiAnswerInput | undefined,
  currency: string,
): string {
  const labels = aiLabels();
  if (isEmptyAnswer(question, answer)) return quote(labels.empty);
  if (question.answerType !== "amount_with_reason") {
    return quote(answer?.text ?? "");
  }
  const amount =
    answer?.amount == null
      ? labels.empty
      : formatInputMoney(answer.amount, currency);
  const reason = hasText(answer?.text ?? null)
    ? (answer?.text as string)
    : labels.empty;
  return quote(
    [
      `### ${labels.amount}`,
      "",
      amount,
      "",
      `### ${labels.reason}`,
      "",
      reason,
    ].join("\n"),
  );
}

function questionMarkdown(
  question: TemplateQuestion,
  answer: AiAnswerInput | undefined,
  input: AiExportInput,
): string {
  const labels = aiLabels();
  const parts = [
    `## [${question.key}] ${oneLine(question.title)}`,
    field(labels.question, escapeStructure(question.prompt)),
  ];
  if (input.includeExamples && hasText(question.example)) {
    parts.push(field(labels.example, escapeStructure(question.example ?? "")));
  }
  if (question.options?.kind === "choice") {
    parts.push(
      field(
        labels.choices,
        question.options.choices
          .map(oneLine)
          .join(i18n.t("ai:choiceSeparator")),
      ),
    );
  }
  parts.push(
    field(labels.currentAnswer),
    currentAnswerLines(question, answer, input.currency),
  );
  return parts.join("\n\n");
}

function questionJson(
  question: TemplateQuestion,
  answer: AiAnswerInput | undefined,
  input: AiExportInput,
): AiExportQuestion {
  const text = hasText(answer?.text ?? null) ? (answer?.text as string) : null;
  let shown: AiExportAnswer;
  if (question.answerType === "amount_with_reason") {
    shown = { amount: answer?.amount ?? null, reason: text };
  } else {
    shown = { text };
  }
  return {
    id: question.key,
    section: question.sectionKey,
    title: question.title,
    question: question.prompt,
    example:
      input.includeExamples && hasText(question.example)
        ? question.example
        : null,
    hint: question.hint,
    answerType: question.answerType,
    ...(question.options?.kind === "choice"
      ? { choices: [...question.options.choices] }
      : {}),
    answer: shown,
  };
}

// ---- Key numbers (the v2 Reference) ----

export const keyNumbers = (metrics: KeyMetrics, currency: string) =>
  Object.fromEntries(
    KEY_METRIC_KEYS.map((key) => [
      key,
      {
        label: i18n.t(`common:metric.${key}`),
        value: formatMetric(key, keyMetricOf(metrics, key), currency),
      },
    ]),
  );

/** A table cell as 21 shows it. */
export const tableCell = (value: string | null) =>
  value === null ? "" : oneLine(value).replaceAll("|", "\\|");

// ---- How to reply ----

/** `SA.INCOME.*` for each section of the amount questions among `questions`. */
const amountKeys = (questions: readonly TemplateQuestion[]) =>
  [
    ...new Set(
      questions
        .filter((question) => question.answerType === "amount_with_reason")
        .map((question) => `${question.key.replace(/\.[^.]*$/u, "")}.*`),
    ),
  ].join(", ");

function replyExample(
  questions: readonly TemplateQuestion[],
  answers: ReadonlyMap<string, AiAnswerInput>,
): AiReply {
  const text = questions.find(
    (question) => question.answerType !== "amount_with_reason",
  );
  const amount = questions.find(
    (question) => question.answerType === "amount_with_reason",
  );
  return {
    format: AI_REPLY_FORMAT,
    version: AI_FORMAT_VERSION,
    answers: [
      ...(text === undefined
        ? []
        : [{ id: text.key, text: i18n.t("ai:reply.placeholder") }]),
      ...(amount === undefined
        ? []
        : [
            {
              id: amount.key,
              amount: answers.get(amount.key)?.amount ?? 0,
              reason: i18n.t("ai:reply.reasonPlaceholder"),
            },
          ]),
    ],
  };
}

function howToReplyMarkdown(questions: readonly TemplateQuestion[]): string {
  const labels = aiLabels();
  const example =
    questions.find(
      (question) => question.answerType !== "amount_with_reason",
    ) ?? questions[0];
  const keys = amountKeys(questions);
  return [
    i18n.t("ai:reply.markdown"),
    ...(example === undefined
      ? []
      : [`## [${example.key}]\n${i18n.t("ai:reply.placeholder")}`]),
    [
      `- ${i18n.t("ai:reply.exactIds")}`,
      `- ${i18n.t("ai:reply.onlyUpdated")}`,
      `- ${i18n.t("ai:reply.noTranslation")}`,
      ...(keys === ""
        ? []
        : [
            `- ${i18n.t("ai:reply.amounts", { keys, amount: labels.amount, reason: labels.reason })}`,
          ]),
    ].join("\n"),
  ].join("\n\n");
}

const replyInstructions = (questions: readonly TemplateQuestion[]) => {
  const keys = amountKeys(questions);
  return [
    i18n.t("ai:reply.json"),
    ...(keys === "" ? [] : [i18n.t("ai:reply.jsonAmounts", { keys })]),
  ].join(" ");
};

// ---- The export ----

/** The section keys a scope names, in template order. */
const scopeKeys = (scope: AiScope, covered: readonly TemplateSection[]) =>
  scope.kind === "all" ? null : covered.map((section) => section.key);

/** `scope:` of the header comment (design-spec 6.6 規則). */
const scopeHeader = (scope: AiScope, covered: readonly TemplateSection[]) =>
  scope.kind === "all"
    ? "all"
    : scope.kind === "part"
      ? `part:${scope.part}`
      : covered.map((section) => section.key).join(",");

const jsonScope = (
  input: AiExportInput,
  covered: readonly TemplateSection[],
): AiExportScope => ({ sections: scopeKeys(input.scope, covered) });

/** Whose self-analysis the file is: its owner. */
const subjectName = (input: AiExportInput) => input.ownerName ?? "";

export const UNSAFE_IN_FILE_NAME = /[\\/:*?"<>|\p{Cc}]/gu;

/** A name safe in a file name: the characters files cannot have become "-". */
export const fileNamePart = (text: string) =>
  text.replace(UNSAFE_IN_FILE_NAME, "-").replace(/\s+/gu, " ").trim();

/**
 * A value in the header comment, which must stay one comment on one line. A run of
 * hyphens before `>` goes as a whole (replacing `-->` alone leaves `-->` of `--->`), and
 * `--!>`, which also ends an HTML comment, goes with them.
 */
export const headerValue = (text: string) =>
  oneLine(text).replace(/-{2,}!?>/gu, "->");

/**
 * The export of 24 (design-spec 6.6, SDD 5.10 X1) for a scope `scopeSections` accepted:
 * its importable questions not hidden, in template order, each with its answer, and
 * the Markdown and JSON around them. Empty answers are left out unless
 * `includeEmpty`; nothing is recorded.
 */
export function buildAiExport(
  input: AiExportInput,
  covered: readonly TemplateSection[],
): AiExportResult {
  const labels = aiLabels();
  const texts = new Map(
    [...input.answers].map(([key, answer]) => [key, { text: answer.text }]),
  );
  const shown = covered.flatMap((section) =>
    section.questions.filter(
      (question) =>
        isImportable(question, input.kind) && isQuestionShown(question, texts),
    ),
  );
  const allEmpty = shown.every((question) =>
    isEmptyAnswer(question, input.answers.get(question.key)),
  );
  const questions = input.includeEmpty
    ? shown
    : shown.filter(
        (question) => !isEmptyAnswer(question, input.answers.get(question.key)),
      );
  const replyQuestions = questions.length > 0 ? questions : shown;
  const prompt = hasText(input.prompt) ? input.prompt : null;

  const header = [
    `moonx-export v${AI_FORMAT_VERSION}`,
    `kind: ${input.kind}`,
    `scope: ${scopeHeader(input.scope, covered)}`,
    `exported: ${formatIsoDateTime(input.exportedAt, { timeZone: input.timeZone })}`,
  ].join(" | ");
  const sections = [
    `<!-- ${header} -->`,
    ...(prompt === null
      ? []
      : [`# ${labels.prompt}`, escapeStructure(prompt.trim())]),
    `# ${labels.questions}`,
    ...questions.map((question) =>
      questionMarkdown(question, input.answers.get(question.key), input),
    ),
    `# ${labels.howToReply}`,
    howToReplyMarkdown(replyQuestions),
  ];

  const json: AiExportJson = {
    format: AI_EXPORT_FORMAT,
    version: AI_FORMAT_VERSION,
    exportedAt: formatIsoDateTime(
      input.exportedAt,
      { timeZone: input.timeZone },
      { seconds: true },
    ),
    kind: input.kind,
    scope: jsonScope(input, covered),
    templateVersion: input.templateVersion,
    currency: input.currency,
    ...(prompt === null ? {} : { prompt }),
    questions: questions.map((question) =>
      questionJson(question, input.answers.get(question.key), input),
    ),
    reply: {
      instructions: replyInstructions(replyQuestions),
      example: replyExample(replyQuestions, input.answers),
    },
  };

  return {
    markdown: `${sections.join("\n\n")}\n`,
    json,
    fileBaseName: fileNamePart(
      `moonx-export-${input.kind}-${subjectName(input)}-${formatIsoDate(
        input.exportedAt,
        { timeZone: input.timeZone },
      )}`,
    ),
    questionCount: questions.length,
    allEmpty,
  };
}
