import { afterAll, describe, expect, test } from "bun:test";
import {
  assumptions,
  changeHistory,
  comments,
  competitors,
  costItems,
  decisionLogEntries,
  economicsInputs,
  evidenceLinks,
  ideas,
  importTemplateFile,
  planVersions,
  publishTemplateVersion,
  researchLogEntries,
  templateVersions,
  validationAnswers,
  validations,
} from "@moonx/db";
import {
  decisionContextSchema,
  errorBodySchema,
  evidenceRemovalSchema,
  evidenceResultSchema,
  ideaDetailSchema,
  type TemplateFile,
  validationAnswerSchema,
  validationHomeSchema,
  validationQuestionsSchema,
} from "@moonx/schemas";
import { and, asc, eq } from "drizzle-orm";
import { templateRef } from "./idea-views";
import { loadPitchFonts } from "./pitch-fonts";
import { buildTestApp, connectTestDatabase, uniqueIp } from "./test-app";
import { apiRequest, signIn, testFixtures } from "./test-fixtures";

const measure = await loadPitchFonts();

const database = connectTestDatabase();
const { db } = database;
afterAll(() => database.close());

const fixtures = testFixtures(db);
const { app } = buildTestApp(database);

const errorOf = async (response: Response) =>
  errorBodySchema.parse(await response.json()).error;

const cookieOf = (user: { email: string }) =>
  signIn(app, user.email, uniqueIp());

/** A team, signed in, with an idea made through I1 so it has its cost rows. */
async function teamWithIdea() {
  const team = await fixtures.createTeam();
  const ownerCookie = await cookieOf(team.owner);
  const memberCookie = await cookieOf(team.member);
  const viewerCookie = await cookieOf(team.viewer);
  await fixtures.templateVersion("validation");
  const response = await app.handle(
    apiRequest("POST", `/api/v1/workspaces/${team.workspace.id}/ideas`, {
      cookie: ownerCookie,
      body: { name: "Piaya boxes", oneLineConcept: "Gift boxes for offices" },
    }),
  );
  const idea = ideaDetailSchema.parse(await response.json());
  return {
    ...team,
    ownerCookie,
    memberCookie,
    viewerCookie,
    idea,
    validationId: idea.validationId,
  };
}

type Team = Awaited<ReturnType<typeof teamWithIdea>>;

const home = async (team: Team, cookie = team.ownerCookie) => {
  const response = await app.handle(
    apiRequest("GET", `/api/v1/ideas/${team.idea.id}/validation`, { cookie }),
  );
  expect(response.status).toBe(200);
  return validationHomeSchema.parse(await response.json());
};

const saveAnswer = (
  team: Team,
  key: string,
  body: Record<string, unknown>,
  cookie = team.ownerCookie,
) =>
  app.handle(
    apiRequest(
      "PUT",
      `/api/v1/validations/${team.validationId}/answers/${key}`,
      { cookie, body },
    ),
  );

const saved = async (response: Response) => {
  expect(response.status).toBe(200);
  return validationAnswerSchema.parse(await response.json());
};

const historyOf = (team: Team, targetKey: string) =>
  db
    .select()
    .from(changeHistory)
    .where(
      and(
        eq(changeHistory.containerId, team.validationId),
        eq(changeHistory.targetKey, targetKey),
      ),
    )
    .orderBy(asc(changeHistory.changedAt), asc(changeHistory.id));

const addEvidence = (
  team: Team,
  body: Record<string, unknown>,
  cookie = team.ownerCookie,
) =>
  app.handle(
    apiRequest("POST", `/api/v1/validations/${team.validationId}/evidence`, {
      cookie,
      body,
    }),
  );

const answerTarget = (team: Team, key: string) => ({
  type: "validation_answer",
  id: team.validationId,
  key,
});

type TemplateFileQuestion =
  TemplateFile["sections"][number]["questions"][number];

/**
 * Runs `run` with the validation of `team` pinned to a draft version of the BCDX
 * validation template whose questions `edit` changes (null leaves a question out of the
 * version). A draft, so I1 never makes another test's validation on it. The import needs
 * no other draft of the validation template in the database (DRAFT_EXISTS otherwise).
 * Puts the earlier version back and deletes the draft afterwards.
 */
async function onEditedTemplate(
  team: Team,
  edit: (question: TemplateFileQuestion) => TemplateFileQuestion | null,
  run: () => Promise<void>,
) {
  const file: TemplateFile = await Bun.file(
    new URL("../../../data/templates/bcdx/validation.json", import.meta.url),
  ).json();
  const imported = await importTemplateFile(db, "validation", {
    ...file,
    sections: file.sections.map((section) => ({
      ...section,
      questions: section.questions.flatMap((question) => {
        const edited = edit(question);
        return edited === null ? [] : [edited];
      }),
    })),
  });
  const [pinned] = await db
    .select({ templateVersionId: validations.templateVersionId })
    .from(validations)
    .where(eq(validations.id, team.validationId));
  if (pinned === undefined) throw new Error("No validation");
  await db
    .update(validations)
    .set({ templateVersionId: imported.versionId })
    .where(eq(validations.id, team.validationId));
  try {
    await run();
  } finally {
    await db
      .update(validations)
      .set({ templateVersionId: pinned.templateVersionId })
      .where(eq(validations.id, team.validationId));
    await db
      .delete(templateVersions)
      .where(eq(templateVersions.id, imported.versionId));
  }
}

