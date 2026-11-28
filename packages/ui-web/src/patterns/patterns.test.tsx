import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  type ReactNode,
  StrictMode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { ActionButton } from "../components/ActionButton";
import { AppFrame } from "../components/AppFrame";
import { Button } from "../components/Button";
import * as buttonStyles from "../components/Button.css";
import { Checkbox } from "../components/Checkbox";
import { Form } from "../components/Form";
import { QuestionCard } from "../components/QuestionCard";
import { Radio, RadioGroup } from "../components/RadioGroup";
import { Switch } from "../components/Switch";
import { TextArea, TextField } from "../components/TextField";
import { BodyRoomContext } from "../internal/frame";
import { setPhoneWidth, setTabletWidth, settle } from "../test/helpers";
import { CardComparePattern } from "./CardComparePattern";
import { FocusPattern } from "./FocusPattern";
import { HubPattern } from "./HubPattern";
import { ListDetailPattern } from "./ListDetailPattern";
import { PresentationPattern } from "./PresentationPattern";
import { PublicPattern, PublicSection } from "./PublicPattern";
import { QuestionFormPattern } from "./QuestionFormPattern";
import {
  SettingsFieldRow,
  SettingsList,
  SettingsListItem,
  SettingsPattern,
} from "./SettingsPattern";
import { StepsPattern } from "./StepsPattern";
import { WorksheetPattern } from "./WorksheetPattern";

// The layout patterns of design-spec 4.1: what each puts where at each width, and the
// operations they own. Their measured places in a browser are in e2e/components.spec.ts.

const follows = (first: Element, second: Element) =>
  Boolean(
    first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING,
  );

/** A desktop's body beside a docked panel at 1024px: room for neither A, D, F nor I. */
const narrowBody = { hasTwoColumns: false, hasThumbnails: false };

describe("HubPattern (A)", () => {
  const hub = () =>
    render(
      <HubPattern
        header={<h1>Piaya Gift Box</h1>}
        actions={<button type="button">Edit summary</button>}
        primaryAction={<button type="button">Record decision</button>}
        metrics={<p>Metrics</p>}
        blocks={[
          { id: "next", column: "main", content: <p>Next steps</p> },
          { id: "sections", column: "aside", content: <p>Sections</p> },
          { id: "summary", column: "main", content: <p>Summary</p> },
        ]}
      />,
    );
  const block = (name: string) =>
    screen.getByText(name).parentElement as HTMLElement;

  test("desktop: the main action beside the title; each block in its column", () => {
    hub();
    const decide = screen.getByRole("button", { name: "Record decision" });
    const edit = screen.getByRole("button", { name: "Edit summary" });
    expect(decide.parentElement).toBe(edit.parentElement);
    expect(block("Next steps").parentElement).toBe(
      block("Summary").parentElement,
    );
    expect(block("Sections").parentElement).not.toBe(
      block("Next steps").parentElement,
    );
    expect(follows(screen.getByText("Metrics"), block("Next steps"))).toBe(
      true,
    );
  });

  test("tablet: one column whose document order is the listed order", () => {
    setTabletWidth();
    hub();
    // Reading and Tab order follow the document, so it must be the order shown.
    expect(follows(block("Next steps"), block("Sections"))).toBe(true);
    expect(follows(block("Sections"), block("Summary"))).toBe(true);
    expect(block("Next steps").parentElement).toBe(
      block("Sections").parentElement,
    );
    const decide = screen.getByRole("button", { name: "Record decision" });
    expect(decide.parentElement).toBe(
      screen.getByRole("button", { name: "Edit summary" }).parentElement,
    );
  });

  test("desktop beside a docked panel without room: one column, as on a tablet (4.1)", () => {
    render(
      <BodyRoomContext.Provider value={narrowBody}>
        <HubPattern
          header={<h1>Piaya Gift Box</h1>}
          primaryAction={<button type="button">Record decision</button>}
          blocks={[
            { id: "next", column: "main", content: <p>Next steps</p> },
            { id: "sections", column: "aside", content: <p>Sections</p> },
            { id: "summary", column: "main", content: <p>Summary</p> },
          ]}
        />
      </BodyRoomContext.Provider>,
    );
    expect(follows(block("Next steps"), block("Sections"))).toBe(true);
    expect(follows(block("Sections"), block("Summary"))).toBe(true);
    expect(block("Next steps").parentElement).toBe(
      block("Sections").parentElement,
    );
    // The main action stays in the header, as on a tablet.
    expect(
      follows(
        screen.getByRole("button", { name: "Record decision" }),
        screen.getByText("Next steps"),
      ),
    ).toBe(true);
  });

  test("changing arrangement moves the blocks, keeping their state and the focus in them", () => {
    function Counter() {
      const [count, setCount] = useState(0);
      return (
        <button type="button" onClick={() => setCount(count + 1)}>
          Pressed {count}
        </button>
      );
    }
    function Hub() {
      const [room, setRoom] = useState(true);
      return (
        <BodyRoomContext.Provider
          value={{ hasTwoColumns: room, hasThumbnails: room }}
        >
          <button type="button" onClick={() => setRoom(!room)}>
            Toggle room
          </button>
          <HubPattern
            header={<h1>Piaya Gift Box</h1>}
            blocks={[
              { id: "next", column: "main", content: <Counter /> },
              {
                id: "sections",
                column: "aside",
                content: <a href="#market">02 Market</a>,
              },
              { id: "summary", column: "main", content: <p>Summary</p> },
            ]}
          />
        </BodyRoomContext.Provider>
      );
    }
    render(<Hub />);
    const toggle = screen.getByRole("button", { name: "Toggle room" });
    const counter = screen.getByRole("button", { name: "Pressed 0" });
    act(() => counter.click());
    const link = screen.getByRole("link", { name: "02 Market" });
    link.focus();
    act(() => toggle.click());
    // One column in the listed order: the side block between the two main ones.
    expect(follows(block("Pressed 1"), link)).toBe(true);
    expect(follows(link, block("Summary"))).toBe(true);
    expect(block("Pressed 1").parentElement).toBe(
      link.parentElement?.parentElement,
    );
    // The same elements, the counter's state and the focus kept.
    expect(screen.getByRole("button", { name: "Pressed 1" })).toBe(counter);
    expect(screen.getByRole("link", { name: "02 Market" })).toBe(link);
    expect(document.activeElement).toBe(link);
    act(() => toggle.click());
    expect(block("Pressed 1").parentElement).not.toBe(
      link.parentElement?.parentElement,
    );
    expect(document.activeElement).toBe(link);
  });

  test("a block's content is in the page when its own effects first run", () => {
    const seen: boolean[] = [];
    function Measured() {
      const ref = useRef<HTMLParagraphElement>(null);
      useLayoutEffect(() => {
        seen.push(ref.current?.isConnected ?? false);
      }, []);
      return <p ref={ref}>Measured</p>;
    }
    render(
      <StrictMode>
        <HubPattern
          header={<h1>Piaya Gift Box</h1>}
          blocks={[{ id: "measured", column: "aside", content: <Measured /> }]}
        />
      </StrictMode>,
    );
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every(Boolean)).toBe(true);
    // One element per block, even with Strict Mode's second run.
    expect(screen.getAllByText("Measured")).toHaveLength(1);
  });

  test("phone: the main action fixed under the content", () => {
    setPhoneWidth();
    hub();
    const decide = screen.getByRole("button", { name: "Record decision" });
    const edit = screen.getByRole("button", { name: "Edit summary" });
    expect(decide.parentElement).not.toBe(edit.parentElement);
    expect(follows(screen.getByText("Summary"), decide)).toBe(true);
  });

  test("phone: the bottom bar rises by the height the keyboard covers (4.3)", async () => {
    setPhoneWidth();
    const viewport = Object.assign(new EventTarget(), {
      height: window.innerHeight - 300,
      offsetTop: 0,
      width: 390,
    });
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: viewport,
    });
    try {
      hub();
      const bar = screen
        .getByRole("button", { name: "Record decision" })
        .closest("[style]") as HTMLElement;
      // The inset is the one variable the bar's style attribute sets.
      const inset = () =>
        /:\s*(\d+px)/.exec(bar.getAttribute("style") ?? "")?.[1];
      expect(inset()).toBe("300px");
      viewport.height = window.innerHeight;
      viewport.dispatchEvent(new Event("resize"));
      await settle();
      await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
      expect(inset()).toBe("0px");
    } finally {
      Reflect.deleteProperty(window, "visualViewport");
    }
  });
});

