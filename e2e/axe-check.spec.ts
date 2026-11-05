import type { Page } from "@playwright/test";
import { expect, expectNoAxeViolations, test } from "./fixtures";

// expectNoAxeViolations (fixtures.ts) on pages written here: what it waits for before axe,
// and what it does when something starts to move while axe checks the page.

/** A page axe passes, its words in a colour that changes over a second when restyled. */
const html = (body: string) => `<!doctype html>
<html lang="en">
  <head><title>Axe check</title></head>
  <body>
    <main>
      <h1>Axe check</h1>
      <p id="words" style="color: #222222; background: #ffffff; transition: color 1s">Words</p>
    </main>
    ${body}
  </body>
</html>`;

/**
 * Restyles the words, which starts a transition, as axe is put into the page: on its
 * first check only, or on every one. Counts the checks in `window.checks`.
 */
async function moveWhenAxeArrives(page: Page, every: boolean) {
  await page.evaluate((every) => {
    const state = window as unknown as { checks: number };
    state.checks = 0;
    let axe: unknown;
    Object.defineProperty(window, "axe", {
      configurable: true,
      get: () => axe,
      set: (value) => {
        axe = value;
        state.checks += 1;
        if (every || state.checks === 1) {
          const words = document.getElementById("words") as HTMLElement;
          words.style.color = state.checks % 2 === 0 ? "#222222" : "#333333";
        }
      },
    });
  }, every);
}

const checks = (page: Page) =>
  page.evaluate(() => (window as unknown as { checks: number }).checks);

test("waits for an element React Aria holds transparent, then checks it shown", async ({
  page,
}) => {
  // React Aria writes opacity 0 into an overlay's style until it may enter; here it is
  // shown after 700 ms, as a touch screen's modal after React Aria's 600 ms. Whether it
  // was shown is noted as axe comes into the page, as a slow machine may take the 700 ms
  // to get there.
  await page.setContent(
    html(`<div data-rac style="opacity: 0">
      <p style="color: #aaaaaa; background: #ffffff">Faint words</p>
    </div>
    <script>
      setTimeout(() => document.querySelector("[data-rac]").style.removeProperty("opacity"), 700);
      let axe;
      Object.defineProperty(window, "axe", {
        configurable: true,
        get: () => axe,
        set: (value) => {
          axe = value;
          window.shownToAxe = document.querySelector("[data-rac]").style.opacity !== "0";
        },
      });
    </script>`),
  );
  const failure = await expectNoAxeViolations(page).then(
    () => "",
    (error: Error) => error.message,
  );
  expect(failure).toContain('"id": "color-contrast"');
  // The colours axe measured and their ratio.
  expect(failure).toContain("foreground color: #aaaaaa");
  expect(failure).toContain("background color: #ffffff");
  expect(failure).toMatch(/insufficient color contrast of 2\.\d+/);
  expect(
    await page.evaluate(
      () => (window as unknown as { shownToAxe: boolean }).shownToAxe,
    ),
  ).toBe(true);
});

test("checks again when something starts to move while axe checks the page", async ({
  page,
}) => {
  await page.setContent(html(""));
  await moveWhenAxeArrives(page, false);
  await expectNoAxeViolations(page);
  expect(await checks(page)).toBe(2);
});

test("fails when something starts to move during three checks in a row", async ({
  page,
}) => {
  await page.setContent(html(""));
  await moveWhenAxeArrives(page, true);
  const failure = await expectNoAxeViolations(page).then(
    () => "",
    (error: Error) => error.message,
  );
  expect(failure).toContain(
    "nothing starts to move on the page while axe checks it",
  );
  expect(failure).toContain("transition of color on p");
  expect(await checks(page)).toBe(3);
});
