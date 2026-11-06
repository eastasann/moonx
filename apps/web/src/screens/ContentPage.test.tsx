import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { ana, apiError, renderApp, stubApi } from "../test/api";

afterEach(() => {
  vi.unstubAllGlobals();
});

// The foot sits inside PageFrame's main, where a footer is no landmark of its own.
const foot = () => document.querySelector("footer") as HTMLElement;
const footLinks = () =>
  within(foot())
    .getAllByRole("link")
    .map((link) => [link.textContent, link.getAttribute("href")]);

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
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Log in" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
  });

  test("30, signed in: the questions, and its link to 29 inside the text", async () => {
    stubApi(({ path }) =>
      path === "/api/v1/me" ? Response.json(ana) : undefined,
    );
    const router = renderApp("/support");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Support" }),
    ).toBeTruthy();
    expect(document.title).toBe("Support · moonx");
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
  });
});
