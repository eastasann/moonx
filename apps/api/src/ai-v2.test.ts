import { afterAll, describe, expect, test } from "bun:test";
import {
  costItems,
  economicsInputs,
  evidenceLinks,
  executionItems,
  planAnswers,
  templateQuestions,
  templateSections,
  templateVersions,
  validationAnswers,
  validations,
} from "@moonx/db";
import {
  type ErrorCode,
  errorBodySchema,
  type ImportApplyV2,
  importApplyResultSchema,
  importContextSchema,
  planHomeSchema,
} from "@moonx/schemas";
import { and, eq, isNull } from "drizzle-orm";
import { buildTestApp, connectTestDatabase } from "./test-app";
import {
  apiRequest,
  teamWithNewIdea,
  teamWithProceedIdea,
  testFixtures,
} from "./test-fixtures";

// X3 for a validation or plan (SDD 5.10 ImportApplyV2): rows, numbers, tables, execution
// items and evidence in one import, and what it refuses.

const database = connectTestDatabase();
const { db } = database;
afterAll(() => database.close());

const fixtures = testFixtures(db);
const clock = Date.UTC(2026, 9, 1, 2, 0);
const { app } = buildTestApp(database, { now: () => clock });

const call = (
  method: "GET" | "POST" | "PUT" | "PATCH",
  path: string,
  cookie: string,
  body?: unknown,
) => app.handle(apiRequest(method, path, { cookie, body }));

const errorOf = async (response: Response) =>
  errorBodySchema.parse(await response.json()).error;

async function context(cookie: string, query: string) {
  const response = await call(
    "GET",
    `/api/v1/ai/import/context?${query}`,
    cookie,
  );
  expect(response.status).toBe(200);
  return importContextSchema.parse(await response.json());
}

const apply = (cookie: string, body: Omit<ImportApplyV2, "version">) =>
  call("POST", "/api/v1/ai/import/apply", cookie, { version: 2, ...body });

const validationBody = (
  validationId: string,
  parts: Partial<Pick<ImportApplyV2, "answers" | "rows" | "numbers">>,
) => ({
  target: { type: "validation" as const, id: validationId },
  answers: [],
  rows: [],
  numbers: [],
  ...parts,
});

async function planOf(team: Awaited<ReturnType<typeof teamWithProceedIdea>>) {
  const draft = await call(
    "POST",
    `/api/v1/ideas/${team.idea.id}/plans`,
    team.memberCookie,
    {
      name: "Plan A",
    },
  );
  return planHomeSchema.parse(await draft.json());
}