describe("FocusPattern (B)", () => {
  test("the material, the fields, then the one main action", () => {
    render(
      <FocusPattern
        header={<h1>Decide</h1>}
        actions={<button type="button">Record decision</button>}
      >
        <p>Material</p>
        <p>Fields</p>
      </FocusPattern>,
    );
    const fields = screen.getByText("Fields");
    expect(follows(screen.getByText("Material"), fields)).toBe(true);
    expect(
      follows(fields, screen.getByRole("button", { name: "Record decision" })),
    ).toBe(true);
  });

  test("2's foot: moonx and the links under the actions", () => {
    render(
      <FocusPattern
        header={<h1>Log in</h1>}
        actions={<button type="button">Log in</button>}
        footerLinks={<a href="/privacy">Privacy Policy</a>}
      >
        <p>Fields</p>
      </FocusPattern>,
    );
    const foot = screen.getByRole("contentinfo");
    expect(foot.textContent).toBe("moonxPrivacy Policy");
    expect(follows(screen.getByRole("button", { name: "Log in" }), foot)).toBe(
      true,
    );
  });

  test("2's foot on a phone: under the form, the actions held at the bottom after it", () => {
    setPhoneWidth();
    render(
      <FocusPattern
        header={<h1>Log in</h1>}
        actions={<button type="button">Log in</button>}
        footerLinks={<a href="/privacy">Privacy Policy</a>}
      >
        <p>Fields</p>
      </FocusPattern>,
    );
    const foot = screen.getByRole("contentinfo");
    expect(follows(screen.getByText("Fields"), foot)).toBe(true);
    expect(follows(foot, screen.getByRole("button", { name: "Log in" }))).toBe(
      true,
    );
  });

  test("no foot without its links (19)", () => {
    render(
      <FocusPattern header={<h1>Decide</h1>}>
        <p>Fields</p>
      </FocusPattern>,
    );
    expect(screen.queryByRole("contentinfo")).toBeNull();
  });
});

describe("a phone's bar of main actions (design-spec 4.3)", () => {
  const fills = buttonStyles.button.classNames.variants.fills.true;
  const actions = (
    <>
      <Button variant="secondary" isQuiet>
        Cancel
      </Button>
      <Button variant="primary">Apply</Button>
    </>
  );

  test("B: Cancel and the main action share the width (s19-decision.html .formbar)", () => {
    setPhoneWidth();
    render(
      <FocusPattern header={<h1>Decide</h1>} actions={actions}>
        <p>Fields</p>
      </FocusPattern>,
    );
    expect(screen.getByRole("button", { name: "Cancel" }).className).toContain(
      fills,
    );
    expect(screen.getByRole("button", { name: "Apply" }).className).toContain(
      fills,
    );
  });

  test("G: the main action takes the width, Cancel its own (s25-import.html .fixbar)", () => {
    setPhoneWidth();
    render(
      <StepsPattern steps={<p>Steps</p>} actions={actions}>
        <p>Content</p>
      </StepsPattern>,
    );
    expect(
      screen.getByRole("button", { name: "Cancel" }).className,
    ).not.toContain(fills);
    expect(screen.getByRole("button", { name: "Apply" }).className).toContain(
      fills,
    );
  });
});

