import { describe, expect, test } from "bun:test";
import type {
  CheckResult,
  Classification,
  ImportContext,
  MetricValue,
  TemplateQuestion,
  TemplateSection,
} from "@moonx/schemas";
import {
  type AiExportV2Input,
  buildAiExportV2,
  isExecutionRowFilled,
  scopeKeysV2,
} from "./ai-export-v2";
import {
  executionFields,
  fieldByLabel,
  readEvidence,
  readFau,
  readFieldValue,
  readNumberValue,
  rowFields,
} from "./ai-fields";
import {
  numberShortId,
  parseAiId,
  rowShortIds,
  rowsStartingWith,
} from "./ai-ids";
import { matchBlocksV2, parseAiReplyV2 } from "./ai-import-v2";
import {
  applyBody,
  type DraftV2,
  draftOf,
  isApplicable,
  reviewDrafts,
  toApply,
} from "./ai-review-v2";
import { KEY_METRIC_KEYS } from "./economics";

// The v2 round trip of a validation and a plan (design-spec 6.6・6.7): the IDs, the
// export, a reply read back and matched, ③'s review and the body of X3.

const ID = {
  log: "a1b2c3d4-0000-4000-8000-000000000001",
  log2: "e5f60718-0000-4000-8000-000000000002",
  rival: "0f0e0d0c-0000-4000-8000-000000000003",
  rent: "11112222-0000-4000-8000-000000000004",
  permits: "33334444-0000-4000-8000-000000000005",
  milestone: "55556666-0000-4000-8000-000000000006",
  validation: "77778888-0000-4000-8000-000000000007",
  plan: "9999aaaa-0000-4000-8000-000000000008",
} as const;

const question = (
  key: string,
  overrides: Partial<TemplateQuestion> = {},
): TemplateQuestion => ({
  key,
  sectionKey: key.split(".")[1] ?? "",
  title: key.split(".")[2] ?? key,
  prompt: `${key}?`,
  example: null,
  hint: null,
  answerType: "long_text",
  options: null,
  displayCondition: null,
  hasFau: true,
  usesMetrics: [],
  ...overrides,
});

const section = (
  key: string,
  questions: TemplateQuestion[],
  title = key,
): TemplateSection => ({
  key,
  part: null,
  title,
  subtitle: null,
  guidance: null,
  questions,
});

const VALIDATION: TemplateSection[] = [
  section(
    "01",
    [question("V.01.WHO", { hint: "Name one group" })],
    "Customer & Problem",
  ),
  section(
    "02",
    [
      question("V.02.OCEAN", {
        answerType: "choice",
        options: { kind: "choice", choices: ["Red", "Blue", "Mixed"] },
      }),
      question("V.02.RED_1", {
        displayCondition: { "V.02.OCEAN": ["Red", "Mixed"] },
      }),
      question("V.02.SHARE"),
    ],
    "Market",
  ),
  section(
    "04",
    [question("V.04.SURVIVOR_PATTERNS", { hasFau: true })],
    "Competitors",
  ),
  section("08", [question("V.08.WORTH")], "Worth"),
  section("10", [question("V.10.NEXT", { answerType: "short_text" })], "Next"),
];

const empty: MetricValue = { value: null, bound: "exact", reason: "empty" };
const exact = (value: number): MetricValue => ({
  value,
  bound: "exact",
  reason: null,
});

const classification = (
  overrides: Partial<Classification> = {},
): Classification => ({
  fau: null,
  confidence: null,
  state: "empty",
  evidence: [],
  ...overrides,
});

const versioned = { lockVersion: 1, updatedAt: null, updatedBy: null };
const creator = {
  id: ID.validation,
  displayName: "Ana",
  avatarUrl: null,
  badge: null,
};

const checks: CheckResult[] = [
  {
    key: "competitors",
    state: "partial",
    count: 1,
    params: { min: 3, max: 5 },
    detail: null,
    link: null,
  },
  {
    key: "local_price",
    state: "not_started",
    count: null,
    params: { pricedCompetitors: 2, researchLogs: 2 },
    detail: null,
    link: null,
  },
  {
    key: "costs",
    state: "not_started",
    count: null,
    params: {},
    detail: null,
    link: null,
  },
  {
    key: "break_even",
    state: "not_started",
    count: null,
    params: {},
    detail: null,
    link: null,
  },
  {
    key: "permits",
    state: "not_started",
    count: null,
    params: { researchLogs: 1 },
    detail: null,
    link: null,
  },
  {
    key: "demand_signal",
    state: "not_started",
    count: 0,
    params: { researchLogs: 2 },
    detail: null,
    link: null,
  },
];

