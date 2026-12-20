import { readFile } from "node:fs/promises";
import type {
  ExecutionItem,
  IdeaDetail,
  Me,
  PlanHome,
  ValidationHome,
} from "@moonx/schemas";
import type { Page } from "@playwright/test";
import { SLOWNESS, WEB_ORIGIN } from "./env";
import {
  test as base,
  demo,
  expect,
  expectNoAxeViolations,
  newAccount,
  workspaceOf,
} from "./fixtures";

// 24 Export for AI and 25 Import from AI (design-spec 6.6・6.7): a validation exported and
// completed by one reply an AI wrote from the export alone, against an idea each test
// makes in its worker's personal workspace; a self-analysis's amount; a Viewer kept out.

interface Account {
  email: string;
  password: string;
}

/** One account per worker, as validation.spec.ts has (BCDX's invitations are limited). */
const test = base.extend<object, { account: Account }>({
  account: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the fixtures a fixture needs from this pattern, and this one needs none.
    async ({}, use, workerInfo) => {
      await use(await newAccount(workerInfo.workerIndex, "ai"));
    },
    { scope: "worker" },
  ],
});

const desktop = { viewport: { width: 1440, height: 900 } };
const phone = {
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
};

/**
 * The worker's account signed in, with a new idea "Healthy Food x Space" in its personal
 * workspace: its validation starts empty on BCDX's published version.
 */
async function newIdea(
  page: Page,
  signIn: (email: string, password?: string) => Promise<Me>,
  account: Account,
) {
  const me = await signIn(account.email, account.password);
  const personal = me.memberships.find(({ workspace }) => workspace.isPersonal);
  if (personal === undefined) throw new Error("No personal workspace");
  const created = await page.request.post(
    `/api/v1/workspaces/${personal.workspace.id}/ideas`,
    {
      data: {
        name: "Healthy Food x Space",
        oneLineConcept:
          "Healthy lunch bowls and a co-working space in one shop.",
      },
      headers: { Origin: WEB_ORIGIN },
    },
  );
  expect(created.status(), await created.text()).toBe(201);
  const idea = (await created.json()) as IdeaDetail;
  return { workspace: personal.workspace, idea };
}

/** ③ of 25 written by an AI that read only the export (e2e/replies, FDD 20261216-0404). */
const replyOf = (name: string) =>
  readFile(new URL(`./replies/${name}`, import.meta.url), "utf8");