describe("the density a pattern gives what is inside (design-spec 4.4・4.5)", () => {
  const frameOf = (name: string) =>
    screen.getByRole("textbox", { name }).parentElement?.className;
  const buttonOf = (name: string) =>
    screen.getByRole("button", { name }).className;

  test("a spacious pattern makes fields and Buttons L, in a Form or not; a regular one M; ActionButton stays M", () => {
    render(
      <>
        <SettingsPattern
          header={<h1>Account</h1>}
          groups={[
            {
              id: "profile",
              title: "Profile",
              content: (
                <>
                  <TextField label="Name" />
                  <Button>Save name</Button>
                  <ActionButton aria-label="Profile actions">
                    <span>⋯</span>
                  </ActionButton>
                  <Form aria-label="Password form">
                    <TextField label="Password" />
                  </Form>
                </>
              ),
            },
          ]}
        />
        <HubPattern
          header={<h1>Home</h1>}
          blocks={[
            {
              id: "note",
              column: "main",
              content: (
                <>
                  <TextField label="Hub field" />
                  <Button>Hub button</Button>
                </>
              ),
            },
          ]}
        />
        <TextField label="L field" size="L" />
        <TextField label="M field" size="M" />
        <Button size="L">L button</Button>
        <Button size="M">M button</Button>
        <ActionButton aria-label="M action">
          <span>⋯</span>
        </ActionButton>
        <Form density="spacious" aria-label="Spacious form">
          <TextField label="Spacious form field" />
        </Form>
      </>,
    );
    expect(frameOf("Name")).toBe(frameOf("L field"));
    expect(buttonOf("Save name")).toBe(buttonOf("L button"));
    expect(buttonOf("Profile actions")).toBe(buttonOf("M action"));
    // A Form without a density takes the pattern's, spacing and all.
    expect(frameOf("Password")).toBe(frameOf("L field"));
    expect(screen.getByRole("form", { name: "Password form" }).className).toBe(
      screen.getByRole("form", { name: "Spacious form" }).className,
    );
    expect(frameOf("Hub field")).toBe(frameOf("M field"));
    expect(buttonOf("Hub button")).toBe(buttonOf("M button"));
  });

  test("C, G and J are spacious too; Checkbox, Radio and Switch take L in a spacious pattern", () => {
    render(
      <>
        <QuestionFormPattern
          header={<h1>Section</h1>}
          questionIds={["WHO"]}
          currentId="WHO"
          onCurrentChange={() => {}}
          renderQuestion={() => <TextField label="In C" />}
        />
        <StepsPattern
          header={<h1>Import</h1>}
          steps={<ol aria-label="Steps" />}
        >
          <TextField label="In G" />
        </StepsPattern>
        <PublicPattern action={<span />} footerLinks={<span />}>
          <TextField label="In J" />
        </PublicPattern>
        <FocusPattern header={<h1>Decide</h1>}>
          <Checkbox>Box in B</Checkbox>
          <RadioGroup label="Radios in B">
            <Radio value="proceed">Proceed</Radio>
          </RadioGroup>
          <Switch>Switch in B</Switch>
        </FocusPattern>
        <HubPattern
          header={<h1>Home</h1>}
          blocks={[
            {
              id: "choices",
              column: "main",
              content: (
                <>
                  <Checkbox>Box in A</Checkbox>
                  <RadioGroup label="Radios in A">
                    <Radio value="drop">Drop</Radio>
                  </RadioGroup>
                  <Switch>Switch in A</Switch>
                </>
              ),
            },
          ]}
        />
        <TextField label="L field" size="L" />
        <Checkbox size="L">L box</Checkbox>
        <RadioGroup label="L radios" size="L">
          <Radio value="hold">Hold</Radio>
        </RadioGroup>
        <Switch size="L">L switch</Switch>
        <Checkbox size="M">M box</Checkbox>
        <RadioGroup label="M radios" size="M">
          <Radio value="later">Later</Radio>
        </RadioGroup>
        <Switch size="M">M switch</Switch>
      </>,
    );
    for (const name of ["In C", "In G", "In J"]) {
      expect({ name, frame: frameOf(name) }).toEqual({
        name,
        frame: frameOf("L field"),
      });
    }
    const rowOf = (role: "checkbox" | "radio" | "switch", name: string) =>
      screen.getByRole(role, { name }).closest("label")?.className;
    expect(rowOf("checkbox", "Box in B")).toBe(rowOf("checkbox", "L box"));
    expect(rowOf("radio", "Proceed")).toBe(rowOf("radio", "Hold"));
    expect(rowOf("switch", "Switch in B")).toBe(rowOf("switch", "L switch"));
    expect(rowOf("checkbox", "Box in A")).toBe(rowOf("checkbox", "M box"));
    expect(rowOf("radio", "Drop")).toBe(rowOf("radio", "Later"));
    expect(rowOf("switch", "Switch in A")).toBe(rowOf("switch", "M switch"));
    expect(rowOf("checkbox", "L box")).not.toBe(rowOf("checkbox", "M box"));
  });

  test("a size given to a part wins over the pattern's", () => {
    render(
      <>
        <FocusPattern header={<h1>Decide</h1>}>
          <TextField label="Small in B" size="S" />
        </FocusPattern>
        <TextField label="S field" size="S" />
      </>,
    );
    expect(frameOf("Small in B")).toBe(frameOf("S field"));
  });
});