/** X2's context of a validation: two logs, a competitor, the rent and permits rows, the price. */
function validationContext(whoEvidence = true): ImportContext {
  const ids = rowShortIds("research_log_entry", [
    { id: ID.log },
    { id: ID.log2 },
  ]);
  const costIds = rowShortIds("cost_item", [
    { id: ID.rent, templateKey: "monthly.rent" },
    { id: ID.permits, templateKey: "initial.permits" },
  ]);
  const q = (
    key: string,
    current: Partial<ImportContext["questions"][number]["current"]> = {},
  ) => {
    const template = VALIDATION.flatMap((s) => s.questions).find(
      (x) => x.key === key,
    ) as TemplateQuestion;
    return {
      questionKey: key,
      title: template.title,
      prompt: template.prompt,
      sectionKey: template.sectionKey,
      answerType: template.answerType,
      options: template.options,
      importable: true,
      hasFau: template.hasFau,
      hidden: template.displayCondition !== null,
      displayCondition: template.displayCondition,
      usesMetrics: [],
      current: {
        text: null,
        amount: null,
        classification: classification(),
        rows: null,
        lockVersion: 0,
        updatedAt: null,
        updatedBy: null,
        ...current,
      },
    };
  };
  return {
    target: {
      type: "validation",
      id: ID.validation,
      name: "Healthy Food",
      workspaceId: ID.validation,
      ideaId: ID.validation,
      currency: "PHP",
      archived: false,
    },
    sections: VALIDATION.map((s) => ({
      key: s.key,
      title: s.title,
      part: null,
      importable: true,
    })),
    questions: [
      q("V.01.WHO", {
        text: "Office workers",
        classification: classification({
          fau: "assumption",
          confidence: "low",
          state: "assumption",
          evidence: whoEvidence
            ? [
                {
                  id: ID.validation,
                  kind: "research_log",
                  researchLog: {
                    id: ID.log,
                    observedOn: "2026-12-10",
                    topic: "Rents on Lacson St",
                    sourceType: "price_check",
                    deleted: false,
                  },
                  url: null,
                  note: null,
                },
              ]
            : [],
        }),
        lockVersion: 2,
      }),
      q("V.02.OCEAN"),
      q("V.02.RED_1"),
      q("V.02.SHARE"),
      q("V.04.SURVIVOR_PATTERNS"),
      q("V.08.WORTH"),
      q("V.10.NEXT"),
    ],
    rows: {
      researchLog: [
        {
          ...versioned,
          id: ID.log,
          validationId: ID.validation,
          observedOn: "2026-12-10",
          topic: "Rents on Lacson St",
          observation: null,
          sourceType: "price_check",
          sourceUrl: null,
          supportsChecks: ["local_price"],
          supportsNote: null,
          createdBy: creator,
          usedAsEvidenceCount: 0,
          commentCount: 0,
          shortId: ids.get(ID.log) as string,
        } as never,
        {
          ...versioned,
          id: ID.log2,
          validationId: ID.validation,
          observedOn: null,
          topic: "Food court survey",
          observation: null,
          sourceType: null,
          sourceUrl: null,
          supportsChecks: [],
          supportsNote: null,
          createdBy: creator,
          usedAsEvidenceCount: 0,
          commentCount: 0,
          shortId: ids.get(ID.log2) as string,
        } as never,
      ],
      competitors: [
        {
          ...versioned,
          id: ID.rival,
          name: "Bongbong's",
          type: "direct",
          targetCustomer: null,
          offering: null,
          typicalPrice: 150,
          priceNote: null,
          strength: null,
          weakness: null,
          whyChosen: null,
          whySurvive: null,
          evidence: [],
          sortOrder: 0,
          commentCount: 0,
          unresolvedThreadCount: 0,
          shortId: rowShortIds("competitor", [{ id: ID.rival }]).get(
            ID.rival,
          ) as string,
        },
      ],
      assumptions: [],
      risks: [],
      costItems: [
        {
          ...versioned,
          id: ID.rent,
          category: "monthly_fixed",
          templateKey: "monthly.rent",
          name: "Rent",
          inputMode: "amount",
          amount: null,
          percent: null,
          isLumpSum: false,
          whyNeeded: null,
          canReduce: null,
          notes: null,
          classification: classification(),
          sortOrder: 0,
          commentCount: 0,
          shortId: costIds.get(ID.rent) as string,
        },
        {
          ...versioned,
          id: ID.permits,
          category: "initial",
          templateKey: "initial.permits",
          name: "Permits / Registration",
          inputMode: "amount",
          amount: 5000,
          percent: null,
          isLumpSum: false,
          whyNeeded: null,
          canReduce: null,
          notes: null,
          classification: classification({
            fau: "assumption",
            confidence: "medium",
            state: "assumption",
          }),
          sortOrder: 0,
          commentCount: 0,
          shortId: costIds.get(ID.permits) as string,
        },
      ],
      executionItems: [],
    },
    numbers: [
      {
        lockVersion: 0,
        updatedAt: null,
        updatedBy: null,
        fieldKey: "selling_price",
        value: null,
        classification: classification(),
        commentCount: 0,
        shortId: numberShortId("selling_price"),
      },
    ],
  };
}

/** Every key metric Empty but those given. */
const metrics = (given: Record<string, MetricValue>) =>
  Object.fromEntries(KEY_METRIC_KEYS.map((key) => [key, given[key] ?? empty]));

const scopeAll = ["01", "02", "03", "04", "05", "06-08", "09", "10"];

