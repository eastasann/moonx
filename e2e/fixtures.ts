import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import type { Me, Workspace } from "@moonx/schemas";
import {
  request as apiRequest,
  test as base,
  expect,
  type Locator,
  type Page,
} from "@playwright/test";
import { API_LOG, SLOWNESS, WEB_ORIGIN } from "./env";

/** Every demo user's password (design-spec 8.1). */
export const DEMO_PASSWORD = "moonx-demo-2026";

/** The demo users of design-spec 8.1, by their part in BCDX, and the operator. */
export const demo = {
  operator: "admin@moonx.example",
  owner: "ana@bcdx.example",
  member: "kenji@bcdx.example",
  otherMember: "paolo@bcdx.example",
  viewer: "grace@advisor.example",
} as const;

// Counted per worker; with the worker's index each test gets an address of its own.
let tests = 0;

/**
 * A test's own caller address (docs/03_dev-setup.md 7章): the API limits sign-ins per
 * address (SDD 7.2), and with nothing in front of it locally, the right-most
 * X-Forwarded-For a request sends is the address it counts.
 */
export function nextAddress(workerIndex: number) {
  tests += 1;
  return `10.${workerIndex % 256}.${Math.floor(tests / 256) % 256}.${tests % 256}`;
}

export const test = base.extend<{
  /**
   * Signs the page in through the API, as a demo user unless a password is given, and
   * returns them (U1).
   */
  signIn: (email: string, password?: string) => Promise<Me>;
}>({
  context: async ({ context }, use, testInfo) => {
    await context.setExtraHTTPHeaders({
      "X-Forwarded-For": nextAddress(testInfo.workerIndex),
    });
    await use(context);
  },
  // A route's handler still at work as a test ends, on a request the page sent late
  // (route.fetch on a U1, a fulfill on a resent save), would throw "Test ended" and fail
  // the worker's next test instead, or end its batch. Unrouted first, its outcome is
  // dropped: it no longer belongs to any test. Waiting for it could hold the teardown
  // of a failed test on a fetch without a time limit.
  page: async ({ page }, use) => {
    await use(page);
    if (!page.isClosed()) await page.unrouteAll({ behavior: "ignoreErrors" });
  },
  signIn: async ({ page, baseURL }, use) => {
    await use(async (email, password = DEMO_PASSWORD) => {
      // The page's request context shares its cookies, so the page is signed in too.
      const signedIn = await page.request.post("/api/auth/sign-in/email", {
        data: { email, password },
        headers: { Origin: baseURL ?? WEB_ORIGIN },
      });
      expect(signedIn.ok(), await signedIn.text()).toBe(true);
      const me = await page.request.get("/api/v1/me");
      expect(me.ok()).toBe(true);
      return (await me.json()) as Me;
    });
  },
});

export { expect };

/** Where the page keeps motion's record between its steps. */
const MOTION = "__moonxMotion";

interface MotionRecord {
  /** What started to move since the page last settled. */
  moved: string[];
  stop: () => void;
}

/**
 * Runs in the page; page.evaluate sends it alone, so what it uses is written inside it.
 * - "watch" starts recording what starts to move: an animation or a transition that ends,
 *   and an element added to the body, where React Aria portals every overlay. A loop (06
 *   semantic.motion.loop: ProgressCircle, ProgressBar's indeterminate bar, Skeleton)
 *   never ends and changes no colour axe reads, so it is left out.
 * - "still" returns what still moves, empty once nothing does, and then empties the record
 *   in the same task, so that it holds only what starts afterwards. With `atEnd`, a window
 *   short of the page's end is scrolled there and counts as moving, until a check finds it
 *   still at the end: a page still growing after a scroll left 9's invite field half
 *   under the phone's TabBar in a full run (settings.spec.ts).
 * - "stop" stops recording and returns what started to move, and what still moves.
 * A page loaded since "watch" has no record: "still" starts one and counts the new page as
 * moving, and "stop" counts it as moved.
 *
 * What still moves:
 * - A React Aria element that React Aria holds fully transparent, without data-entering,
 *   until it can enter: opacity 0 in the element's own style. A Popover and a Tooltip are
 *   held until they are placed, and on a touch screen a Popover or a modal whose focused
 *   field brings up the keyboard, until the keyboard is up or 600 ms have passed (React
 *   Aria's runAfterKeyboard), so for 600 ms in a headless browser. axe passes a
 *   transparent element's words unchecked.
 * - An overlay appearing or disappearing (data-entering, data-exiting): its words are
 *   part-transparent, which axe reads as low contrast.
 * - An animation or a transition that ends, while it runs: a toast rising in, colours
 *   still changing after a press.
 */
