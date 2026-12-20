import { computeEconomics } from "@moonx/domain";
import {
  type Assumption,
  type Competitor,
  type ConditionAnswer,
  type CostItem,
  type EconomicsField,
  type EconomicsInput,
  type EconomicsResult,
  type Evidence,
  economicsFieldSchema,
  type MetricValue,
  type ResearchLogEntry,
  type Risk,
  type TemplateQuestion,
  type TemplateSection,
  type ValidationAnswer,
} from "@moonx/schemas";
import { ana } from "./api";
import { validationHome } from "./ideas";

export const home = validationHome();
export const validationId = home.validationId;

const anaRef = {
  id: ana.id,
  displayName: ana.displayName,
  avatarUrl: null,
  badge: null,
};

export const question = (
  key: string,
  title: string,
  prompt: string,
  extra: Partial<TemplateQuestion> = {},
): TemplateQuestion => ({
  key,
  sectionKey: key.split(".")[1] ?? "",
  title,
  prompt,
  example: null,
  hint: null,
  answerType: "long_text",
  options: null,
  displayCondition: null,
  hasFau: true,
  usesMetrics: [],
  ...extra,
});

/** Three of 01's questions (data/templates/bcdx/validation.json). */
export const section01: TemplateSection = {
  key: "01",
  part: null,
  title: "Customer & Problem",
  subtitle: null,
  guidance: "Define exactly who pays.",
  questions: [
    question("V.01.WHO", "WHO", "Who is the primary paying customer?", {
      example: "Office workers near Lacson St.",
      hint: "Name who pays, not who uses.",
    }),
    question("V.01.PROBLEM", "PROBLEM", "What problem are we solving?"),
    question("V.01.PROOF", "PROOF", "What evidence suggests this exists?"),
  ],
};

/** 02's OCEAN and the questions it shows (6.2). */
export const section02: TemplateSection = {
  key: "02",
  part: null,
  title: "Market",
  subtitle: null,
  guidance: null,
  questions: [
    question(
      "V.02.CATEGORY",
      "CATEGORY",
      "How would you classify the market?",
      {
        answerType: "short_text",
      },
    ),
    question("V.02.OCEAN", "OCEAN", "Red, Blue, or Mixed?", {
      answerType: "choice",
      options: { kind: "choice", choices: ["Red", "Blue", "Mixed"] },
    }),
    question("V.02.RED_1", "RED: SURVIVORS", "Which competitors survive?", {
      displayCondition: { "V.02.OCEAN": ["Red", "Mixed"] },
    }),
    question("V.02.BLUE_1", "BLUE: GAP", "What is underserved?", {
      displayCondition: { "V.02.OCEAN": ["Blue", "Mixed"] },
    }),
  ],
};

/** A research log entry of the idea. */
export const entry = (
  id: string,
  topic: string,
  extra: Partial<ResearchLogEntry> = {},
): ResearchLogEntry => ({
  id,
  validationId,
  observedOn: "2026-09-20",
  topic,
  observation: null,
  sourceType: "store_observation",
  sourceUrl: null,
  supportsChecks: [],
  supportsNote: null,
  createdBy: anaRef,
  usedAsEvidenceCount: 0,
  commentCount: 0,
  lockVersion: 1,
  updatedAt: "2026-09-20T01:00:00.000Z",
  updatedBy: anaRef,
  ...extra,
});

export const survey = entry(
  "5e8c1d2a-0000-4000-8000-000000000001",
  "Lunch survey",
  { supportsChecks: ["demand_signal"], usedAsEvidenceCount: 1 },
);
export const prices = entry(
  "5e8c1d2a-0000-4000-8000-000000000002",
  "Prices downtown",
  { observedOn: "2026-09-18", sourceType: "price_check" },
);

/** Evidence citing `log`, as V2 returns it. */
export const evidenceOf = (
  id: string,
  log: ResearchLogEntry,
  deleted = false,
): Evidence => ({
  id,
  kind: "research_log",
  researchLog: {
    id: log.id,
    observedOn: log.observedOn,
    topic: log.topic,
    sourceType: log.sourceType,
    deleted,
  },
  url: null,
  note: null,
});

/** An answer as V2 returns it. */
export const answer = (
  questionKey: string,
  extra: Partial<ValidationAnswer> = {},
): ValidationAnswer => ({
  questionKey,
  text: null,
  classification: { fau: null, confidence: null, state: "empty", evidence: [] },
  hidden: false,
  commentCount: 0,
  numbersChanged: false,
  numbersChangedAt: null,
  lockVersion: 0,
  updatedAt: null,
  updatedBy: null,
  ...extra,
});

