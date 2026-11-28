import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  ana,
  apiError,
  cleanupThenRestoreFocus,
  holdFirst,
  readAgainOnFocus,
  renderApp,
  stubApi,
} from "../test/api";

afterEach(() => {
  cleanupThenRestoreFocus();
  vi.unstubAllGlobals();
});

// The foot sits inside PageFrame's main, where a footer is no landmark of its own.
const foot = () => document.querySelector("footer") as HTMLElement;
const footLinks = () =>
  within(foot())
    .getAllByRole("link")
    .map((link) => [link.textContent, link.getAttribute("href")]);
/** The top bar's buttons: Log in, or Back to moonx (design-spec 6.16). */
const barButtons = () =>
  screen
    .getAllByRole("button")
    .filter((button) => !foot().contains(button))
    .map((button) => button.textContent);
/**
 * Waits until the page's question whether someone is signed in has its answer, since
 * Log in also shows before it comes.
 */
const answered = (router: ReturnType<typeof renderApp>) =>
  waitFor(() => {
    const state = router.options.context.queryClient.getQueryState([
      "me",
      "if-signed-in",
    ]);
    expect(state?.fetchStatus).toBe("idle");
    expect(state?.status).not.toBe("pending");
  });

describe("29 Privacy Policy and 30 Support (design-spec 3.1, SDD 9章「規約のページの本文」)", () => {
  test("29: its title, the text from privacy.md, Log in and the foot's links", async () => {
    stubApi(({ path }) =>
      path === "/api/v1/me" ? apiError(401, "UNAUTHENTICATED") : undefined,
    );
    const router = renderApp("/privacy");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Privacy Policy" }),
    ).toBeTruthy();
    expect(document.title).toBe("Privacy Policy · moonx");
    expect(
      screen.getByRole("heading", { level: 2, name: "Deleting your account" }),
    ).toBeTruthy();
    expect(screen.getByText("Your account.").tagName).toBe("STRONG");
    expect(footLinks()).toEqual([
      ["Privacy Policy", "/privacy"],
      ["Support", "/support"],
    ]);
    await answered(router);
    expect(barButtons()).toEqual(["Log in"]);
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Log in" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
  });

  test("30, signed in: the questions, its link to 29 inside the text, and Back to moonx in place of Log in", async () => {
    stubApi(({ path }) =>
      path === "/api/v1/me" ? Response.json(ana) : undefined,
    );
    const router = renderApp("/support");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Support" }),
    ).toBeTruthy();
    expect(document.title).toBe("Support · moonx");
    await waitFor(() => expect(barButtons()).toEqual(["Back to moonx"]));
    expect(
      screen.getByRole("heading", {
        level: 3,
        name: "How do I get an account?",
      }),
    ).toBeTruthy();
    const inText = screen
      .getAllByRole("link", { name: "Privacy Policy" })
      .filter((link) => !foot().contains(link));
    expect(inText.length).toBeGreaterThan(0);
    await userEvent.setup().click(inText[0] as HTMLElement);
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/privacy"),
    );
    // Signed in, the page stays: unlike 1, it does not move on to the dashboard.
    expect(
      await screen.findByRole("heading", { level: 1, name: "Privacy Policy" }),
    ).toBeTruthy();
    await waitFor(() => expect(barButtons()).toEqual(["Back to moonx"]));
    // Where 1 takes whoever is signed in: the workspace they opened last.
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Back to moonx" }));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/w/${ana.lastWorkspaceId}`),
    );
  });

  test("Log in until the answer comes", async () => {
    const held = holdFirst("GET", "/api/v1/me", () => Response.json(ana));
    stubApi(held.answer);
    renderApp("/privacy");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Privacy Policy" }),
    ).toBeTruthy();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(barButtons()).toEqual(["Log in"]);
    await held.release();
    await waitFor(() => expect(barButtons()).toEqual(["Back to moonx"]));
  });

  test("an answer from earlier in the visit does not count: Log in until this page's own comes", async () => {
    // Signed in for 29; then the session has ended, and 30's question waits for its answer.
    let calls = 0;
    let release = () => {};
    stubApi(({ path }) => {
      if (path !== "/api/v1/me") return undefined;
      calls += 1;
      if (calls === 1) return Response.json(ana);
      return new Promise<Response>((resolve) => {
        release = () => resolve(apiError(401, "UNAUTHENTICATED"));
      });
    });
    const router = renderApp("/privacy");
    await waitFor(() => expect(barButtons()).toEqual(["Back to moonx"]));
    await userEvent
      .setup()
      .click(within(foot()).getByRole("link", { name: "Support" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Support" }),
    ).toBeTruthy();
    await waitFor(() => expect(calls).toBe(2));
    expect(barButtons()).toEqual(["Log in"]);
    release();
    await answered(router);
    expect(barButtons()).toEqual(["Log in"]);
  });

  test("Log in when asking fails, also after an answer that someone is signed in", async () => {
    let isUp = true;
    stubApi(({ path }) => {
      if (path !== "/api/v1/me") return undefined;
      return isUp ? Response.json(ana) : apiError(500, "INTERNAL");
    });
    renderApp("/support");
    await waitFor(() => expect(barButtons()).toEqual(["Back to moonx"]));
    isUp = false;
    // The window's focus asks again (TanStack Query's refetch on focus); the failed
    // answer keeps the earlier one as its data, which must not count.
    readAgainOnFocus();
    await waitFor(() => expect(barButtons()).toEqual(["Log in"]));
  });
});