describe("V1 GET /api/v1/ideas/{ideaId}/validation", () => {
  test("a new idea: everything Empty, all checks not started, and Start with 01 first", async () => {
    const team = await teamWithIdea();
    const view = await home(team);
    expect(view.validationId).toBe(team.validationId);
    expect(view.idea.id).toBe(team.idea.id);
    expect(view.template).toMatchObject({ versionNumber: 1 });
    expect(view.summary).toEqual({
      customer: null,
      problem: null,
      solution: null,
      marketType: null,
    });
    for (const metric of Object.values(view.keyMetrics))
      expect(metric.reason).toBe("empty");
    expect(view.checks.map((check) => check.state)).toEqual(
      Array(6).fill("not_started"),
    );
    expect(view.nextSteps[0]).toMatchObject({
      kind: "start_customer_problem",
      sectionKey: "01",
      link: {
        screen: 11,
        sectionKey: "01",
        ideaId: team.idea.id,
        workspaceId: team.workspace.id,
      },
    });
    expect(view.sections.map((section) => section.title)).toEqual([
      "01 Customer & Problem",
      "02 Market",
      "03 Research Log",
      "04 Competitors",
      "05 Costs",
      "06–08 Unit Economics",
      "09 Assumptions & Risks",
      "10 Final Assessment",
    ]);
    expect(view.sections.find((s) => s.key === "05")).toMatchObject({
      answered: 0,
      total: 24,
    });
    expect(view.decisions).toEqual([]);
    expect(view.plans).toEqual([]);
    expect(view.archivedPlanCount).toBe(0);
    expect(view.canAddPlan).toBe(false);
  });

  test("links into writing are null for a Viewer and on an archived idea", async () => {
    const team = await teamWithIdea();
    const demand = (view: { checks: { key: string; link: unknown }[] }) =>
      view.checks.find((check) => check.key === "demand_signal")?.link;
    expect(demand(await home(team, team.memberCookie))).toMatchObject({
      screen: 14,
      newEntry: true,
    });
    expect(demand(await home(team, team.viewerCookie))).toBeNull();
    await db
      .update(ideas)
      .set({ archivedAt: new Date() })
      .where(eq(ideas.id, team.idea.id));
    const archived = await home(team, team.memberCookie);
    expect(demand(archived)).toBeNull();
    expect(archived.idea.archived).toBe(true);
  });

  test("quotes the summary answers, lists decisions newest first and the plans not archived", async () => {
    const team = await teamWithIdea();
    for (const [key, text] of [
      ["V.01.WHO", "HR officers"],
      ["V.01.PROBLEM", "Gifts look improvised"],
      ["V.02.OCEAN", "Mixed"],
    ] as const) {
      await saved(await saveAnswer(team, key, { text, lockVersion: 0 }));
    }
    await app.handle(
      apiRequest("PATCH", `/api/v1/ideas/${team.idea.id}`, {
        cookie: team.ownerCookie,
        body: { proposedSolution: "Same-day boxes", lockVersion: 0 },
      }),
    );
    const at = (day: number) => new Date(Date.UTC(2026, 8, day));
    for (const [day, value] of [
      [1, "hold"],
      [2, "proceed"],
    ] as const) {
      await db.insert(decisionLogEntries).values({
        workspaceId: team.workspace.id,
        ideaId: team.idea.id,
        kind: "validation_decision",
        value,
        reason: `Reason ${day} ${"x".repeat(300)}`,
        snapshot: {},
        recordedById: team.owner.id,
        recordedAt: at(day),
      });
    }
    await db
      .update(ideas)
      .set({ latestDecision: "proceed" })
      .where(eq(ideas.id, team.idea.id));
    const planA = await fixtures.createPlan(team.idea.id, team.owner.id, {
      name: "Plan A",
    });
    await fixtures.createPlan(team.idea.id, team.owner.id, {
      name: "Plan B",
      archivedAt: new Date(),
    });
    const [version] = await db
      .insert(planVersions)
      .values({
        businessPlanId: planA.id,
        versionNumber: 1,
        name: "v1 For advisors",
        snapshot: {},
        savedById: team.owner.id,
        savedAt: new Date(planA.updatedAt.getTime() - 1000),
      })
      .returning();

    const view = await home(team, team.viewerCookie);
    expect(view.summary).toEqual({
      customer: "HR officers",
      problem: "Gifts look improvised",
      solution: "Same-day boxes",
      marketType: "Mixed",
    });
    expect(view.decisions.map((d) => d.value)).toEqual(["proceed", "hold"]);
    expect(view.decisions[0]?.reasonExcerpt).toHaveLength(200);
    expect(view.decisions[0]?.reasonExcerpt?.endsWith("…")).toBe(true);
    expect(view.plans).toMatchObject([
      {
        id: planA.id,
        name: "Plan A",
        archived: false,
        latestVersion: { id: version?.id, name: "v1 For advisors" },
        hasChangesSinceVersion: true,
        latestGoNoGo: null,
      },
    ]);
    expect(view.archivedPlanCount).toBe(1);
    expect(view.canAddPlan).toBe(true);
    expect(view.idea.stage).toBe("planning");
  });

  test("lists the five newest decisions", async () => {
    const team = await teamWithIdea();
    const entries = await db
      .insert(decisionLogEntries)
      .values(
        [1, 2, 3, 4, 5, 6].map((day) => ({
          workspaceId: team.workspace.id,
          ideaId: team.idea.id,
          kind: "validation_decision" as const,
          value: day % 2 === 0 ? ("hold" as const) : ("proceed" as const),
          reason: `Reason ${day}`,
          snapshot: {},
          recordedById: team.owner.id,
          recordedAt: new Date(Date.UTC(2026, 8, day)),
        })),
      )
      .returning();
    const view = await home(team);
    expect(view.decisions.map((d) => d.id)).toEqual(
      entries
        .slice(1)
        .reverse()
        .map((entry) => entry.id),
    );
  });

  test("V1 and V18 quote no answer the pinned version lacks or its display condition hides", async () => {
    const team = await teamWithIdea();
    for (const [key, text] of [
      ["V.01.WHO", "HR officers"],
      ["V.01.PROBLEM", "Gifts look improvised"],
      ["V.02.OCEAN", "Red"],
      ["V.10.BIGGEST_OPPORTUNITY", "Offices nearby"],
      ["V.10.BIGGEST_RISK", "Stale boxes"],
      ["V.10.BIGGEST_UNKNOWN", "Supplier price"],
    ] as const) {
      await saved(await saveAnswer(team, key, { text, lockVersion: 0 }));
    }
    const decisionContext = async () => {
      const response = await app.handle(
        apiRequest("GET", `/api/v1/ideas/${team.idea.id}/decision-context`, {
          cookie: team.ownerCookie,
        }),
      );
      expect(response.status).toBe(200);
      return decisionContextSchema.parse(await response.json()).summary;
    };
    // The update leaves 01 PROBLEM and 10 BIGGEST_RISK out, and shows 01 WHO and
    // 10 BIGGEST_UNKNOWN only on a Blue ocean.
    const blueOnly = { "V.02.OCEAN": ["Blue"] };
    await onEditedTemplate(
      team,
      (question) =>
        question.key === "V.01.PROBLEM" || question.key === "V.10.BIGGEST_RISK"
          ? null
          : question.key === "V.01.WHO" ||
              question.key === "V.10.BIGGEST_UNKNOWN"
            ? { ...question, displayCondition: blueOnly }
            : question,
      async () => {
        expect((await home(team)).summary).toEqual({
          customer: null,
          problem: null,
          solution: null,
          marketType: "Red",
        });
        expect(await decisionContext()).toMatchObject({
          customer: null,
          problem: null,
          marketType: "Red",
          biggestOpportunity: "Offices nearby",
          biggestRisk: null,
          biggestUnknown: null,
        });

        await saved(
          await saveAnswer(team, "V.02.OCEAN", {
            text: "Blue",
            lockVersion: 1,
          }),
        );
        expect((await home(team)).summary).toEqual({
          customer: "HR officers",
          problem: null,
          solution: null,
          marketType: "Blue",
        });
        expect(await decisionContext()).toMatchObject({
          customer: "HR officers",
          problem: null,
          marketType: "Blue",
          biggestOpportunity: "Offices nearby",
          biggestRisk: null,
          biggestUnknown: "Supplier price",
        });
      },
    );
  });

  test("names a newer published version of the template", async () => {
    // The self-analysis template, so the validation version I1 picks stays the same.
    const v1 = await fixtures.templateVersion("self_analysis");
    expect((await templateRef(db, v1.id)).newerVersion).toBeNull();
    const file = {
      format: "moonx-template",
      formatVersion: 1,
      kind: "self_analysis",
      name: "Self analysis",
      aiPrompt: "",
      sections: [
        {
          key: "WHY",
          part: null,
          title: "Why",
          subtitle: null,
          guidance: null,
          questions: [
            {
              key: "SA.WHY.1",
              title: "Why",
              prompt: "Why do you want this?",
              example: null,
              hint: null,
              answerType: "long_text",
              options: null,
              displayCondition: null,
              hasFau: false,
              copyFrom: null,
              reference: null,
            },
          ],
        },
      ],
      costDefaults: [],
      checkRules: [],
      executionPresets: [],
    };
    const imported = await importTemplateFile(db, "self_analysis", file);
    try {
      await publishTemplateVersion(db, imported.versionId, null, measure);
      expect(await templateRef(db, v1.id)).toEqual({
        versionId: v1.id,
        versionNumber: 1,
        newerVersion: {
          versionId: imported.versionId,
          versionNumber: imported.versionNumber,
        },
      });
    } finally {
      // Other tests make self-analyses on the latest version: leave v1 the latest.
      await db
        .delete(templateVersions)
        .where(eq(templateVersions.id, imported.versionId));
    }
  });
});