describe("QuestionFormPattern (C)", () => {
  afterEach(() => window.localStorage.clear());

  const ids = ["WHO", "WHY", "PROBLEM"];

  function Form({
    isReadOnly,
    onEnd,
  }: {
    isReadOnly?: boolean;
    onEnd?: () => void;
  }) {
    const [current, setCurrent] = useState<string | null>("WHO");
    return (
      <QuestionFormPattern
        header={<h1>01 Customer & Problem</h1>}
        questionIds={ids}
        currentId={current}
        onCurrentChange={setCurrent}
        isReadOnly={isReadOnly}
        onEnd={onEnd}
        previousSection={<button type="button">Previous section</button>}
        footer={<button type="button">AI</button>}
        nextSection={<button type="button">Next: 02 Market</button>}
        isAnswered={(id) => id === "WHO"}
        renderQuestion={(id, mode) => (
          <QuestionCard
            title={id}
            question={`Question ${id}`}
            mode={mode}
            excerpt={null}
            onFocusRequest={() => setCurrent(id)}
          >
            <TextArea aria-label={`Answer ${id}`} />
          </QuestionCard>
        )}
      />
    );
  }

  test("Focus on: the current question open, the others quiet", () => {
    render(<Form />);
    expect(screen.getByRole("textbox", { name: "Answer WHO" })).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Answer WHY" })).toBeNull();
    expect(screen.getByRole("button", { name: "WHY" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Focus" })).toBeTruthy();
    // The bar: the previous section, AI ▼ and the next section, in that order.
    expect(
      screen
        .getAllByRole("button")
        .map((button) => button.textContent)
        .filter((name) =>
          ["Previous section", "AI", "Next: 02 Market"].includes(name ?? ""),
        ),
    ).toEqual(["Previous section", "AI", "Next: 02 Market"]);
  });

  test("Focus off opens every question, and the device keeps the choice", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Form />);
    const focus = screen.getByRole("switch", { name: "Focus" });
    expect((focus as HTMLInputElement).checked).toBe(true);
    await user.click(focus);
    expect(screen.getAllByRole("textbox")).toHaveLength(3);
    expect(window.localStorage.getItem("moonx:question-form:focus")).toBe(
      "off",
    );
    unmount();
    render(<Form />);
    expect(
      (screen.getByRole("switch", { name: "Focus" }) as HTMLInputElement)
        .checked,
    ).toBe(false);
    expect(screen.getAllByRole("textbox")).toHaveLength(3);
  });

  test("read-only: every question open and no Focus switch (6.2 Viewer)", () => {
    render(<Form isReadOnly />);
    expect(screen.getAllByRole("textbox")).toHaveLength(3);
    expect(screen.queryByRole("switch")).toBeNull();
  });

  test("Ctrl+↓ and Ctrl+↑ move to the next and previous question", async () => {
    const user = userEvent.setup();
    render(<Form />);
    await user.click(screen.getByRole("textbox", { name: "Answer WHO" }));
    await user.keyboard("{Control>}{ArrowDown}{/Control}");
    // The quiet WHY took focus, opened, and gave focus to its answer.
    await settle();
    expect(document.activeElement).toBe(
      screen.getByRole("textbox", { name: "Answer WHY" }),
    );
    await user.keyboard("{Control>}{ArrowUp}{/Control}");
    await settle();
    expect(document.activeElement).toBe(
      screen.getByRole("textbox", { name: "Answer WHO" }),
    );
  });

  test("Ctrl+↓ with Focus off moves to the next answer", async () => {
    const user = userEvent.setup();
    render(<Form />);
    await user.click(screen.getByRole("switch", { name: "Focus" }));
    await user.click(screen.getByRole("textbox", { name: "Answer WHY" }));
    await user.keyboard("{Control>}{ArrowDown}{/Control}");
    expect(document.activeElement).toBe(
      screen.getByRole("textbox", { name: "Answer PROBLEM" }),
    );
  });

  test("phone: one question at a time, ← and → at the bottom", async () => {
    const user = userEvent.setup();
    setPhoneWidth();
    const onEnd = vi.fn();
    render(<Form onEnd={onEnd} />);
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(screen.queryByRole("switch")).toBeNull();
    // AI ▼ stays, under the one question (6.2's AI ▼ is on a phone too); the sections
    // are moved between by the title's ▼ and the completion card, not the footer (4.1 C).
    expect(screen.getByRole("button", { name: "AI" })).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Next: 02 Market" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Previous section" }),
    ).toBeNull();
    // A dot per question, named by its place and whether it is answered; pressing one
    // moves there (6.2).
    expect(
      screen
        .getByRole("button", { name: "Question 1 of 3, answered" })
        .getAttribute("aria-current"),
    ).toBe("step");
    await user.click(screen.getByRole("button", { name: "Question 3 of 3" }));
    expect(
      screen.getByRole("textbox", { name: "Answer PROBLEM" }),
    ).toBeTruthy();
    await user.click(
      screen.getByRole("button", { name: "Question 1 of 3, answered" }),
    );
    const previous = screen.getByRole("button", { name: "Previous question" });
    const next = screen.getByRole("button", { name: "Next question" });
    expect(previous.hasAttribute("disabled")).toBe(true);
    await user.click(next);
    expect(screen.getByRole("textbox", { name: "Answer WHY" })).toBeTruthy();
    await user.click(next);
    await user.click(next);
    expect(onEnd).toHaveBeenCalledOnce();
    await user.click(previous);
    expect(screen.getByRole("textbox", { name: "Answer WHY" })).toBeTruthy();
  });

  test("phone: the completion card takes the last question's place and focus", async () => {
    const user = userEvent.setup();
    setPhoneWidth();
    function Ending() {
      const [current, setCurrent] = useState<string | null>("WHY");
      const [isAtEnd, setAtEnd] = useState(false);
      return (
        <QuestionFormPattern
          header={<h1>Section</h1>}
          questionIds={["WHO", "WHY"]}
          currentId={current}
          onCurrentChange={(id) => {
            setAtEnd(false);
            setCurrent(id);
          }}
          onEnd={() => setAtEnd(true)}
          end={isAtEnd ? <p>01: 1/2 answered</p> : null}
          isAnswered={(id) => id === "WHO"}
          renderQuestion={(id) => <TextArea aria-label={`Answer ${id}`} />}
        />
      );
    }
    render(<Ending />);
    await user.click(screen.getByRole("button", { name: "Next question" }));
    const card = screen.getByText("01: 1/2 answered").closest("li");
    expect(document.activeElement).toBe(card);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Next question" })
        .hasAttribute("disabled"),
    ).toBe(true);
    // No dot is the current one while the card shows.
    expect(document.querySelector("[aria-current]")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Previous question" }));
    expect(screen.getByRole("textbox", { name: "Answer WHY" })).toBeTruthy();
    expect(screen.queryByText("01: 1/2 answered")).toBeNull();
  });

  test("phone: a dot's place is counted as a number past 99, not as a badge's 99+", () => {
    setPhoneWidth();
    const many = Array.from({ length: 120 }, (_, index) => `Q${index + 1}`);
    render(
      <QuestionFormPattern
        header={<h1>Section</h1>}
        questionIds={many}
        currentId="Q100"
        onCurrentChange={() => {}}
        isAnswered={(id) => id === "Q101"}
        renderQuestion={(id) => <TextArea aria-label={`Answer ${id}`} />}
      />,
    );
    expect(
      screen
        .getByRole("button", { name: "Question 100 of 120" })
        .getAttribute("aria-current"),
    ).toBe("step");
    expect(
      screen.getByRole("button", { name: "Question 101 of 120, answered" }),
    ).toBeTruthy();
  });

  test("phone: the footer stays under the one question", () => {
    setPhoneWidth();
    render(
      <QuestionFormPattern
        header={<h1>Section</h1>}
        questionIds={["WHO", "WHY"]}
        currentId={null}
        onCurrentChange={() => {}}
        footer={<button type="button">AI</button>}
        renderQuestion={(id) => (
          <TextArea aria-label={`Answer ${id}`} defaultValue={`About ${id}`} />
        )}
      />,
    );
    expect(screen.getByRole("button", { name: "AI" })).toBeTruthy();
    expect(
      (
        screen.getByRole("textbox", {
          name: "Answer WHO",
        }) as HTMLTextAreaElement
      ).value,
    ).toBe("About WHO");
  });

  test("phone: → shows the next question's own field, not the last one's", async () => {
    const user = userEvent.setup();
    setPhoneWidth();
    function Answers() {
      const [current, setCurrent] = useState<string | null>("WHO");
      return (
        <QuestionFormPattern
          header={<h1>Section</h1>}
          questionIds={["WHO", "WHY"]}
          currentId={current}
          onCurrentChange={setCurrent}
          renderQuestion={(id) => (
            <TextArea
              aria-label={`Answer ${id}`}
              defaultValue={`About ${id}`}
            />
          )}
        />
      );
    }
    render(<Answers />);
    await user.click(screen.getByRole("button", { name: "Next question" }));
    expect(
      (
        screen.getByRole("textbox", {
          name: "Answer WHY",
        }) as HTMLTextAreaElement
      ).value,
    ).toBe("About WHY");
  });

  describe("Ctrl+Alt+↓ and Ctrl+Alt+↑ (4.1 C)", () => {
    const onPlatform = (platform: string) =>
      Object.defineProperty(window.navigator, "platform", {
        configurable: true,
        get: () => platform,
      });
    afterEach(() => {
      Reflect.deleteProperty(window.navigator, "platform");
      Reflect.deleteProperty(window.navigator, "maxTouchPoints");
    });

    test("iPadOS, which reports a Mac: Ctrl+Option is left alone", async () => {
      onPlatform("MacIntel");
      Object.defineProperty(window.navigator, "maxTouchPoints", {
        configurable: true,
        get: () => 5,
      });
      const user = userEvent.setup();
      render(<Form />);
      const who = screen.getByRole("textbox", { name: "Answer WHO" });
      await user.click(who);
      await user.keyboard("{Control>}{Alt>}{ArrowDown}{/Alt}{/Control}");
      await settle();
      expect(document.activeElement).toBe(who);
    });

    test("macOS: Ctrl+Option moves too, as Mission Control takes Ctrl+arrows", async () => {
      onPlatform("MacIntel");
      const user = userEvent.setup();
      render(<Form />);
      await user.click(screen.getByRole("textbox", { name: "Answer WHO" }));
      await user.keyboard("{Control>}{Alt>}{ArrowDown}{/Alt}{/Control}");
      await settle();
      expect(document.activeElement).toBe(
        screen.getByRole("textbox", { name: "Answer WHY" }),
      );
      await user.keyboard("{Control>}{Alt>}{ArrowUp}{/Alt}{/Control}");
      await settle();
      expect(document.activeElement).toBe(
        screen.getByRole("textbox", { name: "Answer WHO" }),
      );
    });

    for (const platform of ["Win32", "Linux x86_64"]) {
      test(`${platform}: Ctrl+Alt is left alone, Ctrl moves`, async () => {
        onPlatform(platform);
        const user = userEvent.setup();
        render(<Form />);
        const who = screen.getByRole("textbox", { name: "Answer WHO" });
        await user.click(who);
        await user.keyboard("{Control>}{Alt>}{ArrowDown}{/Alt}{/Control}");
        await settle();
        expect(document.activeElement).toBe(who);
        await user.keyboard("{Control>}{ArrowDown}{/Control}");
        await settle();
        const why = screen.getByRole("textbox", { name: "Answer WHY" });
        expect(document.activeElement).toBe(why);
        // From the second question there is a previous one to move to, and it stays.
        await user.keyboard("{Control>}{Alt>}{ArrowUp}{/Alt}{/Control}");
        await settle();
        expect(document.activeElement).toBe(why);
      });
    }
  });

  test("Ctrl+Shift+↓ is left to the field (selecting to the paragraph's end)", async () => {
    const user = userEvent.setup();
    render(<Form />);
    await user.click(screen.getByRole("textbox", { name: "Answer WHO" }));
    await user.keyboard("{Control>}{Shift>}{ArrowDown}{/Shift}{/Control}");
    expect(document.activeElement).toBe(
      screen.getByRole("textbox", { name: "Answer WHO" }),
    );
  });

  test("phone, last question, no end: → is off", () => {
    setPhoneWidth();
    render(
      <QuestionFormPattern
        header={<h1>Section</h1>}
        questionIds={["ONE"]}
        currentId="ONE"
        onCurrentChange={() => {}}
        renderQuestion={(id) => <p>{id}</p>}
      />,
    );
    expect(
      screen
        .getByRole("button", { name: "Next question" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });
});

describe("ListDetailPattern (D)", () => {
  function List() {
    const [selected, setSelected] = useState<string | null>("piaya");
    return (
      <ListDetailPattern
        header={<h1>Ideas</h1>}
        list={
          <ul>
            <li>
              <button type="button" onClick={() => setSelected("piaya")}>
                Piaya
              </button>
            </li>
          </ul>
        }
        detail={selected === null ? null : <p>Detail of {selected}</p>}
        listLabel="Ideas"
        onBack={() => setSelected(null)}
        newItem={{ label: "New idea", onPress: () => {} }}
      />
    );
  }

  test("desktop: the title and the new item at the top of the list's pane (s06)", () => {
    render(<List />);
    expect(screen.getByRole("button", { name: "Piaya" })).toBeTruthy();
    expect(screen.getByText("Detail of piaya")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Back to Ideas" })).toBeNull();
    const row = screen.getByRole("button", { name: "New idea" }).parentElement;
    expect(row?.contains(screen.getByRole("heading", { name: "Ideas" }))).toBe(
      true,
    );
    // In the list's pane, over the list, not over the detail.
    const pane = row?.parentElement;
    expect(pane?.contains(screen.getByRole("button", { name: "Piaya" }))).toBe(
      true,
    );
    expect(pane?.contains(screen.getByText("Detail of piaya"))).toBe(false);
  });

  test("tablet: one pane; ← goes back to the list; focus follows the pane", async () => {
    const user = userEvent.setup();
    setTabletWidth();
    render(<List />);
    expect(screen.queryByRole("button", { name: "Piaya" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Back to Ideas" }));
    const piaya = screen.getByRole("button", { name: "Piaya" });
    expect(screen.queryByText(/Detail of/)).toBeNull();
    await user.click(piaya);
    const detail = screen.getByText("Detail of piaya").parentElement;
    // The list item that had focus went with the list: the detail takes it.
    expect(document.activeElement).toBe(detail);
    await user.click(screen.getByRole("button", { name: "Back to Ideas" }));
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Piaya" }),
    );
  });

  test("phone in AppFrame: the header's ← goes back to the list, the only ←", async () => {
    const user = userEvent.setup();
    setPhoneWidth();
    render(
      <AppFrame sideNav={null} tabBar={null}>
        <List />
      </AppFrame>,
    );
    const back = screen.getAllByRole("button", { name: "Back to Ideas" });
    expect(back).toHaveLength(1);
    expect(document.querySelector("header")?.contains(back[0] as Node)).toBe(
      true,
    );
    await user.click(back[0] as HTMLElement);
    // The ← went with the detail: focus is on the list, not lost.
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Piaya" }),
    );
    // Back on the list, the header has nothing left to show.
    expect(document.querySelector("header")).toBeNull();
  });

  test("phone: the new item floats after the list, with the list only", async () => {
    const user = userEvent.setup();
    setPhoneWidth();
    render(<List />);
    expect(screen.queryByRole("button", { name: "New idea" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Back to Ideas" }));
    const action = screen.getByRole("button", { name: "New idea" });
    expect(follows(screen.getByRole("list"), action)).toBe(true);
  });

  test("a disabled new item (offline, 6.0.6) stays in place and cannot be pressed: the phone's + and the desktop's Button", async () => {
    const user = userEvent.setup();
    const onPress = vi.fn();
    const ideas = (
      <ListDetailPattern
        header={<h1>Ideas</h1>}
        list={<ul />}
        detail={null}
        listLabel="Ideas"
        onBack={() => {}}
        newItem={{ label: "New idea", onPress, isDisabled: true }}
      />
    );
    const { unmount } = render(ideas);
    const button = screen.getByRole("button", { name: "New idea" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    await user.click(button);
    unmount();
    setPhoneWidth();
    render(ideas);
    const floating = screen.getByRole("button", { name: "New idea" });
    expect(floating.hasAttribute("data-disabled")).toBe(true);
    expect((floating as HTMLButtonElement).disabled).toBe(true);
    await user.click(floating);
    expect(onPress).not.toHaveBeenCalled();
  });

  test("desktop beside a docked panel without room: one pane, as on a tablet (4.1)", async () => {
    const user = userEvent.setup();
    render(
      <BodyRoomContext.Provider value={narrowBody}>
        <List />
      </BodyRoomContext.Provider>,
    );
    expect(screen.queryByRole("button", { name: "Piaya" })).toBeNull();
    expect(screen.getByText("Detail of piaya")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Back to Ideas" }));
    expect(screen.getByRole("button", { name: "Piaya" })).toBeTruthy();
    expect(screen.queryByText(/Detail of/)).toBeNull();
    // The new item stays at the end of the header, where a tablet has it.
    expect(screen.getByRole("button", { name: "New idea" })).toBeTruthy();
  });

  test("tabs (16): under the title, the selected list in their panel, the detail outside them", async () => {
    const user = userEvent.setup();
    function Tabbed() {
      const [tab, setTab] = useState("assumptions");
      return (
        <ListDetailPattern
          header={<h1>Assumptions & Risks</h1>}
          tabs={{
            "aria-label": "Lists",
            items: [
              { id: "assumptions", label: "Assumptions" },
              { id: "risks", label: "Risks" },
            ],
            selectedKey: tab,
            onSelectionChange: setTab,
          }}
          list={<p>{`List of ${tab}`}</p>}
          detail={<p>Detail</p>}
          listLabel="Lists"
          onBack={() => {}}
        />
      );
    }
    render(<Tabbed />);
    const risks = screen.getByRole("tab", { name: "Risks" });
    expect(screen.getByRole("tabpanel").textContent).toBe(
      "List of assumptions",
    );
    expect(
      screen.getByRole("tabpanel").contains(screen.getByText("Detail")),
    ).toBe(false);
    await user.click(risks);
    const panel = screen.getByRole("tabpanel");
    expect(panel.textContent).toBe("List of risks");
    // The selected tab names the panel that is there.
    expect(risks.getAttribute("aria-controls")).toBe(panel.id);
  });

  test("no detail area (8): the list alone", () => {
    render(
      <ListDetailPattern
        hasDetail={false}
        header={<h1>Notifications</h1>}
        list={<p>Notifications list</p>}
      />,
    );
    expect(screen.getByText("Notifications list")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("CardComparePattern (E)", () => {
  function Compare() {
    const [view, setView] = useState<"cards" | "table">("cards");
    return (
      <CardComparePattern
        header={<h1>Competitors</h1>}
        view={view}
        onViewChange={setView}
        cards={<p>Cards</p>}
        table={<p>Table</p>}
      />
    );
  }

  test("the notice sits above the title's line", () => {
    render(
      <CardComparePattern
        notice={<p>This idea is archived</p>}
        header={<h1>Competitors</h1>}
        view="cards"
        onViewChange={() => {}}
        cards={<p>Cards</p>}
        table={<p>Table</p>}
      />,
    );
    expect(
      follows(
        screen.getByText("This idea is archived"),
        screen.getByRole("heading", { name: "Competitors" }),
      ),
    ).toBe(true);
  });

  test("Cards / Table switches between the cards and the table", async () => {
    const user = userEvent.setup();
    render(<Compare />);
    const group = screen.getByRole("radiogroup", { name: "View" });
    expect(screen.getByText("Cards", { selector: "p" })).toBeTruthy();
    await user.click(within(group).getByRole("radio", { name: "Table" }));
    expect(screen.getByText("Table", { selector: "p" })).toBeTruthy();
    expect(screen.queryByText("Cards", { selector: "p" })).toBeNull();
  });

  test("phone: the cards only, no switch", () => {
    setPhoneWidth();
    render(
      <CardComparePattern
        header={<h1>Competitors</h1>}
        primaryAction={<button type="button">Add competitor</button>}
        view="table"
        onViewChange={() => {}}
        cards={<p>Cards</p>}
        table={<p>Table</p>}
      />,
    );
    expect(screen.queryByRole("radiogroup")).toBeNull();
    // The new item stays in place under the title, not fixed to the bottom (4.3).
    expect(
      follows(
        screen.getByRole("button", { name: "Add competitor" }),
        screen.getByText("Cards"),
      ),
    ).toBe(true);
    expect(screen.getByText("Cards")).toBeTruthy();
    expect(screen.queryByText("Table")).toBeNull();
  });
});

describe("WorksheetPattern (F)", () => {
  const worksheet = () =>
    render(
      <WorksheetPattern
        header={<h1>05 Costs</h1>}
        inputs={<p>Inputs</p>}
        results={<p>Totals in full</p>}
        resultsTitle="Totals"
        summary={<span>Startup ₱19,500</span>}
      />,
    );

  test("desktop: the results beside the inputs, no summary bar", () => {
    worksheet();
    const results = screen.getByRole("complementary", { name: "Totals" });
    // The card's small heading names it, then the results.
    expect(
      within(results).getByRole("heading", { level: 2, name: "Totals" }),
    ).toBeTruthy();
    expect(within(results).getByText("Totals in full")).toBeTruthy();
    expect(screen.queryByText("Startup ₱19,500")).toBeNull();
  });

  for (const [width, setWidth] of [
    ["tablet", setTabletWidth],
    ["phone", setPhoneWidth],
  ] as const) {
    test(`${width}: the summary bar opens the results`, async () => {
      const user = userEvent.setup();
      setWidth();
      worksheet();
      expect(screen.queryByText("Totals in full")).toBeNull();
      const summary = screen.getByRole("button", { name: /Startup ₱19,500/ });
      expect(summary.getAttribute("aria-expanded")).toBe("false");
      await user.click(summary);
      await settle();
      const dialog = await screen.findByRole("dialog", { name: "Totals" });
      expect(within(dialog).getByText("Totals in full")).toBeTruthy();
    });
  }
});

test("WorksheetPattern: on a desktop beside a docked panel without room, the summary bar opens a drawer", async () => {
  const user = userEvent.setup();
  render(
    <BodyRoomContext.Provider value={narrowBody}>
      <WorksheetPattern
        inputs={<p>Inputs</p>}
        results={<p>Totals in full</p>}
        resultsTitle="Totals"
        summary={<span>Startup ₱19,500</span>}
      />
    </BodyRoomContext.Provider>,
  );
  expect(screen.queryByRole("complementary", { name: "Totals" })).toBeNull();
  await user.click(screen.getByRole("button", { name: /Startup/ }));
  await settle();
  // Modal, as on a tablet: the docked panel holds the column at the right.
  const dialog = await screen.findByRole("dialog", { name: "Totals" });
  expect(within(dialog).getByText("Totals in full")).toBeTruthy();
});

test("WorksheetPattern: a drawer left open closes on a desktop and stays closed", async () => {
  const user = userEvent.setup();
  setTabletWidth();
  render(
    <WorksheetPattern
      inputs={<p>Inputs</p>}
      results={<p>Totals in full</p>}
      resultsTitle="Totals"
      summary={<span>Startup ₱19,500</span>}
    />,
  );
  await user.click(screen.getByRole("button", { name: /Startup/ }));
  await screen.findByRole("dialog", { name: "Totals" });
  act(() => window.happyDOM.setViewport({ width: 1280, height: 900 }));
  await settle();
  expect(screen.queryByRole("dialog")).toBeNull();
  setTabletWidth();
  await settle();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(
    screen
      .getByRole("button", { name: /Startup/ })
      .getAttribute("aria-expanded"),
  ).toBe("false");
});

describe("StepsPattern (G)", () => {
  test("steps, content, each question's frame with its two sides, then the step's buttons", () => {
    render(
      <StepsPattern
        header={<h1>Import from AI</h1>}
        steps={<ol aria-label="Steps" />}
        comparisons={[
          {
            id: "who",
            code: "01 · WHO",
            question: "Who pays?",
            meta: "Updated by Kenji just now",
            before: <p>Current</p>,
            after: <p>From AI</p>,
          },
          {
            id: "why",
            code: "01 · WHY",
            question: "Why them?",
            before: <p>Current why</p>,
            after: <p>From AI why</p>,
          },
        ]}
        actions={<button type="button">Apply</button>}
        note="Each change is saved in history as an AI import."
      >
        <p>Review</p>
      </StepsPattern>,
    );
    const steps = screen.getByRole("list", { name: "Steps" });
    expect(follows(steps, screen.getByText("Review"))).toBe(true);
    const who = screen.getByRole("region", { name: "01 · WHO Who pays?" });
    expect(within(who).getByText("Updated by Kenji just now")).toBeTruthy();
    expect(
      follows(
        within(who).getByText("Current"),
        within(who).getByText("From AI"),
      ),
    ).toBe(true);
    expect(
      follows(who, screen.getByRole("region", { name: "01 · WHY Why them?" })),
    ).toBe(true);
    // The note leads the bar, before its buttons.
    const note = screen.getByText(
      "Each change is saved in history as an AI import.",
    );
    expect(follows(screen.getByText("From AI why"), note)).toBe(true);
    expect(follows(note, screen.getByRole("button", { name: "Apply" }))).toBe(
      true,
    );
  });

  test("phone: the note at the end of the content, not in the bar", () => {
    setPhoneWidth();
    render(
      <StepsPattern
        steps={<ol aria-label="Steps" />}
        actions={<button type="button">Apply</button>}
        note="Saved in history."
      >
        <p>Review</p>
      </StepsPattern>,
    );
    const note = screen.getByText("Saved in history.");
    expect(follows(screen.getByText("Review"), note)).toBe(true);
    expect(
      note.closest("p")?.parentElement?.contains(screen.getByText("Review")),
    ).toBe(true);
  });
});

describe("StepsPattern (G) moving between steps in place", () => {
  function Flow() {
    const [step, setStep] = useState("one");
    return (
      <StepsPattern
        steps={<ol aria-label="Steps" />}
        focusKey={step}
        actions={
          step === "one" ? (
            <Button variant="primary" onPress={() => setStep("two")}>
              Next
            </Button>
          ) : (
            <Button variant="secondary" onPress={() => setStep("one")}>
              Back
            </Button>
          )
        }
      >
        <p>{step === "one" ? "First step" : "Second step"}</p>
      </StepsPattern>
    );
  }

  test("a new step takes focus at the start of its content and the page back to its top; opening does not", async () => {
    const user = userEvent.setup();
    const scrollTo = vi.fn();
    vi.stubGlobal("scrollTo", scrollTo);
    render(<Flow />);
    const content = screen.getByText("First step").parentElement;
    expect(document.activeElement).not.toBe(content);
    expect(scrollTo).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Next" }));
    // The button that moved on is gone; focus is where the new step starts.
    expect(document.activeElement).toBe(
      screen.getByText("Second step").parentElement,
    );
    expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
    vi.unstubAllGlobals();
  });
});

describe("SettingsPattern (H)", () => {
  test("each group a region named by its heading", () => {
    render(
      <SettingsPattern
        header={<h1>Account</h1>}
        groups={[
          { id: "profile", title: "Profile", content: <p>Name</p> },
          { id: "display", title: "Display", content: <p>Theme</p> },
        ]}
      />,
    );
    const profile = screen.getByRole("region", { name: "Profile" });
    expect(
      within(profile).getByRole("heading", { level: 2, name: "Profile" }),
    ).toBeTruthy();
    expect(within(profile).getByText("Name")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Display" })).toBeTruthy();
  });

  test("an invitation's email may break only after its @ and dots", () => {
    render(
      <SettingsList aria-label="Invitations">
        <SettingsListItem
          title="new.member@bcdx.example"
          description="Member · sent Oct 9"
          actions={<button type="button">Resend</button>}
        />
      </SettingsList>,
    );
    const item = screen.getByRole("listitem");
    const title = within(item).getByText(
      (_, node) => node?.textContent === "new.member@bcdx.example",
      { selector: "span" },
    );
    expect(title.querySelectorAll("wbr")).toHaveLength(3);
    expect(item.textContent).toContain("new.member@bcdx.example");
  });

  test("a field row keeps its fields and button in their order (s09's invitation)", () => {
    render(
      <SettingsFieldRow>
        <TextField aria-label="Email to invite" />
        <TextField aria-label="Role" />
        <button type="button">Send invitation</button>
      </SettingsFieldRow>,
    );
    expect(
      follows(
        screen.getByRole("textbox", { name: "Email to invite" }),
        screen.getByRole("button", { name: "Send invitation" }),
      ),
    ).toBe(true);
  });
});

describe("PresentationPattern (I)", () => {
  const slideList = [
    { id: "title", title: "Title", thumbnail: <p>Mini title</p> },
    { id: "problem", title: "Problem", thumbnail: <p>Mini problem</p> },
    { id: "model", title: "Business model", thumbnail: <p>Mini model</p> },
  ];
  function Deck() {
    const [current, setCurrent] = useState("problem");
    return (
      <PresentationPattern
        header={<h1>Pitch Deck</h1>}
        primaryAction={<button type="button">Download PDF</button>}
        slides={slideList}
        currentId={current}
        onCurrentChange={setCurrent}
        slide={<p>Slide {current}</p>}
        notes={<p>Notes</p>}
      />
    );
  }

  test("desktop and tablet: the numbered thumbnails, the slide and its notes", async () => {
    const user = userEvent.setup();
    setTabletWidth();
    render(<Deck />);
    const list = screen.getByRole("listbox", { name: "Slides" });
    const option = within(list).getByRole("option", { name: "2 Problem" });
    expect(option.getAttribute("aria-selected")).toBe("true");
    expect(
      follows(screen.getByText("Slide problem"), screen.getByText("Notes")),
    ).toBe(true);
    // The main action on the tools' line, before the slides.
    expect(
      follows(screen.getByRole("button", { name: "Download PDF" }), list),
    ).toBe(true);
    await user.click(
      within(list).getByRole("option", { name: "3 Business model" }),
    );
    expect(screen.getByText("Slide model")).toBeTruthy();
  });

  test("the notices above the slide's links; while loading, only the tools' line is in reach", () => {
    setTabletWidth();
    const { rerender } = render(
      <PresentationPattern
        header={<h1>Pitch Deck</h1>}
        tools={<button type="button">Five-minute</button>}
        slides={slideList}
        currentId="title"
        onCurrentChange={() => {}}
        notices={<p>Too long</p>}
        slideTools={<a href="#source">Edit source</a>}
        slide={<p>Slide title</p>}
      />,
    );
    expect(
      follows(
        screen.getByText("Too long"),
        screen.getByRole("link", { name: "Edit source" }),
      ),
    ).toBe(true);
    expect(
      screen.getByRole("listbox", { name: "Slides" }).closest("[inert]"),
    ).toBeNull();
    rerender(
      <PresentationPattern
        header={<h1>Pitch Deck</h1>}
        tools={<button type="button">Five-minute</button>}
        slides={slideList}
        currentId="title"
        onCurrentChange={() => {}}
        slide={<p>Slide title</p>}
        isLoading
      />,
    );
    expect(
      screen.getByRole("button", { name: "Five-minute" }).closest("[inert]"),
    ).toBeNull();
    expect(screen.getByText("Slide title").closest("[inert]")).not.toBeNull();
    expect(screen.getByText("Mini title").closest("[inert]")).not.toBeNull();
  });

  test("desktop beside a docked panel without room: the slide alone, as on a phone (4.1)", async () => {
    const user = userEvent.setup();
    render(
      <BodyRoomContext.Provider value={narrowBody}>
        <Deck />
      </BodyRoomContext.Provider>,
    );
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByText("2 / 3")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Next slide" }));
    expect(screen.getByText("Slide model")).toBeTruthy();
  });

  test("a slide's place is counted as a number past 99, not as a badge's 99+", () => {
    const many = Array.from({ length: 120 }, (_, index) => ({
      id: `s${index + 1}`,
      title: `Slide ${index + 1}`,
      thumbnail: null,
    }));
    const deck = (
      <PresentationPattern
        header={<h1>Pitch Deck</h1>}
        slides={many}
        currentId="s100"
        onCurrentChange={() => {}}
        slide={<p>Slide s100</p>}
      />
    );
    const { unmount } = render(
      <BodyRoomContext.Provider value={narrowBody}>
        {deck}
      </BodyRoomContext.Provider>,
    );
    expect(screen.getByText("100 / 120")).toBeTruthy();
    unmount();
    setTabletWidth();
    render(deck);
    expect(
      within(screen.getByRole("listbox", { name: "Slides" })).getByRole(
        "option",
        { name: "100 Slide 100" },
      ),
    ).toBeTruthy();
  });

  test("a body with room for I but not for two columns keeps the thumbnails", () => {
    render(
      <BodyRoomContext.Provider
        value={{ hasTwoColumns: false, hasThumbnails: true }}
      >
        <Deck />
      </BodyRoomContext.Provider>,
    );
    expect(screen.getByRole("listbox", { name: "Slides" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Next slide" })).toBeNull();
  });

  test("changing arrangement moves focus from the thumbnails to the previous and next, and back", async () => {
    const user = userEvent.setup();
    function Narrowing({ deck }: { deck: ReactNode }) {
      const [room, setRoom] = useState(true);
      return (
        <BodyRoomContext.Provider
          value={{ hasTwoColumns: room, hasThumbnails: room }}
        >
          <button type="button" onClick={() => setRoom(!room)}>
            Toggle room
          </button>
          {deck}
        </BodyRoomContext.Provider>
      );
    }
    const { unmount } = render(
      <StrictMode>
        <Narrowing deck={<Deck />} />
      </StrictMode>,
    );
    const toggle = () =>
      act(async () => {
        screen.getByRole("button", { name: "Toggle room" }).click();
      });
    await user.click(screen.getByRole("option", { name: "1 Title" }));
    await toggle();
    // On the first slide only Next can be pressed.
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Next slide" }),
    );
    await toggle();
    expect(document.activeElement).toBe(
      screen.getByRole("option", { name: "1 Title" }),
    );
    // Focus outside what goes is left where it is.
    screen.getByRole("button", { name: "Toggle room" }).focus();
    await toggle();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Toggle room" }),
    );
    // Focus lost for another reason earlier is not taken back by a later change: from the
    // thumbnails, and from the previous and next.
    await toggle();
    screen.getByRole("option", { name: "2 Problem" }).focus();
    (document.activeElement as HTMLElement).blur();
    await toggle();
    expect(document.activeElement).toBe(document.body);
    await toggle();
    screen.getByRole("option", { name: "1 Title" }).focus();
    await toggle();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Next slide" }),
    );
    (document.activeElement as HTMLElement).blur();
    await toggle();
    expect(document.activeElement).toBe(document.body);
    unmount();

    // A deck of one slide: neither button can be pressed, so the slide's column takes it.
    render(
      <Narrowing
        deck={
          <PresentationPattern
            header={<h1>Pitch Deck</h1>}
            slides={[slideList[0] as (typeof slideList)[number]]}
            currentId="title"
            onCurrentChange={() => {}}
            slide={<p>Only slide</p>}
          />
        }
      />,
    );
    await user.click(screen.getByRole("option", { name: "1 Title" }));
    await toggle();
    expect(document.activeElement).toBe(
      screen.getByText("Only slide").parentElement,
    );
  });

  test("phone: the slide on screen alone, with the previous and next under it", async () => {
    const user = userEvent.setup();
    setPhoneWidth();
    render(<Deck />);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByText("2 / 3")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Next slide" }));
    expect(screen.getByText("Slide model")).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Next slide" })
        .hasAttribute("disabled"),
    ).toBe(true);
    await user.click(screen.getByRole("button", { name: "Previous slide" }));
    expect(screen.getByText("Slide problem")).toBeTruthy();
    expect(
      follows(screen.getByText("Slide problem"), screen.getByText("Notes")),
    ).toBe(true);
    // In place, beside the tools: not fixed to the bottom (4.3).
    expect(
      follows(
        screen.getByRole("button", { name: "Download PDF" }),
        screen.getByText("Slide problem"),
      ),
    ).toBe(true);
  });
});

describe("PublicPattern (J)", () => {
  test("the crescent and moonx with Log in, the sections, the foot with its links", () => {
    render(
      <PublicPattern
        action={<a href="/login">Log in</a>}
        footerLinks={<a href="/privacy">Privacy</a>}
      >
        <PublicSection layout="hero" aside={<p>Example</p>}>
          <h1>Start a local business</h1>
        </PublicSection>
        <PublicSection layout="close" action={<a href="/login">Log in now</a>}>
          <p>By invitation</p>
        </PublicSection>
      </PublicPattern>,
    );
    const heading = screen.getByRole("heading", { level: 1 });
    expect(follows(screen.getByRole("link", { name: "Log in" }), heading)).toBe(
      true,
    );
    expect(follows(heading, screen.getByText("Example"))).toBe(true);
    expect(
      follows(
        screen.getByText("By invitation"),
        screen.getByRole("link", { name: "Log in now" }),
      ),
    ).toBe(true);
    expect(
      follows(
        screen.getByRole("link", { name: "Log in now" }),
        screen.getByRole("link", { name: "Privacy" }),
      ),
    ).toBe(true);
    expect(screen.getAllByText("moonx")).toHaveLength(2);
  });
});
