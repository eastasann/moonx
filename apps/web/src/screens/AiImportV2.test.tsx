import { numberShortId, rowShortIds } from "@moonx/domain";
import type {
  ImportApplyResult,
  ImportApplyV2,
  ImportContext,
} from "@moonx/schemas";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  contextQuestion,
  current,
  planContext,
  validationContext,
} from "../test/ai";
import {
  ana,
  apiError,
  type Call,
  cleanupThenRestoreFocus,
  renderApp,
  stubApi,
  toastAfter,
} from "../test/api";
import { workspaceId } from "../test/ideas";
import {
  assumption,
  costItem,
  economicsInputs,
  home,
  prices,
  survey,
  validationId,
} from "../test/validation";

// 25 for a validation or plan (design-spec 6.7 v2, s25-review.html, s25-result.html):
// a reply with rows, numbers and evidence read, reviewed by section and applied, then
// the result.

afterEach(() => {
  cleanupThenRestoreFocus();
  vi.unstubAllGlobals();
});

const RENT = "11112222-0000-4000-8000-000000000004";
const applyPath = "/api/v1/ai/import/apply";

/** X2 of `home`'s validation with two research logs, the rent row and the price. */
function richContext(): ImportContext {
  const base = validationContext();
  const logs = rowShortIds("research_log_entry", [survey, prices]);
  const rent = costItem(RENT, "monthly_fixed", "Rent", {
    templateKey: "monthly.rent",
  });
  return {
    ...base,
    rows: {
      researchLog: [survey, prices].map((log) => ({
        ...log,
        shortId: logs.get(log.id) as string,
      })),
      competitors: [],
      assumptions: [],
      risks: [],
      costItems: [{ ...rent, shortId: "CO.MONTHLY.RENT" }],
      executionItems: [],
    },
    numbers: economicsInputs().map((input) => ({
      ...input,
      shortId: numberShortId(input.fieldKey),
    })),
  };
}

const applied = (body: ImportApplyV2): ImportApplyResult => ({
  applied: body.answers.length + body.rows.length + body.numbers.length,
  added: body.rows.filter((row) => row.newRef !== undefined).length,
  needsClassification: 0,
  batchId: "4f3e2d1c-0000-4000-8000-000000000001",
  sections: [{ key: "01", updated: 1, added: 0 }],
});

/**
 * The API of 25: X2 answers `context()`, and `after()` once X3 has applied, as the
 * changes are then saved.
 */
function importApi(
  context: () => ImportContext = richContext,
  after: () => ImportContext = context,
) {
  let isApplied = false;
  return stubApi((call: Call) => {
    const { method, path } = call;
    if (method === "GET" && path === "/api/v1/me") return Response.json(ana);
    if (method === "PATCH" && path === "/api/v1/me") return Response.json(ana);
    if (method === "GET" && path.startsWith("/api/v1/ai/import/context?")) {
      return Response.json(isApplied ? after() : context());
    }
    if (
      method === "GET" &&
      path === `/api/v1/ideas/${home.idea.id}/validation`
    ) {
      return Response.json(home);
    }
    if (method === "POST" && path === applyPath) {
      isApplied = true;
      return Response.json(applied(call.body as ImportApplyV2));
    }
    return undefined;
  });
}

const importPath = (search = `target=validation&id=${validationId}`) =>
  `/w/${workspaceId}/ai/import?${search}`;

const paste = async (
  user: ReturnType<typeof userEvent.setup>,
  text: string,
) => {
  const field = await screen.findByRole("textbox", {
    name: /Reply from your AI/,
  });
  fireEvent.change(field, { target: { value: text } });
  await user.click(screen.getByRole("button", { name: "Next" }));
};

const reply = [
  "## [V.01.WHO]",
  "**F/A/U:** Fact",
  "**Evidence:** RL.NEW_1",
  "",
  "Office workers aged 25–45 near Lacson St.",
  "",
  "## [RL.NEW_1]",
  "**Date:** 2026-12-15",
  "**Topic:** Census of the working population",
  "**Source Type:** Public Data",
  "**Supports check:** Demand or problem signal",
  "",
  "## [CO.MONTHLY.RENT]",
  "**Amount:** 24000",
  "**F/A/U:** Assumption (Medium)",
  "",
  "## [NU.SELLING_PRICE]",
  "**Value:** 280",
  "**F/A/U:** Fact",
].join("\n");