/** ③'s drafts of a reply, as 25 makes them after ② leaves every block where it went. */
function review(reply: string, context = validationContext(false)) {
  const matched = matchBlocksV2(parseAiReplyV2(reply), context, scopeAll);
  const drafts = matched
    .filter((m) => m.status === "matched")
    .flatMap((m) => {
      const draft = draftOf(m, context);
      return draft === null ? [] : [draft];
    });
  return { matched, drafts, reviewed: reviewDrafts(context, drafts), context };
}

describe("the export's IDs (design-spec 6.6)", () => {
  test("rows take 8 hex digits, 12 for the kind when two share 8; template cost rows their key", () => {
    expect(
      rowShortIds("research_log_entry", [{ id: ID.log }]).get(ID.log),
    ).toBe("RL.A1B2C3D4");
    const twins = rowShortIds("competitor", [
      { id: "abcdef01-1111-4000-8000-000000000001" },
      { id: "abcdef01-2222-4000-8000-000000000002" },
      { id: ID.rival },
    ]);
    expect([...twins.values()]).toEqual([
      "CP.ABCDEF011111",
      "CP.ABCDEF012222",
      "CP.0F0E0D0C0000",
    ]);
    const costs = rowShortIds("cost_item", [
      { id: ID.rent, templateKey: "monthly.rent" },
      { id: ID.permits, templateKey: "monthly.rent" },
      { id: ID.log, templateKey: null },
    ]);
    // Two rows of one key (a template migration rolled back) take the UUID form.
    expect([...costs.values()]).toEqual([
      "CO.11112222",
      "CO.33334444",
      "CO.A1B2C3D4",
    ]);
    expect(
      rowShortIds("cost_item", [
        { id: ID.rent, templateKey: "initial.permits" },
      ]).get(ID.rent),
    ).toBe("CO.INITIAL.PERMITS");
    expect(numberShortId("units_expected")).toBe("NU.UNITS_EXPECTED");
  });

  test("an ID names a row, a new row, a template cost row, a number or a question", () => {
    expect(parseAiId("RL.A1B2C3D4")).toEqual({
      kind: "row",
      rowKind: "research_log_entry",
      hex: "A1B2C3D4",
    });
    expect(parseAiId("CP.NEW_2")).toEqual({
      kind: "new",
      rowKind: "competitor",
      ref: "NEW_2",
    });
    expect(parseAiId("CO.MONTHLY.RENT")).toEqual({
      kind: "cost_template",
      key: "MONTHLY.RENT",
    });
    expect(parseAiId("NU.SELLING_PRICE")).toEqual({
      kind: "number",
      field: "selling_price",
    });
    expect(parseAiId("V.01.WHO")).toEqual({
      kind: "question",
      key: "V.01.WHO",
    });
    expect(parseAiId("P.11.1")).toEqual({ kind: "question", key: "P.11.1" });
    // Rows added since the export made IDs longer: the start still names the row.
    expect(
      rowsStartingWith([{ id: ID.log }, { id: ID.log2 }], "A1B2C3D40000"),
    ).toHaveLength(1);
  });
});