test.describe("24 and 25 on a desktop", () => {
  test.use(desktop);

  test("13 → 24 → 25: one AI reply to the export completes the validation", async ({
    page,
    signIn,
    account,
  }, testInfo) => {
    // The whole validation in one go: about 90 changes reviewed and applied, and each
    // step checked by axe (whose wait for Apply's announcement alone is up to 10 s).
    test.setTimeout(90_000 * SLOWNESS);
    const { workspace, idea } = await newIdea(page, signIn, account);
    const home = `/w/${workspace.id}/ideas/${idea.id}`;
    await page.goto(home);
    await page.getByRole("button", { name: "AI" }).click();
    await page.getByRole("menuitem", { name: "Export for AI" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Export for AI" }),
    ).toBeVisible();
    await expect(page).toHaveTitle(`Export for AI · ${workspace.name} · moonx`);
    // ① 13's sections, every one ticked.
    const sections = page.getByRole("group", { name: "Sections" });
    await expect(sections.getByRole("checkbox")).toHaveCount(8);
    await expect(
      sections.getByRole("checkbox", { name: "06–08 Unit Economics" }),
    ).toBeChecked();
    await expectNoAxeViolations(page);
    await page.getByRole("button", { name: "Next" }).click();
    // ② the preview: the instructions, the rows and numbers, how to reply.
    const preview = page.getByRole("region", { name: "Preview" });
    await expect(preview).toContainText(
      "moonx-export v2 | kind: validation | scope: all | idea: Healthy Food x Space",
    );
    await expect(preview).toContainText("## The six checks");
    await expect(preview).toContainText("### [CO.INITIAL.PERMITS]");
    await expect(preview).toContainText("### [NU.SELLING_PRICE]");
    await expect(preview).toContainText("### Competitors (CP)");
    await expectNoAxeViolations(page);
    await page.getByRole("button", { name: "Next" }).click();
    // ③ the file the user gives the AI.
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download .md" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(
      /^moonx-export-validation-Healthy Food x Space-\d{4}-\d{2}-\d{2}\.md$/,
    );
    const exported = await readFile(await file.path(), "utf8");
    await testInfo.attach("export.md", {
      body: exported,
      contentType: "text/markdown",
    });
    // The reply cites the template's cost rows and numbers by the IDs this export gives.
    const reply = await replyOf("validation-ai.md");
    for (const id of reply.match(/^## \[(?:CO|NU|V)\.[A-Z0-9_.]+\]/gmu) ?? []) {
      expect(exported).toContain(`#${id}`);
    }

    await page.getByRole("button", { name: "Import from AI" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Import from AI" }),
    ).toBeVisible();
    await page.getByRole("textbox", { name: /Reply from your AI/ }).fill(reply);
    await page.getByRole("button", { name: "Next" }).click();
    // ② every block on its place: none left to choose or discard.
    await expect(page.getByText("[V.01.WHO]").first()).toBeVisible();
    await expect(
      page.getByText(
        /here\. Choose one|Choose a question, or it is discarded|is discarded\.$|is hidden$|Another block is for/u,
      ),
    ).toHaveCount(0);
    await expectNoAxeViolations(page);
    await page.getByRole("button", { name: "Next" }).click();
    // ③ no Fact without evidence, nothing left without F/A/U.
    const apply = page.getByRole("button", { name: /^Apply \d+ changes$/u });
    await expect(apply).toBeEnabled();
    await expect(
      page.getByText(/have no evidence|has no evidence/u),
    ).toHaveCount(0);
    await expectNoAxeViolations(page);
    await apply.click();
    // ④ the result: the six checks Done, nothing that still needs the user.
    await expect(page.getByText(/^\d+ changes applied$/u)).toBeVisible();
    await expect(page.getByText("Still needs you")).toHaveCount(0);
    await expectNoAxeViolations(page);
    await page.getByRole("button", { name: "Back to validation" }).click();
    await expect(page).toHaveURL(home);

    // 13: complete as the FDD's goal reads it.
    const validation = (await (
      await page.request.get(`/api/v1/ideas/${idea.id}/validation`)
    ).json()) as ValidationHome;
    expect(validation.checks.map(({ key, state }) => [key, state])).toEqual([
      ["competitors", "done"],
      ["local_price", "done"],
      ["costs", "done"],
      ["break_even", "done"],
      ["permits", "done"],
      ["demand_signal", "done"],
    ]);
    expect(validation.fau).toMatchObject({
      empty: 0,
      unclassified: 0,
      factNoEvidence: 0,
    });
    const checks = page.getByRole("list", { name: "Checks" });
    await expect(checks.getByRole("listitem")).toHaveCount(6);
    await expect(checks.getByText(/Not started|Partial/u)).toHaveCount(0);
    await expect(
      page.getByRole("region", { name: "Next steps", exact: true }),
    ).not.toContainText(/Classify|Add evidence|Fill/u);
  });

  test("Facts the reply gives no evidence stay Unclassified; numbers changed later tell the answers using them", async ({
    page,
    signIn,
    account,
  }) => {
    test.setTimeout(90_000 * SLOWNESS);
    const { workspace, idea } = await newIdea(page, signIn, account);
    const { validationId } = (await (
      await page.request.get(`/api/v1/ideas/${idea.id}/validation`)
    ).json()) as ValidationHome;
    // The same reply, two of its Facts without their evidence.
    const reply = (await replyOf("validation-ai.md")).replace(
      /(## \[(?:V\.01\.PROOF|V\.02\.MARKET_SIZE)\]\n\*\*F\/A\/U:\*\* Fact\n)\*\*Evidence:\*\*[^\n]*\n/gu,
      "$1",
    );
    const home = `/w/${workspace.id}/ideas/${idea.id}`;
    await page.goto(
      `/w/${workspace.id}/ai/import?target=validation&id=${validationId}`,
    );
    await page.getByRole("textbox", { name: /Reply from your AI/ }).fill(reply);
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: "Next" }).click();
    await expect(
      page.getByText("2 Facts have no evidence. They will stay Unclassified."),
    ).toBeVisible();
    await page.getByRole("button", { name: /^Apply \d+ changes$/u }).click();
    await expect(page.getByText(/^\d+ changes applied$/u)).toBeVisible();
    await expect(page.getByText("Still needs you").first()).toBeVisible();
    await expect(page.getByText("2 Facts without evidence")).toBeVisible();
    let validation = (await (
      await page.request.get(`/api/v1/ideas/${idea.id}/validation`)
    ).json()) as ValidationHome;
    expect(validation.checks.every(({ state }) => state === "done")).toBe(true);
    expect(validation.fau).toMatchObject({
      empty: 0,
      unclassified: 2,
      factNoEvidence: 0,
    });

    // The price changes after the answers that use the break-even were written.
    const economics = (await (
      await page.request.get(`/api/v1/validations/${validationId}/economics`)
    ).json()) as { inputs: { fieldKey: string; lockVersion: number }[] };
    const price = economics.inputs.find(
      ({ fieldKey }) => fieldKey === "selling_price",
    );
    const saved = await page.request.put(
      `/api/v1/validations/${validationId}/economics/selling_price`,
      {
        data: {
          value: 260,
          classification: { fau: "assumption", confidence: "high" },
          lockVersion: price?.lockVersion,
        },
        headers: { Origin: WEB_ORIGIN },
      },
    );
    expect(saved.ok(), await saved.text()).toBe(true);
    await page.goto(home);
    await expect(
      page.getByRole("region", { name: "Next steps", exact: true }),
    ).toContainText(/Review answers after number changes \(\d+\)/u);
    await page.goto(`${home}/questions/02`);
    // The quiet card says so; opened, it offers to mark the answer reviewed.
    const share = page.getByRole("region", { name: "SHARE", exact: true });
    await expect(share).toContainText("Numbers changed after this answer");
    await share.getByRole("button", { name: "SHARE" }).click();
    await share.getByRole("button", { name: "Mark as reviewed" }).click();
    await expect(share).not.toContainText("Numbers changed after this answer");
    validation = (await (
      await page.request.get(`/api/v1/ideas/${idea.id}/validation`)
    ).json()) as ValidationHome;
    // Marking it reviewed changes neither its F/A/U nor the counts.
    expect(validation.fau).toMatchObject({ empty: 0, unclassified: 2 });
  });

  test("20 → 24 → 25: one AI reply to the export completes the plan", async ({
    page,
    signIn,
    account,
  }, testInfo) => {
    // Every item of the plan in one go: about 130 changes reviewed and applied.
    test.setTimeout(90_000 * SLOWNESS);
    const { workspace, idea } = await newIdea(page, signIn, account);
    const decided = await page.request.post(
      `/api/v1/ideas/${idea.id}/decisions`,
      {
        data: {
          value: "proceed",
          reason: "Worth a plan.",
          basedOnDecisionId: null,
        },
        headers: { Origin: WEB_ORIGIN },
      },
    );
    expect(decided.status(), await decided.text()).toBe(201);
    const drafted = await page.request.post(`/api/v1/ideas/${idea.id}/plans`, {
      data: { name: "Plan A" },
      headers: { Origin: WEB_ORIGIN },
    });
    expect(drafted.status(), await drafted.text()).toBe(201);
    const planId = ((await drafted.json()) as PlanHome).id;
    const home = `/w/${workspace.id}/ideas/${idea.id}/plans/${planId}`;
    await page.goto(home);
    await page.getByRole("button", { name: "More for Plan A" }).click();
    await page.getByRole("menuitem", { name: "Export for AI" }).click();
    await page.getByRole("button", { name: "Next" }).click();
    const preview = page.getByRole("region", { name: "Preview" });
    await expect(preview).toContainText("kind: business_plan | scope: all");
    await expect(preview).toContainText(
      "### Execution items (EX): Open question",
    );
    await page.getByRole("button", { name: "Next" }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download .md" }).click();
    const exported = await readFile(await (await download).path(), "utf8");
    await testInfo.attach("export.md", {
      body: exported,
      contentType: "text/markdown",
    });
    // The starting execution rows' IDs come from this plan's rows: the reply names each
    // by its title, as the AI copied the ID from the export's heading of that title.
    const reply = (await replyOf("plan-ai.md")).replace(
      /\[EX\.@([^\]]+)\]/gu,
      (_, title: string) => {
        const heading = exported
          .split("\n")
          .find(
            (line) =>
              line.startsWith("### [EX.") && line.endsWith(`] ${title}`),
          );
        if (heading === undefined)
          throw new Error(`No row ${title} in the export`);
        return heading.slice(4, heading.indexOf("]") + 1);
      },
    );

    await page.getByRole("button", { name: "Import from AI" }).click();
    await page.getByRole("textbox", { name: /Reply from your AI/ }).fill(reply);
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByText("[P.01.2]").first()).toBeVisible();
    await expect(
      page.getByText(
        /here\. Choose one|Choose a question, or it is discarded|is discarded\.$|is hidden$|Another block is for/u,
      ),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Next" }).click();
    const apply = page.getByRole("button", { name: /^Apply \d+ changes$/u });
    await expect(apply).toBeEnabled();
    await expect(page.getByText(/fewer rows than now/u)).toHaveCount(0);
    await expectNoAxeViolations(page);
    await apply.click();
    await expect(page.getByText(/^\d+ changes applied$/u)).toBeVisible();
    await expect(page.getByText("Still needs you")).toHaveCount(0);
    await expectNoAxeViolations(page);
    await page.getByRole("button", { name: "Back to plan" }).click();
    await expect(page).toHaveURL(home);

    // 20: every item of both parts complete; every starting row with its content and date.
    const plan = (await (
      await page.request.get(`/api/v1/plans/${planId}`)
    ).json()) as PlanHome;
    for (const part of plan.parts) {
      expect(
        part.items
          .filter(({ filled, total }) => filled < total)
          .map(
            ({ itemNo, title, filled, total }) =>
              `${itemNo} ${title} ${filled}/${total}`,
          ),
      ).toEqual([]);
      expect(part.completeItems).toBe(part.totalItems);
    }
    const { items } = (await (
      await page.request.get(`/api/v1/plans/${planId}/execution-items`)
    ).json()) as { items: ExecutionItem[] };
    const unfilled = items.filter((item) => {
      switch (item.type) {
        case "milestone":
          return !item.goal || !item.exitCondition || item.dueDate === null;
        case "launch":
          return (
            !item.actions || !item.completionCriteria || item.dueDate === null
          );
        case "kpi":
          return !item.kpiTarget || !item.kpiReviewFrequency;
        default:
          return false;
      }
    });
    expect(unfilled.map(({ title }) => title)).toEqual([]);
    expect(new Set(items.map(({ type }) => type))).toEqual(
      new Set(["milestone", "launch", "kpi", "open_question", "next_action"]),
    );
  });

  test("a Viewer has no AI ▼ and cannot open 24 or 25", async ({
    page,
    signIn,
  }) => {
    const me = await signIn(demo.viewer);
    const bcdx = workspaceOf(me, "BCDX");
    const listed = await page.request.get(
      `/api/v1/workspaces/${bcdx.id}/ideas?decision=all`,
    );
    const { items } = (await listed.json()) as {
      items: { id: string; name: string }[];
    };
    const idea = items.find(({ name }) => name === "Piaya Gift Box Delivery");
    if (idea === undefined) throw new Error("No Piaya Gift Box Delivery");
    await page.goto(`/w/${bcdx.id}/ideas/${idea.id}`);
    await expect(
      page.getByRole("heading", { level: 1, name: "Piaya Gift Box Delivery" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "AI" })).toHaveCount(0);
    const home = (await (
      await page.request.get(`/api/v1/ideas/${idea.id}/validation`)
    ).json()) as ValidationHome;
    for (const screen of ["export?source", "import?target"]) {
      await page.goto(
        `/w/${bcdx.id}/ai/${screen}=validation&id=${home.validationId}`,
      );
      await expect(
        page.getByRole("heading", { name: "You don't have access to this" }),
      ).toBeVisible();
    }
  });
});

test.describe("25 on a phone", () => {
  test.use(phone);

  test("a self-analysis's amount and reason imported; ③'s buttons fixed at the bottom", async ({
    page,
    signIn,
    account,
  }) => {
    const me = await signIn(account.email, account.password);
    const personal = me.memberships.find(
      ({ workspace }) => workspace.isPersonal,
    );
    if (personal === undefined) throw new Error("No personal workspace");
    // S1 GET makes the self-analysis (SDD 5.10: X2 is 404 before it).
    const analysis = await page.request.get("/api/v1/me/self-analysis");
    expect(analysis.ok(), await analysis.text()).toBe(true);
    await page.goto(
      `/w/${personal.workspace.id}/ai/import?target=self_analysis`,
    );
    await expect(
      page.getByText("Self analysis", { exact: true }),
    ).toBeVisible();
    // A reason long enough that ③ is taller than the screen.
    const reason = Array.from(
      { length: 30 },
      (_, line) => `Rent and food, line ${line + 1}.`,
    ).join("\n");
    await page
      .getByRole("textbox", { name: /Reply from your AI/ })
      .fill(
        `## [SA.INCOME.1]\n### Amount\n₱30,000\n\n### Why this amount?\n${reason}`,
      );
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByText("[SA.INCOME.1] Q15")).toBeVisible();
    await page.getByRole("button", { name: "Next" }).click();
    await expect(
      page.getByRole("textbox", { name: "Amount", exact: true }),
    ).toHaveValue("30,000");
    await expect(page.getByText("Unclassified")).toHaveCount(0);
    const apply = page.getByRole("button", { name: "Apply 1 change" });
    await expect(apply).toBeInViewport();
    await expect(page.getByRole("button", { name: "Cancel" })).toBeInViewport();
    // Fixed: where it was as the page scrolls under it (4.1 G).
    const top = await apply.boundingBox();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeGreaterThan(0);
    expect((await apply.boundingBox())?.y).toBe(top?.y);
    await expect(apply).toBeInViewport();
    await expectNoAxeViolations(page);
    await apply.click();
    await expect(page.getByText("1 answer updated")).toBeVisible();
    const income = await page.request.get(
      "/api/v1/me/self-analysis/sections/INCOME",
    );
    const { answers } = (await income.json()) as {
      answers: {
        questionKey: string;
        amount: number | null;
        text: string | null;
      }[];
    };
    expect(
      answers.find(({ questionKey }) => questionKey === "SA.INCOME.1"),
    ).toMatchObject({
      amount: 30000,
      text: reason,
    });
  });
});