describe("25 v2 (design-spec 6.7)", () => {
  test("① → ② → ③ by section → ④: rows by UUID, new ones by NEW, and the result", async () => {
    const user = userEvent.setup();
    // Read again after the import, X2 holds what was applied: ④ still tells what it left.
    const calls = importApi(richContext, () => {
      const context = richContext();
      return {
        ...context,
        questions: context.questions.map((question) =>
          question.questionKey === "V.01.WHO"
            ? {
                ...question,
                current: current({
                  text: "Office workers aged 25–45 near Lacson St.",
                  lockVersion: 4,
                }),
              }
            : question,
        ),
        numbers: (context.numbers ?? []).map((number) =>
          number.fieldKey === "selling_price"
            ? { ...number, value: 280, lockVersion: 1 }
            : number,
        ),
      };
    });
    renderApp(importPath());
    await paste(user, reply);
    // ② each block on its place.
    expect(await screen.findAllByText("Matched")).toHaveLength(4);
    await user.click(screen.getByRole("button", { name: "Next" }));

    // ③ the lead and the groups that need the user open.
    expect(
      await screen.findByRole("button", { name: "Apply 4 changes" }),
    ).toBeTruthy();
    expect(
      screen.getByText("1 Fact has no evidence. It will stay Unclassified."),
    ).toBeTruthy();
    const costs = screen.getByRole("region", { name: "05 Costs" });
    expect(within(costs).getByText("1 row")).toBeTruthy();
    const economics = screen.getByRole("region", { name: /06–08/ });
    // The price is a Fact with no evidence: open, with why.
    expect(within(economics).getByText("Fact without evidence")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Apply 4 changes" }));
    await waitFor(() =>
      expect(
        calls.some(
          ({ method, path }) => method === "POST" && path === applyPath,
        ),
      ).toBe(true),
    );
    const sent = calls.find(({ path }) => path === applyPath)
      ?.body as ImportApplyV2;
    expect(sent.version).toBe(2);
    expect(sent.rows.map((row) => [row.kind, row.id ?? row.newRef])).toEqual([
      ["research_log_entry", "NEW_1"],
      ["cost_item", RENT],
    ]);
    expect(sent.answers[0]).toMatchObject({
      questionKey: "V.01.WHO",
      classification: { fau: "fact", confidence: null },
      evidence: [{ newResearchLog: "NEW_1" }],
    });
    // A Fact without evidence goes without it: X3 leaves it Unclassified.
    expect(sent.numbers).toEqual([
      { field: "selling_price", value: 280, baseLockVersion: 0 },
    ]);

    // ④ the result, and the way back.
    expect(await screen.findByText("4 changes applied")).toBeTruthy();
    expect(screen.getByText("Checks")).toBeTruthy();
    expect(
      screen
        .getByRole("list", { name: "Steps" })
        .querySelector("[aria-current='step']")?.textContent,
    ).toBe("Applied");
    // What it left, as ③ held it, after X2 is read again with the changes saved.
    await waitFor(() =>
      expect(
        calls.filter(({ path }) =>
          path.startsWith("/api/v1/ai/import/context?"),
        ).length,
      ).toBeGreaterThan(1),
    );
    const fact = screen.getByRole("link", { name: /1 Fact without evidence/ });
    expect(fact.textContent).toContain("06–08 · Price. Left Unclassified.");
    expect(fact.getAttribute("href")).toBe(
      `/w/${workspaceId}/ideas/${home.idea.id}/economics?field=selling_price`,
    );
    // By section, each with where it opens.
    expect(
      screen
        .getByRole("link", { name: /01 Customer & Problem/ })
        .getAttribute("href"),
    ).toBe(`/w/${workspaceId}/ideas/${home.idea.id}/questions/01`);
    expect(
      screen.getByRole("button", { name: "Back to validation" }),
    ).toBeTruthy();
  });

  test("③ unchecking a new research log takes it off what cites it, which goes Unclassified", async () => {
    const user = userEvent.setup();
    importApi();
    renderApp(importPath());
    await paste(user, reply);
    await user.click(await screen.findByRole("button", { name: "Next" }));
    const log = await screen.findByRole("region", { name: "03 Research Log" });
    if (log.querySelector("[aria-expanded='false']") !== null) {
      await user.click(
        within(log).getByRole("button", { name: /03 Research Log/ }),
      );
    }
    await user.click(
      within(log).getByRole("checkbox", {
        name: /Apply 03 · Census of the working population/,
      }),
    );
    expect(
      await screen.findByText(
        "2 Facts have no evidence. They will stay Unclassified.",
      ),
    ).toBeTruthy();
    expect(
      within(log).getByText(
        "Unchecked. 1 item used it as evidence and will lose it: 01 · WHO goes back to Unclassified.",
      ),
    ).toBeTruthy();
  });

  test("③ a new row: every field in the input its kind takes; an updated one: what changes", async () => {
    const user = userEvent.setup();
    const PAY = "7a7b7c7d-0000-4000-8000-000000000001";
    importApi(() => {
      const context = richContext();
      return {
        ...context,
        rows: context.rows && {
          ...context.rows,
          assumptions: [
            {
              ...assumption(PAY, "Workers pay ₱250", { confidence: "low" }),
              shortId: "AS.7A7B7C7D",
            },
          ],
        },
      };
    });
    renderApp(importPath());
    await paste(
      user,
      [
        "## [RL.NEW_1]",
        "**Topic:** Lunch prices near Lacson Street",
        "**Source Type:** Price Check",
        "**Supports check:** Local price",
        "**Date:** 2026-12-15",
        "## [AS.7A7B7C7D]",
        "**Confidence:** Medium",
      ].join("\n"),
    );
    await user.click(await screen.findByRole("button", { name: "Next" }));
    const log = await screen.findByRole("region", { name: "03 Research Log" });
    if (log.querySelector("[aria-expanded='false']") !== null) {
      await user.click(
        within(log).getByRole("button", { name: /03 Research Log/ }),
      );
    }
    // The title's field first, then the rest, those the reply left out too.
    expect(
      within(log).getByRole("textbox", {
        name: "Topic · Lunch prices near Lacson Street",
      }),
    ).toBeTruthy();
    expect(
      within(log).getByRole("button", {
        name: /Source Type · Lunch prices near Lacson Street/,
      }).textContent,
    ).toContain("Price Check");
    expect(
      within(log)
        .getByRole("row", { name: "Local price" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(
      within(log).getByRole("textbox", {
        name: "Observation · Lunch prices near Lacson Street",
      }).tagName,
    ).toBe("TEXTAREA");
    // The updated assumption shows its confidence only, after what it is now.
    const risks = screen.getByRole("region", { name: /09 Assumptions/ });
    if (risks.querySelector("[aria-expanded='false']") !== null) {
      await user.click(
        within(risks).getByRole("button", { name: /09 Assumptions/ }),
      );
    }
    expect(within(risks).getByText("Updated")).toBeTruthy();
    expect(within(risks).getByText("Workers pay ₱250")).toBeTruthy();
    expect(within(risks).queryByRole("textbox")).toBeNull();
    const confidence = within(risks).getByRole("button", {
      name: /Confidence · Workers pay ₱250/,
    });
    expect(confidence.textContent).toContain("Medium");
    // What it holds now, struck through before the arrow.
    expect(
      within(risks).getByText("Low", { selector: "[class*='struck']" }),
    ).toBeTruthy();
  });

  test("③ Fact on an answer with a value and no evidence opens M2", async () => {
    const user = userEvent.setup();
    importApi(() => {
      const context = richContext();
      return {
        ...context,
        questions: context.questions.map((question) =>
          question.questionKey === "V.01.PROBLEM"
            ? {
                ...question,
                current: current({ text: "Lunch takes long.", lockVersion: 1 }),
              }
            : question,
        ),
      };
    });
    renderApp(importPath());
    await paste(
      user,
      "## [V.01.PROBLEM]\n**F/A/U:** Assumption (Low)\n\nLunch takes too long.",
    );
    await user.click(await screen.findByRole("button", { name: "Next" }));
    const group = await screen.findByRole("region", { name: /01 Customer/ });
    if (group.querySelector("[aria-expanded='false']") !== null) {
      await user.click(
        within(group).getByRole("button", { name: /01 Customer/ }),
      );
    }
    await user.click(within(group).getByRole("radio", { name: "Fact" }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });

  test("③ a plan's table: rows that stay as text, changed ones marked, new ones at the end", async () => {
    const user = userEvent.setup();
    const plan = planContext();
    importApi(() => ({
      ...plan,
      questions: [
        ...plan.questions,
        contextQuestion("P.11.1", "Founders", "Founders", {
          sectionKey: "11",
          answerType: "table",
          hasFau: false,
          options: {
            kind: "table",
            columns: [
              { key: "name", label: "Name", type: "text" },
              { key: "role", label: "Role", type: "text" },
            ],
          },
          current: {
            ...current({ lockVersion: 1 }),
            classification: null,
            rows: [
              { name: "Ana", role: "Owner" },
              { name: "Ben", role: "Cook" },
            ],
          },
        }),
      ],
    }));
    renderApp(importPath(`target=business_plan&id=${plan.target.id}`));
    await paste(
      user,
      "## [P.11.1]\n| Role |\n|---|\n| Owner |\n| Head cook |\n| Server |",
    );
    await user.click(await screen.findByRole("button", { name: "Next" }));
    // Nothing in it needs the user: 11 opens when pressed.
    await user.click(
      await screen.findByRole("button", { name: /^11 Founders/ }),
    );
    const founders = await screen.findByRole("table", {
      name: /11 · Founders/,
    });
    const card = founders.closest("article") as HTMLElement;
    expect(within(card).getByText("11 · P.11.1")).toBeTruthy();
    expect(within(card).getByText("1 updated · 1 new row")).toBeTruthy();
    const rows = within(founders).getAllByRole("row").slice(1);
    // Ana's row stays as it is; Ben's changes; the third is new, its name for later.
    expect(within(rows[0] as HTMLElement).queryByRole("textbox")).toBeNull();
    expect(within(rows[0] as HTMLElement).getByText("Owner")).toBeTruthy();
    expect(
      (
        within(rows[1] as HTMLElement).getByRole(
          "textbox",
        ) as HTMLTextAreaElement
      ).value,
    ).toBe("Head cook");
    expect(
      within(rows[2] as HTMLElement).getByText(
        "You add the name after applying",
      ),
    ).toBeTruthy();
    expect(
      within(card).getByText(
        "Names stay with you: your AI saw them as Founder 1, Founder 2.",
      ),
    ).toBeTruthy();
  });

  test("③ a plan's table with fewer rows than now is left out, with why", async () => {
    const user = userEvent.setup();
    const plan = planContext();
    const context: ImportContext = {
      ...plan,
      sections: [...plan.sections],
      questions: [
        ...plan.questions,
        contextQuestion("P.11.1", "Founder roles", "Who does what?", {
          sectionKey: "11",
          answerType: "table",
          hasFau: false,
          options: {
            kind: "table",
            columns: [
              { key: "name", label: "Name", type: "text" },
              { key: "role", label: "Role", type: "text" },
            ],
          },
          current: {
            ...current({ lockVersion: 1 }),
            classification: null,
            rows: [
              { name: "Ana", role: "Owner" },
              { name: "Ben", role: "Cook" },
            ],
          },
        }),
      ],
    };
    importApi(() => context);
    renderApp(importPath(`target=business_plan&id=${plan.target.id}`));
    await paste(
      user,
      "## [P.11.1]\n| Name | Role |\n|---|---|\n| Founder 1 | Lead |",
    );
    await user.click(await screen.findByRole("button", { name: "Next" }));
    expect(
      await screen.findByText(
        "This table has fewer rows than now (1 of 2). Rows can't be removed by import.",
      ),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Apply 0 changes" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });
});

/**
 * The API of 25 for the failures: X2 answers `context()` (read each time), X3
 * `applyCall`, or success when it answers nothing.
 */
function failingApi({
  context = () => validationContext(),
  applyCall,
}: {
  context?: () => ImportContext;
  applyCall?: (call: Call) => Response | Promise<Response> | undefined;
} = {}) {
  return stubApi((call: Call) => {
    const { method, path } = call;
    if (method === "GET" && path === "/api/v1/me") return Response.json(ana);
    if (method === "PATCH" && path === "/api/v1/me") return Response.json(ana);
    if (method === "GET" && path.startsWith("/api/v1/ai/import/context?")) {
      return Response.json(context());
    }
    if (
      method === "GET" &&
      path === `/api/v1/ideas/${home.idea.id}/validation`
    ) {
      return Response.json(home);
    }
    if (method === "POST" && path === applyPath) {
      return (
        applyCall?.(call) ?? Response.json(applied(call.body as ImportApplyV2))
      );
    }
    return undefined;
  });
}

const applyCalls = (calls: Call[]) =>
  calls.filter(({ method, path }) => method === "POST" && path === applyPath);

const questionsHref = `/w/${workspaceId}/ideas/${home.idea.id}/questions/01`;

/** ③'s answer to 01 · WHO, its group opened first when it is closed. */
async function whoField() {
  const group = await screen.findByRole("region", {
    name: "01 Customer & Problem",
  });
  if (group.querySelector("[aria-expanded='false']") !== null) {
    fireEvent.click(
      within(group).getByRole("button", { name: /01 Customer & Problem/ }),
    );
  }
  return (await within(group).findByRole("textbox", {
    name: "Imported answer to 01 · WHO",
  })) as HTMLTextAreaElement;
}

describe("25 v2 when it does not go through (design-spec 6.7「状態」, 6.0.6)", () => {
  test("② unknown, hidden and duplicate blocks; Use this one and Discard", async () => {
    const user = userEvent.setup();
    failingApi();
    renderApp(importPath());
    await paste(
      user,
      [
        "## [V.01.WHO]",
        "First",
        "## [V.01.WHO]",
        "Second",
        "## [V.99.NOPE]",
        "Elsewhere",
        "## [V.02.RED_1]",
        "Hidden",
      ].join("\n"),
    );
    expect(
      await screen.findByText(
        "No question V.99.NOPE here. Choose one, or it is discarded.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("This question is hidden")).toBeTruthy();
    expect(
      screen.getAllByText("Another block is for this question too. Keep one."),
    ).toHaveLength(2);
    expect(
      screen.getByText("Keep one block for each question to go on."),
    ).toBeTruthy();
    const next = screen.getByRole("button", { name: "Next" });
    expect(next.hasAttribute("disabled")).toBe(true);
    await user.click(
      screen.getAllByRole("button", { name: "Use this one" })[1] as HTMLElement,
    );
    expect(screen.getByText("Discarded")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use this one" })).toBeNull();
    expect(next.hasAttribute("disabled")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.queryByText("Discarded")).toBeNull();
    expect(next.hasAttribute("disabled")).toBe(true);
  });

  test("an edited answer and an unchecked one: only what is checked is applied, as edited", async () => {
    const user = userEvent.setup();
    const calls = failingApi();
    renderApp(importPath());
    await paste(
      user,
      "## [V.01.WHO]\nBPO staff.\n## [V.01.PROBLEM]\nLunch takes too long.",
    );
    await user.click(await screen.findByRole("button", { name: "Next" }));
    const field = await whoField();
    await user.clear(field);
    await user.type(field, "BPO staff in Bacolod.");
    await user.click(
      screen.getByRole("checkbox", { name: "Apply 01 · PROBLEM" }),
    );
    await user.click(screen.getByRole("button", { name: "Apply 1 change" }));
    await waitFor(() => expect(applyCalls(calls)).toHaveLength(1));
    const sent = applyCalls(calls)[0]?.body as ImportApplyV2;
    expect(sent.answers).toEqual([
      expect.objectContaining({
        questionKey: "V.01.WHO",
        text: "BPO staff in Bacolod.",
      }),
    ]);
  });

  test("someone changed an answer meanwhile: the notice, Updated by …, the edits kept; applied again at the latest version", async () => {
    const user = userEvent.setup();
    let later = false;
    const calls = failingApi({
      context: () => {
        const context = validationContext();
        if (!later) return context;
        return {
          ...context,
          questions: context.questions.map((question) =>
            question.questionKey === "V.01.WHO"
              ? {
                  ...question,
                  current: {
                    ...question.current,
                    text: "Bank staff.",
                    lockVersion: 4,
                    updatedAt: new Date().toISOString(),
                  },
                }
              : question,
          ),
        };
      },
      applyCall: (call) => {
        const [answer] = (call.body as ImportApplyV2).answers;
        if (answer?.baseLockVersion !== 3) return undefined;
        later = true;
        return apiError(409, "CONFLICT_MULTI", { conflicts: [] });
      },
    });
    renderApp(importPath());
    await paste(user, "## [V.01.WHO]\nBPO staff.");
    await user.click(await screen.findByRole("button", { name: "Next" }));
    const field = await whoField();
    await user.type(field, " Mostly.");
    await user.click(screen.getByRole("button", { name: "Apply 1 change" }));
    expect(
      await screen.findByText("Some answers changed while you were reviewing"),
    ).toBeTruthy();
    // Not a failure to retry: the latest is shown to decide on.
    expect(screen.queryByText("Couldn't apply")).toBeNull();
    expect(await screen.findByText(/Updated by Kenji Mori/)).toBeTruthy();
    expect((await whoField()).value).toBe("BPO staff. Mostly.");
    await user.click(screen.getByRole("button", { name: "Apply 1 change" }));
    await waitFor(() => expect(applyCalls(calls)).toHaveLength(2));
    const again = applyCalls(calls)[1]?.body as ImportApplyV2;
    expect(again.answers[0]).toMatchObject({
      baseLockVersion: 4,
      text: "BPO staff. Mostly.",
    });
  });

  test("a failed apply keeps what was edited and offers Retry, which sends it again", async () => {
    const user = userEvent.setup();
    let failing = true;
    const calls = failingApi({
      applyCall: () => (failing ? apiError(500, "INTERNAL") : undefined),
    });
    renderApp(importPath());
    await paste(user, "## [V.01.WHO]\nBPO staff.");
    await user.click(await screen.findByRole("button", { name: "Next" }));
    const field = await whoField();
    await user.clear(field);
    await user.type(field, "BPO staff in Bacolod.");
    await user.click(screen.getByRole("button", { name: "Apply 1 change" }));
    expect(await screen.findByText("Couldn't apply")).toBeTruthy();
    expect(screen.getByText("Ref: 8f14e45f")).toBeTruthy();
    expect((await whoField()).value).toBe("BPO staff in Bacolod.");
    failing = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(applyCalls(calls)).toHaveLength(2));
    expect(applyCalls(calls)[1]?.body).toEqual(applyCalls(calls)[0]?.body);
    expect(await screen.findByText("1 change applied")).toBeTruthy();
  });

  test("an apply over the rate limit: Couldn't apply with the wait; Retry waits for the connection", async () => {
    const user = userEvent.setup();
    let limited = true;
    const calls = failingApi({
      applyCall: () =>
        limited
          ? apiError(429, "RATE_LIMITED", { retryAfterSeconds: 60 })
          : undefined,
    });
    renderApp(importPath());
    await paste(user, "## [V.01.WHO]\nBPO staff.");
    await user.click(await screen.findByRole("button", { name: "Next" }));
    await user.click(
      await screen.findByRole("button", { name: "Apply 1 change" }),
    );
    expect(await screen.findByText("Couldn't apply")).toBeTruthy();
    expect(
      screen.getByText("Too many attempts. Try again in 1 minute."),
    ).toBeTruthy();
    expect(screen.queryByText(/^Ref:/)).toBeNull();
    const retry = screen.getByRole("button", { name: "Retry" });
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      act(() => {
        window.dispatchEvent(new Event("offline"));
      });
      await waitFor(() => expect(retry.hasAttribute("disabled")).toBe(true));
    } finally {
      online.mockRestore();
    }
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(retry.hasAttribute("disabled")).toBe(false));
    limited = false;
    await user.click(retry);
    await waitFor(() => expect(applyCalls(calls)).toHaveLength(2));
    expect(applyCalls(calls)[1]?.body).toEqual(applyCalls(calls)[0]?.body);
  });

  test("offline on ③: Apply cannot be pressed, and the imported text is read only", async () => {
    const user = userEvent.setup();
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    try {
      const calls = failingApi();
      renderApp(importPath());
      await paste(user, "## [V.01.WHO]\nBPO staff.");
      await user.click(await screen.findByRole("button", { name: "Next" }));
      const apply = await screen.findByRole("button", {
        name: "Apply 1 change",
      });
      expect(apply.hasAttribute("disabled")).toBe(false);
      online.mockReturnValue(false);
      act(() => {
        window.dispatchEvent(new Event("offline"));
      });
      await waitFor(() => expect(apply.hasAttribute("disabled")).toBe(true));
      await user.click(apply);
      expect(applyCalls(calls)).toHaveLength(0);
      expect((await whoField()).hasAttribute("readonly")).toBe(true);
    } finally {
      online.mockRestore();
    }
  });

  test("nothing different from what is saved: No changes found, and Close goes back", async () => {
    const user = userEvent.setup();
    failingApi();
    const router = renderApp(
      importPath(
        `target=validation&id=${validationId}&returnTo=${encodeURIComponent(questionsHref)}`,
      ),
    );
    await paste(user, "## [V.01.FREQUENCY]\nEvery working day.");
    await user.click(await screen.findByRole("button", { name: "Next" }));
    expect(await screen.findByText("No changes found")).toBeTruthy();
    await user.click(
      within(screen.getByRole("main")).getByRole("button", { name: "Close" }),
    );
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(questionsHref),
    );
  });
});

describe("25 v2: Cancel while Apply is on its way (design-spec 6.0.6「送っている間に閉じた送信の失敗」)", () => {
  /** ③ with one change, Apply pressed and held, then Cancel back to 11. */
  async function cancelWhileApplying(first: Response) {
    const user = userEvent.setup();
    let release = () => {};
    let tries = 0;
    const calls = failingApi({
      applyCall: () => {
        tries += 1;
        if (tries > 1) return undefined;
        return new Promise<Response>((resolve) => {
          release = () => resolve(first);
        });
      },
    });
    const router = renderApp(
      importPath(
        `target=validation&id=${validationId}&returnTo=${encodeURIComponent(questionsHref)}`,
      ),
    );
    await paste(user, "## [V.01.WHO]\nBPO staff.");
    await user.click(await screen.findByRole("button", { name: "Next" }));
    await user.click(
      await screen.findByRole("button", { name: "Apply 1 change" }),
    );
    await waitFor(() => expect(applyCalls(calls)).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(questionsHref),
    );
    return { user, calls, router, release: () => act(async () => release()) };
  }

  test("failed for now: Couldn't apply and Retry, which applies the same again and says so", async () => {
    const { user, calls, router, release } = await cancelWhileApplying(
      new Response(null, { status: 503 }),
    );
    const toast = await toastAfter("Couldn't apply", release);
    await toastAfter("1 change applied", () =>
      user.click(within(toast).getByRole("button", { name: "Retry" })),
    );
    expect(applyCalls(calls)).toHaveLength(2);
    expect(applyCalls(calls)[1]?.body).toEqual(applyCalls(calls)[0]?.body);
    expect(router.state.location.pathname).toBe(questionsHref);
  });

  test("refused as the idea is archived: the reason without Retry", async () => {
    const { release } = await cancelWhileApplying(apiError(409, "ARCHIVED"));
    const toast = await toastAfter("Couldn't apply. It's archived.", release);
    expect(within(toast).queryByRole("button", { name: "Retry" })).toBeNull();
  });

  test("an unexpected failure: Something went wrong with its Ref, and Retry", async () => {
    const { release } = await cancelWhileApplying(apiError(500, "INTERNAL"));
    const toast = await toastAfter(
      "Something went wrong. Ref: 8f14e45f",
      release,
    );
    expect(within(toast).getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  test("answers changed meanwhile, or a question gone: 25's words for it, without Retry", async () => {
    const changed = await cancelWhileApplying(apiError(409, "CONFLICT_MULTI"));
    const conflict = await toastAfter(
      "Some answers changed while you were reviewing",
      changed.release,
    );
    expect(
      within(conflict).queryByRole("button", { name: "Retry" }),
    ).toBeNull();
    cleanup();
    vi.unstubAllGlobals();

    const gone = await cancelWhileApplying(apiError(422, "NOT_IMPORTABLE"));
    const hidden = await toastAfter(
      "Couldn't apply. Some questions can no longer be imported.",
      gone.release,
    );
    expect(within(hidden).queryByRole("button", { name: "Retry" })).toBeNull();
  });

  test("applied after Cancel: says so, without taking the user back", async () => {
    const { router, release } = await cancelWhileApplying(
      Response.json({
        applied: 1,
        added: 0,
        needsClassification: 0,
        batchId: "4f3e2d1c-0000-4000-8000-000000000001",
        sections: [{ key: "01", updated: 1, added: 0 }],
      }),
    );
    await toastAfter("1 change applied", release);
    expect(router.state.location.pathname).toBe(questionsHref);
  });
});