describe("reading a reply's values (design-spec 6.7)", () => {
  test("F/A/U in its forms, the confidence apart in JSON, and what does not read", () => {
    expect(readFau("Fact")).toEqual({
      kind: "fau",
      fau: "fact",
      confidence: null,
    });
    expect(readFau("assumption (Medium)")).toEqual({
      kind: "fau",
      fau: "assumption",
      confidence: "medium",
    });
    expect(readFau("Assumption · High")).toEqual({
      kind: "fau",
      fau: "assumption",
      confidence: "high",
    });
    expect(readFau("Assumption", "Low")).toEqual({
      kind: "fau",
      fau: "assumption",
      confidence: "low",
    });
    expect(readFau("Assumption")).toEqual({
      kind: "fau",
      fau: "assumption",
      confidence: null,
    });
    expect(readFau("Probably true").kind).toBe("unreadable");
  });

  test("a table in a text answer stays in it; one under the fields starts the answer", () => {
    const { blocks } = parseAiReplyV2(
      [
        "## [V.04.EDGE]",
        "**F/A/U:** Assumption (Medium)",
        "",
        "Cheaper than the cafés near the offices:",
        "",
        "| Place | Price |",
        "|---|---|",
        "| Café A | ₱220 |",
        "",
        "and faster than cooking.",
        "## [P.21.MILESTONES]",
        "**F/A/U:** Assumption (High)",
        "| Month | Milestone |",
        "|---|---|",
        "| 1 | Open |",
      ].join("\n"),
    );
    expect(blocks[0]?.body).toBe(
      [
        "Cheaper than the cafés near the offices:",
        "",
        "| Place | Price |",
        "|---|---|",
        "| Café A | ₱220 |",
        "",
        "and faster than cooking.",
      ].join("\n"),
    );
    expect(blocks[0]?.fields).toEqual([
      { label: "F/A/U", value: "Assumption (Medium)" },
    ]);
    expect(blocks[1]?.fields).toEqual([
      { label: "F/A/U", value: "Assumption (High)" },
    ]);
    expect(blocks[1]?.table).toEqual({
      columns: ["Month", "Milestone"],
      rows: [["1", "Open"]],
    });
  });

  test("evidence: log IDs and URLs with notes; anything else not found", () => {
    expect(
      readEvidence([
        "RL.NEW_1; https://psa.gov.ph/census (2020 census); a book",
      ]),
    ).toEqual([
      { kind: "log", id: "RL.NEW_1" },
      { kind: "url", url: "https://psa.gov.ph/census", note: "2020 census" },
      { kind: "unknown", text: "a book" },
    ]);
    // A URL keeps its own parentheses; a note longer than M2's is cut, the URL kept.
    const [wiki, long] = readEvidence([
      "https://en.wikipedia.org/wiki/Bacolod_(city); https://psa.gov.ph (" +
        "x".repeat(250) +
        ")",
    ]);
    expect(wiki).toEqual({
      kind: "url",
      url: "https://en.wikipedia.org/wiki/Bacolod_(city)",
      note: null,
    });
    expect(long).toMatchObject({ kind: "url", url: "https://psa.gov.ph" });
    const note = long?.kind === "url" ? (long.note ?? "") : "";
    expect(Array.from(note)).toHaveLength(200);
    expect(note.endsWith("…")).toBe(true);
  });

  test("an execution item's title and due date also read by the labels 22 shows them with", () => {
    const fields = executionFields("milestone");
    expect(fieldByLabel(fields, "Deadline")?.key).toBe("dueDate");
    expect(fieldByLabel(fields, "Due")?.key).toBe("dueDate");
    expect(fieldByLabel(fields, "Milestone")?.key).toBe("title");
    expect(fieldByLabel(fields, "Exit condition")?.key).toBe("exitCondition");
    expect(fieldByLabel(fields, "Deadlines")).toBeUndefined();
  });

  test("fields: choices by label, a date, a variable row's %, and why one does not fit", () => {
    const [category, , amount] = rowFields("cost_item");
    const log = rowFields("research_log_entry");
    const supports = log.find((f) => f.key === "supportsChecks");
    const date = log.find((f) => f.key === "observedOn");
    if (
      category === undefined ||
      amount === undefined ||
      supports === undefined ||
      date === undefined
    ) {
      throw new Error("No field");
    }
    expect(
      readFieldValue(category, "monthly fixed", { currency: "PHP" }),
    ).toEqual({ kind: "value", value: "monthly_fixed" });
    expect(
      readFieldValue(supports, "Local price, Demand or problem signal", {
        currency: null,
      }),
    ).toEqual({
      kind: "value",
      value: ["local_price", "demand_signal"],
    });
    expect(readFieldValue(date, "2027-02-30", { currency: null }).kind).toBe(
      "error",
    );
    expect(
      readFieldValue(amount, "6%", { currency: "PHP", category: "variable" }),
    ).toEqual({
      kind: "value",
      value: { percent: 0.06 },
    });
    expect(
      readFieldValue(amount, "6%", { currency: "PHP", category: "initial" })
        .kind,
    ).toBe("error");
    expect(
      readFieldValue(amount, "₱24,000", {
        currency: "PHP",
        category: "monthly_fixed",
      }),
    ).toEqual({
      kind: "value",
      value: { amount: 24000 },
    });
    expect(readFieldValue(amount, "(empty)", { currency: "PHP" })).toEqual({
      kind: "empty",
    });
  });

  test("numbers: the margin as a percent, reach as a whole number, the rules of 6.0.8", () => {
    expect(readNumberValue("target_margin", "15%", "PHP")).toEqual({
      kind: "value",
      value: 0.15,
    });
    expect(readNumberValue("target_margin", "20", "PHP")).toEqual({
      kind: "value",
      value: 0.2,
    });
    expect(readNumberValue("selling_price", "₱280", "PHP")).toEqual({
      kind: "value",
      value: 280,
    });
    expect(readNumberValue("reachable_customers_month", "420", "PHP")).toEqual({
      kind: "value",
      value: 420,
    });
    expect(
      readNumberValue("reachable_customers_month", "420.5", "PHP").kind,
    ).toBe("error");
    expect(
      readNumberValue("purchases_per_customer_month", "0", "PHP").kind,
    ).toBe("error");
    expect(readNumberValue("operating_days", "about 26", "PHP").kind).toBe(
      "error",
    );
  });
});

