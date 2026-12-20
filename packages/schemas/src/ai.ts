import { z } from "zod";
import {
  answerTypeSchema,
  classificationInputSchema,
  classificationSchema,
  costCategorySchema,
  economicsFieldSchema,
  executionTypeSchema,
  queryBooleanSchema,
  queryIntSchema,
  queryListSchema,
  questionOptionsSchema,
  templateKindSchema,
  uuidSchema,
  versionedSchema,
} from "./common";
import { longTextSchema, moneySchema, shortTextSchema } from "./input-rules";
import {
  executionItemSchema,
  planPartSchema,
  planTableRowSchema,
} from "./plans";
import {
  assumptionSchema,
  competitorSchema,
  costItemSchema,
  economicsInputSchema,
  researchLogEntrySchema,
  riskSchema,
} from "./worksheets";

// The AI round trip of SDD 5.10 (X1–X3) and the formats of design-spec 6.6・6.7.

/** `format` of what X1 writes (design-spec 6.6). */
export const AI_EXPORT_FORMAT = "moonx-export";
/** `format` of the JSON reply an AI writes back, which 25 reads (design-spec 6.6). */
export const AI_REPLY_FORMAT = "moonx-reply";
/** `version` of both formats for a self-analysis. */
export const AI_FORMAT_VERSION = 1;
/**
 * `version` of both formats for a validation or plan (design-spec 6.6): rows, numbers,
 * tables and the app's instructions besides the questions. 25 still reads a version 1
 * reply, as its answers only.
 */
export const AI_FORMAT_VERSION_V2 = 2;

/** The rows an import adds and updates (SDD 5.10 X3). */
export const aiRowKindSchema = z.enum([
  "research_log_entry",
  "competitor",
  "assumption",
  "risk",
  "cost_item",
  "execution_item",
]);
export type AiRowKind = z.infer<typeof aiRowKindSchema>;

/**
 * The query of X1. Without `sections`, `items` or `part` the scope is the whole
 * self-analysis, every question section of the validation or the whole plan; a list
 * left empty (`sections=`) is a scope with nothing in it (422 EMPTY_SCOPE).
 */
export const aiExportQuerySchema = z
  .object({
    source: templateKindSchema,
    /** The validation or plan. A self-analysis is the caller's own and takes none. */
    id: z.string().optional(),
    /** Self-analysis and validation section keys. */
    sections: queryListSchema.optional(),
    /** Plan item numbers. One the template lacks is refused by X1 itself (`items`). */
    items: queryListSchema.pipe(z.array(queryIntSchema)).optional(),
    part: planPartSchema.optional(),
    includeEmpty: queryBooleanSchema.default(true),
    includeExamples: queryBooleanSchema.default(true),
    includeReference: queryBooleanSchema.default(true),
  })
  .superRefine((query, ctx) => {
    if (query.source !== "self_analysis" && query.id === undefined) {
      ctx.addIssue({
        code: "invalid_type",
        expected: "string",
        input: undefined,
        path: ["id"],
        message: "Required for a validation or plan",
      });
    }
    const plan = query.source === "business_plan";
    const extra = [
      query.source === "self_analysis" && query.id !== undefined ? "id" : null,
      plan && query.sections !== undefined ? "sections" : null,
      !plan && query.items !== undefined ? "items" : null,
      !plan && query.part !== undefined ? "part" : null,
      plan && query.items !== undefined && query.part !== undefined
        ? "part"
        : null,
    ].filter((key) => key !== null);
    if (extra.length > 0) {
      ctx.addIssue({
        code: "unrecognized_keys",
        keys: extra,
        input: query,
        message: `Not taken by ${query.source} with these: ${extra.join(", ")}`,
      });
    }
  });
export type AiExportQuery = z.infer<typeof aiExportQuerySchema>;

/**
 * The answer of an exported self-analysis question. Amount-with-reason questions have
 * `amount` and `reason`, the others `text` (design-spec 6.6).
 */
export const aiExportAnswerSchema = z.object({
  text: z.string().nullable().optional(),
  amount: z.number().nullable().optional(),
  reason: z.string().nullable().optional(),
});
export type AiExportAnswer = z.infer<typeof aiExportAnswerSchema>;