describe("V2 GET /api/v1/validations/{validationId}/questions/{sectionKey}", () => {
  test("answers every question of 02, hiding the ones OCEAN does not show", async () => {
    const team = await teamWithIdea();
    await saved(
      await saveAnswer(team, "V.02.OCEAN", { text: "Red", lockVersion: 0 }),
    );
    await db.insert(comments).values({
      workspaceId: team.workspace.id,
      containerType: "validation",
      containerId: team.validationId,
      sectionKey: "02",
      targetType: "validation_answer",
      targetId: team.validationId,
      targetKey: "V.02.OCEAN",
      authorId: team.member.id,
      body: "Why red?",
    });
    const response = await app.handle(
      apiRequest(
        "GET",
        `/api/v1/validations/${team.validationId}/questions/02`,
        { cookie: team.viewerCookie },
      ),
    );
    expect(response.status).toBe(200);
    const { section, answers } = validationQuestionsSchema.parse(
      await response.json(),
    );
    expect(section.title).toBe("Market");
    expect(answers.map((a) => a.questionKey)).toEqual(
      section.questions.map((q) => q.key),
    );
    const byKey = new Map(answers.map((a) => [a.questionKey, a]));
    expect(byKey.get("V.02.OCEAN")).toMatchObject({
      text: "Red",
      lockVersion: 1,
      hidden: false,
      commentCount: 1,
      classification: { fau: null, state: "unclassified", evidence: [] },
      updatedBy: { id: team.owner.id },
    });
    expect(byKey.get("V.02.RED_1")?.hidden).toBe(false);
    expect(byKey.get("V.02.BLUE_1")?.hidden).toBe(true);
    expect(byKey.get("V.02.WHY")).toMatchObject({
      text: null,
      lockVersion: 0,
      updatedAt: null,
      updatedBy: null,
      classification: { state: "empty" },
    });
  });

  test("answers 404 for a section without questions or not in the version", async () => {
    const team = await teamWithIdea();
    for (const key of ["03", "04", "08", "99"]) {
      const response = await app.handle(
        apiRequest(
          "GET",
          `/api/v1/validations/${team.validationId}/questions/${key}`,
          { cookie: team.ownerCookie },
        ),
      );
      expect({ key, status: response.status }).toEqual({ key, status: 404 });
    }
  });

  test("reads the answers in other sections its display conditions name, as 13 counts them", async () => {
    const team = await teamWithIdea();
    // 01 PROOF shows once 02 OCEAN is Red; 10 WHY_WORK once 01 WHO is "Offices".
    const condition: Record<string, Record<string, string[]>> = {
      "V.01.PROOF": { "V.02.OCEAN": ["Red"] },
      "V.10.WHY_WORK": { "V.01.WHO": ["Offices"] },
    };
    const read = async (sectionKey: string) => {
      const response = await app.handle(
        apiRequest(
          "GET",
          `/api/v1/validations/${team.validationId}/questions/${sectionKey}`,
          { cookie: team.viewerCookie },
        ),
      );
      expect(response.status).toBe(200);
      return validationQuestionsSchema.parse(await response.json());
    };
    const hubOf = async (sectionKey: string) =>
      (await home(team)).sections.find((s) => s.key === sectionKey);
    const hiddenOf = (view: Awaited<ReturnType<typeof read>>, key: string) =>
      view.answers.find((a) => a.questionKey === key)?.hidden;
    await onEditedTemplate(
      team,
      (question) => ({
        ...question,
        displayCondition: condition[question.key] ?? question.displayCondition,
      }),
      async () => {
        await saved(
          await saveAnswer(team, "V.01.WHO", {
            text: "Offices",
            lockVersion: 0,
          }),
        );
        const before = await read("01");
        // Unanswered: null, which shows nothing on the condition.
        expect(before.conditionAnswers).toEqual([
          { questionKey: "V.02.OCEAN", text: null },
        ]);
        // 01 WHO decides 10 WHY_WORK: 11 shows "Answer WHO to see …" under it.
        expect(before.decidesElsewhere).toEqual(["V.01.WHO"]);
        expect(hiddenOf(before, "V.01.PROOF")).toBe(true);
        expect(await hubOf("01")).toMatchObject({ answered: 1, total: 9 });

        await saved(
          await saveAnswer(team, "V.02.OCEAN", { text: "Red", lockVersion: 0 }),
        );
        const after = await read("01");
        expect(after.conditionAnswers).toEqual([
          { questionKey: "V.02.OCEAN", text: "Red" },
        ]);
        expect(hiddenOf(after, "V.01.PROOF")).toBe(false);
        expect(await hubOf("01")).toMatchObject({ answered: 1, total: 10 });

        const market = await read("02");
        expect(market.conditionAnswers).toEqual([]);
        expect(market.decidesElsewhere).toEqual(["V.02.OCEAN"]);
        const last = await read("10");
        expect(last.conditionAnswers).toEqual([
          { questionKey: "V.01.WHO", text: "Offices" },
        ]);
        expect(last.decidesElsewhere).toEqual([]);
        expect(hiddenOf(last, "V.10.WHY_WORK")).toBe(false);
        expect(await hubOf("10")).toMatchObject({ total: 6 });
      },
    );
  });
});

