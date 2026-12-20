import {
  assumptionContent,
  assumptions,
  competitorContent,
  competitors,
  costItemContent,
  costItems,
  type DatabaseTransaction,
  economicsInputContent,
  economicsInputs,
  evidenceLinks,
  executionItemContent,
  executionItems,
  planAnswerContent,
  planAnswers,
  researchLogContent,
  researchLogEntries,
  riskContent,
  risks,
  validationAnswerContent,
  validationAnswers,
} from "@moonx/db";
import {
  hasText,
  isQuestionShown,
  readChoice,
  scopeKeyOfQuestionSection,
} from "@moonx/domain";
import {
  type AiRowKind,
  assumptionCreateSchema,
  assumptionUpdateSchema,
  type ClassificationInput,
  type Confidence,
  competitorCreateSchema,
  competitorUpdateSchema,
  costItemUpdateSchema,
  countChars,
  EXECUTION_STATUSES,
  type ExecutionType,
  economicsValueSchemas,
  executionItemCreateSchema,
  executionItemUpdateSchema,
  type Fau,
  type ImportApplyV2,
  type ImportEvidence,
  type PlanTableRow,
  researchLogInputSchema,
  researchLogUpdateSchema,
  riskCreateSchema,
  riskUpdateSchema,
  type TargetRef,
  TEXT_LIMITS,
  type TemplateQuestion,
  urlSchema,
} from "@moonx/schemas";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import { type CostRow, changedCostRow, checkCostBody } from "./costs";
import { ApiError } from "./errors";
import { checkTypeFields, completes, sentColumns } from "./execution";
import {
  type HistoryChange,
  type HistoryOperation,
  withHistory,
} from "./history";
import { checkRows } from "./plan-items";
import { loadUserRefs } from "./user-refs";
import { type ItemRef, loadEvidence } from "./validation-items";
import {
  checkNumberClassification,
  checkRange,
  classifyNumber,
  invalid,
  nextSortOrder,
  sameContent,
} from "./validation-writes";

// X3 for a validation or plan (SDD 5.10 ImportApplyV2): the answers, rows, numbers,
// tables and evidence of one import, all in one transaction or none. Each kind of row is
// checked by the schema of its own API (V6, V8, V10, V14, V16, P5, P9), so an import
// writes nothing those would refuse. The checks come in the order of SDD 5.1「同時編集」:
// what the body settles, then the versions, then what depends on what is stored.

/** An answer as stored, as X3 reads it. */
export interface StoredAnswerV2 {
  questionKey: string;
  text: string | null;
  fau: Fau | null;
  confidence: Confidence | null;
  rows: PlanTableRow[] | null;
  lockVersion: number;
  updatedAt: Date;
  updatedById: string | null;
}

/** Where a v2 import writes: a validation or plan, its answers locked. */
export interface ImportTargetV2 {
  kind: "validation" | "business_plan";
  id: string;
  workspaceId: string;
  sections: readonly { key: string; questions: TemplateQuestion[] }[];
  answers: Map<string, StoredAnswerV2>;
}

/** What X3 answers for a v2 import. */
export interface ImportResultV2 {
  applied: number;
  added: number;
  needsClassification: number;
  sections: { key: string; updated: number; added: number }[];
}

type Body = ImportApplyV2;
type RowChange = Body["rows"][number];

const ROW_KINDS: Record<ImportTargetV2["kind"], readonly AiRowKind[]> = {
  validation: [
    "research_log_entry",
    "competitor",
    "assumption",
    "risk",
    "cost_item",
  ],
  business_plan: ["execution_item"],
};

/** Rows that take evidence (design-spec 6.0.3). */
const TAKES_EVIDENCE = new Set<AiRowKind>([
  "cost_item",
  "competitor",
  "assumption",
]);

const TABLES = {
  research_log_entry: researchLogEntries,
  competitor: competitors,
  assumption: assumptions,
  risk: risks,
  cost_item: costItems,
  execution_item: executionItems,
} as const;

/** The schema an existing or new row's fields are checked by: its own API's. */
const ROW_SCHEMAS: Record<AiRowKind, { create: z.ZodType; update: z.ZodType }> =
  {
    research_log_entry: {
      create: researchLogInputSchema,
      update: researchLogUpdateSchema.omit({ lockVersion: true, force: true }),
    },
    competitor: {
      create: competitorCreateSchema,
      update: competitorUpdateSchema.omit({ lockVersion: true, force: true }),
    },
    assumption: {
      create: assumptionCreateSchema,
      update: assumptionUpdateSchema.omit({ lockVersion: true, force: true }),
    },
    risk: {
      create: riskCreateSchema,
      update: riskUpdateSchema.omit({ lockVersion: true, force: true }),
    },
    cost_item: {
      create: costItemUpdateSchema
        .omit({ lockVersion: true, force: true, classification: true })
        .required({ name: true }),
      update: costItemUpdateSchema.omit({
        lockVersion: true,
        force: true,
        classification: true,
        name: true,
      }),
    },
    execution_item: {
      create: executionItemCreateSchema.omit({ type: true }),
      update: executionItemUpdateSchema.omit({
        lockVersion: true,
        force: true,
      }),
    },
  };

/** The fields an import never writes: decided by people (design-spec 6.6). */
const PEOPLE_ONLY = new Set([
  "assigneeUserId",
  "assigneeName",
  "status",
  "kpiActual",
]);

const zodIssue = (error: z.ZodError, base: string) => {
  const issue = error.issues[0];
  return invalid(
    [base, ...(issue?.path ?? [])].join("."),
    issue?.code ?? "custom",
    issue?.message ?? "Not valid",
  );
};

function checkClassification(
  sent: ClassificationInput | undefined,
  path: string,
): void {
  if (sent === undefined) return;
  if (sent.fau === "assumption" && sent.confidence == null) {
    throw new ApiError(
      "CONFIDENCE_REQUIRED",
      "An Assumption needs a confidence",
    );
  }
  if (sent.fau !== "assumption" && sent.confidence != null) {
    throw invalid(
      `${path}.confidence`,
      "invalid_value",
      "Only an Assumption has a confidence",
    );
  }
}