/**
 * V2 of `section` (SDD 5.7): one answer per question, and what it reads of the other
 * sections' display conditions (none unless `outside` says so).
 */
export const questionsRead = (
  section: TemplateSection,
  answers: readonly ValidationAnswer[] = section.questions.map(({ key }) =>
    answer(key),
  ),
  outside: {
    conditionAnswers?: ConditionAnswer[];
    decidesElsewhere?: string[];
    /** The key metrics the section's questions use, by key. */
    metrics?: Record<string, MetricValue>;
  } = {},
) => ({
  section,
  answers,
  metrics: outside.metrics ?? {},
  conditionAnswers: outside.conditionAnswers ?? [],
  decidesElsewhere: outside.decidesElsewhere ?? [],
});

/** A competitor as V8 returns it. */
export const competitor = (
  id: string,
  name: string,
  extra: Partial<Competitor> = {},
): Competitor => ({
  id,
  name,
  type: null,
  targetCustomer: null,
  offering: null,
  typicalPrice: null,
  priceNote: null,
  strength: null,
  weakness: null,
  whyChosen: null,
  whySurvive: null,
  evidence: [],
  sortOrder: 0,
  commentCount: 0,
  unresolvedThreadCount: 0,
  lockVersion: 1,
  updatedAt: "2026-09-20T01:00:00.000Z",
  updatedBy: anaRef,
  ...extra,
});

/** An assumption as V10 returns it. */
export const assumption = (
  id: string,
  statement: string,
  extra: Partial<Assumption> = {},
): Assumption => ({
  id,
  statement,
  whyBelieve: null,
  evidence: [],
  evidenceNote: null,
  confidence: null,
  disproveCondition: null,
  nextCheck: null,
  sortOrder: 0,
  commentCount: 0,
  lockVersion: 1,
  updatedAt: "2026-09-20T01:00:00.000Z",
  updatedBy: anaRef,
  ...extra,
});

/** A risk as V10 returns it. */
export const risk = (
  id: string,
  statement: string,
  extra: Partial<Risk> = {},
): Risk => ({
  id,
  statement,
  probability: null,
  impact: null,
  whyMatters: null,
  mitigation: null,
  howToValidate: null,
  sortOrder: null,
  commentCount: 0,
  lockVersion: 1,
  updatedAt: "2026-09-20T01:00:00.000Z",
  updatedBy: anaRef,
  ...extra,
});

/** A cost row as V12 returns it: Empty unless `extra` gives it a value. */
export const costItem = (
  id: string,
  category: CostItem["category"],
  name: string,
  extra: Partial<CostItem> = {},
): CostItem => ({
  id,
  category,
  templateKey: null,
  name,
  inputMode: "amount",
  amount: null,
  percent: null,
  isLumpSum: false,
  whyNeeded: null,
  canReduce: null,
  notes: null,
  classification: { fau: null, confidence: null, state: "empty", evidence: [] },
  sortOrder: 0,
  commentCount: 0,
  lockVersion: 1,
  updatedAt: "2026-09-20T01:00:00.000Z",
  updatedBy: anaRef,
  ...extra,
});

/** An Assumption of `confidence`, as a row with a value carries it. */
export const assumed = (
  confidence: "low" | "medium" | "high" = "medium",
): CostItem["classification"] => ({
  fau: "assumption",
  confidence,
  state: "assumption",
  evidence: [],
});

/** The nine numbers of 18 as V12 and V15 return them, those in `values` entered. */
export const economicsInputs = (
  values: Partial<Record<EconomicsField, number>> = {},
): EconomicsInput[] =>
  economicsFieldSchema.options.map((fieldKey) => {
    const value = values[fieldKey] ?? null;
    return {
      fieldKey,
      value,
      classification:
        value === null
          ? { fau: null, confidence: null, state: "empty", evidence: [] }
          : {
              fau: "assumption",
              confidence: "medium",
              state: "assumption",
              evidence: [],
            },
      commentCount: 0,
      lockVersion: value === null ? 0 : 1,
      updatedAt: value === null ? null : "2026-09-20T01:00:00.000Z",
      updatedBy: value === null ? null : anaRef,
    };
  });

/** What the API calculates for `items` and `inputs` (the screens calculate it again). */
export const resultOf = (
  items: readonly CostItem[],
  inputs: readonly EconomicsInput[],
): EconomicsResult =>
  computeEconomics({
    costRows: items.map((item) => ({
      category: item.category,
      templateKey: item.templateKey,
      inputMode: item.inputMode,
      amount: item.amount,
      percent: item.percent,
      fau: item.classification.fau,
    })),
    inputs: Object.fromEntries(
      inputs.map((input) => [
        input.fieldKey,
        { value: input.value, fau: input.classification.fau },
      ]),
    ),
  });