describe("V3 PUT /api/v1/validations/{validationId}/answers/{questionKey}", () => {
  test("creates the answer at version 1, then saves under the optimistic lock with its history", async () => {
    const team = await teamWithIdea();
    const first = await saved(
      await saveAnswer(team, "V.01.WHO", {
        text: "HR officers",
        lockVersion: 0,
      }),
    );
    expect(first).toMatchObject({
      text: "HR officers",
      lockVersion: 1,
      classification: { state: "unclassified" },
    });
    const second = await saved(
      await saveAnswer(
        team,
        "V.01.WHO",
        {
          classification: { fau: "assumption", confidence: "medium" },
          lockVersion: 1,
        },
        team.memberCookie,
      ),
    );
    expect(second).toMatchObject({
      text: "HR officers",
      lockVersion: 2,
      classification: { fau: "assumption", confidence: "medium" },
      updatedBy: { id: team.member.id },
    });
    // Changing the text keeps F/A/U (design-spec 6.2).
    const third = await saved(
      await saveAnswer(team, "V.01.WHO", {
        text: "HR and admin officers",
        lockVersion: 2,
      }),
    );
    expect(third.classification.fau).toBe("assumption");

    const stale = await saveAnswer(team, "V.01.WHO", {
      text: "Mine",
      lockVersion: 2,
    });
    expect(stale.status).toBe(409);
    expect((await errorOf(stale)).current).toMatchObject({
      value: {
        text: "HR and admin officers",
        fau: "assumption",
        confidence: "medium",
        evidenceIds: [],
      },
      lockVersion: 3,
    });
    const forced = await saved(
      await saveAnswer(team, "V.01.WHO", {
        text: "Mine",
        lockVersion: 2,
        force: true,
      }),
    );
    expect(forced.lockVersion).toBe(4);
    // Nothing changes: no version, no history.
    await saved(
      await saveAnswer(team, "V.01.WHO", { text: "Mine", lockVersion: 1 }),
    );

    const history = await historyOf(team, "V.01.WHO");
    expect(history.map((row) => [row.action, row.after])).toEqual([
      [
        "create",
        { text: "HR officers", fau: null, confidence: null, evidenceIds: [] },
      ],
      [
        "update",
        {
          text: "HR officers",
          fau: "assumption",
          confidence: "medium",
          evidenceIds: [],
        },
      ],
      [
        "update",
        {
          text: "HR and admin officers",
          fau: "assumption",
          confidence: "medium",
          evidenceIds: [],
        },
      ],
      // Overwriting the same person's save of a moment before keeps a row of its own,
      // so what it overwrote stays in the history (ADR-019, ADR-020).
      [
        "update",
        {
          text: "Mine",
          fau: "assumption",
          confidence: "medium",
          evidenceIds: [],
        },
      ],
    ]);
    expect(history.every((row) => row.sectionKey === "01")).toBe(true);
    expect(history[1]?.before).toEqual(history[0]?.after);
  });

  test("a save that changes the text takes in the numbers now; one that changes F/A/U only does not", async () => {
    const team = await teamWithIdea();
    const seen = async () => {
      const [row] = await db
        .select()
        .from(validationAnswers)
        .where(
          and(
            eq(validationAnswers.validationId, team.validationId),
            eq(validationAnswers.questionKey, "V.01.WHO"),
          ),
        );
      if (row === undefined) throw new Error("No answer");
      return row;
    };
    await saved(
      await saveAnswer(team, "V.01.WHO", { text: "Cooks", lockVersion: 0 }),
    );
    const first = await seen();
    expect(first.numbersSeenAt).toEqual(first.updatedAt);
    await saved(
      await saveAnswer(team, "V.01.WHO", {
        classification: { fau: "unknown" },
        lockVersion: 1,
      }),
    );
    const classified = await seen();
    expect(classified.updatedAt.getTime()).toBeGreaterThanOrEqual(
      first.updatedAt.getTime(),
    );
    expect(classified.numbersSeenAt).toEqual(first.numbersSeenAt);
    await saved(
      await saveAnswer(team, "V.01.WHO", {
        text: "Home cooks",
        lockVersion: 2,
      }),
    );
    const edited = await seen();
    expect(edited.numbersSeenAt).toEqual(edited.updatedAt);
  });

  test("an answer whose numbers changed after it says so; Mark as reviewed takes it back without a version or history", async () => {
    const team = await teamWithIdea();
    const questions02 = async () =>
      validationQuestionsSchema.parse(
        await (
          await app.handle(
            apiRequest(
              "GET",
              `/api/v1/validations/${team.validationId}/questions/02`,
              { cookie: team.ownerCookie },
            ),
          )
        ).json(),
      );
    const shareOf = async () => {
      const read = await questions02();
      const share = read.answers.find((a) => a.questionKey === "V.02.SHARE");
      if (share === undefined) throw new Error("No SHARE");
      return { share, metrics: read.metrics };
    };
    const saveNumber = (body: Record<string, unknown>) =>
      app.handle(
        apiRequest(
          "PUT",
          `/api/v1/validations/${team.validationId}/economics/selling_price`,
          { cookie: team.ownerCookie, body },
        ),
      );
    const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
    await saved(
      await saveAnswer(team, "V.02.SHARE", {
        text: "Break-even needs 400 sales a month.",
        lockVersion: 0,
      }),
    );
    let { share, metrics } = await shareOf();
    expect(share.numbersChanged).toBe(false);
    // The metrics 02's questions use (SIZE's and SHARE's), with their values now.
    expect(Object.keys(metrics).sort()).toEqual([
      "break_even_customers_month",
      "break_even_units_month",
      "reachable_customers_month",
      "reachable_units_month",
    ]);
    await tick();
    expect((await saveNumber({ value: 250, lockVersion: 0 })).status).toBe(200);
    ({ share } = await shareOf());
    expect(share.numbersChanged).toBe(true);
    expect(share.numbersChangedAt).not.toBeNull();
    // 13 points at it (V1 review_numbers), ready to decide or not.
    const steps = (await home(team)).nextSteps;
    expect(steps.find((step) => step.kind === "review_numbers")).toMatchObject({
      count: 1,
      link: { questionKey: "V.02.SHARE" },
    });

    // Marked reviewed: the time of the change it was told about; no version, no history.
    const historyBefore = (await historyOf(team, "V.02.SHARE")).length;
    const marked = await saveAnswer(team, "V.02.SHARE", {
      numbersSeenThrough: share.numbersChangedAt,
      lockVersion: share.lockVersion,
    });
    expect(marked.status).toBe(200);
    const after = (await shareOf()).share;
    expect(after.numbersChanged).toBe(false);
    expect(after.lockVersion).toBe(share.lockVersion);
    expect(after.updatedAt).toBe(share.updatedAt);
    expect((await historyOf(team, "V.02.SHARE")).length).toBe(historyBefore);
    expect(
      (await home(team)).nextSteps.some(
        (step) => step.kind === "review_numbers",
      ),
    ).toBe(false);

    // A change of the number's F/A/U alone changes no number the answer used.
    await tick();
    expect(
      (
        await saveNumber({
          value: 250,
          classification: { fau: "assumption", confidence: "high" },
          lockVersion: 1,
        })
      ).status,
    ).toBe(200);
    expect((await shareOf()).share.numbersChanged).toBe(false);

    // Read at an old version it is refused, force or not; and it goes alone.
    const stale = await saveAnswer(team, "V.02.SHARE", {
      numbersSeenThrough: share.numbersChangedAt,
      lockVersion: share.lockVersion - 1,
      force: true,
    });
    expect(stale.status).toBe(409);
    const mixed = await saveAnswer(team, "V.02.SHARE", {
      text: "Something else",
      numbersSeenThrough: share.numbersChangedAt,
      lockVersion: share.lockVersion,
    });
    expect(mixed.status).toBe(422);
  });

  test("numbers changed: a number's first save as Unknown is no change; Mark as reviewed takes no time ahead", async () => {
    const team = await teamWithIdea();
    const shareOf = async () => {
      const read = validationQuestionsSchema.parse(
        await (
          await app.handle(
            apiRequest(
              "GET",
              `/api/v1/validations/${team.validationId}/questions/02`,
              { cookie: team.ownerCookie },
            ),
          )
        ).json(),
      );
      const share = read.answers.find((a) => a.questionKey === "V.02.SHARE");
      if (share === undefined) throw new Error("No SHARE");
      return share;
    };
    const saveNumber = (field: string, body: Record<string, unknown>) =>
      app.handle(
        apiRequest(
          "PUT",
          `/api/v1/validations/${team.validationId}/economics/${field}`,
          { cookie: team.ownerCookie, body },
        ),
      );
    const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
    await saved(
      await saveAnswer(team, "V.02.SHARE", {
        text: "Break-even needs 400 sales a month.",
        lockVersion: 0,
      }),
    );
    await tick();
    // 18 showed the price Empty; saved as Unknown it is still no value.
    expect(
      (
        await saveNumber("selling_price", {
          value: null,
          classification: { fau: "unknown", confidence: null },
          lockVersion: 0,
        })
      ).status,
    ).toBe(200);
    expect((await shareOf()).numbersChanged).toBe(false);

    // A reviewed time later than now is taken as now: a change after it still shows.
    const share = await shareOf();
    expect(
      (
        await saveAnswer(team, "V.02.SHARE", {
          numbersSeenThrough: "2099-01-01T00:00:00.000Z",
          lockVersion: share.lockVersion,
        })
      ).status,
    ).toBe(200);
    await tick();
    expect(
      (await saveNumber("selling_price", { value: 260, lockVersion: 1 }))
        .status,
    ).toBe(200);
    expect((await shareOf()).numbersChanged).toBe(true);
  });

  test("numbers changed: an import, its undo and a duplicate take the numbers in with the answer; an older answer reads its last save", async () => {
    const team = await teamWithIdea();
    const post = (path: string, body?: Record<string, unknown>) =>
      app.handle(
        apiRequest("POST", path, {
          cookie: team.ownerCookie,
          ...(body === undefined ? {} : { body }),
        }),
      );
    const shareOf = async (validationId = team.validationId) => {
      const read = validationQuestionsSchema.parse(
        await (
          await app.handle(
            apiRequest(
              "GET",
              `/api/v1/validations/${validationId}/questions/02`,
              { cookie: team.ownerCookie },
            ),
          )
        ).json(),
      );
      const share = read.answers.find((a) => a.questionKey === "V.02.SHARE");
      if (share === undefined) throw new Error("No SHARE");
      return share;
    };
    const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
    await saved(
      await saveAnswer(team, "V.02.SHARE", {
        text: "About 300 sales a month.",
        lockVersion: 0,
      }),
    );
    await tick();
    // One import writes the answer and the price: the answer took that price in.
    const imported = await post("/api/v1/ai/import/apply", {
      version: 2,
      target: { type: "validation", id: team.validationId },
      answers: [
        {
          questionKey: "V.02.SHARE",
          text: "Break-even needs 400 sales a month.",
          baseLockVersion: 1,
        },
      ],
      rows: [],
      numbers: [{ field: "selling_price", value: 250, baseLockVersion: 0 }],
    });
    expect(imported.status).toBe(200);
    const { batchId } = (await imported.json()) as { batchId: string };
    expect((await shareOf()).numbersChanged).toBe(false);

    // Its undo puts the answer and the price back together.
    await tick();
    expect(
      (await post(`/api/v1/history/batches/${batchId}/revert`)).status,
    ).toBe(200);
    const back = await shareOf();
    expect(back.text).toBe("About 300 sales a month.");
    expect(back.numbersChanged).toBe(false);

    // A number saved after the answer: the copy of the idea took both in at once.
    await tick();
    const price = await app.handle(
      apiRequest(
        "PUT",
        `/api/v1/validations/${team.validationId}/economics/selling_price`,
        { cookie: team.ownerCookie, body: { value: 260, lockVersion: 2 } },
      ),
    );
    expect(price.status).toBe(200);
    expect((await shareOf()).numbersChanged).toBe(true);
    const copy = ideaDetailSchema.parse(
      await (await post(`/api/v1/ideas/${team.idea.id}/duplicate`, {})).json(),
    );
    expect((await shareOf(copy.validationId)).numbersChanged).toBe(false);

    // An answer saved before the column reads its last save: changes after it show.
    await db
      .update(validationAnswers)
      .set({ numbersSeenAt: null, updatedAt: new Date(Date.now() - 60_000) })
      .where(
        and(
          eq(validationAnswers.validationId, copy.validationId),
          eq(validationAnswers.questionKey, "V.02.SHARE"),
        ),
      );
    expect((await shareOf(copy.validationId)).numbersChanged).toBe(true);
  });

  test("numbers changed: a number saved again within the merge window after an answer still shows", async () => {
    const team = await teamWithIdea();
    const shareOf = async () => {
      const read = validationQuestionsSchema.parse(
        await (
          await app.handle(
            apiRequest(
              "GET",
              `/api/v1/validations/${team.validationId}/questions/02`,
              { cookie: team.ownerCookie },
            ),
          )
        ).json(),
      );
      const share = read.answers.find((a) => a.questionKey === "V.02.SHARE");
      if (share === undefined) throw new Error("No SHARE");
      return share;
    };
    const price = (value: number, lockVersion: number) =>
      app.handle(
        apiRequest(
          "PUT",
          `/api/v1/validations/${team.validationId}/economics/selling_price`,
          { cookie: team.ownerCookie, body: { value, lockVersion } },
        ),
      );
    const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
    const priceRows = async () =>
      (
        await db
          .select({ id: changeHistory.id })
          .from(changeHistory)
          .where(
            and(
              eq(changeHistory.containerId, team.validationId),
              eq(changeHistory.targetType, "economics_input"),
            ),
          )
      ).length;
    expect((await price(250, 0)).status).toBe(200);
    await tick();
    // No answer took the price in between: the same person's saves are one row.
    expect((await price(260, 1)).status).toBe(200);
    expect(await priceRows()).toBe(1);
    await tick();
    await saved(
      await saveAnswer(team, "V.02.SHARE", {
        text: "Break-even needs 400 sales a month at ₱260.",
        lockVersion: 0,
      }),
    );
    await tick();
    // Put back to what it was before the answer: the answer used 260, so it shows.
    expect((await price(250, 2)).status).toBe(200);
    expect(await priceRows()).toBe(2);
    expect((await shareOf()).numbersChanged).toBe(true);
  });

  test("clearing the text clears F/A/U except Unknown", async () => {
    const team = await teamWithIdea();
    await saved(
      await saveAnswer(team, "V.01.WHO", {
        text: "HR officers",
        classification: { fau: "assumption", confidence: "low" },
        lockVersion: 0,
      }),
    );
    const cleared = await saved(
      await saveAnswer(team, "V.01.WHO", { text: "  ", lockVersion: 1 }),
    );
    expect(cleared).toMatchObject({
      text: null,
      classification: { fau: null, confidence: null, state: "empty" },
    });
    const unknown = await saved(
      await saveAnswer(team, "V.01.PROBLEM", {
        text: "We do not know yet",
        classification: { fau: "unknown" },
        lockVersion: 0,
      }),
    );
    const kept = await saved(
      await saveAnswer(team, "V.01.PROBLEM", {
        text: null,
        lockVersion: unknown.lockVersion,
      }),
    );
    expect(kept.classification).toMatchObject({
      fau: "unknown",
      state: "unknown",
    });
  });

  test("refuses what the rules of 6.0.3 and 6.0.8 refuse", async () => {
    const team = await teamWithIdea();
    const cases: [string, Record<string, unknown>, string, string?][] = [
      [
        "V.01.WHO",
        { text: "x", classification: { fau: "fact" }, lockVersion: 0 },
        "FACT_REQUIRES_EVIDENCE",
      ],
      [
        "V.01.WHO",
        { text: "x", classification: { fau: "assumption" }, lockVersion: 0 },
        "CONFIDENCE_REQUIRED",
      ],
      [
        "V.01.WHO",
        {
          text: "x",
          classification: { fau: "unknown", confidence: "low" },
          lockVersion: 0,
        },
        "VALIDATION_FAILED",
        "classification.confidence",
      ],
      [
        "V.01.WHO",
        {
          classification: { fau: "assumption", confidence: "low" },
          lockVersion: 0,
        },
        "VALIDATION_FAILED",
        "classification.fau",
      ],
      ["V.02.OCEAN", { text: "Purple", lockVersion: 0 }, "INVALID_CHOICE"],
      [
        "V.02.CATEGORY",
        { text: "x".repeat(201), lockVersion: 0 },
        "VALIDATION_FAILED",
        "text",
      ],
      [
        "V.01.WHO",
        { text: "x".repeat(20_001), lockVersion: 0 },
        "VALIDATION_FAILED",
        "text",
      ],
      ["V.01.NOPE", { text: "x", lockVersion: 0 }, "QUESTION_NOT_FOUND"],
      ["V.03.WHO", { text: "x", lockVersion: 0 }, "QUESTION_NOT_FOUND"],
    ];
    for (const [key, body, code, path] of cases) {
      const response = await saveAnswer(team, key, body);
      const error = await errorOf(response);
      expect({
        key,
        code: error.code as string,
        path: error.details?.[0]?.path,
      }).toEqual({ key, code, path });
    }
    // Nothing was saved.
    expect(
      await db
        .select()
        .from(validationAnswers)
        .where(eq(validationAnswers.validationId, team.validationId)),
    ).toEqual([]);
  });

  test("a question without F/A/U refuses any fau but null", async () => {
    const team = await teamWithIdea();
    const key = "V.10.WHY_FAIL";
    const refused = [
      { fau: "unknown" },
      { fau: "fact" },
      { fau: "assumption", confidence: "low" },
    ];
    const stored = () =>
      db
        .select()
        .from(validationAnswers)
        .where(
          and(
            eq(validationAnswers.validationId, team.validationId),
            eq(validationAnswers.questionKey, key),
          ),
        );
    await onEditedTemplate(
      team,
      (question) =>
        question.key === key ? { ...question, hasFau: false } : question,
      async () => {
        const refuseEach = async (text: string, lockVersion: number) => {
          for (const classification of refused) {
            const response = await saveAnswer(team, key, {
              text,
              classification,
              lockVersion,
            });
            const error = await errorOf(response);
            expect({
              fau: classification.fau,
              status: response.status,
              code: error.code,
              path: error.details?.[0]?.path,
            }).toEqual({
              fau: classification.fau,
              status: 422,
              code: "VALIDATION_FAILED",
              path: "classification.fau",
            });
          }
        };
        await refuseEach("Too few offices", 0);
        expect(await stored()).toEqual([]);
        const answer = await saved(
          await saveAnswer(team, key, {
            text: "Too few offices",
            classification: { fau: null },
            lockVersion: 0,
          }),
        );
        expect(answer).toMatchObject({
          text: "Too few offices",
          lockVersion: 1,
          classification: { fau: null, confidence: null, evidence: [] },
        });
        await refuseEach("Offices move away", 1);
        expect(await stored()).toMatchObject([
          { text: "Too few offices", fau: null, lockVersion: 1 },
        ]);
        expect(await historyOf(team, key)).toHaveLength(1);
      },
    );
  });

  test("a save that never saw the first one gets 409 CONFLICT even with force", async () => {
    const team = await teamWithIdea();
    await saved(
      await saveAnswer(team, "V.01.WHO", {
        text: "Mine first",
        lockVersion: 0,
      }),
    );
    for (const force of [false, true]) {
      const response = await saveAnswer(
        team,
        "V.01.WHO",
        { text: "Mine", lockVersion: 0, force },
        team.memberCookie,
      );
      const error = await errorOf(response);
      expect(error).toMatchObject({
        code: "CONFLICT",
        current: { lockVersion: 1, value: { text: "Mine first" } },
      });
    }
    const evidence = await addEvidence(team, {
      target: answerTarget(team, "V.01.WHO"),
      url: "https://example.com",
      lockVersion: 0,
      force: true,
    });
    expect((await errorOf(evidence)).code).toBe("CONFLICT");
  });

  test("a stale save is 409 CONFLICT before a 422 that the newer answer causes", async () => {
    const team = await teamWithIdea();
    await saved(
      await saveAnswer(team, "V.01.WHO", {
        text: "HR officers",
        lockVersion: 0,
      }),
    );
    // Another member clears the answer the owner still sees.
    await saved(
      await saveAnswer(
        team,
        "V.01.WHO",
        { text: null, lockVersion: 1 },
        team.memberCookie,
      ),
    );
    const assumption = { fau: "assumption", confidence: "low" };
    const stale = await saveAnswer(team, "V.01.WHO", {
      classification: assumption,
      lockVersion: 1,
    });
    expect(await errorOf(stale)).toMatchObject({
      code: "CONFLICT",
      current: { lockVersion: 2, value: { text: null } },
    });
    // At the stored version, the same request is judged against the answer.
    const current = await saveAnswer(team, "V.01.WHO", {
      classification: assumption,
      lockVersion: 2,
    });
    expect(await errorOf(current)).toMatchObject({
      code: "VALIDATION_FAILED",
      details: [{ path: "classification.fau" }],
    });
    // What the request settles alone keeps its 422 at a stale version.
    for (const [body, code] of [
      [
        { text: "HR", classification: { fau: "assumption" } },
        "CONFIDENCE_REQUIRED",
      ],
      [{ text: " ", classification: assumption }, "VALIDATION_FAILED"],
    ] as const) {
      const response = await saveAnswer(team, "V.01.WHO", {
        ...body,
        lockVersion: 1,
      });
      expect((await errorOf(response)).code).toBe(code);
    }
    expect(await historyOf(team, "V.01.WHO")).toHaveLength(2);
  });

  test("records the client the save came from", async () => {
    const team = await teamWithIdea();
    const request = apiRequest(
      "PUT",
      `/api/v1/validations/${team.validationId}/answers/V.01.WHO`,
      { cookie: team.ownerCookie, body: { text: "HR", lockVersion: 0 } },
    );
    request.headers.set("x-moonx-client", "web_mobile");
    await saved(await app.handle(request));
    const [row] = await historyOf(team, "V.01.WHO");
    expect(row?.client).toBe("web_mobile");
  });

  test("an archived idea refuses with 409 ARCHIVED", async () => {
    const team = await teamWithIdea();
    await db
      .update(ideas)
      .set({ archivedAt: new Date() })
      .where(eq(ideas.id, team.idea.id));
    const response = await saveAnswer(team, "V.01.WHO", {
      text: "x",
      lockVersion: 0,
    });
    expect((await errorOf(response)).code).toBe("ARCHIVED");
  });
});