function motion({
  key,
  step,
  atEnd,
}: {
  key: string;
  step: "watch" | "still" | "stop";
  atEnd: boolean;
}): string[] {
  const store = window as unknown as Record<string, MotionRecord | undefined>;
  const name = (element: EventTarget | null) =>
    element instanceof Element
      ? element.tagName.toLowerCase() +
        (element.classList[0] ? `.${element.classList[0]}` : "")
      : "?";
  const watch = () => {
    store[key]?.stop();
    const record: MotionRecord = { moved: [], stop: () => {} };
    const onTransition = (event: TransitionEvent) => {
      record.moved.push(
        `transition of ${event.propertyName} on ${name(event.target)}`,
      );
    };
    const onAnimation = (event: AnimationEvent) => {
      // Read from the style, as the animation may be gone by the time the event comes.
      if (event.target instanceof Element) {
        const style = getComputedStyle(
          event.target,
          event.pseudoElement || null,
        );
        const index = style.animationName
          .split(", ")
          .indexOf(event.animationName);
        const counts = style.animationIterationCount.split(", ");
        if (index >= 0 && counts[index % counts.length] === "infinite") return;
      }
      record.moved.push(
        `animation ${event.animationName} on ${name(event.target)}`,
      );
    };
    const added = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node instanceof Element) {
            record.moved.push(`${name(node)} added to the body`);
          }
        }
      }
    });
    document.addEventListener("transitionrun", onTransition, true);
    document.addEventListener("animationstart", onAnimation, true);
    added.observe(document.body, { childList: true });
    record.stop = () => {
      document.removeEventListener("transitionrun", onTransition, true);
      document.removeEventListener("animationstart", onAnimation, true);
      added.disconnect();
    };
    store[key] = record;
  };
  const stillMoving = () => {
    const moving: string[] = [];
    for (const element of document.querySelectorAll<HTMLElement>(
      "[data-rac][style*='opacity']",
    )) {
      if (element.style.opacity === "0") {
        moving.push(`${name(element)} not shown yet`);
      }
    }
    for (const element of document.querySelectorAll(
      "[data-entering], [data-exiting]",
    )) {
      moving.push(
        `${name(element)} ${element.hasAttribute("data-entering") ? "appearing" : "disappearing"}`,
      );
    }
    for (const animation of document.getAnimations()) {
      if (
        animation.playState === "running" &&
        animation.effect?.getComputedTiming().endTime !== Infinity
      ) {
        const what =
          animation instanceof CSSTransition
            ? `transition of ${animation.transitionProperty}`
            : animation instanceof CSSAnimation
              ? `animation ${animation.animationName}`
              : "animation";
        const target =
          animation.effect instanceof KeyframeEffect
            ? animation.effect.target
            : null;
        moving.push(`${what} on ${name(target)}`);
      }
    }
    const root = document.documentElement;
    if (
      atEnd &&
      Math.ceil(window.scrollY + root.clientHeight) < root.scrollHeight - 1
    ) {
      window.scrollTo(0, root.scrollHeight);
      moving.push("the window short of the page's end");
    }
    return moving;
  };

  // A page just loaded may have no body yet to watch.
  if (step !== "stop" && document.body === null) return ["a page loading"];
  const record = store[key];
  if (step === "watch") {
    watch();
    return [];
  }
  if (record === undefined) {
    if (step === "still") watch();
    return ["a new page since the watch began"];
  }
  if (step === "still") {
    const moving = stillMoving();
    if (moving.length === 0) record.moved = [];
    return moving;
  }
  record.stop();
  delete store[key];
  return [
    ...record.moved,
    ...stillMoving().map((what) => `${what}, after axe`),
  ];
}