/** One question of the export, with its answer (design-spec 6.6). */
export const aiExportQuestionSchema = z.object({
  /** The question ID of design-spec 6.6. */
  id: z.string(),
  section: z.string(),
  title: z.string(),
  question: z.string(),
  /** Null when the template has none or the export leaves examples out. */
  example: z.string().nullable(),
  hint: z.string().nullable(),
  answerType: answerTypeSchema,
  /** Choice questions only. */
  choices: z.array(z.string()).optional(),
  answer: aiExportAnswerSchema,
});
export type AiExportQuestion = z.infer<typeof aiExportQuestionSchema>;

/** What a self-analysis export covers: its sections, null for the whole. */
export const aiExportScopeSchema = z.object({
  sections: z.array(z.string()).nullable(),
});
export type AiExportScope = z.infer<typeof aiExportScopeSchema>;

/**
 * What a validation or plan export covers: 13's section keys of a validation (null for
 * all), a plan's items or part (both null for the whole plan).
 */
export const aiExportScopeV2Schema = z.union([
  z.object({
    ideaName: z.string(),
    sections: z.array(z.string()).nullable(),
  }),
  z.object({
    planName: z.string(),
    items: z.array(z.int()).nullable(),
    part: planPartSchema.nullable(),
  }),
]);
export type AiExportScopeV2 = z.infer<typeof aiExportScopeV2Schema>;

/** A key number as 13 shows it, its bound and the reason it has none included. */
const shownValueSchema = z.object({ label: z.string(), value: z.string() });

/**
 * The read-only Reference of a validation or plan (design-spec 6.6): values as the
 * screens show them. A validation has its checks; a plan what 21 shows of the
 * validation it builds on, a row a line.
 */
export const aiReferenceSchema = z.object({
  /** By key metric key (design-spec 6.4). */
  keyNumbers: z.record(z.string(), shownValueSchema),
  checks: z.array(z.object({ name: z.string(), state: z.string() })).optional(),
  validation: z
    .object({
      answers: z.array(
        z.object({ id: z.string(), title: z.string(), text: z.string() }),
      ),
      competitors: z.array(z.string()),
      researchLog: z.array(z.string()),
      costRows: z.array(z.string()),
      assumptions: z.array(z.string()),
      risks: z.array(z.string()),
    })
    .optional(),
});
export type AiReference = z.infer<typeof aiReferenceSchema>;

/** One answer of a reply (design-spec 6.6). Amount questions take `amount` and `reason`. */
export const aiReplyAnswerSchema = z.object({
  id: z.string(),
  text: z.string().nullable().optional(),
  amount: z.number().nullable().optional(),
  reason: z.string().nullable().optional(),
});

/** The reply an AI writes back in JSON, which 25 reads (design-spec 6.6). */
export const aiReplySchema = z.object({
  format: z.literal(AI_REPLY_FORMAT),
  version: z.literal(AI_FORMAT_VERSION),
  answers: z.array(aiReplyAnswerSchema),
});
export type AiReply = z.infer<typeof aiReplySchema>;

/** `json` of X1: the `moonx-export` of design-spec 6.6. */
export const aiExportJsonSchema = z.object({
  format: z.literal(AI_EXPORT_FORMAT),
  version: z.literal(AI_FORMAT_VERSION),
  /** Local time in the caller's time zone with its offset. */
  exportedAt: z.string(),
  kind: z.literal("self_analysis"),
  scope: aiExportScopeSchema,
  templateVersion: z.int().positive(),
  currency: z.string(),
  /** The self-analysis template's prompt; left out when blank. */
  prompt: z.string().optional(),
  questions: z.array(aiExportQuestionSchema),
  reply: z.object({ instructions: z.string(), example: aiReplySchema }),
});
export type AiExportJson = z.infer<typeof aiExportJsonSchema>;

// ---- Version 2: validations and plans (design-spec 6.6) ----