describe("X3 v2 for a validation", () => {
  test("OCEAN and the questions it shows come in one import; without OCEAN they are hidden", async () => {
    const team = await teamWithNewIdea(app, fixtures);
    const { validationId, memberCookie } = team;
    const hidden = await apply(
      memberCookie,
      validationBody(validationId, {
        answers: [
          { questionKey: "V.02.RED_1", text: "Price wars", baseLockVersion: 0 },
        ],
      }),
    );
    expect(hidden.status).toBe(422);
    expect((await errorOf(hidden)).code).toBe("NOT_IMPORTABLE");
    const both = await apply(
      memberCookie,
      validationBody(validationId, {
        answers: [
          { questionKey: "V.02.OCEAN", text: "red", baseLockVersion: 0 },
          { questionKey: "V.02.RED_1", text: "Price wars", baseLockVersion: 0 },
        ],
      }),
    );
    expect(both.status).toBe(200);
    const [ocean] = await db
      .select()
      .from(validationAnswers)
      .where(
        and(
          eq(validationAnswers.validationId, validationId),
          eq(validationAnswers.questionKey, "V.02.OCEAN"),
        ),
      );
    // A choice as the template spells it.
    expect(ocean?.text).toBe("Red");
  });

  test("a Fact counts the evidence it brings; one already attached is not added again", async () => {
    const team = await teamWithNewIdea(app, fixtures);
    const { validationId, memberCookie } = team;
    const bare = await apply(
      memberCookie,
      validationBody(validationId, {
        numbers: [
          {
            field: "selling_price",
            value: 450,
            classification: { fau: "fact" },
            baseLockVersion: 0,
          },
        ],
      }),
    );
    expect(bare.status).toBe(422);
    expect((await errorOf(bare)).code).toBe("FACT_REQUIRES_EVIDENCE");
    const url = { url: "https://example.com/menu", note: "menu board" };
    const sourced = await apply(
      memberCookie,
      validationBody(validationId, {
        numbers: [
          {
            field: "selling_price",
            value: 450,
            classification: { fau: "fact" },
            evidence: [url],
            baseLockVersion: 0,
          },
          {
            field: "reachable_customers_month",
            value: 420,
            classification: { fau: "assumption", confidence: "low" },
            baseLockVersion: 0,
          },
        ],
      }),
    );
    expect(sourced.status).toBe(200);
    const again = await apply(
      memberCookie,
      validationBody(validationId, {
        numbers: [
          {
            field: "selling_price",
            value: 450,
            classification: { fau: "fact" },
            evidence: [url],
            baseLockVersion: 1,
          },
        ],
      }),
    );
    expect(again.status).toBe(200);
    expect(importApplyResultSchema.parse(await again.json()).applied).toBe(0);
    const links = await db
      .select()
      .from(evidenceLinks)
      .where(
        and(
          eq(evidenceLinks.validationId, validationId),
          isNull(evidenceLinks.deletedAt),
        ),
      );
    expect(links.map((link) => [link.targetKey, link.url, link.note])).toEqual([
      ["selling_price", "https://example.com/menu", "menu board"],
    ]);
    const [reach] = await db
      .select()
      .from(economicsInputs)
      .where(
        and(
          eq(economicsInputs.validationId, validationId),
          eq(economicsInputs.fieldKey, "reachable_customers_month"),
        ),
      );
    expect(reach).toMatchObject({
      value: 420,
      fau: "assumption",
      confidence: "low",
    });
  });

  test("a changed value without F/A/U goes Unclassified; a % only on a variable cost row", async () => {
    const team = await teamWithNewIdea(app, fixtures);
    const { validationId, memberCookie } = team;
    const ctx = await context(
      memberCookie,
      `target=validation&id=${validationId}`,
    );
    const rent = ctx.rows?.costItems.find(
      (row) => row.templateKey === "monthly.rent",
    );
    const percent = await apply(
      memberCookie,
      validationBody(validationId, {
        rows: [
          {
            kind: "cost_item",
            id: rent?.id,
            baseLockVersion: rent?.lockVersion,
            fields: { inputMode: "percent_of_price", percent: 0.1 },
          },
        ],
      }),
    );
    expect(percent.status).toBe(422);
    expect((await errorOf(percent)).code).toBe("PERCENT_ONLY_FOR_VARIABLE");
    const response = await apply(
      memberCookie,
      validationBody(validationId, {
        rows: [
          {
            kind: "cost_item",
            id: rent?.id,
            baseLockVersion: rent?.lockVersion,
            fields: { amount: 12000 },
          },
          {
            kind: "cost_item",
            newRef: "NEW_1",
            category: "variable",
            fields: {
              name: "Eco packaging",
              inputMode: "percent_of_price",
              percent: 0.06,
            },
            classification: { fau: "assumption", confidence: "high" },
          },
        ],
      }),
    );
    expect(response.status).toBe(200);
    const result = importApplyResultSchema.parse(await response.json());
    expect(result).toMatchObject({
      applied: 2,
      added: 1,
      needsClassification: 1,
    });
    const after = await context(
      memberCookie,
      `target=validation&id=${validationId}`,
    );
    expect(
      after.rows?.costItems.find((row) => row.id === rent?.id),
    ).toMatchObject({
      amount: 12000,
      classification: { state: "unclassified" },
    });
    expect(
      after.rows?.costItems.find((row) => row.name === "Eco packaging"),
    ).toMatchObject({
      category: "variable",
      inputMode: "percent_of_price",
      percent: 0.06,
      classification: { fau: "assumption", confidence: "high" },
    });

    // A row and a number with F/A/U: a new value without one leaves neither as it was.
    const classified = await apply(
      memberCookie,
      validationBody(validationId, {
        rows: [
          {
            kind: "cost_item",
            id: rent?.id,
            baseLockVersion: (
              after.rows?.costItems.find((row) => row.id === rent?.id) ?? {
                lockVersion: 0,
              }
            ).lockVersion,
            fields: {},
            classification: { fau: "assumption", confidence: "medium" },
          },
        ],
        numbers: [
          {
            field: "selling_price",
            value: 250,
            classification: { fau: "assumption", confidence: "high" },
            baseLockVersion: 0,
          },
        ],
      }),
    );
    expect(classified.status).toBe(200);
    const assumed = await context(
      memberCookie,
      `target=validation&id=${validationId}`,
    );
    const rentNow = assumed.rows?.costItems.find((row) => row.id === rent?.id);
    const priceNow = assumed.numbers?.find(
      (number) => number.fieldKey === "selling_price",
    );
    expect(rentNow?.classification.fau).toBe("assumption");
    expect(priceNow?.classification.fau).toBe("assumption");
    const changed = await apply(
      memberCookie,
      validationBody(validationId, {
        rows: [
          {
            kind: "cost_item",
            id: rent?.id,
            baseLockVersion: rentNow?.lockVersion,
            fields: { amount: 15000 },
          },
        ],
        numbers: [
          {
            field: "selling_price",
            value: 280,
            baseLockVersion: priceNow?.lockVersion ?? 0,
          },
        ],
      }),
    );
    expect(changed.status).toBe(200);
    const unclassified = await context(
      memberCookie,
      `target=validation&id=${validationId}`,
    );
    expect(
      unclassified.rows?.costItems.find((row) => row.id === rent?.id),
    ).toMatchObject({ amount: 15000, classification: { fau: null } });
    expect(
      unclassified.numbers?.find((n) => n.fieldKey === "selling_price"),
    ).toMatchObject({ value: 280, classification: { fau: null } });
  });

  test("refuses with the path of what does not fit, before any version", async () => {
    const team = await teamWithNewIdea(app, fixtures);
    const { validationId, memberCookie } = team;
    const refused = async (
      parts: Parameters<typeof validationBody>[1],
      path: string,
      code: ErrorCode = "VALIDATION_FAILED",
    ) => {
      const response = await apply(
        memberCookie,
        validationBody(validationId, parts),
      );
      expect({ path, status: response.status }).toEqual({ path, status: 422 });
      const error = await errorOf(response);
      expect({ path, code: error.code, at: error.details?.[0]?.path }).toEqual({
        path,
        code,
        at: path,
      });
    };
    await refused(
      {
        rows: [
          {
            kind: "risk",
            newRef: "NEW_1",
            fields: { statement: "Rain" },
            evidence: [{ url: "https://example.com" }],
          },
        ],
      },
      "rows.0.evidence",
    );
    await refused(
      {
        rows: [
          {
            kind: "competitor",
            newRef: "NEW_1",
            fields: { name: "A" },
            classification: { fau: "fact" },
          },
        ],
      },
      "rows.0.classification",
    );
    await refused(
      {
        rows: [
          { kind: "cost_item", newRef: "NEW_1", fields: { name: "Signage" } },
        ],
      },
      "rows.0.category",
    );
    await refused(
      { rows: [{ kind: "competitor", newRef: "NEW_1", fields: {} }] },
      "rows.0.fields.name",
    );
    await refused(
      {
        rows: [
          {
            kind: "execution_item",
            newRef: "NEW_1",
            executionType: "milestone",
            fields: { title: "A" },
          },
        ],
      },
      "rows.0.kind",
    );
    await refused(
      {
        rows: [
          {
            kind: "competitor",
            newRef: "NEW_1",
            fields: { name: "A" },
            evidence: [{ newResearchLog: "NEW_9" }],
          },
        ],
      },
      "rows.0.evidence.0",
    );
    await refused(
      {
        rows: [
          {
            kind: "competitor",
            id: crypto.randomUUID(),
            baseLockVersion: 0,
            fields: { name: "A" },
          },
        ],
      },
      "rows.0.id",
    );
    await refused({ answers: [], rows: [], numbers: [] }, "answers");
    // Only the fields of the row's own API: no column of the table itself.
    await refused(
      {
        rows: [
          {
            kind: "competitor",
            newRef: "NEW_1",
            fields: { name: "A", validationId: crypto.randomUUID() },
          },
        ],
      },
      "rows.0.fields.validationId",
    );
    // A real row of another validation, and a deleted row of this one.
    const other = await teamWithNewIdea(app, fixtures);
    const [otherRent] = await db
      .select({ id: costItems.id, lockVersion: costItems.lockVersion })
      .from(costItems)
      .where(eq(costItems.validationId, other.validationId))
      .limit(1);
    const [own] = await db
      .select({ id: costItems.id, lockVersion: costItems.lockVersion })
      .from(costItems)
      .where(eq(costItems.validationId, validationId))
      .limit(1);
    if (otherRent === undefined || own === undefined) throw new Error("No row");
    await db
      .update(costItems)
      .set({ deletedAt: new Date(clock) })
      .where(eq(costItems.id, own.id));
    for (const row of [otherRent, own]) {
      await refused(
        {
          rows: [
            {
              kind: "cost_item",
              id: row.id,
              baseLockVersion: row.lockVersion,
              fields: { amount: 100 },
            },
          ],
        },
        "rows.0.id",
      );
    }
  });

  test("answers 409 CONFLICT_MULTI with the items saved since, and saves nothing", async () => {
    const team = await teamWithNewIdea(app, fixtures);
    const { validationId, memberCookie, ownerCookie } = team;
    const ctx = await context(
      memberCookie,
      `target=validation&id=${validationId}`,
    );
    const rent = ctx.rows?.costItems.find(
      (row) => row.templateKey === "monthly.rent",
    );
    expect(
      (
        await call("PATCH", `/api/v1/cost-items/${rent?.id}`, ownerCookie, {
          amount: 9000,
          lockVersion: rent?.lockVersion,
        })
      ).status,
    ).toBe(200);
    const response = await apply(
      memberCookie,
      validationBody(validationId, {
        rows: [
          {
            kind: "research_log_entry",
            newRef: "NEW_1",
            fields: { topic: "Rents" },
          },
          {
            kind: "cost_item",
            id: rent?.id,
            baseLockVersion: rent?.lockVersion,
            fields: { amount: 12000 },
          },
        ],
      }),
    );
    expect(response.status).toBe(409);
    const error = await errorOf(response);
    expect(error.code).toBe("CONFLICT_MULTI");
    expect(error.conflicts).toEqual([
      expect.objectContaining({ target: { type: "cost_item", id: rent?.id } }),
    ]);
    const after = await context(
      memberCookie,
      `target=validation&id=${validationId}`,
    );
    expect(after.rows?.researchLog).toEqual([]);
    // Read at an old version, a change the stored row would also refuse (a % on a
    // monthly row) is a conflict first.
    const stale = await apply(
      memberCookie,
      validationBody(validationId, {
        rows: [
          {
            kind: "cost_item",
            id: rent?.id,
            baseLockVersion: rent?.lockVersion,
            fields: { inputMode: "percent_of_price", percent: 0.1 },
          },
        ],
      }),
    );
    expect(stale.status).toBe(409);
    expect((await errorOf(stale)).code).toBe("CONFLICT_MULTI");
  });

  test("X2 lists an answer a migration hid with no condition, so 25 keeps it hidden", async () => {
    const team = await teamWithNewIdea(app, fixtures);
    const { validationId, memberCookie } = team;
    const [pin] = await db
      .select({
        versionId: validations.templateVersionId,
        templateId: templateVersions.templateId,
      })
      .from(validations)
      .innerJoin(
        templateVersions,
        eq(templateVersions.id, validations.templateVersionId),
      )
      .where(eq(validations.id, validationId));
    if (pin === undefined) throw new Error("No pin");
    await db.insert(validationAnswers).values([
      { validationId, questionKey: "V.02.OCEAN", text: "Red", lockVersion: 1 },
      {
        validationId,
        questionKey: "V.02.RED_1",
        text: "Price",
        lockVersion: 1,
      },
    ]);
    // A later version without 02's OCEAN questions, the validation moved to it.
    const [later] = await db
      .insert(templateVersions)
      .values({
        templateId: pin.templateId,
        versionNumber: 1000 + Math.floor(Math.random() * 100_000),
      })
      .returning();
    if (later === undefined) throw new Error("No version");
    try {
      const [section] = await db
        .insert(templateSections)
        .values({
          templateVersionId: later.id,
          key: "01",
          title: "Customer",
          sortOrder: 0,
        })
        .returning();
      if (section === undefined) throw new Error("No section");
      await db.insert(templateQuestions).values({
        templateVersionId: later.id,
        templateSectionId: section.id,
        questionKey: "V.01.WHO",
        title: "WHO",
        prompt: "Who?",
        answerType: "long_text",
        hasFau: true,
        sortOrder: 0,
      });
      await db
        .update(validations)
        .set({ templateVersionId: later.id })
        .where(eq(validations.id, validationId));
      const ctx = await context(
        memberCookie,
        `target=validation&id=${validationId}`,
      );
      expect(
        ctx.questions.find((q) => q.questionKey === "V.02.RED_1"),
      ).toMatchObject({ hidden: true, displayCondition: null });
    } finally {
      await db
        .update(validations)
        .set({ templateVersionId: pin.versionId })
        .where(eq(validations.id, validationId));
      await db
        .delete(templateVersions)
        .where(eq(templateVersions.id, later.id));
    }
  });

  test("an answer a template migration hid is not importable, after its version", async () => {
    const team = await teamWithNewIdea(app, fixtures);
    const { validationId, memberCookie } = team;
    // A saved answer to a question the pinned version no longer has.
    await db.insert(validationAnswers).values({
      validationId,
      questionKey: "V.02.GONE_1",
      text: "Kept from an older version",
      lockVersion: 2,
    });
    const send = (baseLockVersion: number) =>
      apply(
        memberCookie,
        validationBody(validationId, {
          answers: [
            { questionKey: "V.02.GONE_1", text: "New", baseLockVersion },
          ],
        }),
      );
    const refused = await send(2);
    expect(refused.status).toBe(422);
    expect((await errorOf(refused)).code).toBe("NOT_IMPORTABLE");
    // Read at an old version it is a conflict first; with no saved answer, not found.
    expect((await errorOf(await send(1))).code).toBe("CONFLICT_MULTI");
    const missing = await apply(
      memberCookie,
      validationBody(validationId, {
        answers: [
          { questionKey: "V.02.NONE_1", text: "New", baseLockVersion: 0 },
        ],
      }),
    );
    expect((await errorOf(missing)).code).toBe("QUESTION_NOT_FOUND");
  });
});