/** Runs a step of motion; a page torn down by a navigation meanwhile counts as moving. */
async function motionStep(
  page: Page,
  step: "watch" | "still" | "stop",
  atEnd: boolean,
) {
  try {
    return await page.evaluate(motion, { key: MOTION, step, atEnd });
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes("Execution context was destroyed")
    ) {
      return ["a page loading"];
    }
    throw error;
  }
}

export interface AxeCheckOptions {
  /**
   * Checks the page at its end, where the fold cuts no row under a fixed bar: axe counts
   * a target the fold cuts under a phone's TabBar as too small. A page whose sections
   * load in turn (settings.spec.ts) is given 10 seconds to stop growing. Without it, the
   * page is checked where it is scrolled, so callers scroll first.
   */
  atEnd?: boolean;
}

/**
 * Checks the page with axe against WCAG 2.2 A and AA (SDD 10章, ADR-022) once nothing
 * moves on it (motion), and checks it again when something started to move after it
 * settled and before axe was done: a transition, an animation, an overlay added. Three
 * checks in a row with something moving fail. A violation shows its elements with axe's
 * account of each, for colour contrast the colours axe measured and their ratio.
 */
export async function expectNoAxeViolations(
  page: Page,
  { atEnd = false }: AxeCheckOptions = {},
) {
  // A Button pending as its screen went left React Aria's announcement of its spinner in
  // the live region, which React Aria clears after 7 seconds.
  await expect(
    page.locator("[data-live-announcer] [aria-labelledby]"),
  ).toHaveCount(0, { timeout: 10_000 });
  for (let attempt = 1; ; attempt += 1) {
    await motionStep(page, "watch", atEnd);
    let results: Awaited<ReturnType<AxeBuilder["analyze"]>>;
    try {
      await expect
        .poll(() => motionStep(page, "still", atEnd), {
          message: "nothing moves on the page before axe checks it",
          intervals: [50],
          ...(atEnd ? { timeout: 10_000 * SLOWNESS } : {}),
        })
        .toEqual([]);
      results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
    } catch (error) {
      // The check's own failure says more than one stopping the record after it.
      await motionStep(page, "stop", atEnd).catch(() => []);
      throw error;
    }
    const moved = await motionStep(page, "stop", atEnd);
    if (moved.length === 0) {
      expect(
        results.violations.map((violation) => ({
          id: violation.id,
          nodes: violation.nodes.map((node) => ({
            target: node.target.join(" "),
            summary: node.failureSummary,
          })),
        })),
      ).toEqual([]);
      return;
    }
    if (attempt === 3) {
      expect(
        moved,
        "nothing starts to move on the page while axe checks it",
      ).toEqual([]);
    }
  }
}

/**
 * Checks that a link on its own row, focused from the keyboard, rings its words and not
 * the row (design-spec 4.5 Link): its box is as wide as its text, or as the minimum target
 * when the text is narrower.
 */
export async function expectRingAroundText(page: Page, link: Locator) {
  await link.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(link).toBeFocused();
  await expect(link).toHaveAttribute("data-focus-visible", "true");
  const { box, text, minimum, row } = await link.evaluate((element) => {
    const words = document.createRange();
    words.selectNodeContents(element);
    return {
      box: element.getBoundingClientRect().width,
      text: words.getBoundingClientRect().width,
      minimum: Number.parseFloat(getComputedStyle(element).minWidth),
      row: (element.parentElement as HTMLElement).getBoundingClientRect().width,
    };
  });
  expect(box).toBeLessThan(row);
  expect(box).toBeLessThanOrEqual(Math.max(text, minimum) + 1);
}

/**
 * The width a desktop page with AppFrame is laid out in: the window's, less the
 * scrollbar's gutter AppFrame keeps there (AppFrame.css.ts). Linux's Chromium gives a
 * classic scrollbar 15px, macOS's overlay one none. Read from the root element's box (the
 * headless browser hides the scrollbar, so the root's `clientWidth` can give the window's
 * width), and checked to fall short of the window by exactly this system's gutter, as
 * an empty element keeping one measures it: a root narrowed by anything else fails.
 */