/** A value of an exported field as the export writes it: text, a number, a list, or none. */
const aiFieldValueSchema = z.union([
  z.string(),
  z.number(),
  z.array(z.string()),
  z.null(),
]);

/**
 * An item of the `moonx-export` v2 besides the questions: a row, a number, a table, an
 * execution item. `fields` are keyed by the labels the Markdown writes.
 */
export const aiExportItemSchema = z.object({
  /** The ID the reply names it by (design-spec 6.6): `RL.A1B2C3D4`, `NU.SELLING_PRICE`. */
  id: z.string(),
  /** 13's section key (`03`, `06-08`) or the plan's item number (`23`). */
  section: z.string(),
  title: z.string(),
  fields: z.record(z.string(), aiFieldValueSchema),
  /** As the Markdown's F/A/U line; null for an item without F/A/U or none yet. */
  fau: z.string().nullable(),
  /** As the Markdown's Evidence line, one piece each. */
  evidence: z.array(z.string()),
});
export type AiExportItem = z.infer<typeof aiExportItemSchema>;

/** A question of the v2 export, with its answer and the rules of its field. */
export const aiExportQuestionV2Schema = aiExportQuestionSchema.extend({
  /** The answer, and for a validation question with F/A/U its F/A/U and evidence as the Markdown writes them. */
  answer: z.object({
    text: z.string().nullable(),
    fau: z.string().nullable().optional(),
    evidence: z.array(z.string()).optional(),
  }),
  /** Characters the answer may hold (design-spec 6.0.8). */
  maxLength: z.int().positive(),
  /** "V.02.OCEAN is Red or Mixed": shown only then; null when always shown. */
  shownWhen: z.string().nullable(),
  /** The key metrics it uses (its `reference`), by their labels; empty for none. */
  usesNumbers: z.array(z.string()),
  /** A plan's table sub-item: its columns and rows, Name masked. */
  table: z
    .object({
      columns: z.array(z.string()),
      rows: z.array(z.record(z.string(), aiFieldValueSchema)),
    })
    .optional(),
});
export type AiExportQuestionV2 = z.infer<typeof aiExportQuestionV2Schema>;

/** One answer of a v2 reply: a question, or a plan's text sub-item. */
const aiReplyV2AnswerSchema = z.object({
  id: z.string(),
  text: z.string().nullable().optional(),
  fau: z.string().optional(),
  confidence: z.string().optional(),
  evidence: z.array(z.string()).optional(),
});
const aiReplyV2RowSchema = z.object({
  /** The export's ID, or `{prefix}.NEW_{n}` for a row to add. */
  id: z.string(),
  /** By the labels the export writes. */
  fields: z.record(z.string(), aiFieldValueSchema),
  fau: z.string().optional(),
  confidence: z.string().optional(),
  evidence: z.array(z.string()).optional(),
});
const aiReplyV2NumberSchema = z.object({
  id: z.string(),
  value: z.union([z.number(), z.string(), z.null()]),
  fau: z.string().optional(),
  confidence: z.string().optional(),
  evidence: z.array(z.string()).optional(),
});
const aiReplyV2TableSchema = z.object({
  /** The table sub-item's question ID (`P.11.1`). */
  id: z.string(),
  /** Keyed by the column labels; the rows there now first, in their places. */
  rows: z.array(z.record(z.string(), aiFieldValueSchema)),
});

/** The reply an AI writes back in JSON for a validation or plan (design-spec 6.6). */
export const aiReplyV2Schema = z.object({
  format: z.literal(AI_REPLY_FORMAT),
  version: z.literal(AI_FORMAT_VERSION_V2),
  answers: z.array(aiReplyV2AnswerSchema).optional(),
  rows: z.array(aiReplyV2RowSchema).optional(),
  numbers: z.array(aiReplyV2NumberSchema).optional(),
  tables: z.array(aiReplyV2TableSchema).optional(),
});
export type AiReplyV2 = z.infer<typeof aiReplyV2Schema>;