function checkEvidence(
  evidence: readonly ImportEvidence[] | undefined,
  path: string,
  newLogs: ReadonlySet<string>,
): void {
  evidence?.forEach((piece, index) => {
    const at = `${path}.${index}`;
    if ("newResearchLog" in piece && !newLogs.has(piece.newResearchLog)) {
      throw invalid(at, "invalid_value", "No new research log of that name");
    }
    if ("url" in piece && !urlSchema.safeParse(piece.url).success) {
      throw invalid(`${at}.url`, "invalid_format", "Not a URL");
    }
  });
}

/**
 * Runs a check of another route's body under `prefix`: a refusal with a path (P5's
 * cells, P9's columns) gets the path in this body (`answers.2.rows.0.price`).
 */
function pathUnder(prefix: string, run: () => void): void {
  try {
    run();
  } catch (error) {
    const details =
      error instanceof ApiError
        ? (error.extra.details as { path: string; code: string }[] | undefined)
        : undefined;
    const first = details?.[0];
    if (first === undefined) throw error;
    throw invalid(
      `${prefix}.${first.path}`,
      first.code,
      (error as Error).message,
    );
  }
}

/** Whether a stored answer holds anything: a text or a table's rows. */
const hasStoredValue = (answer: StoredAnswerV2) =>
  hasText(answer.text) || (answer.rows?.length ?? 0) > 0;

/** The question of the pinned version, or null when it has none. */
const questionOf = (target: ImportTargetV2, key: string) =>
  target.sections
    .flatMap((section) => section.questions)
    .find((question) => question.key === key) ?? null;

/** Whether a v2 import writes the answer of `question` (design-spec 6.7). */
export const isImportableV2 = (
  question: Pick<TemplateQuestion, "answerType">,
  kind: ImportTargetV2["kind"],
) =>
  question.answerType === "long_text" ||
  question.answerType === "short_text" ||
  question.answerType === "choice" ||
  (kind === "business_plan" && question.answerType === "table");

/**
 * Checks what the body settles alone (SDD 5.10 X3 「確かめる順」 1): the questions,
 * their values and F/A/U; each row's kind, its fields by its own API's schema, its new
 * name; the numbers' values and F/A/U; evidence on what takes it, citing new research
 * logs the body adds.
 *
 * @returns The texts to write, choices spelt as the template does, by answer index, and
 * the indexes of answers to questions a template migration hid, which keep a stored
 * answer: those are refused once the versions are checked, as stored content.
 * @throws {ApiError} QUESTION_NOT_FOUND, NOT_IMPORTABLE, CONFIDENCE_REQUIRED or
 * VALIDATION_FAILED, for the first that fails
 */