export async function pageWidth(page: Page) {
  const { inner, root, gutter } = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.cssText =
      "position: absolute; visibility: hidden; width: 100px; overflow: auto; scrollbar-gutter: stable";
    document.body.append(probe);
    const gutter = probe.offsetWidth - probe.clientWidth;
    probe.remove();
    return {
      inner: window.innerWidth,
      root: document.documentElement.getBoundingClientRect().width,
      gutter,
    };
  });
  expect(inner - root).toBe(gutter);
  return root;
}

/**
 * The workspace of `me` named `name`, as the seed names them.
 *
 * @throws {Error} when the user belongs to none by that name.
 */
export function workspaceOf(me: Me, name: string) {
  const membership = me.memberships.find(
    ({ workspace }) => workspace.name === name,
  );
  if (membership === undefined) throw new Error(`No workspace ${name}`);
  return membership.workspace;
}

/** A mail the e2e API sent, as its console transport logs it (SDD 2章 MAIL_TRANSPORT). */
export interface Mail {
  to: string;
  subject: string;
  text: string;
}

/** The mails the e2e API has sent to `to`, oldest first (env.ts API_LOG). */
export async function mailsTo(to: string): Promise<Mail[]> {
  // Nothing written yet is no mail; any other failure to read is the setup's to report.
  const log = await readFile(API_LOG, "utf8").catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  });
  return log.split("\n").flatMap((line): Mail[] => {
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return [];
    }
    const { message, to: recipient, subject, text } = entry;
    return message === "mail" &&
      typeof recipient === "string" &&
      recipient.toLowerCase() === to.toLowerCase() &&
      typeof subject === "string" &&
      typeof text === "string"
      ? [{ to: recipient, subject, text }]
      : [];
  });
}

/**
 * The link `pattern` finds in the latest mail to `to` that has one, once it is sent.
 *
 * @throws {Error} when no such mail comes within 10 seconds (longer on CI: SLOWNESS).
 */
export async function linkMailedTo(to: string, pattern: RegExp): Promise<URL> {
  let link: string | undefined;
  await expect
    .poll(
      async () => {
        link = (await mailsTo(to))
          .map(({ text }) => text.match(pattern)?.[0])
          .findLast((found) => found !== undefined);
        return link;
      },
      { timeout: 10_000 * SLOWNESS },
    )
    .toBeDefined();
  return new URL(link ?? "");
}

/** An address no test used before: each run and each test makes its own accounts. */
export function uniqueEmail(label: string) {
  return `${label}-${Date.now()}-${Math.floor(Math.random() * 1e9)}@e2e.example`;
}

/** A context of its own for the API, as a browser of WEB_ORIGIN would call it. */
export const apiAs = (workerIndex: number) =>
  apiRequest.newContext({
    baseURL: WEB_ORIGIN,
    extraHTTPHeaders: {
      Origin: WEB_ORIGIN,
      "X-Forwarded-For": nextAddress(workerIndex),
    },
  });

/**
 * Has BCDX's Owner invite `email` as a Member (W4) and returns the token of the link the
 * mail carries.
 */
export async function inviteToBcdx(email: string, workerIndex: number) {
  const owner = await apiAs(workerIndex);
  try {
    const signedIn = await owner.post("/api/auth/sign-in/email", {
      data: { email: demo.owner, password: DEMO_PASSWORD },
    });
    expect(signedIn.ok(), await signedIn.text()).toBe(true);
    const me = (await (await owner.get("/api/v1/me")).json()) as Me;
    const sent = await owner.post(
      `/api/v1/workspaces/${workspaceOf(me, "BCDX").id}/invitations`,
      { data: { email, role: "member" } },
    );
    expect(sent.status(), await sent.text()).toBe(201);
  } finally {
    await owner.dispose();
  }
  const link = await linkMailedTo(email, /https?:\/\/\S+\/invite\/[\w-]+/);
  return link.pathname.replace("/invite/", "");
}

