import type { ImportContext, Me, Role } from "@moonx/schemas";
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
  planContext,
  prices,
  selfAnalysisContext,
  survey,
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
import { home, validationId } from "../test/validation";

// 25 Import from AI (design-spec 6.7, s25-import.html).

afterEach(() => {
  cleanupThenRestoreFocus();
  vi.unstubAllGlobals();
});

const ideaHref = `/w/${workspaceId}/ideas/${home.idea.id}`;
const importPath = (search = `target=validation&id=${validationId}`) =>
  `/w/${workspaceId}/ai/import?${search}`;
const applyPath = "/api/v1/ai/import/apply";

const as = (role: Role): Me => ({
  ...ana,
  memberships: ana.memberships.map((membership) => ({ ...membership, role })),
});

/** The API of 25: X2 answers `context()` (read each time), X3 `applyCall` or success. */
function importApi({
  me = ana,
  context = () => validationContext(),
  beforeContext,
  applyCall,
  evidence,
}: {
  me?: Me;
  context?: () => ImportContext;
  /** Holds X2's answer back, as a slow read would. */
  beforeContext?: () => Promise<void>;
  applyCall?: (call: Call) => Response | Promise<Response> | undefined;
  /** M2's sends (V4 POST, V5 DELETE). */
  evidence?: (call: Call) => Response | undefined;
} = {}) {
  return stubApi((call) => {
    const { method, path } = call;
    if (method === "GET" && path === "/api/v1/me") return Response.json(me);
    if (method === "PATCH" && path === "/api/v1/me") return Response.json(me);
    if (method === "GET" && path.startsWith("/api/v1/ai/import/context?")) {
      return beforeContext === undefined
        ? Response.json(context())
        : beforeContext().then(() => Response.json(context()));
    }
    if (
      method === "GET" &&
      path === `/api/v1/ideas/${home.idea.id}/validation`
    ) {
      return Response.json(home);
    }
    if (
      method === "GET" &&
      path.startsWith(`/api/v1/validations/${validationId}/research-log`)
    ) {
      return Response.json({ items: [survey, prices], nextCursor: null });
    }
    if (
      (method === "POST" &&
        path === `/api/v1/validations/${validationId}/evidence`) ||
      (method === "DELETE" && path.startsWith("/api/v1/evidence/"))
    ) {
      return evidence?.(call);
    }
    if (method === "POST" && path === applyPath) {
      return (
        applyCall?.(call) ??
        Response.json({
          applied: (call.body as { changes: unknown[] }).changes.length,
          needsClassification: 1,
          batchId: "4f3e2d1c-0000-4000-8000-000000000001",
        })
      );
    }
    return undefined;
  });
}

const applyCalls = (calls: Call[]) =>
  calls.filter(({ method, path }) => method === "POST" && path === applyPath);

const paste = async (
  user: ReturnType<typeof userEvent.setup>,
  text: string,
) => {
  const field = await screen.findByRole("textbox", {
    name: /Reply from your AI/,
  });
  // Typed as a paste is: in one go (user.type reads brackets as keys).
  fireEvent.change(field, { target: { value: text } });
  await user.click(screen.getByRole("button", { name: "Next" }));
};