function checkBody(
  target: ImportTargetV2,
  body: Body,
): { texts: (string | null | undefined)[]; retired: ReadonlySet<number> } {
  const newLogs = new Set(
    body.rows.flatMap((row) =>
      row.kind === "research_log_entry" && row.newRef !== undefined
        ? [row.newRef]
        : [],
    ),
  );
  const seen = new Set<string>();
  const retired = new Set<number>();
  const texts = body.answers.map((answer, index) => {
    const at = (path: string) => `answers.${index}.${path}`;
    if (seen.has(answer.questionKey)) {
      throw invalid(
        at("questionKey"),
        "invalid_value",
        "The same question twice",
      );
    }
    seen.add(answer.questionKey);
    const question = questionOf(target, answer.questionKey);
    if (question === null) {
      const stored = target.answers.get(answer.questionKey);
      if (stored !== undefined && hasStoredValue(stored)) {
        retired.add(index);
        return undefined;
      }
      throw new ApiError(
        "QUESTION_NOT_FOUND",
        "The pinned template version has no such question",
      );
    }
    if (!isImportableV2(question, target.kind)) {
      throw new ApiError(
        "NOT_IMPORTABLE",
        "Numbers and execution views cannot be imported",
      );
    }
    const isTable = question.answerType === "table";
    if (isTable ? answer.text !== undefined : answer.rows !== undefined) {
      throw invalid(
        at(isTable ? "text" : "rows"),
        "invalid_value",
        isTable ? "A table takes rows" : "Only a table takes rows",
      );
    }
    const fau = target.kind === "validation" && question.hasFau;
    if (!fau && answer.classification !== undefined) {
      throw invalid(
        at("classification"),
        "invalid_value",
        "This question takes no F/A/U",
      );
    }
    if (!fau && answer.evidence !== undefined) {
      throw invalid(
        at("evidence"),
        "invalid_value",
        "This question takes no evidence",
      );
    }
    checkClassification(answer.classification, at("classification"));
    checkEvidence(answer.evidence, at("evidence"), newLogs);
    let text = answer.text;
    if (typeof text === "string") {
      if (
        question.answerType !== "long_text" &&
        countChars(text) > TEXT_LIMITS.short
      ) {
        throw invalid(
          at("text"),
          "too_big",
          `Must be at most ${TEXT_LIMITS.short} characters`,
        );
      }
      if (question.options?.kind === "choice") {
        const choice = readChoice(text, question.options.choices);
        if (choice === null) {
          throw invalid(at("text"), "invalid_value", "Not one of the choices");
        }
        text = choice;
      }
    }
    return text;
  });
  const refs = new Set<string>();
  body.rows.forEach((row, index) => {
    const at = (path: string) => `rows.${index}.${path}`;
    if (!ROW_KINDS[target.kind].includes(row.kind)) {
      throw invalid(
        at("kind"),
        "invalid_value",
        `A ${target.kind} has no such row`,
      );
    }
    const isNew = row.newRef !== undefined;
    if (
      isNew === (row.id !== undefined) ||
      (!isNew && row.baseLockVersion === undefined)
    ) {
      throw invalid(
        at(isNew ? "id" : "newRef"),
        "invalid_value",
        "A row is either new (newRef) or there (id and baseLockVersion)",
      );
    }
    if (isNew) {
      const ref = `${row.kind}:${row.newRef}`;
      if (refs.has(ref))
        throw invalid(at("newRef"), "invalid_value", "The same new row twice");
      refs.add(ref);
      if (row.kind === "cost_item" && row.category === undefined) {
        throw invalid(
          at("category"),
          "invalid_type",
          "Required for a new cost row",
        );
      }
      if (row.kind === "execution_item" && row.executionType === undefined) {
        throw invalid(
          at("executionType"),
          "invalid_type",
          "Required for a new execution item",
        );
      }
    }
    const people = Object.keys(row.fields).find((key) => PEOPLE_ONLY.has(key));
    if (people !== undefined) {
      throw invalid(
        at(`fields.${people}`),
        "unrecognized_keys",
        "Left to people",
      );
    }
    const schema = isNew
      ? ROW_SCHEMAS[row.kind].create
      : ROW_SCHEMAS[row.kind].update;
    const parsed = schema.safeParse(row.fields);
    if (!parsed.success) throw zodIssue(parsed.error, at("fields"));
    // Only the fields the row's own endpoint takes, as it reads them (blank text is
    // null): the rest would reach columns the import never writes (its owner, its id).
    const read = parsed.data as Record<string, unknown>;
    const unknown = Object.keys(row.fields).find(
      (key) => !Object.hasOwn(read, key),
    );
    if (unknown !== undefined) {
      throw invalid(
        at(`fields.${unknown}`),
        "unrecognized_keys",
        "Not a field of this row",
      );
    }
    row.fields = read;
    if (row.kind === "execution_item") {
      if (!isNew && row.executionType !== undefined) {
        throw invalid(
          at("executionType"),
          "invalid_value",
          "An execution item keeps its type",
        );
      }
      const type = row.executionType;
      if (type !== undefined) {
        pathUnder(at("fields"), () =>
          checkTypeFields(type, row.fields as never),
        );
      }
    }
    if (row.classification !== undefined && row.kind !== "cost_item") {
      throw invalid(
        at("classification"),
        "invalid_value",
        "This row takes no F/A/U",
      );
    }
    if (row.evidence !== undefined && !TAKES_EVIDENCE.has(row.kind)) {
      throw invalid(
        at("evidence"),
        "invalid_value",
        "This row takes no evidence",
      );
    }
    checkEvidence(row.evidence, at("evidence"), newLogs);
  });
  const fields = new Set<string>();
  body.numbers.forEach((number, index) => {
    const at = (path: string) => `numbers.${index}.${path}`;
    if (target.kind !== "validation") {
      throw invalid(at("field"), "invalid_value", "A plan has no numbers");
    }
    if (fields.has(number.field))
      throw invalid(at("field"), "invalid_value", "The same number twice");
    fields.add(number.field);
    if (number.value !== null) {
      checkRange(
        at("value"),
        economicsValueSchemas[number.field],
        number.value,
      );
    }
    checkNumberClassification(
      number.classification,
      number.value !== null ? at("value") : null,
    );
    checkEvidence(number.evidence, at("evidence"), newLogs);
  });
  return { texts, retired };
}

/** A row there now, locked, as stored. */
type StoredRow = Record<string, unknown> & {
  id: string;
  lockVersion: number;
  updatedAt: Date;
  updatedById: string | null;
};

/** Locks the rows the body updates; refuses one that is not this target's or deleted. */
async function lockRows(
  tx: DatabaseTransaction,
  target: ImportTargetV2,
  body: Body,
): Promise<Map<string, StoredRow>> {
  const out = new Map<string, StoredRow>();
  for (const kind of ROW_KINDS[target.kind]) {
    const ids = body.rows.flatMap((row) =>
      row.kind === kind && row.id !== undefined ? [row.id] : [],
    );
    if (ids.length === 0) continue;
    const table = TABLES[kind] as typeof competitors;
    const owner =
      kind === "execution_item"
        ? eq(executionItems.businessPlanId, target.id)
        : eq(table.validationId, target.id);
    const rows = (await tx
      .select()
      .from(table)
      .where(and(inArray(table.id, ids), owner, isNull(table.deletedAt)))
      .for("update")) as unknown as StoredRow[];
    for (const row of rows) out.set(row.id, row);
  }
  return out;
}

/** The content the history keeps of a row of `kind` (packages/db history-values.ts). */
function contentOf(
  kind: AiRowKind,
  row: Record<string, unknown>,
  evidenceIds: readonly string[],
) {
  switch (kind) {
    case "research_log_entry":
      return researchLogContent(row as never);
    case "competitor":
      return competitorContent(row as never, evidenceIds);
    case "assumption":
      return assumptionContent(row as never, evidenceIds);
    case "risk":
      return riskContent(row as never);
    case "cost_item":
      return costItemContent(row as never, evidenceIds);
    case "execution_item":
      return executionItemContent(row as never);
  }
}

const refOfRow = (kind: AiRowKind, id: string): TargetRef => ({
  type: kind,
  id,
});

/** The evidence links of the target's items, as `loadEvidence` reads them. */
async function evidenceOf(
  tx: DatabaseTransaction,
  target: ImportTargetV2,
  refs: readonly ItemRef[],
) {
  return target.kind === "validation"
    ? await loadEvidence(tx, target.id, refs)
    : () => ({ evidence: [], activeCount: 0 });
}

/** Whether a link to the same log or URL is attached already: not added again (design-spec 6.7). */
const isAttached = (
  attached: { researchLog: { id: string } | null; url: string | null }[],
  piece: ImportEvidence,
  logIds: ReadonlyMap<string, string>,
) =>
  "url" in piece
    ? attached.some((a) => a.url === piece.url)
    : attached.some(
        (a) =>
          a.researchLog?.id ===
          ("researchLogId" in piece
            ? piece.researchLogId
            : logIds.get(piece.newResearchLog)),
      );

