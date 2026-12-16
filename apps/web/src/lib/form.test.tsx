import { FieldApi, FormApi } from "@tanstack/react-form";
import { afterEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { resetAsDrawn } from "./form";

const required = z.string().min(1);

/**
 * A form as useAppForm draws one: mounted with its own onMount check and three fields, one
 * checked by a schema, one by a function and one not at all.
 */
function drawnForm() {
  const form = new FormApi({
    defaultValues: { schema: "", fn: "", free: "" },
    validators: {
      onMount: ({ value }) => (value.free === "" ? "free is empty" : undefined),
    },
  });
  form.mount();
  const schema = new FieldApi({
    form,
    name: "schema",
    validators: { onMount: required },
  });
  const fn = new FieldApi({
    form,
    name: "fn",
    validators: {
      onMount: ({ value }) => (value === "" ? "fn is empty" : undefined),
    },
  });
  const free = new FieldApi({ form, name: "free" });
  for (const field of [schema, fn, free]) field.mount();
  return { form, schema, fn, free };
}

/** The form element resetAsDrawn looks for the focus in, with a field and a button. */
function formElement() {
  const element = document.createElement("form");
  element.id = "sent-form";
  element.innerHTML =
    '<input name="first" /><input name="second" /><button type="submit">Send</button>';
  document.body.append(element);
  return element;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("resetAsDrawn", () => {
  test("empties the form and checks it again as when first drawn, the fields untouched", () => {
    const { form, schema, fn, free } = drawnForm();
    expect(form.state.canSubmit).toBe(false);
    for (const field of [schema, fn, free]) field.handleChange("filled");
    expect(form.state.canSubmit).toBe(true);

    resetAsDrawn(form, "no-such-form");

    expect(form.state.values).toEqual({ schema: "", fn: "", free: "" });
    expect(form.state.canSubmit).toBe(false);
    expect(schema.state.meta.errorMap.onMount).toBeDefined();
    expect(fn.state.meta.errorMap.onMount).toBe("fn is empty");
    expect(free.state.meta.errorMap.onMount).toBeUndefined();
    expect(form.state.errorMap.onMount).toBe("free is empty");
    for (const field of [schema, fn, free]) {
      expect(field.state.meta.isTouched).toBe(false);
    }
  });

  test("typing again lets the form be sent", () => {
    const { form, schema, fn, free } = drawnForm();
    resetAsDrawn(form, "no-such-form");
    for (const field of [schema, fn, free]) field.handleChange("again");
    expect(form.state.canSubmit).toBe(true);
  });

  test("moves the focus from the form's button to its first field", () => {
    const element = formElement();
    element.querySelector("button")?.focus();
    resetAsDrawn(drawnForm().form, element.id);
    expect(document.activeElement).toBe(element.querySelector("input"));
  });

  test("moves a focus that fell to the page to the first field", () => {
    const element = formElement();
    resetAsDrawn(drawnForm().form, element.id);
    expect(document.activeElement).toBe(element.querySelector("input"));
  });

  test("leaves a focus the user took elsewhere where it is", () => {
    const element = formElement();
    const elsewhere = document.createElement("input");
    document.body.append(elsewhere);
    elsewhere.focus();
    resetAsDrawn(drawnForm().form, element.id);
    expect(document.activeElement).toBe(elsewhere);
  });
});