describe("25 Import from AI (design-spec 6.7)", () => {
  test("① needs a reply, refuses one too long, and finds no IDs in plain text", async () => {
    const user = userEvent.setup();
    importApi();
    renderApp(importPath());
    await screen.findByRole("textbox", { name: /Reply from your AI/ });
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Can't be empty")).toBeTruthy();
    await paste(user, "x".repeat(200_001));
    expect(
      screen.getByText("This is too long. Import fewer questions at a time."),
    ).toBeTruthy();
    await paste(user, "Customers are office workers.");
    expect(screen.getByText("No question IDs found")).toBeTruthy();
    // The example reads as a block itself (6.7 ①).
    expect(screen.getByText(/## \[V\.01\.WHO\]/)).toBeTruthy();
    await user.click(
      screen.getByRole("button", { name: "Continue without IDs" }),
    );
    expect(
      await screen.findByText(
        "Unmatched block “Customers are office workers.”",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Nothing to import")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Next" }).hasAttribute("disabled"),
    ).toBe(true);
    // Put on a question, it goes on.
    await user.type(
      screen.getByRole("combobox", { name: /Question for Unmatched block/ }),
      "PROBLEM",
    );
    await user.click(
      await screen.findByRole("option", { name: /01 · PROBLEM/ }),
    );
    expect(screen.getByText("Matched")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Next" }).hasAttribute("disabled"),
    ).toBe(false);
  });

  test("a read of an earlier visit is not used when this one fails", async () => {
    let failing = false;
    stubApi((call) => {
      const { method, path } = call;
      if (method === "GET" && path === "/api/v1/me") return Response.json(ana);
      if (method === "GET" && path.startsWith("/api/v1/ai/import/context?")) {
        return failing
          ? apiError(500, "INTERNAL")
          : Response.json(validationContext());
      }
      return undefined;
    });
    const router = renderApp(
      `/w/${workspaceId}/ai/export?source=validation&id=${validationId}`,
    );
    expect(await screen.findByRole("group", { name: "Sections" })).toBeTruthy();
    failing = true;
    await router.navigate({ href: importPath() });
    expect(
      await screen.findByRole("heading", { name: "Something went wrong" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("textbox", { name: /Reply from your AI/ }),
    ).toBeNull();
  });

  test("a self-analysis's amount: read with its currency, refused until it reads; applied, back to 10", async () => {
    const user = userEvent.setup();
    const calls = importApi({ context: selfAnalysisContext });
    const router = renderApp(importPath("target=self_analysis"));
    expect(await screen.findByText("Self analysis")).toBeTruthy();
    // Inside Self Analysis (6.0.1): its crumb, and the navigation's page.
    const selfAnalysis = `/w/${workspaceId}/self-analysis`;
    expect(
      within(screen.getByRole("list", { name: "Breadcrumbs" }))
        .getByRole("link", { name: "Self Analysis" })
        .getAttribute("href"),
    ).toBe(selfAnalysis);
    expect(
      screen
        .getAllByRole("link", { name: "Self Analysis" })
        .some((link) => link.getAttribute("aria-current") === "page"),
    ).toBe(true);
    await paste(
      user,
      "## [SA.INCOME.1]\n### Amount\n30k\n\n### Why this amount?\nRent, food and savings.",
    );
    await user.click(await screen.findByRole("button", { name: "Next" }));
    expect(await screen.findByText("1 change")).toBeTruthy();
    expect(screen.getByText("to apply.", { exact: false })).toBeTruthy();
    expect(screen.getByText("Couldn't read the amount")).toBeTruthy();
    // No F/A/U on a self-analysis.
    expect(screen.queryByText("Unclassified")).toBeNull();
    const apply = screen.getByRole("button", { name: "Apply 1 change" });
    expect(apply.hasAttribute("disabled")).toBe(true);
    const amount = screen.getByRole("textbox", { name: "Amount" });
    await user.clear(amount);
    await user.type(amount, "₱32,000");
    expect(apply.hasAttribute("disabled")).toBe(false);
    await user.click(apply);
    await waitFor(() => expect(applyCalls(calls)).toHaveLength(1));
    expect(applyCalls(calls)[0]?.body).toEqual({
      target: { type: "self_analysis" },
      changes: [
        {
          questionKey: "SA.INCOME.1",
          text: "Rent, food and savings.",
          amount: 32000,
          baseLockVersion: 1,
        },
      ],
    });
    // Without returnTo, back to the target's home: 10 (SDD 4章).
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(selfAnalysis),
    );
  });

  test("a file: read as UTF-8, refused when larger than 1 MB or not UTF-8", async () => {
    const user = userEvent.setup();
    importApi();
    renderApp(importPath());
    await screen.findByRole("textbox", { name: /Reply from your AI/ });
    const input =
      document.querySelector<HTMLInputElement>('input[type="file"]');
    if (input === null) throw new Error("no file input");
    await user.upload(
      input,
      new File(["## [V.01.WHO]\nFrom a file."], "reply.md", {
        type: "text/markdown",
      }),
    );
    await waitFor(() =>
      expect(
        (
          screen.getByRole("textbox", {
            name: /Reply from your AI/,
          }) as HTMLTextAreaElement
        ).value,
      ).toBe("## [V.01.WHO]\nFrom a file."),
    );
    await user.upload(
      input,
      new File([new Uint8Array([0xff, 0xfe, 0x41])], "reply.md", {
        type: "text/markdown",
      }),
    );
    expect(
      await screen.findByText(
        "Couldn't read this file. Use a .md or .json file in UTF-8.",
      ),
    ).toBeTruthy();
    await user.upload(
      input,
      new File([new Uint8Array(1_000_001)], "reply.md", {
        type: "text/markdown",
      }),
    );
    expect(
      await screen.findByText(
        "This is too long. Import fewer questions at a time.",
      ),
    ).toBeTruthy();
    // Refused before it is read: the field keeps what it had.
    expect(
      (
        screen.getByRole("textbox", {
          name: /Reply from your AI/,
        }) as HTMLTextAreaElement
      ).value,
    ).toBe("## [V.01.WHO]\nFrom a file.");
  });

  test("an archived idea: the notice and no field to paste into", async () => {
    importApi({ context: () => validationContext({ archived: true }) });
    renderApp(importPath());
    expect(await screen.findByText("This idea is archived")).toBeTruthy();
    expect(
      screen.queryByRole("textbox", { name: /Reply from your AI/ }),
    ).toBeNull();
  });

  test("a Viewer cannot enter", async () => {
    const calls = importApi({ me: as("viewer") });
    renderApp(importPath());
    expect(
      await screen.findByRole("heading", {
        name: "You don't have access to this",
      }),
    ).toBeTruthy();
    expect(calls.some(({ path }) => path.startsWith("/api/v1/ai/"))).toBe(
      false,
    );
  });
});

test("a plan's crumb leads to its 20 (SDD 4章: 25's home is the plan's)", async () => {
  const plan = planContext();
  importApi({ context: () => plan });
  renderApp(importPath(`target=business_plan&id=${plan.target.id}`));
  expect(
    (await screen.findByRole("link", { name: "Plan A" })).getAttribute("href"),
  ).toBe(`${ideaHref}/plans/${plan.target.id}`);
});

// A self-analysis takes the v1 format (design-spec 6.6): its ③ and what goes wrong.
const selfAnalysisHref = `/w/${workspaceId}/self-analysis`;
const selfPath = importPath("target=self_analysis");
const income =
  "## [SA.INCOME.1]\n### Amount\n32000\n\n### Why this amount?\nRent, food and savings.";

/** ③'s answer to WHY · Q1. */
const whyField = async () =>
  (await screen.findByRole("textbox", {
    name: "Imported answer to WHY · Q1",
  })) as HTMLTextAreaElement;

describe("25 for a self-analysis when it does not go through (design-spec 6.7「状態」)", () => {
  test("② unknown and duplicate blocks; Use this one and Discard", async () => {
    const user = userEvent.setup();
    importApi({ context: selfAnalysisContext });
    renderApp(selfPath);
    await paste(
      user,
      [
        "## [SA.WHY.1]",
        "First",
        "## [SA.WHY.1]",
        "Second",
        "## [SA.WHY.99]",
        "Elsewhere",
      ].join("\n"),
    );
    expect(
      await screen.findByText(
        "No question SA.WHY.99 here. Choose one, or it is discarded.",
      ),
    ).toBeTruthy();
    expect(
      screen.getAllByText("Another block is for this question too. Keep one."),
    ).toHaveLength(2);
    const next = screen.getByRole("button", { name: "Next" });
    expect(next.hasAttribute("disabled")).toBe(true);
    await user.click(
      screen.getAllByRole("button", { name: "Use this one" })[1] as HTMLElement,
    );
    expect(screen.getByText("Discarded")).toBeTruthy();
    expect(next.hasAttribute("disabled")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(next.hasAttribute("disabled")).toBe(true);
  });

  test("an edited answer and an unchecked one: only what is checked is applied, as edited", async () => {
    const user = userEvent.setup();
    const calls = importApi({ context: selfAnalysisContext });
    renderApp(selfPath);
    await paste(user, `## [SA.WHY.1]\nTo stay home.\n${income}`);
    await user.click(await screen.findByRole("button", { name: "Next" }));
    const field = await whyField();
    await user.clear(field);
    await user.type(field, "To stay near my family.");
    await user.click(
      screen.getByRole("checkbox", {
        name: "Apply the change to INCOME · Q15",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Apply 1 change" }));
    await waitFor(() => expect(applyCalls(calls)).toHaveLength(1));
    expect(applyCalls(calls)[0]?.body).toEqual({
      target: { type: "self_analysis" },
      changes: [
        {
          questionKey: "SA.WHY.1",
          text: "To stay near my family.",
          baseLockVersion: 0,
        },
      ],
    });
  });

  test("changed in another tab meanwhile: the notice, Current the latest, the edits kept", async () => {
    const user = userEvent.setup();
    let later = false;
    const calls = importApi({
      context: () => {
        const context = selfAnalysisContext();
        if (!later) return context;
        return {
          ...context,
          questions: context.questions.map((question) =>
            question.questionKey === "SA.WHY.1"
              ? {
                  ...question,
                  current: {
                    ...question.current,
                    text: "To be my own boss.",
                    lockVersion: 2,
                  },
                }
              : question,
          ),
        };
      },
      applyCall: (call) => {
        const [change] = (
          call.body as { changes: { baseLockVersion: number }[] }
        ).changes;
        if (change?.baseLockVersion !== 0) return undefined;
        later = true;
        return apiError(409, "CONFLICT_MULTI", { conflicts: [] });
      },
    });
    renderApp(selfPath);
    await paste(user, "## [SA.WHY.1]\nTo stay home.");
    await user.click(await screen.findByRole("button", { name: "Next" }));
    await user.type(await whyField(), " Mostly.");
    await user.click(screen.getByRole("button", { name: "Apply 1 change" }));
    expect(
      await screen.findByText("Some answers changed while you were reviewing"),
    ).toBeTruthy();
    await waitFor(() =>
      expect(
        screen.getByRole("region", { name: /WHY · Q1/ }).textContent,
      ).toContain("To be my own boss."),
    );
    expect((await whyField()).value).toBe("To stay home. Mostly.");
    await user.click(screen.getByRole("button", { name: "Apply 1 change" }));
    await waitFor(() => expect(applyCalls(calls)).toHaveLength(2));
    expect(applyCalls(calls)[1]?.body).toMatchObject({
      changes: [{ baseLockVersion: 2, text: "To stay home. Mostly." }],
    });
  });

  test("a failed apply keeps what was edited and offers Retry", async () => {
    const user = userEvent.setup();
    let failing = true;
    const calls = importApi({
      context: selfAnalysisContext,
      applyCall: () => (failing ? apiError(500, "INTERNAL") : undefined),
    });
    renderApp(selfPath);
    await paste(user, "## [SA.WHY.1]\nTo stay home.");
    await user.click(await screen.findByRole("button", { name: "Next" }));
    const field = await whyField();
    await user.clear(field);
    await user.type(field, "To stay near my family.");
    await user.click(screen.getByRole("button", { name: "Apply 1 change" }));
    expect(await screen.findByText("Couldn't apply")).toBeTruthy();
    expect(screen.getByText("Ref: 8f14e45f")).toBeTruthy();
    expect(field.value).toBe("To stay near my family.");
    failing = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(applyCalls(calls)).toHaveLength(2));
    expect(applyCalls(calls)[1]?.body).toEqual(applyCalls(calls)[0]?.body);
  });

  test("an apply that changed nothing: No answers changed, and back to 10", async () => {
    const user = userEvent.setup();
    importApi({
      context: selfAnalysisContext,
      applyCall: () =>
        Response.json({
          applied: 0,
          needsClassification: 0,
          batchId: "4f3e2d1c-0000-4000-8000-000000000002",
        }),
    });
    const router = renderApp(selfPath);
    await paste(user, "## [SA.WHY.1]\nTo stay home.");
    await user.click(await screen.findByRole("button", { name: "Next" }));
    await user.click(
      await screen.findByRole("button", { name: "Apply 1 change" }),
    );
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(selfAnalysisHref),
    );
    expect(
      (await screen.findAllByText("No answers changed")).length,
    ).toBeGreaterThan(0);
  });

  test("nothing different from the answers now: No changes found and Close", async () => {
    const user = userEvent.setup();
    importApi({ context: selfAnalysisContext });
    const router = renderApp(selfPath);
    await paste(
      user,
      "## [SA.INCOME.1]\n### Amount\n30000\n\n### Why this amount?\nRent and food.",
    );
    await user.click(await screen.findByRole("button", { name: "Next" }));
    expect(await screen.findByText("No changes found")).toBeTruthy();
    await user.click(
      within(screen.getByRole("main")).getByRole("button", { name: "Close" }),
    );
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(selfAnalysisHref),
    );
  });
});

describe("25 for a self-analysis: Cancel while Apply is on its way (design-spec 6.0.6)", () => {
  /** ③ with one change, Apply pressed and held, then Cancel back to 10. */
  async function cancelWhileApplying(first: Response) {
    const user = userEvent.setup();
    let release = () => {};
    let tries = 0;
    const calls = importApi({
      context: selfAnalysisContext,
      applyCall: () => {
        tries += 1;
        if (tries > 1) return undefined;
        return new Promise<Response>((resolve) => {
          release = () => resolve(first);
        });
      },
    });
    const router = renderApp(selfPath);
    await paste(user, "## [SA.WHY.1]\nTo stay home.");
    await user.click(await screen.findByRole("button", { name: "Next" }));
    await user.click(
      await screen.findByRole("button", { name: "Apply 1 change" }),
    );
    await waitFor(() => expect(applyCalls(calls)).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(selfAnalysisHref),
    );
    return { user, calls, router, release: () => act(async () => release()) };
  }

  test("failed for now: Couldn't apply and Retry, which applies the same again and says so", async () => {
    const { user, calls, router, release } = await cancelWhileApplying(
      new Response(null, { status: 503 }),
    );
    const toast = await toastAfter("Couldn't apply", release);
    await toastAfter("1 answer updated", () =>
      user.click(within(toast).getByRole("button", { name: "Retry" })),
    );
    expect(applyCalls(calls)).toHaveLength(2);
    expect(applyCalls(calls)[1]?.body).toEqual(applyCalls(calls)[0]?.body);
    expect(router.state.location.pathname).toBe(selfAnalysisHref);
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
        needsClassification: 0,
        batchId: "4f3e2d1c-0000-4000-8000-000000000001",
      }),
    );
    await toastAfter("1 answer updated", release);
    expect(router.state.location.pathname).toBe(selfAnalysisHref);
  });
});