/**
 * Applies a v2 import to `target` (SDD 5.10 X3): every change or none. Research logs the
 * import adds come first, so evidence can cite them; the history gets one row an item,
 * all under the operation's batch.
 *
 * @param target Read under `FOR UPDATE`: its answers.
 * @param operation Its `at` is when everything changes (a plan's `planContentTime`).
 * @throws {ApiError} CONFLICT_MULTI, NOT_IMPORTABLE, FACT_REQUIRES_EVIDENCE,
 * PERCENT_ONLY_FOR_VARIABLE, OUT_OF_RANGE, or what `checkBody` throws
 */
export async function applyImportV2(
  tx: DatabaseTransaction,
  target: ImportTargetV2,
  body: Body,
  operation: HistoryOperation,
): Promise<ImportResultV2> {
  const at = operation.at;
  const userId = operation.changedById;
  const { texts, retired } = checkBody(target, body);
  const stored = await lockRows(tx, target, body);
  const numbersNow =
    body.numbers.length === 0
      ? new Map<string, StoredRow>()
      : new Map(
          (
            (await tx
              .select()
              .from(economicsInputs)
              .where(
                and(
                  eq(economicsInputs.validationId, target.id),
                  inArray(
                    economicsInputs.fieldKey,
                    body.numbers.map((number) => number.field),
                  ),
                ),
              )
              .for("update")) as unknown as (StoredRow & { fieldKey: string })[]
          ).map((row) => [row.fieldKey, row]),
        );

  // What the stored content refuses waits until the versions are checked: a change read
  // at an old version is a conflict first (SDD 5.10 X3「検査の順」).
  let refused: unknown = null;
  const unlessRefused = <T>(run: () => T): T | undefined => {
    try {
      return run();
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      refused ??= error;
      return undefined;
    }
  };
  body.rows.forEach((row, index) => {
    if (row.id !== undefined && !stored.has(row.id)) {
      refused ??= invalid(
        `rows.${index}.id`,
        "invalid_value",
        "No such row in this target",
      );
    }
  });

  // ---- What each change leaves, and the versions it was read at ----
  const conflicts: {
    ref: TargetRef;
    row: {
      value: unknown;
      lockVersion: number;
      updatedAt: Date;
      updatedById: string | null;
    };
  }[] = [];
  const itemRefs: ItemRef[] = [
    ...body.answers.map((answer) => ({
      type: "validation_answer" as const,
      id: target.id,
      key: answer.questionKey,
    })),
    ...body.numbers.map((number) => ({
      type: "economics_input" as const,
      id: target.id,
      key: number.field,
    })),
    ...body.rows.flatMap((row) =>
      row.id !== undefined && TAKES_EVIDENCE.has(row.kind)
        ? [{ type: row.kind as ItemRef["type"], id: row.id }]
        : [],
    ),
  ];
  const evidence = await evidenceOf(tx, target, itemRefs);
  /** The pieces of `sent` not attached to `ref` already: those an import adds (design-spec 6.7). */
  const fresh = (
    ref: ItemRef | null,
    sent: readonly ImportEvidence[] | undefined,
  ) =>
    (sent ?? []).filter(
      (piece) =>
        ref === null ||
        "newResearchLog" in piece ||
        !isAttached(evidence(ref).evidence as never, piece, new Map()),
    );

  interface AnswerWrite {
    index: number;
    question: TemplateQuestion;
    stored: StoredAnswerV2 | undefined;
    text: string | null;
    rows: PlanTableRow[] | null;
    fau: Fau | null;
    confidence: Confidence | null;
    textChanged: boolean;
    contentChanged: boolean;
    judge: () => void;
  }
  const answerWrites: AnswerWrite[] = [];
  /** An answer read at an old version: a conflict, whatever its content (5.10 X3). */
  const answerConflict = (
    answer: Body["answers"][number],
    storedAnswer: StoredAnswerV2 | undefined,
  ) => {
    if (
      storedAnswer === undefined ||
      storedAnswer.lockVersion === answer.baseLockVersion
    ) {
      return false;
    }
    conflicts.push({
      ref: {
        type:
          target.kind === "validation" ? "validation_answer" : "plan_answer",
        id: target.id,
        key: answer.questionKey,
      },
      row: {
        value: { text: storedAnswer.text },
        lockVersion: storedAnswer.lockVersion,
        updatedAt: storedAnswer.updatedAt,
        updatedById: storedAnswer.updatedById,
      },
    });
    return true;
  };
  body.answers.forEach((answer, index) => {
    const storedAnswer = target.answers.get(answer.questionKey);
    if (retired.has(index)) {
      if (answerConflict(answer, storedAnswer)) return;
      refused ??= new ApiError(
        "NOT_IMPORTABLE",
        "A template migration hid this question",
      );
      return;
    }
    const question = questionOf(target, answer.questionKey) as TemplateQuestion;
    const before = {
      text: storedAnswer?.text ?? null,
      rows: storedAnswer?.rows ?? null,
      fau: storedAnswer?.fau ?? null,
      confidence: storedAnswer?.confidence ?? null,
    };
    const sentText = texts[index];
    const text = sentText === undefined ? before.text : sentText;
    let rows = before.rows;
    let judge = () => {};
    if (answer.rows !== undefined) {
      const now = before.rows ?? [];
      if (answer.rows.length < now.length) {
        if (answerConflict(answer, storedAnswer)) return;
        refused ??= invalid(
          `answers.${index}.rows`,
          "too_small",
          "Rows can't be removed by import",
        );
        return;
      }
      // P5's checks of the cells, their paths put under this answer.
      const under = (run: () => void) => pathUnder(`answers.${index}`, run);
      const cells = unlessRefused(() => {
        let checked: ReturnType<typeof checkRows> | undefined;
        under(() => {
          checked = checkRows(question as never, answer.rows ?? [], now);
        });
        return checked as ReturnType<typeof checkRows>;
      });
      if (cells === undefined) {
        answerConflict(answer, storedAnswer);
        return;
      }
      rows = cells.rows;
      judge = () => under(cells.judge);
    }
    const textChanged = text !== before.text;
    let { fau, confidence } = before;
    if (target.kind === "validation" && question.hasFau) {
      if (answer.classification !== undefined) {
        fau = answer.classification.fau;
        confidence = answer.classification.confidence ?? null;
      } else if (textChanged) {
        fau = null;
        confidence = null;
      }
      if (!hasText(text) && (fau === "fact" || fau === "assumption")) {
        if (answer.classification !== undefined) {
          if (answerConflict(answer, storedAnswer)) return;
          refused ??= invalid(
            `answers.${index}.classification.fau`,
            "invalid_value",
            "A Fact or Assumption needs an answer",
          );
          return;
        }
        fau = null;
        confidence = null;
      }
    }
    const added =
      fresh(
        target.kind === "validation"
          ? {
              type: "validation_answer",
              id: target.id,
              key: answer.questionKey,
            }
          : null,
        answer.evidence,
      ).length > 0;
    const contentChanged =
      textChanged ||
      JSON.stringify(rows) !== JSON.stringify(before.rows) ||
      fau !== before.fau ||
      confidence !== before.confidence;
    if (!contentChanged && !added) return;
    if (answerConflict(answer, storedAnswer)) return;
    answerWrites.push({
      index,
      question,
      stored: storedAnswer,
      text,
      rows,
      fau,
      confidence,
      textChanged,
      contentChanged,
      judge,
    });
  });

  interface RowWrite {
    index: number;
    change: RowChange;
    row: StoredRow | undefined;
    values: Record<string, unknown>;
  }
  const rowWrites: RowWrite[] = [];
  /** A row read at an old version: a conflict, whatever its content (5.10 X3). */
  const rowConflict = (change: RowChange, row: StoredRow | undefined) => {
    if (row === undefined || row.lockVersion === change.baseLockVersion) {
      return false;
    }
    conflicts.push({
      ref: refOfRow(change.kind, row.id),
      row: {
        value: contentOf(change.kind, row, []),
        lockVersion: row.lockVersion,
        updatedAt: row.updatedAt,
        updatedById: row.updatedById,
      },
    });
    return true;
  };
  body.rows.forEach((change, index) => {
    const row = change.id === undefined ? undefined : stored.get(change.id);
    let values: Record<string, unknown>;
    if (change.kind === "cost_item") {
      const base =
        row ??
        ({
          category: change.category,
          inputMode: "amount",
          amount: null,
          percent: null,
          name: "",
          isLumpSum: false,
          whyNeeded: null,
          canReduce: null,
          notes: null,
          fau: null,
          confidence: null,
        } as unknown as CostRow);
      const update = {
        ...change.fields,
        ...(change.classification === undefined
          ? {}
          : { classification: change.classification }),
        lockVersion: 0,
      };
      const checked = unlessRefused(() => {
        checkCostBody(base as CostRow, update as never);
        return changedCostRow(base as CostRow, update as never);
      });
      if (checked === undefined) {
        rowConflict(change, row);
        return;
      }
      values = checked;
      // An amount the AI changed without its F/A/U goes Unclassified, as an answer whose
      // text changes does (design-spec 6.7 ③).
      if (
        change.classification === undefined &&
        row !== undefined &&
        (checked.amount !== (row.amount ?? null) ||
          checked.percent !== (row.percent ?? null))
      ) {
        values = { ...checked, fau: null, confidence: null };
      }
    } else {
      if (
        change.kind === "execution_item" &&
        row !== undefined &&
        unlessRefused(() => {
          pathUnder(`rows.${index}.fields`, () =>
            checkTypeFields(row.type as ExecutionType, change.fields as never),
          );
          return true;
        }) === undefined
      ) {
        rowConflict(change, row);
        return;
      }
      values = { ...change.fields };
    }
    const before = row === undefined ? null : contentOf(change.kind, row, []);
    const after = contentOf(change.kind, { ...(row ?? {}), ...values }, []);
    const added =
      fresh(
        row === undefined || !TAKES_EVIDENCE.has(change.kind)
          ? null
          : { type: change.kind as ItemRef["type"], id: row.id },
        change.evidence,
      ).length > 0;
    if (row !== undefined && sameContent(before, after) && !added) return;
    if (rowConflict(change, row)) return;
    rowWrites.push({ index, change, row, values });
  });

  interface NumberWrite {
    index: number;
    change: Body["numbers"][number];
    row: StoredRow | undefined;
    value: number | null;
    fau: Fau | null;
    confidence: Confidence | null;
  }
  const numberWrites: NumberWrite[] = [];
  /** A number read at an old version: a conflict, whatever its value (5.10 X3). */
  const numberConflict = (
    change: Body["numbers"][number],
    row: (StoredRow & { value: number | null }) | undefined,
  ) => {
    if (row === undefined || row.lockVersion === change.baseLockVersion) {
      return false;
    }
    conflicts.push({
      ref: { type: "economics_input", id: target.id, key: change.field },
      row: {
        value: { value: row.value },
        lockVersion: row.lockVersion,
        updatedAt: row.updatedAt,
        updatedById: row.updatedById,
      },
    });
    return true;
  };
  body.numbers.forEach((change, index) => {
    const row = numbersNow.get(change.field) as
      | (StoredRow & {
          value: number | null;
          fau: Fau | null;
          confidence: Confidence | null;
        })
      | undefined;
    const classified = unlessRefused(() =>
      classifyNumber({
        current: { fau: row?.fau ?? null, confidence: row?.confidence ?? null },
        sent: change.classification,
        valueSent: change.value !== null,
        hasValue: change.value !== null,
        valuePath: `numbers.${index}.value`,
      }),
    );
    if (classified === undefined) {
      numberConflict(change, row);
      return;
    }
    const value = classified.clearValue ? null : change.value;
    // A value the AI changed without its F/A/U goes Unclassified (design-spec 6.7 ③).
    const state =
      change.classification === undefined && value !== (row?.value ?? null)
        ? { ...classified, fau: null, confidence: null }
        : classified;
    const same =
      (row?.value ?? null) === value &&
      (row?.fau ?? null) === state.fau &&
      (row?.confidence ?? null) === state.confidence;
    const ref = {
      type: "economics_input" as const,
      id: target.id,
      key: change.field,
    };
    if (same && fresh(ref, change.evidence).length === 0) return;
    if (numberConflict(change, row)) return;
    numberWrites.push({
      index,
      change,
      row,
      value,
      fau: state.fau,
      confidence: state.confidence,
    });
  });

  if (conflicts.length > 0) {
    const authors = await loadUserRefs(
      tx,
      conflicts.flatMap(({ row }) =>
        row.updatedById === null ? [] : [row.updatedById],
      ),
      target.workspaceId,
    );
    throw new ApiError(
      "CONFLICT_MULTI",
      "Someone else changed some of these items first",
      {
        conflicts: conflicts.map(({ ref, row }) => ({
          target: ref,
          current: {
            value: row.value,
            lockVersion: row.lockVersion,
            updatedAt: row.updatedAt.toISOString(),
            updatedBy:
              row.updatedById === null
                ? null
                : (authors.get(row.updatedById) ?? null),
          },
        })),
      },
    );
  }

  if (refused !== null) throw refused;

  // ---- What depends on what is stored ----
  // Display conditions after this import's own answers to what they name (02 OCEAN).
  const shownTexts = new Map(
    [...target.answers].map(([key, answer]) => [key, { text: answer.text }]),
  );
  for (const write of answerWrites)
    shownTexts.set(write.question.key, { text: write.text });
  for (const write of answerWrites) {
    if (!isQuestionShown(write.question, shownTexts)) {
      throw new ApiError("NOT_IMPORTABLE", "The question is hidden");
    }
    write.judge();
  }
  const countOf = (ref: ItemRef, sent: readonly ImportEvidence[] | undefined) =>
    evidence(ref).activeCount + fresh(ref, sent).length;
  for (const write of answerWrites) {
    const ref = {
      type: "validation_answer" as const,
      id: target.id,
      key: write.question.key,
    };
    const isNewFact =
      write.fau === "fact" &&
      (write.textChanged || write.stored?.fau !== "fact");
    if (isNewFact && countOf(ref, body.answers[write.index]?.evidence) === 0) {
      throw new ApiError(
        "FACT_REQUIRES_EVIDENCE",
        "A Fact needs evidence that is still attached",
      );
    }
  }
  for (const write of numberWrites) {
    const ref = {
      type: "economics_input" as const,
      id: target.id,
      key: write.change.field,
    };
    if (
      write.fau === "fact" &&
      write.row?.fau !== "fact" &&
      countOf(ref, write.change.evidence) === 0
    ) {
      throw new ApiError(
        "FACT_REQUIRES_EVIDENCE",
        "A Fact needs evidence that is still attached",
      );
    }
  }
  for (const write of rowWrites) {
    if (write.change.kind !== "cost_item") continue;
    const fau = write.values.fau;
    // Evidence that counts: what the row has and what this import adds to it, as for
    // answers and numbers; a new row only what it brings.
    const counted =
      write.row === undefined
        ? fresh(null, write.change.evidence).length
        : countOf(
            { type: "cost_item", id: write.row.id },
            write.change.evidence,
          );
    if (fau === "fact" && write.row?.fau !== "fact" && counted === 0) {
      throw new ApiError(
        "FACT_REQUIRES_EVIDENCE",
        "A Fact needs evidence that is still attached",
      );
    }
  }

  // ---- Writes ----
  const changes: HistoryChange[] = [];
  const created = { updatedById: userId, createdAt: at, updatedAt: at };
  const logIds = new Map<string, string>();
  const rowIds = new Map<RowWrite, string>();
  const sectionCounts = new Map<string, { updated: number; added: number }>();
  const count = (section: string | null, kind: "updated" | "added") => {
    if (section === null) return;
    const counts = sectionCounts.get(section) ?? { updated: 0, added: 0 };
    counts[kind] += 1;
    sectionCounts.set(section, counts);
  };
  const executionSection = (type: string) =>
    target.sections.find((section) =>
      section.questions.some(
        (question) =>
          question.options?.kind === "execution_view" &&
          question.options.executionType === type,
      ),
    )?.key ?? null;
  /** The section (plan item) ④ counts a row under; none for a type no item shows. */
  const sectionOfRow = (kind: AiRowKind, type?: string): string | null =>
    kind === "research_log_entry"
      ? "03"
      : kind === "competitor"
        ? "04"
        : kind === "cost_item"
          ? "05"
          : kind === "execution_item"
            ? executionSection(type ?? "")
            : "09";

  // Research logs first: evidence cites them.
  const ordered = [
    ...rowWrites.filter((w) => w.change.kind === "research_log_entry"),
    ...rowWrites.filter((w) => w.change.kind !== "research_log_entry"),
  ];
  const pendingContent: { write: RowWrite; id: string }[] = [];
  for (const write of ordered) {
    const { change, row, values } = write;
    if (row !== undefined) {
      const table = TABLES[change.kind] as typeof competitors;
      await tx
        .update(table)
        .set({
          ...(values as object),
          lockVersion: row.lockVersion + 1,
          updatedAt: at,
          updatedById: userId,
        })
        .where(eq(table.id, row.id));
      rowIds.set(write, row.id);
      pendingContent.push({ write, id: row.id });
      count(
        sectionOfRow(change.kind, row.type as string | undefined),
        "updated",
      );
      continue;
    }
    let id: string;
    switch (change.kind) {
      case "research_log_entry": {
        const fields = values as Partial<
          typeof researchLogEntries.$inferInsert
        >;
        const [inserted] = await tx
          .insert(researchLogEntries)
          .values({
            validationId: target.id,
            observedOn: fields.observedOn ?? null,
            topic: fields.topic as string,
            observation: fields.observation ?? null,
            sourceType: fields.sourceType ?? null,
            sourceUrl: fields.sourceUrl ?? null,
            supportsChecks: fields.supportsChecks ?? [],
            supportsNote: fields.supportsNote ?? null,
            createdById: userId,
            ...created,
          })
          .returning({ id: researchLogEntries.id });
        id = (inserted as { id: string }).id;
        logIds.set(change.newRef as string, id);
        break;
      }
      case "competitor":
      case "assumption": {
        const table = change.kind === "competitor" ? competitors : assumptions;
        const [inserted] = await tx
          .insert(table as typeof competitors)
          .values({
            ...values,
            validationId: target.id,
            sortOrder: await nextSortOrder(tx, table, target.id),
            ...created,
          } as typeof competitors.$inferInsert)
          .returning({ id: competitors.id });
        id = (inserted as { id: string }).id;
        break;
      }
      case "risk": {
        const [ordered] = await tx
          .select({ id: risks.id })
          .from(risks)
          .where(
            and(
              eq(risks.validationId, target.id),
              isNull(risks.deletedAt),
              sql`${risks.sortOrder} is not null`,
            ),
          )
          .limit(1);
        const [inserted] = await tx
          .insert(risks)
          .values({
            ...values,
            validationId: target.id,
            sortOrder:
              ordered === undefined
                ? null
                : await nextSortOrder(tx, risks, target.id),
            ...created,
          } as typeof risks.$inferInsert)
          .returning({ id: risks.id });
        id = (inserted as { id: string }).id;
        break;
      }
      case "cost_item": {
        const category = change.category as NonNullable<RowChange["category"]>;
        const [inserted] = await tx
          .insert(costItems)
          .values({
            ...values,
            validationId: target.id,
            category,
            templateKey: null,
            sortOrder: await nextSortOrder(
              tx,
              costItems,
              target.id,
              eq(costItems.category, category),
            ),
            ...created,
          } as typeof costItems.$inferInsert)
          .returning({ id: costItems.id });
        id = (inserted as { id: string }).id;
        break;
      }
      case "execution_item": {
        const type = change.executionType as NonNullable<
          RowChange["executionType"]
        >;
        const [last] = await tx
          .select({ max: sql<number | null>`max(${executionItems.sortOrder})` })
          .from(executionItems)
          .where(
            and(
              eq(executionItems.businessPlanId, target.id),
              eq(executionItems.type, type),
              isNull(executionItems.deletedAt),
            ),
          );
        const fields = values as Record<string, unknown>;
        const status = EXECUTION_STATUSES[type][0] ?? null;
        const [inserted] = await tx
          .insert(executionItems)
          .values({
            businessPlanId: target.id,
            type,
            title: fields.title as string,
            assigneeUserId: null,
            assigneeName: null,
            ...sentColumns(fields as never),
            launchTiming:
              type === "launch"
                ? ((fields.launchTiming as never) ?? "other")
                : null,
            status,
            completedAt: completes(status) ? at : null,
            kpiActualUpdatedAt: null,
            fromPreset: false,
            sortOrder: (last?.max ?? -1) + 1,
            ...created,
          })
          .returning({ id: executionItems.id });
        id = (inserted as { id: string }).id;
        break;
      }
    }
    rowIds.set(write, id);
    pendingContent.push({ write, id });
    count(sectionOfRow(change.kind, change.executionType), "added");
  }

  // Evidence: links in the order sent, each new research log by its new ID. A piece the
  // item has, or that came earlier in the same list, is not attached again (as V4).
  const link = async (
    ref: ItemRef,
    pieces: readonly ImportEvidence[] | undefined,
  ) => {
    const attached = evidence(ref).evidence;
    const ids: string[] = [];
    const sent = new Set<string>();
    for (const piece of pieces ?? []) {
      if (isAttached(attached as never, piece, logIds)) continue;
      const logId =
        "researchLogId" in piece
          ? piece.researchLogId
          : "newResearchLog" in piece
            ? (logIds.get(piece.newResearchLog) ?? null)
            : null;
      const key =
        logId === null && "url" in piece ? `url:${piece.url}` : `log:${logId}`;
      if (sent.has(key)) continue;
      sent.add(key);
      if ("researchLogId" in piece) {
        const [log] = await tx
          .select({ id: researchLogEntries.id })
          .from(researchLogEntries)
          .where(
            and(
              eq(researchLogEntries.id, piece.researchLogId),
              eq(researchLogEntries.validationId, target.id),
              isNull(researchLogEntries.deletedAt),
            ),
          );
        if (log === undefined) {
          throw invalid(
            "evidence",
            "invalid_value",
            "Not a research log of this validation",
          );
        }
      }
      const [inserted] = await tx
        .insert(evidenceLinks)
        .values({
          workspaceId: target.workspaceId,
          validationId: target.id,
          targetType: ref.type,
          targetId: ref.id,
          targetKey: ref.key ?? null,
          researchLogEntryId: logId,
          url: logId === null && "url" in piece ? piece.url : null,
          note: "url" in piece ? (piece.note ?? null) : null,
          createdById: userId,
          createdAt: at,
          updatedAt: at,
        } as typeof evidenceLinks.$inferInsert)
        .returning({ id: evidenceLinks.id });
      ids.push((inserted as { id: string }).id);
    }
    return ids;
  };
  const evidenceIdsOf = (ref: ItemRef) =>
    evidence(ref).evidence.map((piece) => piece.id);

  // The rows' history, with the evidence they now cite.
  for (const { write, id } of pendingContent) {
    const { change, row, values } = write;
    const ref: ItemRef = { type: change.kind as ItemRef["type"], id };
    const before = row === undefined ? [] : evidenceIdsOf(ref);
    const added = TAKES_EVIDENCE.has(change.kind)
      ? await link(ref, change.evidence)
      : [];
    if (
      row !== undefined &&
      added.length > 0 &&
      sameContent(
        contentOf(change.kind, row, []),
        contentOf(change.kind, { ...row, ...values }, []),
      )
    ) {
      // Evidence alone raises the version, as V4 does.
      const table = TABLES[change.kind] as typeof competitors;
      await tx
        .update(table)
        .set({
          lockVersion: row.lockVersion + 1,
          updatedAt: at,
          updatedById: userId,
        })
        .where(eq(table.id, row.id));
    }
    const [now] = await tx
      .select()
      .from(TABLES[change.kind] as typeof competitors)
      .where(eq((TABLES[change.kind] as typeof competitors).id, id));
    changes.push({
      target: refOfRow(change.kind, id),
      action: row === undefined ? "create" : "update",
      before: row === undefined ? null : contentOf(change.kind, row, before),
      after: contentOf(change.kind, now as unknown as Record<string, unknown>, [
        ...before,
        ...added,
      ]),
    });
  }

  for (const write of numberWrites) {
    const { change, row } = write;
    const ref = {
      type: "economics_input" as const,
      id: target.id,
      key: change.field,
    };
    const before = evidenceIdsOf(ref);
    const values = {
      value: write.value,
      fau: write.fau,
      confidence: write.confidence,
    };
    if (row === undefined) {
      await tx.insert(economicsInputs).values({
        validationId: target.id,
        fieldKey: change.field,
        ...values,
        lockVersion: 1,
        ...created,
      });
    } else {
      await tx
        .update(economicsInputs)
        .set({
          ...values,
          lockVersion: row.lockVersion + 1,
          updatedAt: at,
          updatedById: userId,
        })
        .where(
          and(
            eq(economicsInputs.validationId, target.id),
            eq(economicsInputs.fieldKey, change.field),
          ),
        );
    }
    const added = await link(ref, change.evidence);
    changes.push({
      target: ref,
      action: row === undefined ? "create" : "update",
      before:
        row === undefined ? null : economicsInputContent(row as never, before),
      after: economicsInputContent(values, [...before, ...added]),
    });
    count("06-08", "updated");
  }

  for (const write of answerWrites) {
    const key = write.question.key;
    const isValidation = target.kind === "validation";
    const ref = {
      type: isValidation
        ? ("validation_answer" as const)
        : ("plan_answer" as const),
      id: target.id,
      key,
    };
    const before = isValidation ? evidenceIdsOf(ref as ItemRef) : [];
    const seen = write.textChanged && isValidation ? { numbersSeenAt: at } : {};
    if (isValidation) {
      const values = {
        text: write.text,
        fau: write.fau,
        confidence: write.confidence,
        ...seen,
      };
      if (write.stored === undefined) {
        await tx.insert(validationAnswers).values({
          validationId: target.id,
          questionKey: key,
          ...values,
          lockVersion: 1,
          ...created,
        });
      } else {
        await tx
          .update(validationAnswers)
          .set({
            ...values,
            lockVersion: write.stored.lockVersion + 1,
            updatedAt: at,
            updatedById: userId,
          })
          .where(
            and(
              eq(validationAnswers.validationId, target.id),
              eq(validationAnswers.questionKey, key),
            ),
          );
      }
    } else {
      const values = { text: write.text, rows: write.rows };
      if (write.stored === undefined) {
        await tx.insert(planAnswers).values({
          businessPlanId: target.id,
          questionKey: key,
          ...values,
          lockVersion: 1,
          ...created,
        });
      } else {
        await tx
          .update(planAnswers)
          .set({
            ...values,
            lockVersion: write.stored.lockVersion + 1,
            updatedAt: at,
            updatedById: userId,
          })
          .where(
            and(
              eq(planAnswers.businessPlanId, target.id),
              eq(planAnswers.questionKey, key),
            ),
          );
      }
    }
    const added = isValidation
      ? await link(ref as ItemRef, body.answers[write.index]?.evidence)
      : [];
    const content = (
      state: {
        text: string | null;
        rows: PlanTableRow[] | null;
        fau: Fau | null;
        confidence: Confidence | null;
      },
      ids: readonly string[],
    ) =>
      isValidation
        ? validationAnswerContent(state, ids)
        : planAnswerContent({ text: state.text, rows: state.rows });
    changes.push({
      target: ref,
      action: write.stored === undefined ? "create" : "update",
      before:
        write.stored === undefined
          ? null
          : content(
              {
                text: write.stored.text,
                rows: write.stored.rows,
                fau: write.stored.fau,
                confidence: write.stored.confidence,
              },
              before,
            ),
      after: content(
        {
          text: write.text,
          rows: write.rows,
          fau: write.fau,
          confidence: write.confidence,
        },
        [...before, ...added],
      ),
    });
    count(
      isValidation
        ? scopeKeyOfQuestionSection(write.question.sectionKey)
        : write.question.sectionKey,
      "updated",
    );
  }

  if (changes.length > 0) await withHistory(tx, operation, async () => changes);

  const added = rowWrites.filter((write) => write.row === undefined).length;
  const needsClassification =
    answerWrites.filter(
      (w) =>
        target.kind === "validation" &&
        w.question.hasFau &&
        hasText(w.text) &&
        w.fau === null,
    ).length +
    numberWrites.filter((w) => w.value !== null && w.fau === null).length +
    rowWrites.filter(
      (w) =>
        w.change.kind === "cost_item" &&
        w.values.fau === null &&
        (w.values.amount != null || w.values.percent != null),
    ).length;
  return {
    applied: changes.length,
    added,
    needsClassification,
    sections: [...sectionCounts].map(([key, counts]) => ({ key, ...counts })),
  };
}