/** `json` of X1 for a validation or plan: the `moonx-export` v2 of design-spec 6.6. */
export const aiExportJsonV2Schema = z.object({
  format: z.literal(AI_EXPORT_FORMAT),
  version: z.literal(AI_FORMAT_VERSION_V2),
  exportedAt: z.string(),
  kind: z.enum(["validation", "business_plan"]),
  scope: aiExportScopeV2Schema,
  templateVersion: z.int().positive(),
  currency: z.string(),
  /** The app's instructions: how to research, F/A/U, the reply's form, the formulas. */
  instructions: z.string(),
  /** The template version's guidance for an AI; left out when blank. */
  prompt: z.string().optional(),
  questions: z.array(aiExportQuestionV2Schema),
  researchLog: z.array(aiExportItemSchema),
  competitors: z.array(aiExportItemSchema),
  assumptions: z.array(aiExportItemSchema),
  risks: z.array(aiExportItemSchema),
  costRows: z.array(aiExportItemSchema),
  numbers: z.array(aiExportItemSchema),
  executionItems: z.array(aiExportItemSchema),
  /** Left out unless the export includes it: the values as they are now. */
  reference: aiReferenceSchema.optional(),
  reply: z.object({ instructions: z.string(), example: aiReplyV2Schema }),
});
export type AiExportJsonV2 = z.infer<typeof aiExportJsonV2Schema>;

/** X1's answer. */
export const aiExportSchema = z.object({
  markdown: z.string(),
  /** v1 for a self-analysis, v2 for a validation or plan. */
  json: z.union([aiExportJsonSchema, aiExportJsonV2Schema]),
  /** `moonx-export-{kind}-{name}-{date}`, without the extension. */
  fileBaseName: z.string(),
  questionCount: z.int().nonnegative(),
  /**
   * What the scope can import: questions, and for a validation or plan its rows, numbers,
   * tables and execution items too.
   */
  itemCount: z.int().nonnegative(),
  /** Everything the scope can import is empty: 24 warns "All questions are empty". */
  allEmpty: z.boolean(),
});
export type AiExport = z.infer<typeof aiExportSchema>;

/** The query of X2. */
export const importContextQuerySchema = z
  .object({ target: templateKindSchema, id: z.string().optional() })
  .superRefine((query, ctx) => {
    if (query.target === "self_analysis" && query.id !== undefined) {
      ctx.addIssue({
        code: "unrecognized_keys",
        keys: ["id"],
        input: query,
        message: "A self-analysis is the caller's own and takes no id",
      });
    }
    if (query.target !== "self_analysis" && query.id === undefined) {
      ctx.addIssue({
        code: "invalid_type",
        expected: "string",
        input: undefined,
        path: ["id"],
        message: "Required for a validation or plan",
      });
    }
  });