/** Signs up from the invitation of `token` through U5, outside any page. */
export async function signUpThroughApi(
  token: string,
  account: { displayName: string; password: string },
  workerIndex: number,
) {
  const visitor = await apiAs(workerIndex);
  try {
    const signedUp = await visitor.post(
      `/api/v1/invitations/by-token/${token}/sign-up`,
      { data: { ...account, timezone: "Asia/Manila" } },
    );
    expect(signedUp.status(), await signedUp.text()).toBe(201);
  } finally {
    await visitor.dispose();
  }
}

/**
 * A user of their own, signed up from an invitation to BCDX not yet accepted: a Member of
 * BCDX with a personal workspace no other test writes in.
 */
export async function newAccount(workerIndex: number, label: string) {
  const email = uniqueEmail(label);
  const password = `${label}-password-2026`;
  const token = await inviteToBcdx(email, workerIndex);
  await signUpThroughApi(
    token,
    { displayName: "Test Person", password },
    workerIndex,
  );
  return { email, password, token };
}

/** An account of a test's own: its sign-in. */
export interface Account {
  email: string;
  password: string;
}

/**
 * A user of their own with only a personal workspace, signed up from the operator's
 * invitation without a workspace (AD9): BCDX's Owner sends the other specs' invitations,
 * 20 an hour for the whole run (SDD 7.2), and a spec using this takes none of them.
 */
export async function operatorInvited(
  workerIndex: number,
  label: string,
): Promise<Account> {
  const operator = await apiAs(workerIndex);
  const email = uniqueEmail(label);
  try {
    const signedIn = await operator.post("/api/auth/sign-in/email", {
      data: { email: demo.operator, password: DEMO_PASSWORD },
    });
    expect(signedIn.ok(), await signedIn.text()).toBe(true);
    const sent = await operator.post("/api/v1/admin/invitations", {
      data: { email },
    });
    expect(sent.status(), await sent.text()).toBe(201);
    const { link } = (await sent.json()) as { link: string };
    const token = new URL(link).pathname.replace("/invite/", "");
    const password = `${label}-password-2026`;
    await signUpThroughApi(
      token,
      { displayName: "Test Person", password },
      workerIndex,
    );
    return { email, password };
  } finally {
    await operator.dispose();
  }
}

/**
 * A team workspace of the page's user (W0) with a second person, signed up from its
 * invitation and in it as a Member, or with `role` (W4, U5, U6); `other` is signed in as
 * them.
 */
export async function teamWithMember(
  page: Page,
  other: Page,
  workerIndex: number,
  {
    label,
    displayName,
    role = "member",
  }: { label: string; displayName: string; role?: "member" | "viewer" },
): Promise<Workspace> {
  const made = await page.request.post("/api/v1/workspaces", {
    data: { name: `${label} ${Date.now() % 1_000_000}` },
    headers: { Origin: WEB_ORIGIN },
  });
  expect(made.status(), await made.text()).toBe(201);
  const workspace = (await made.json()) as Workspace;
  const email = uniqueEmail(`${label.toLowerCase()}-member`);
  const invited = await page.request.post(
    `/api/v1/workspaces/${workspace.id}/invitations`,
    { data: { email, role }, headers: { Origin: WEB_ORIGIN } },
  );
  expect(invited.status(), await invited.text()).toBe(201);
  const link = await linkMailedTo(email, /https?:\/\/\S+\/invite\/[\w-]+/);
  const token = link.pathname.replace("/invite/", "");
  const password = `${label.toLowerCase()}-member-2026`;
  await signUpThroughApi(token, { displayName, password }, workerIndex);
  const signedIn = await other.request.post("/api/auth/sign-in/email", {
    data: { email, password },
    headers: { Origin: WEB_ORIGIN },
  });
  expect(signedIn.ok(), await signedIn.text()).toBe(true);
  const accepted = await other.request.post(
    `/api/v1/invitations/by-token/${token}/accept`,
    { data: {}, headers: { Origin: WEB_ORIGIN } },
  );
  expect(accepted.ok(), await accepted.text()).toBe(true);
  return workspace;
}
