import { render, screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { Prose } from "./Prose";

describe("Prose (29・30)", () => {
  test("headings, paragraphs with a run-in label, a bulleted list and a link inside the text, in order", () => {
    const { container } = render(
      <Prose
        blocks={[
          { type: "paragraph", children: [{ type: "text", value: "Intro." }] },
          {
            type: "heading",
            level: 2,
            children: [{ type: "text", value: "What we keep" }],
          },
          {
            type: "paragraph",
            children: [
              {
                type: "strong",
                children: [{ type: "text", value: "Your account." }],
              },
              { type: "text", value: " Your email address." },
            ],
          },
          {
            type: "heading",
            level: 3,
            children: [{ type: "text", value: "How do I get an account?" }],
          },
          {
            type: "list",
            items: [
              [{ type: "text", value: "Neon: hosts the database." }],
              [
                { type: "text", value: "See the " },
                {
                  type: "link",
                  href: "/privacy",
                  children: [{ type: "text", value: "Privacy Policy" }],
                },
                { type: "text", value: "." },
              ],
            ],
          },
        ]}
      />,
    );
    const blocks = [...(container.firstElementChild?.children ?? [])];
    expect(blocks.map((block) => block.textContent)).toEqual([
      "Intro.",
      "What we keep",
      "Your account. Your email address.",
      "How do I get an account?",
      "Neon: hosts the database.See the Privacy Policy.",
    ]);
    expect(
      screen.getByRole("heading", { level: 2, name: "What we keep" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", {
        level: 3,
        name: "How do I get an account?",
      }),
    ).toBeTruthy();
    expect(screen.getByText("Your account.").tagName).toBe("STRONG");
    const items = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    const link = within(items[1] as HTMLElement).getByRole("link", {
      name: "Privacy Policy",
    });
    expect(link.getAttribute("href")).toBe("/privacy");
  });

  test("a strong run and a link may hold each other", () => {
    render(
      <Prose
        blocks={[
          {
            type: "paragraph",
            children: [
              {
                type: "strong",
                children: [
                  {
                    type: "link",
                    href: "/support",
                    children: [{ type: "text", value: "Support" }],
                  },
                ],
              },
            ],
          },
        ]}
      />,
    );
    const link = screen.getByRole("link", { name: "Support" });
    expect(link.parentElement?.tagName).toBe("STRONG");
  });
});