describe("V4 POST /api/v1/validations/{validationId}/evidence", () => {
  test("a new research log with setFact makes the answer a Fact, with both history rows", async () => {
    const team = await teamWithIdea();
    await saved(
      await saveAnswer(team, "V.01.WHO", { text: "HR", lockVersion: 0 }),
    );
    const response = await addEvidence(team, {
      target: answerTarget(team, "V.01.WHO"),
      newResearchLog: {
        topic: "Called five offices",
        observedOn: "2026-09-12",
        supportsChecks: ["demand_signal"],
      },
      setFact: true,
      lockVersion: 1,
    });
    expect(response.status).toBe(201);
    const result = evidenceResultSchema.parse(await response.json());
    expect(result).toMatchObject({
      evidence: {
        kind: "research_log",
        researchLog: {
          topic: "Called five offices",
          observedOn: "2026-09-12",
          deleted: false,
        },
        url: null,
      },
      classification: { fau: "fact", state: "fact" },
      lockVersion: 2,
    });
    const history = await db
      .select()
      .from(changeHistory)
      .where(eq(changeHistory.containerId, team.validationId))
      .orderBy(asc(changeHistory.targetType));
    const log = history.find((row) => row.targetType === "research_log_entry");
    expect(log).toMatchObject({
      action: "create",
      sectionKey: "research_log",
    });
    // The same person answered a moment before, so the evidence is part of the
    // answer's addition (ADR-020).
    const answer = history.filter((row) => row.targetKey === "V.01.WHO");
    expect(answer.map((row) => [row.action, row.before, row.after])).toEqual([
      [
        "create",
        null,
        {
          text: "HR",
          fau: "fact",
          confidence: null,
          evidenceIds: [result.evidence.id],
        },
      ],
    ]);
  });

  test("attaches an existing log or a URL, once, without changing F/A/U", async () => {
    const team = await teamWithIdea();
    await saved(
      await saveAnswer(team, "V.01.WHO", {
        text: "HR",
        classification: { fau: "assumption", confidence: "high" },
        lockVersion: 0,
      }),
    );
    const [log, deleted] = await db
      .insert(researchLogEntries)
      .values([
        {
          validationId: team.validationId,
          topic: "Visit",
          createdById: team.owner.id,
        },
        {
          validationId: team.validationId,
          topic: "Gone",
          createdById: team.owner.id,
          deletedAt: new Date(),
        },
      ])
      .returning();
    const byLog = evidenceResultSchema.parse(
      await (
        await addEvidence(team, {
          target: answerTarget(team, "V.01.WHO"),
          researchLogEntryId: log?.id,
          lockVersion: 1,
        })
      ).json(),
    );
    expect(byLog.classification).toMatchObject({
      fau: "assumption",
      confidence: "high",
      state: "assumption",
    });
    const byUrl = evidenceResultSchema.parse(
      await (
        await addEvidence(team, {
          target: answerTarget(team, "V.01.WHO"),
          url: "https://example.com/report",
          note: "Annual report",
          lockVersion: 2,
        })
      ).json(),
    );
    expect(byUrl.evidence).toMatchObject({
      kind: "url",
      url: "https://example.com/report",
      note: "Annual report",
      researchLog: null,
    });
    expect(byUrl.classification.evidence).toHaveLength(2);

    for (const [body, path] of [
      [{ researchLogEntryId: log?.id, lockVersion: 3 }, "researchLogEntryId"],
      [
        { researchLogEntryId: deleted?.id, lockVersion: 3 },
        "researchLogEntryId",
      ],
      [
        { researchLogEntryId: crypto.randomUUID(), lockVersion: 3 },
        "researchLogEntryId",
      ],
      [{ url: "ftp://example.com", lockVersion: 3 }, "url"],
      [
        {
          url: "https://example.com",
          researchLogEntryId: log?.id,
          lockVersion: 3,
        },
        "researchLogEntryId",
      ],
      [{ lockVersion: 3 }, "researchLogEntryId"],
    ] as const) {
      const response = await addEvidence(team, {
        target: answerTarget(team, "V.01.WHO"),
        ...body,
      });
      const error = await errorOf(response);
      expect([error.code, error.details?.[0]?.path]).toEqual([
        "VALIDATION_FAILED",
        path,
      ]);
    }
  });

  test("setFact needs an item with a value and F/A/U", async () => {
    const team = await teamWithIdea();
    const [competitor] = await db
      .insert(competitors)
      .values({ validationId: team.validationId, name: "Rival", sortOrder: 0 })
      .returning();
    for (const [target, lockVersion] of [
      [answerTarget(team, "V.01.PROOF"), 0],
      [{ type: "competitor", id: competitor?.id }, 0],
    ] as const) {
      const response = await addEvidence(team, {
        target,
        url: "https://example.com",
        setFact: true,
        lockVersion,
      });
      const error = await errorOf(response);
      expect([error.code, error.details?.[0]?.path]).toEqual([
        "VALIDATION_FAILED",
        "setFact",
      ]);
    }
  });

  test("evidence on an unsaved answer or number saves it at version 1", async () => {
    const team = await teamWithIdea();
    const answer = evidenceResultSchema.parse(
      await (
        await addEvidence(team, {
          target: answerTarget(team, "V.01.PROOF"),
          url: "https://example.com/a",
          lockVersion: 0,
        })
      ).json(),
    );
    expect(answer).toMatchObject({
      lockVersion: 1,
      classification: { state: "empty" },
    });
    const number = await addEvidence(team, {
      target: {
        type: "economics_input",
        id: team.validationId,
        key: "selling_price",
      },
      url: "https://example.com/b",
      lockVersion: 0,
    });
    expect(evidenceResultSchema.parse(await number.json()).lockVersion).toBe(1);
    const [row] = await db
      .select()
      .from(economicsInputs)
      .where(eq(economicsInputs.validationId, team.validationId));
    expect(row).toMatchObject({ fieldKey: "selling_price", value: null });
    const [created] = await historyOf(team, "selling_price");
    expect(created).toMatchObject({
      action: "create",
      sectionKey: "economics",
    });
  });

  test("rows: a cost row becomes a Fact; a competitor takes evidence without F/A/U; both raise their version", async () => {
    const team = await teamWithIdea();
    const [permits] = await db
      .update(costItems)
      .set({ amount: 8500, lockVersion: 1 })
      .where(
        and(
          eq(costItems.validationId, team.validationId),
          eq(costItems.templateKey, "initial.permits"),
        ),
      )
      .returning();
    const cost = evidenceResultSchema.parse(
      await (
        await addEvidence(team, {
          target: { type: "cost_item", id: permits?.id },
          url: "https://example.com/fees",
          setFact: true,
          lockVersion: 1,
        })
      ).json(),
    );
    expect(cost).toMatchObject({
      lockVersion: 2,
      classification: { fau: "fact", state: "fact" },
    });
    const [competitor] = await db
      .insert(competitors)
      .values({ validationId: team.validationId, name: "Rival", sortOrder: 0 })
      .returning();
    const rival = evidenceResultSchema.parse(
      await (
        await addEvidence(team, {
          target: { type: "competitor", id: competitor?.id },
          url: "https://example.com/rival",
          lockVersion: 0,
        })
      ).json(),
    );
    expect(rival).toMatchObject({
      lockVersion: 1,
      classification: { fau: null, state: "unclassified" },
    });
    const [history] = await db
      .select()
      .from(changeHistory)
      .where(eq(changeHistory.targetId, competitor?.id ?? ""));
    expect(history).toMatchObject({
      action: "update",
      sectionKey: "competitors",
      after: { name: "Rival", evidenceIds: [rival.evidence.id] },
    });
  });

  test("a stale version is 409 CONFLICT unless forced; another validation's item is 404", async () => {
    const team = await teamWithIdea();
    await saved(
      await saveAnswer(team, "V.01.WHO", { text: "HR", lockVersion: 0 }),
    );
    await saved(
      await saveAnswer(team, "V.01.WHO", {
        text: "HR officers",
        lockVersion: 1,
      }),
    );
    const stale = await addEvidence(team, {
      target: answerTarget(team, "V.01.WHO"),
      url: "https://example.com",
      lockVersion: 1,
    });
    expect((await errorOf(stale)).code).toBe("CONFLICT");
    const forced = await addEvidence(team, {
      target: answerTarget(team, "V.01.WHO"),
      url: "https://example.com",
      lockVersion: 1,
      force: true,
    });
    expect(forced.status).toBe(201);

    const other = await teamWithIdea();
    const [foreign] = await db
      .select()
      .from(costItems)
      .where(eq(costItems.validationId, other.validationId))
      .limit(1);
    for (const target of [
      { type: "cost_item", id: foreign?.id },
      answerTarget(other, "V.01.WHO"),
    ]) {
      const response = await addEvidence(team, {
        target,
        url: "https://example.com",
        lockVersion: 0,
      });
      expect(response.status).toBe(404);
    }
  });

  test("refuses deleted rows, a question the pinned version lacks and a key that names no number, keeping nothing", async () => {
    const team = await teamWithIdea();
    const gone = new Date();
    const [cost] = await db
      .update(costItems)
      .set({ deletedAt: gone })
      .where(
        and(
          eq(costItems.validationId, team.validationId),
          eq(costItems.templateKey, "initial.permits"),
        ),
      )
      .returning();
    const [competitor] = await db
      .insert(competitors)
      .values({
        validationId: team.validationId,
        name: "Rival",
        sortOrder: 0,
        deletedAt: gone,
      })
      .returning();
    const [assumption] = await db
      .insert(assumptions)
      .values({
        validationId: team.validationId,
        statement: "Offices reorder monthly",
        sortOrder: 0,
        deletedAt: gone,
      })
      .returning();
    const history = () =>
      db
        .select({ id: changeHistory.id })
        .from(changeHistory)
        .where(eq(changeHistory.containerId, team.validationId));
    const historyBefore = await history();
    const cases: [Record<string, unknown>, number, string, string?][] = [
      [{ type: "cost_item", id: cost?.id }, 404, "NOT_FOUND"],
      [{ type: "competitor", id: competitor?.id }, 404, "NOT_FOUND"],
      [{ type: "assumption", id: assumption?.id }, 404, "NOT_FOUND"],
      [answerTarget(team, "V.01.RETIRED"), 422, "QUESTION_NOT_FOUND"],
      [
        { type: "economics_input", id: team.validationId, key: "rent" },
        422,
        "VALIDATION_FAILED",
        "target.key",
      ],
      [
        { type: "economics_input", id: team.validationId },
        422,
        "VALIDATION_FAILED",
        "target.key",
      ],
    ];
    for (const [target, status, code, path] of cases) {
      const response = await addEvidence(team, {
        target,
        newResearchLog: { topic: "Visited the market" },
        lockVersion: 0,
      });
      const error = await errorOf(response);
      expect({
        target,
        status: response.status,
        code: error.code as string,
        path: error.details?.[0]?.path,
      }).toEqual({ target, status, code, path });
    }
    const id = team.validationId;
    for (const rows of [
      await db
        .select()
        .from(evidenceLinks)
        .where(eq(evidenceLinks.validationId, id)),
      await db
        .select()
        .from(researchLogEntries)
        .where(eq(researchLogEntries.validationId, id)),
      await db
        .select()
        .from(validationAnswers)
        .where(eq(validationAnswers.validationId, id)),
      await db
        .select()
        .from(economicsInputs)
        .where(eq(economicsInputs.validationId, id)),
    ])
      expect(rows).toEqual([]);
    expect(await history()).toEqual(historyBefore);
    const versions = [
      ...(await db
        .select({ lockVersion: costItems.lockVersion })
        .from(costItems)
        .where(eq(costItems.id, cost?.id ?? ""))),
      ...(await db
        .select({ lockVersion: competitors.lockVersion })
        .from(competitors)
        .where(eq(competitors.id, competitor?.id ?? ""))),
      ...(await db
        .select({ lockVersion: assumptions.lockVersion })
        .from(assumptions)
        .where(eq(assumptions.id, assumption?.id ?? ""))),
    ];
    expect(versions).toEqual(
      [cost, competitor, assumption].map((row) => ({
        lockVersion: row?.lockVersion ?? -1,
      })),
    );
  });
});