/** The export input of {@link validationContext}'s validation. */
function exportInput(
  overrides: Partial<AiExportV2Input> = {},
): AiExportV2Input {
  const context = validationContext();
  const rows = context.rows;
  if (rows === null) throw new Error("No rows");
  return {
    kind: "validation",
    sections: VALIDATION,
    scope: { kind: "all" },
    answers: new Map([
      [
        "V.01.WHO",
        {
          text: "Office workers",
          fau: { fau: "assumption", confidence: "low", state: "assumption" },
          evidence: ["RL.A1B2C3D4"],
        },
      ],
    ]),
    questionMetrics: new Map([["V.02.SHARE", ["break_even_units_month"]]]),
    rows: [
      ...rows.researchLog.map((row) => ({
        kind: "research_log_entry" as const,
        shortId: row.shortId,
        section: "03",
        title: row.topic,
        values: row as unknown as Record<string, unknown>,
      })),
      ...rows.competitors.map((row) => ({
        kind: "competitor" as const,
        shortId: row.shortId,
        section: "04",
        title: row.name,
        values: row as unknown as Record<string, unknown>,
        evidence: [],
      })),
      ...rows.costItems.map((row) => ({
        kind: "cost_item" as const,
        shortId: row.shortId,
        section: "05",
        title: row.name,
        values: row as unknown as Record<string, unknown>,
        category: row.category,
        inputMode: row.inputMode,
        fau: {
          fau: row.classification.fau,
          confidence: row.classification.confidence,
          state: row.classification.state,
        },
        evidence: [],
      })),
    ],
    numbers: [
      {
        field: "selling_price",
        shortId: "NU.SELLING_PRICE",
        value: null,
        fau: { fau: null, confidence: null, state: "empty" },
        evidence: [],
      },
    ],
    keyMetrics: metrics({ break_even_units_month: exact(140) }),
    checks,
    prompt: "Check rents on Lacson St first.",
    templateVersion: 3,
    currency: "PHP",
    ideaName: "Healthy Food",
    planName: null,
    exportedAt: new Date("2026-12-16T00:27:00Z"),
    timeZone: "Asia/Manila",
    includeEmpty: true,
    includeExamples: true,
    reference: { plan: null },
    ...overrides,
  };
}