/** X2: what 24 and 25 need to know of where an import goes (SDD 5.10). */
export const importContextSchema = z.object({
  target: z.object({
    type: templateKindSchema,
    id: uuidSchema,
    /** The idea of a validation, the plan, or the owner of a self-analysis. */
    name: z.string(),
    /** The workspace of a validation or plan; null for a self-analysis. */
    workspaceId: uuidSchema.nullable(),
    /** The idea of a validation or plan, where the import returns to. */
    ideaId: uuidSchema.nullable(),
    /** For showing amounts. */
    currency: z.string().nullable(),
    /** The idea or plan is archived: 24 and 25 offer no export or import. */
    archived: z.boolean(),
  }),
  /** Every section of the template, in order. */
  sections: z.array(
    z.object({
      key: z.string(),
      title: z.string(),
      part: planPartSchema.nullable(),
      /** Has a question of a type an import can write. */
      importable: z.boolean(),
    }),
  ),
  questions: z.array(
    z.object({
      questionKey: z.string(),
      title: z.string(),
      /** The question asked (25 ③ heads each change with it). */
      prompt: z.string(),
      sectionKey: z.string(),
      answerType: answerTypeSchema,
      options: questionOptionsSchema.nullable(),
      /** False for tables, numbers and execution items. */
      importable: z.boolean(),
      /** The question has F/A/U (validation only): 25 ③ sets it again. */
      hasFau: z.boolean(),
      /**
       * Hidden by 02 OCEAN or by a template migration. A question a migration hid is
       * here only when it has a saved answer of a type an import can write, as the
       * version that had it defines it.
       */
      hidden: z.boolean(),
      /**
       * The answers it shows on, by question ID (`{ "V.02.OCEAN": ["Red", "Mixed"] }`):
       * 25 decides again whether it shows once the reply's own answer to that question
       * is put on it. Null when it always shows, and for a question a migration hid,
       * which `hidden` keeps hidden whatever the reply says.
       */
      displayCondition: z.record(z.string(), z.array(z.string())).nullable(),
      /** The key metrics a validation question uses (its `reference`); empty for none. */
      usesMetrics: z.array(z.string()),
      current: versionedSchema.extend({
        text: z.string().nullable(),
        amount: z.number().nullable(),
        /** Validation answers only. */
        classification: classificationSchema.nullable(),
        /** A plan's table sub-item: its rows now, with the values of removed columns. */
        rows: z.array(planTableRowSchema).nullable(),
      }),
    }),
  ),
  /**
   * The rows of a validation or plan an import adds to and updates, each with the ID the
   * export gives it (design-spec 6.6); null for a self-analysis. A validation has no
   * execution items, a plan none of the others.
   */
  rows: z
    .object({
      researchLog: z.array(
        researchLogEntrySchema.extend({ shortId: z.string() }),
      ),
      competitors: z.array(competitorSchema.extend({ shortId: z.string() })),
      assumptions: z.array(assumptionSchema.extend({ shortId: z.string() })),
      risks: z.array(riskSchema.extend({ shortId: z.string() })),
      costItems: z.array(costItemSchema.extend({ shortId: z.string() })),
      executionItems: z.array(
        executionItemSchema.extend({ shortId: z.string() }),
      ),
    })
    .nullable(),
  /** The numbers of 18 with their IDs; null for a self-analysis or plan. */
  numbers: z
    .array(economicsInputSchema.extend({ shortId: z.string() }))
    .nullable(),
});
export type ImportContext = z.infer<typeof importContextSchema>;
export type ImportContextRows = NonNullable<ImportContext["rows"]>;

/**
 * One answer an import writes. An amount-with-reason question takes `amount` and
 * `text` (its reason), each left out to keep what it holds. Checked against the
 * question afterwards: a short text has a shorter limit, a choice must be one of its
 * choices (in any case).
 */
export const importChangeSchema = z.object({
  questionKey: z.string(),
  text: longTextSchema.optional(),
  amount: moneySchema.nullable().optional(),
  /** Validation answers only: the F/A/U chosen again on 25 ③. */
  classification: classificationInputSchema.optional(),
  /** The version 25 read the answer at; 0 when it was not saved yet. */
  baseLockVersion: z.int().nonnegative(),
});
export type ImportChange = z.infer<typeof importChangeSchema>;

/** Evidence an import attaches: a research log there, one it adds, or a URL. */
export const importEvidenceSchema = z.union([
  z.strictObject({ researchLogId: uuidSchema }),
  /** A row of `rows` with this `newRef` and `kind: research_log_entry`. */
  z.strictObject({ newResearchLog: z.string() }),
  /** A URL with its note, as M2 takes them (the URL checked by X3, with its path). */
  z.strictObject({
    url: z.string(),
    note: shortTextSchema.optional(),
  }),
]);
export type ImportEvidence = z.infer<typeof importEvidenceSchema>;

/** An answer of a v2 import: a question, or a plan's text or table sub-item. */
export const importAnswerV2Schema = z.object({
  questionKey: z.string(),
  /** A text, short text or choice. */
  text: longTextSchema.optional(),
  /** A plan's table: the rows now in their places, then the rows added. */
  rows: z.array(planTableRowSchema).optional(),
  classification: classificationInputSchema.optional(),
  /** Validation questions with F/A/U only. */
  evidence: z.array(importEvidenceSchema).optional(),
  baseLockVersion: z.int().nonnegative(),
});
export type ImportAnswerV2 = z.infer<typeof importAnswerV2Schema>;