describe("V5 DELETE /api/v1/evidence/{evidenceId}", () => {
  /** WHO as a Fact on a research log and a URL. */
  async function factWithTwo() {
    const team = await teamWithIdea();
    await saved(
      await saveAnswer(team, "V.01.WHO", { text: "HR", lockVersion: 0 }),
    );
    const first = evidenceResultSchema.parse(
      await (
        await addEvidence(team, {
          target: answerTarget(team, "V.01.WHO"),
          newResearchLog: { topic: "Calls" },
          setFact: true,
          lockVersion: 1,
        })
      ).json(),
    );
    const second = evidenceResultSchema.parse(
      await (
        await addEvidence(team, {
          target: answerTarget(team, "V.01.WHO"),
          url: "https://example.com",
          lockVersion: 2,
        })
      ).json(),
    );
    return { team, first, second };
  }

  const remove = (
    team: Team,
    evidenceId: string,
    query: string,
    cookie = team.ownerCookie,
  ) =>
    app.handle(
      apiRequest("DELETE", `/api/v1/evidence/${evidenceId}${query}`, {
        cookie,
      }),
    );

  test("removing one of two keeps the Fact; removing the last makes it Unclassified", async () => {
    const { team, first, second } = await factWithTwo();
    const one = evidenceRemovalSchema.parse(
      await (await remove(team, second.evidence.id, "?lockVersion=3")).json(),
    );
    expect(one).toMatchObject({
      lockVersion: 4,
      classification: { fau: "fact", state: "fact" },
    });
    expect(one.classification.evidence.map((e) => e.id)).toEqual([
      first.evidence.id,
    ]);
    const last = evidenceRemovalSchema.parse(
      await (
        await remove(
          team,
          first.evidence.id,
          "?lockVersion=4",
          team.memberCookie,
        )
      ).json(),
    );
    expect(last).toMatchObject({
      lockVersion: 5,
      classification: { fau: null, state: "unclassified", evidence: [] },
    });
    const [link] = await db
      .select()
      .from(evidenceLinks)
      .where(eq(evidenceLinks.id, first.evidence.id));
    expect(link?.deletedAt).not.toBeNull();
    // The owner's answer, evidence and first removal are one row, the answer's
    // addition (ADR-020); the member's removal is a row of its own.
    const rows = await historyOf(team, "V.01.WHO");
    expect(rows.map((row) => [row.action, row.before, row.after])).toEqual([
      [
        "create",
        null,
        {
          text: "HR",
          fau: "fact",
          confidence: null,
          evidenceIds: [first.evidence.id],
        },
      ],
      [
        "update",
        {
          text: "HR",
          fau: "fact",
          confidence: null,
          evidenceIds: [first.evidence.id],
        },
        { text: "HR", fau: null, confidence: null, evidenceIds: [] },
      ],
    ]);
    const again = await remove(team, first.evidence.id, "?lockVersion=5");
    expect(again.status).toBe(404);
  });

  test("evidence citing a deleted log does not count: removing the other makes it Unclassified", async () => {
    const { team, first, second } = await factWithTwo();
    await db
      .update(researchLogEntries)
      .set({ deletedAt: new Date() })
      .where(eq(researchLogEntries.id, first.evidence.researchLog?.id ?? ""));
    const result = evidenceRemovalSchema.parse(
      await (await remove(team, second.evidence.id, "?lockVersion=3")).json(),
    );
    expect(result.classification).toMatchObject({
      fau: null,
      state: "unclassified",
    });
    expect(result.classification.evidence).toMatchObject([
      { id: first.evidence.id, researchLog: { deleted: true } },
    ]);
  });

  test("removing the link to a deleted log from a Fact with no evidence makes it Unclassified", async () => {
    const { team, first, second } = await factWithTwo();
    await remove(team, second.evidence.id, "?lockVersion=3");
    await db
      .update(researchLogEntries)
      .set({ deletedAt: new Date() })
      .where(eq(researchLogEntries.id, first.evidence.researchLog?.id ?? ""));
    const result = evidenceRemovalSchema.parse(
      await (await remove(team, first.evidence.id, "?lockVersion=4")).json(),
    );
    expect(result.classification).toMatchObject({
      fau: null,
      state: "unclassified",
      evidence: [],
    });
  });

  test("removes evidence from an answer whose question the pinned version no longer has", async () => {
    const team = await teamWithIdea();
    await db.insert(validationAnswers).values({
      validationId: team.validationId,
      questionKey: "V.01.RETIRED",
      text: "Kept, hidden",
      lockVersion: 1,
    });
    const [link] = await db
      .insert(evidenceLinks)
      .values({
        workspaceId: team.workspace.id,
        validationId: team.validationId,
        targetType: "validation_answer",
        targetId: team.validationId,
        targetKey: "V.01.RETIRED",
        url: "https://example.com",
        createdById: team.owner.id,
      })
      .returning();
    const response = await remove(team, link?.id ?? "", "?lockVersion=1");
    expect(response.status).toBe(200);
    expect(evidenceRemovalSchema.parse(await response.json()).lockVersion).toBe(
      2,
    );
  });

  test("an archived idea refuses attaching and removing with 409 ARCHIVED", async () => {
    const { team, second } = await factWithTwo();
    await db
      .update(ideas)
      .set({ archivedAt: new Date() })
      .where(eq(ideas.id, team.idea.id));
    const removing = await remove(team, second.evidence.id, "?lockVersion=3");
    expect((await errorOf(removing)).code).toBe("ARCHIVED");
    const attaching = await addEvidence(team, {
      target: answerTarget(team, "V.01.WHO"),
      url: "https://example.com/other",
      lockVersion: 3,
    });
    expect((await errorOf(attaching)).code).toBe("ARCHIVED");
  });

  test("checks the item's version, needs it, and lets a Viewer do nothing", async () => {
    const { team, second } = await factWithTwo();
    const stale = await remove(team, second.evidence.id, "?lockVersion=1");
    expect((await errorOf(stale)).code).toBe("CONFLICT");
    const missing = await remove(team, second.evidence.id, "");
    expect((await errorOf(missing)).details?.[0]?.path).toBe("lockVersion");
    const viewer = await remove(
      team,
      second.evidence.id,
      "?lockVersion=3",
      team.viewerCookie,
    );
    expect(viewer.status).toBe(403);
    const forced = await remove(
      team,
      second.evidence.id,
      "?lockVersion=1&force=true",
    );
    expect(forced.status).toBe(200);
  });
});