describe("the v2 export (design-spec 6.6)", () => {
  test("instructions, prompt, every section with its rows, numbers and questions, reference, how to reply", () => {
    const input = exportInput();
    const keys = scopeKeysV2(input);
    if ("problem" in keys) throw new Error("No scope");
    const result = buildAiExportV2(input, keys.keys);
    const md = result.markdown;
    expect(
      md.startsWith(
        "<!-- moonx-export v2 | kind: validation | scope: all | idea: Healthy Food | exported: 2026-12-16T08:27+08:00 -->",
      ),
    ).toBe(true);
    const order = [
      "# Instructions",
      "# Prompt",
      "# Current state",
      "## 01 Customer & Problem",
      "## 03 Research Log",
      "## 05 Costs",
      "## 06–08 Unit Economics",
      "# Reference (read-only)",
      "# How to reply",
    ];
    const at = order.map((heading) => md.indexOf(heading));
    expect(at.every((index) => index >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(md).toContain("Check rents on Lacson St first.");
    expect(md).toContain("1. Competitors (3–5): at least 3 competitors listed");
    expect(md).toContain(
      "### [V.02.RED_1] RED_1\n**Question:** V.02.RED_1?\n**Shown when:** V.02.OCEAN is Red or Mixed",
    );
    expect(md).toContain("**Uses numbers:** Break-even units / month 140");
    expect(md).toContain("**Hint:** Name one group");
    expect(md).toContain("**Max length:** 200\n");
    expect(md).toContain(
      "**F/A/U:** Assumption (Low)\n**Evidence:** RL.A1B2C3D4",
    );
    expect(md).toContain(
      "### [RL.A1B2C3D4] Rents on Lacson St\n**Date:** 2026-12-10",
    );
    expect(md).toContain(
      "### [CO.INITIAL.PERMITS] Permits / Registration\n**Category:** Startup\n**Name:** Permits / Registration\n**Amount:** ₱5,000",
    );
    expect(md).toContain("### [NU.SELLING_PRICE] Price\n**Value:** (empty)");
    expect(result.json.version).toBe(2);
    expect(result.json.costRows.map((row) => row.id)).toEqual([
      "CO.MONTHLY.RENT",
      "CO.INITIAL.PERMITS",
    ]);
    expect(result.itemCount).toBeGreaterThan(result.questionCount);
  });

  test("empty items stay out without Include empty; a scope names 13's sections only", () => {
    const input = exportInput({ includeEmpty: false });
    const keys = scopeKeysV2(input);
    if ("problem" in keys) throw new Error("No scope");
    const md = buildAiExportV2(input, keys.keys).markdown;
    expect(md).not.toContain("[V.02.SHARE]");
    expect(md).not.toContain("### [NU.SELLING_PRICE]");
    expect(md).toContain("[V.01.WHO]");
    expect(
      scopeKeysV2(exportInput({ scope: { kind: "sections", keys: ["08"] } })),
    ).toEqual({
      problem: { kind: "unknown" },
    });
    expect(
      scopeKeysV2(
        exportInput({ scope: { kind: "sections", keys: ["05", "06-08"] } }),
      ),
    ).toEqual({
      keys: ["05", "06-08"],
    });
  });

  test("How to reply lists the fields of each kind of row the scope takes, rows there or not", () => {
    const input = exportInput({ rows: [] });
    const all = buildAiExportV2(input, ["01", "03", "04", "05", "09"]).markdown;
    const guide = all.slice(all.indexOf("## Fields of each row"));
    expect(guide).toContain("### Competitors (CP)");
    expect(guide).toContain("- **Name:** required, text, up to 200 characters");
    expect(guide).toContain("- **Typical Price:** PHP, two decimal places");
    expect(guide).toContain(
      '- **Source Type:** one of "Google Maps / Reviews", "Website", "Social Media", "Public Data", "News / Report", "Store Observation", "Price Check", "Other"',
    );
    expect(guide).toContain(
      '- **Supports check:** one or more of "Local price", "Permits", "Demand or problem signal", separated by commas',
    );
    expect(guide).toContain("### Assumptions (AS)");
    expect(guide).toContain("### Risks (RK)");
    expect(guide).toContain("### Cost rows (CO)");
    // 01 alone: a research log may still be written as the evidence of an answer.
    const one = buildAiExportV2(input, ["01"]).markdown;
    expect(one).toContain("### Research Log entries (RL)");
    expect(one).not.toContain("### Competitors (CP)");
  });

  test("pasted back as it is, the export changes nothing", () => {
    const input = exportInput();
    const keys = scopeKeysV2(input);
    if ("problem" in keys) throw new Error("No scope");
    const { markdown } = buildAiExportV2(input, keys.keys);
    const { matched, reviewed } = review(markdown, validationContext());
    expect(matched.filter((m) => m.status === "unmatched")).toEqual([]);
    expect(
      reviewed.filter((item) => item.isChanged).map((item) => item.label),
    ).toEqual([]);
  });
});

describe("a reply read, matched and reviewed (design-spec 6.7 ②③)", () => {
  const reply = [
    "Here is the research.",
    "## [V.01.WHO]",
    "**F/A/U:** Fact",
    "**Evidence:** RL.NEW_1; https://psa.gov.ph/census (2020 census)",
    "",
    "Office workers in Bacolod who buy lunch near work.",
    "",
    "## [V.02.OCEAN]",
    "Mixed",
    "## [V.02.RED_1]",
    "**F/A/U:** Assumption (High)",
    "",
    "Food courts compete on price.",
    "## [RL.NEW_1]",
    "**Date:** 2026-12-15",
    "**Topic:** Working population, Bacolod",
    "**Source Type:** Public Data",
    "**Source URL:** https://psa.gov.ph/census",
    "**Supports check:** Demand or problem signal",
    "**Observation:**",
    "The city has 600,000 people,",
    "a third of them office workers.",
    "## [CO.MONTHLY.RENT]",
    "**Amount:** 24000",
    "**F/A/U:** Assumption (Medium)",
    "**Evidence:** RL.A1B2C3D4",
    "**Why Needed:** a shop",
    "## [CO.NEW_1]",
    "**Category:** Variable",
    "**Name:** Packaging",
    "**Amount:** 6%",
    "**F/A/U:** Assumption",
    "## [NU.SELLING_PRICE]",
    "**Value:** 280",
    "**F/A/U:** Fact",
    "## [CP.0F0E0D0C]",
    "**Typical Price:** 160",
    "**F/A/U:** Fact",
    "## [AS.NEW_1]",
    "**Assumption:** Workers pay ₱280 for a healthy lunch",
    "**Confidence:** Medium",
    "## [RK.12345678]",
    "**Risk:** none",
  ].join("\n");

  test("② puts each block on its place; the reply's own OCEAN shows RED_1", () => {
    const { matched } = review(reply);
    expect(matched.map((m) => [m.block.id, m.status])).toEqual([
      [null, "unmatched"],
      ["V.01.WHO", "matched"],
      ["V.02.OCEAN", "matched"],
      ["V.02.RED_1", "matched"],
      ["RL.NEW_1", "matched"],
      ["CO.MONTHLY.RENT", "matched"],
      ["CO.NEW_1", "matched"],
      ["NU.SELLING_PRICE", "matched"],
      ["CP.0F0E0D0C", "matched"],
      ["AS.NEW_1", "matched"],
      ["RK.12345678", "unknownId"],
    ]);
  });

  test("③ reads each change, its F/A/U and evidence, and why some stay Unclassified", () => {
    const { reviewed } = review(reply);
    const by = (label: string) => {
      const item = reviewed.find((r) => r.label.includes(label));
      if (item === undefined) throw new Error(`No ${label}`);
      return item;
    };
    const who = by("WHO");
    expect(who).toMatchObject({
      isChanged: true,
      fauState: "fact",
      fauNote: null,
    });
    expect(who.evidence.added).toEqual([
      { newResearchLog: "NEW_1" },
      { url: "https://psa.gov.ph/census", note: "2020 census" },
    ]);
    expect(who.evidence.tags).toEqual([
      { text: "Working population, Bacolod", isNew: true },
      { text: "psa.gov.ph/census", isNew: false },
    ]);
    expect(by("RED_1")).toMatchObject({ errors: [], fauState: "assumption" });
    const log = by("Working population");
    expect(log.fields.find((f) => f.key === "observation")?.value).toBe(
      "The city has 600,000 people,\na third of them office workers.",
    );
    expect(log.fields.find((f) => f.key === "supportsChecks")?.value).toEqual([
      "demand_signal",
    ]);
    const rent = by("Rent");
    expect(rent.draft.ignored).toEqual(["Why Needed"]);
    expect(rent.fields.find((f) => f.key === "amount")).toMatchObject({
      current: null,
      value: { amount: 24000 },
    });
    expect(rent.evidence.added).toEqual([{ researchLogId: ID.log }]);
    // An Assumption with no confidence, a Fact with no evidence: Unclassified, with why.
    expect(by("Packaging")).toMatchObject({
      fauState: "unclassified",
      fauNote: "needs_confidence",
    });
    expect(by("Price")).toMatchObject({
      fauState: "unclassified",
      fauNote: "no_evidence",
    });
    // A competitor takes no F/A/U.
    expect(by("Bongbong")).toMatchObject({ fauState: null });
    expect(by("Bongbong").draft.ignoredFau).toBe(true);
  });

  test("evidence listed twice is attached once; a log ID shorter than the export's is not found", () => {
    const { reviewed } = review(
      [
        "## [CO.MONTHLY.RENT]",
        "**Amount:** 24000",
        "**F/A/U:** Fact",
        "**Evidence:** RL.A1B2C3D4; RL.A1B2C3D4; https://psa.gov.ph; https://psa.gov.ph; RL.A1",
      ].join("\n"),
    );
    const rent = reviewed.find((r) => r.label.includes("Rent"));
    expect(rent?.evidence.added).toEqual([
      { researchLogId: ID.log },
      { url: "https://psa.gov.ph", note: null },
    ]);
    expect(rent?.evidence.tags).toHaveLength(2);
    expect(rent?.evidence.notFound).toEqual(["RL.A1"]);
  });

  test("Unknown: a text answer keeps what is not known; a number keeps no value", () => {
    const { reviewed } = review(
      [
        "## [V.02.SHARE]",
        "**F/A/U:** Unknown",
        "",
        "Whether customers come twice a month or only once.",
        "## [NU.SELLING_PRICE]",
        "**Value:** 280",
        "**F/A/U:** Unknown",
      ].join("\n"),
    );
    expect(reviewed.map((item) => [item.fauState, item.fauNote])).toEqual([
      ["unknown", null],
      ["unclassified", "unknown_with_value"],
    ]);
  });

  test("a choice typed with a hyphen reads as the app's dash", () => {
    const timing = executionFields("launch").find(
      (field) => field.key === "launchTiming",
    );
    if (timing === undefined) throw new Error("No field");
    expect(readFieldValue(timing, "T-30", { currency: null })).toEqual({
      kind: "value",
      value: "t_minus_30",
    });
    expect(readFieldValue(timing, "days 31-90", { currency: null })).toEqual({
      kind: "value",
      value: "days_31_90",
    });
  });

  test("unchecking the new log takes it off the answers citing it", () => {
    const { drafts, context } = review(reply);
    const unchecked = drafts.map(
      (draft): DraftV2 =>
        draft.target.kind === "new" &&
        draft.target.rowKind === "research_log_entry"
          ? { ...draft, apply: false }
          : draft,
    );
    const who = reviewDrafts(context, unchecked).find((r) =>
      r.label.includes("WHO"),
    );
    expect(who?.evidence.added).toEqual([
      { url: "https://psa.gov.ph/census", note: "2020 census" },
    ]);
    expect(who?.fauState).toBe("fact");
    const onlyLog = drafts.map(
      (draft): DraftV2 =>
        draft.target.kind === "question" &&
        draft.target.questionKey === "V.01.WHO"
          ? { ...draft, evidence: draft.evidence.slice(0, 1) }
          : draft.target.kind === "new" &&
              draft.target.rowKind === "research_log_entry"
            ? { ...draft, apply: false }
            : draft,
    );
    expect(
      reviewDrafts(context, onlyLog).find((r) => r.label.includes("WHO")),
    ).toMatchObject({
      fauState: "unclassified",
      fauNote: "no_evidence",
    });
  });

  test("the body of X3: UUIDs, new rows by NEW_n, the % row, versions", () => {
    const { reviewed, context } = review(reply);
    const body = applyBody(context, reviewed);
    expect(body.answers.map((a) => [a.questionKey, a.baseLockVersion])).toEqual(
      [
        ["V.01.WHO", 2],
        ["V.02.OCEAN", 0],
        ["V.02.RED_1", 0],
      ],
    );
    expect(body.answers[0]).toMatchObject({
      text: "Office workers in Bacolod who buy lunch near work.",
      classification: { fau: "fact", confidence: null },
    });
    const rows = body.rows.map((row) => [row.kind, row.id ?? row.newRef]);
    expect(rows).toEqual([
      ["research_log_entry", "NEW_1"],
      ["cost_item", ID.rent],
      ["cost_item", "NEW_1"],
      ["competitor", ID.rival],
      ["assumption", "NEW_1"],
    ]);
    expect(body.rows[2]).toMatchObject({
      category: "variable",
      fields: {
        name: "Packaging",
        inputMode: "percent_of_price",
        percent: 0.06,
      },
    });
    // A Fact without evidence goes as a change of value only: X3 leaves it Unclassified.
    expect(body.numbers).toEqual([
      { field: "selling_price", value: 280, baseLockVersion: 0 },
    ]);
    expect(toApply(reviewed).every(isApplicable)).toBe(true);
  });

  test("a saved cost row keeps its name: the same name goes unsaid, another is Ignored", () => {
    const same = review(
      ["## [CO.MONTHLY.RENT]", "**Name:** Rent", "**Amount:** 24000"].join(
        "\n",
      ),
    ).reviewed.find((r) => r.label.includes("Rent"));
    expect(same?.draft.ignored).toEqual([]);
    const renamed = review(
      [
        "## [CO.MONTHLY.RENT]",
        "**Name:** Office rent",
        "**Amount:** 24000",
      ].join("\n"),
    );
    const rent = renamed.reviewed.find((r) => r.label.includes("Rent"));
    expect(rent?.draft.ignored).toEqual(["Name"]);
    const body = applyBody(renamed.context, renamed.reviewed);
    expect(body.rows.find((row) => row.id === ID.rent)?.fields).toEqual({
      inputMode: "amount",
      amount: 24000,
    });
  });

  test("a question a migration hid stays hidden in ③ whatever the reply's OCEAN", () => {
    const base = validationContext(false);
    const context = {
      ...base,
      questions: base.questions.map((q) =>
        q.questionKey === "V.02.RED_1"
          ? { ...q, hidden: true, displayCondition: null }
          : q,
      ),
    };
    // RED_1 put on its question on ② by hand: ③ still holds it back.
    const draftFor = (questionKey: string, body: string, index: number) => {
      const draft = draftOf(
        {
          status: "matched",
          target: { kind: "question", questionKey },
          block: { index, id: questionKey, fields: [], body, table: null },
        },
        context,
      );
      if (draft === null) throw new Error("No draft");
      return draft;
    };
    const drafts = [
      draftFor("V.02.OCEAN", "Red", 0),
      draftFor("V.02.RED_1", "Food courts", 1),
    ];
    const red = reviewDrafts(context, drafts).find((r) =>
      r.label.includes("RED_1"),
    );
    expect(red).toMatchObject({
      isBlocked: true,
      errors: ["This question is hidden"],
    });
  });

  test("a cleared amount empties what the row's mode shows: a % row its percent", () => {
    const base = validationContext(false);
    const rows = base.rows as NonNullable<typeof base.rows>;
    const context = {
      ...base,
      rows: {
        ...rows,
        costItems: rows.costItems.map((row) =>
          row.id === ID.permits
            ? {
                ...row,
                category: "variable" as const,
                inputMode: "percent_of_price" as const,
                amount: null,
                percent: 0.05,
              }
            : row,
        ),
      },
    };
    const clear = (id: string) =>
      [`## [${id}]`, "**Amount:** (empty)"].join("\n");
    const permits = rows.costItems.find((row) => row.id === ID.permits)
      ?.shortId as string;
    const { reviewed } = review(
      [clear(permits), clear("CO.MONTHLY.RENT")].join("\n"),
      context,
    );
    const body = applyBody(context, reviewed);
    expect(body.rows.find((row) => row.id === ID.permits)?.fields).toEqual({
      percent: null,
    });
  });

  test("JSON replies read as Markdown ones do", () => {
    const json = JSON.stringify({
      format: "moonx-reply",
      version: 2,
      answers: [
        {
          id: "V.01.WHO",
          text: "Students",
          fau: "Assumption",
          confidence: "High",
        },
      ],
      rows: [
        {
          id: "CO.NEW_1",
          fields: { Category: "Startup", Name: "Signage", Amount: 8000 },
          fau: "Unknown",
        },
      ],
      numbers: [
        {
          id: "NU.SELLING_PRICE",
          value: 250,
          fau: "Assumption",
          confidence: "Low",
        },
      ],
    });
    const { reviewed } = review(json);
    expect(reviewed.map((r) => [r.label, r.fauState, r.fauNote])).toEqual([
      ["01 · WHO", "assumption", null],
      ["05 · Signage", "unclassified", "unknown_with_value"],
      ["06–08 · Price", "assumption", null],
    ]);
  });
});

describe("a plan's execution rows to fill (design-spec 6.12)", () => {
  test("a milestone needs its goal, exit condition and date; a KPI no date", () => {
    expect(
      isExecutionRowFilled("milestone", {
        goal: "Lease",
        exitCondition: "Signed",
        dueDate: null,
      }),
    ).toBe(false);
    expect(
      isExecutionRowFilled("milestone", {
        goal: "Lease",
        exitCondition: "Signed",
        dueDate: "2027-01-01",
      }),
    ).toBe(true);
    expect(
      isExecutionRowFilled("kpi", {
        kpiTarget: "100 a day",
        kpiReviewFrequency: "Weekly",
      }),
    ).toBe(true);
    expect(isExecutionRowFilled("next_action", {})).toBe(true);
  });
});