describe("X3 v2 for a plan", () => {
  test("tables keep their rows in place and add at the end; fewer rows is refused", async () => {
    const team = await teamWithProceedIdea(app, fixtures);
    const plan = await planOf(team);
    expect(
      (
        await call(
          "PUT",
          `/api/v1/plans/${plan.id}/answers/P.11.1`,
          team.memberCookie,
          {
            rows: [{ name: "Ana", role: "Owner" }],
            lockVersion: 0,
          },
        )
      ).status,
    ).toBe(200);
    const ctx = await context(
      team.memberCookie,
      `target=business_plan&id=${plan.id}`,
    );
    const table = ctx.questions.find((q) => q.questionKey === "P.11.1");
    const body = (rows: Record<string, string | number | null>[]) => ({
      target: { type: "business_plan" as const, id: plan.id },
      answers: [
        {
          questionKey: "P.11.1",
          rows,
          baseLockVersion: table?.current.lockVersion ?? 0,
        },
      ],
      rows: [],
      numbers: [],
    });
    const fewer = await apply(team.memberCookie, body([]));
    expect(fewer.status).toBe(422);
    expect((await errorOf(fewer)).details?.[0]?.path).toBe("answers.0.rows");
    const response = await apply(
      team.memberCookie,
      body([
        { name: "Ana", role: "Operations lead" },
        { name: null, role: "Kitchen lead" },
      ]),
    );
    expect(response.status).toBe(200);
    const [answer] = await db
      .select()
      .from(planAnswers)
      .where(
        and(
          eq(planAnswers.businessPlanId, plan.id),
          eq(planAnswers.questionKey, "P.11.1"),
        ),
      );
    expect(answer?.rows).toMatchObject([
      { name: "Ana", role: "Operations lead" },
      { name: null, role: "Kitchen lead" },
    ]);
  });

  test("execution items: content and due dates from the AI, never the assignee or status", async () => {
    const team = await teamWithProceedIdea(app, fixtures);
    const plan = await planOf(team);
    const ctx = await context(
      team.memberCookie,
      `target=business_plan&id=${plan.id}`,
    );
    const milestone = ctx.rows?.executionItems.find(
      (row) => row.type === "milestone",
    );
    const people = await apply(team.memberCookie, {
      target: { type: "business_plan", id: plan.id },
      answers: [],
      rows: [
        {
          kind: "execution_item",
          id: milestone?.id,
          baseLockVersion: milestone?.lockVersion,
          fields: { status: "done" },
        },
      ],
      numbers: [],
    });
    expect(people.status).toBe(422);
    expect((await errorOf(people)).details?.[0]?.path).toBe(
      "rows.0.fields.status",
    );
    // A column of another type: a milestone has no KPI area, new or saved.
    const foreign = (row: Record<string, unknown>) =>
      apply(team.memberCookie, {
        target: { type: "business_plan", id: plan.id },
        answers: [],
        rows: [row as never],
        numbers: [],
      });
    for (const row of [
      {
        kind: "execution_item",
        id: milestone?.id,
        baseLockVersion: milestone?.lockVersion,
        fields: { kpiArea: "Sales" },
      },
      {
        kind: "execution_item",
        newRef: "NEW_1",
        executionType: "milestone",
        fields: { title: "Lease", kpiArea: "Sales" },
      },
    ]) {
      const response = await foreign(row);
      expect(response.status).toBe(422);
      expect((await errorOf(response)).details?.[0]?.path).toBe(
        "rows.0.fields.kpiArea",
      );
    }
    const response = await apply(team.memberCookie, {
      target: { type: "business_plan", id: plan.id },
      answers: [],
      rows: [
        {
          kind: "execution_item",
          id: milestone?.id,
          baseLockVersion: milestone?.lockVersion,
          fields: {
            goal: "A signed lease",
            exitCondition: "Signed and paid",
            dueDate: "2027-02-15",
          },
        },
        {
          kind: "execution_item",
          newRef: "NEW_1",
          executionType: "kpi",
          fields: {
            title: "Lunch boxes a day",
            kpiTarget: "60",
            kpiReviewFrequency: "Weekly",
          },
        },
      ],
      numbers: [],
    });
    expect(response.status).toBe(200);
    const result = importApplyResultSchema.parse(await response.json());
    expect(result.added).toBe(1);
    expect(result.sections.map((s) => s.key).sort()).toEqual(["23", "26"]);
    const [kpi] = await db
      .select()
      .from(executionItems)
      .where(
        and(
          eq(executionItems.businessPlanId, plan.id),
          eq(executionItems.title, "Lunch boxes a day"),
        ),
      );
    expect(kpi).toMatchObject({
      type: "kpi",
      kpiTarget: "60",
      assigneeUserId: null,
      assigneeName: null,
      status: null,
      dueDate: null,
    });
  });
});