/**
 * A row of a v2 import. An existing row has `id` and `baseLockVersion`; a new one
 * `newRef`, and `category` for a cost row or `executionType` for an execution item.
 * `fields` hold only what changes, named and checked as V6, V8, V10, V14 and P9 take them.
 */
export const importRowV2Schema = z.object({
  kind: aiRowKindSchema,
  id: uuidSchema.optional(),
  baseLockVersion: z.int().nonnegative().optional(),
  newRef: z.string().optional(),
  category: costCategorySchema.optional(),
  executionType: executionTypeSchema.optional(),
  fields: z.record(z.string(), z.unknown()),
  /** Cost rows only. */
  classification: classificationInputSchema.optional(),
  /** Cost rows, competitors and assumptions only. */
  evidence: z.array(importEvidenceSchema).optional(),
});
export type ImportRowV2 = z.infer<typeof importRowV2Schema>;

/** A number of 18 a v2 import writes. `baseLockVersion` is 0 for one not saved yet. */
export const importNumberV2Schema = z.object({
  field: economicsFieldSchema,
  value: z.number().nullable(),
  classification: classificationInputSchema.optional(),
  evidence: z.array(importEvidenceSchema).optional(),
  baseLockVersion: z.int().nonnegative(),
});
export type ImportNumberV2 = z.infer<typeof importNumberV2Schema>;

/** The body of X3 for a validation or plan (SDD 5.10). */
export const importApplyV2Schema = z
  .object({
    version: z.literal(AI_FORMAT_VERSION_V2),
    target: z.object({
      type: z.enum(["validation", "business_plan"]),
      id: z.string(),
    }),
    answers: z.array(importAnswerV2Schema),
    rows: z.array(importRowV2Schema),
    numbers: z.array(importNumberV2Schema),
  })
  .superRefine((body, ctx) => {
    if (body.answers.length + body.rows.length + body.numbers.length === 0) {
      ctx.addIssue({
        code: "too_small",
        origin: "array",
        minimum: 1,
        inclusive: true,
        input: body.answers,
        path: ["answers"],
        message: "Nothing to import",
      });
    }
  });
export type ImportApplyV2 = z.infer<typeof importApplyV2Schema>;

/** The body of X3. */
export const importApplyV1Schema = z
  .object({
    target: z.object({
      type: templateKindSchema,
      /** The validation or plan; none for the caller's self-analysis. */
      id: z.string().optional(),
    }),
    changes: z.array(importChangeSchema).min(1),
  })
  .superRefine((body, ctx) => {
    const { type, id } = body.target;
    if (type === "self_analysis" && id !== undefined) {
      ctx.addIssue({
        code: "unrecognized_keys",
        keys: ["id"],
        input: body.target,
        path: ["target"],
        message: "A self-analysis is the caller's own and takes no id",
      });
    }
    if (type !== "self_analysis" && id === undefined) {
      ctx.addIssue({
        code: "invalid_type",
        expected: "string",
        input: undefined,
        path: ["target", "id"],
        message: "Required for a validation or plan",
      });
    }
  });
export type ImportApplyV1 = z.infer<typeof importApplyV1Schema>;

/** The body of X3: version 2 for a validation or plan, the first form for all three. */
export const importApplySchema = z.union([
  importApplyV2Schema,
  importApplyV1Schema,
]);
export type ImportApply = z.infer<typeof importApplySchema>;

/** X3's answer. */
export const importApplyResultSchema = z.object({
  /** Items whose content changed, the rows added included; unchanged ones are not counted. */
  applied: z.int().nonnegative(),
  /** Rows the import added (version 2); 0 for the first form. */
  added: z.int().nonnegative(),
  /** Items with F/A/U the import left Unclassified, which need F/A/U. */
  needsClassification: z.int().nonnegative(),
  /** The one operation H3 undoes as a whole. */
  batchId: uuidSchema,
  /** Version 2: by 13's section (validation) or item number (plan), those changed only. */
  sections: z.array(
    z.object({
      key: z.string(),
      updated: z.int().nonnegative(),
      added: z.int().nonnegative(),
    }),
  ),
});
export type ImportApplyResult = z.infer<typeof importApplyResultSchema>;
