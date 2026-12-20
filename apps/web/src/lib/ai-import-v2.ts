import {
  type FauNote,
  isExecutionRowFilled,
  type MatchedBlockV2,
  type ReviewedV2,
  sectionOfRow,
  VALIDATION_SCOPE_KEYS,
} from "@moonx/domain";
import { i18n } from "@moonx/i18n";
import type { EconomicsField, ImportContext } from "@moonx/schemas";
import { sectionKeyText } from "./ai";

// 25 ③ and ④ for a validation or plan (design-spec 6.7): the changes grouped by section
// (by item for a plan), what each group's head says, which groups open first, and what
// ④ says still needs the user.

const t = (key: string, options?: Record<string, unknown>) =>
  i18n.t(key as never, options as never) as unknown as string;

/** One section of ③ (an item of a plan) and its changes. */
export interface ReviewGroup {
  key: string;
  title: string;
  /** Those that change something, the ones to look at first. */
  changed: ReviewedV2[];
  /** Those the reply holds as they are now. */
  unchanged: ReviewedV2[];
}

/** Whether a change needs the user before it is applied as the AI wrote it (design-spec 6.7 ③). */
export const needsAttention = (item: ReviewedV2) =>
  item.fauNote !== null ||
  item.errors.length > 0 ||
  item.isBlocked ||
  item.draft.ignored.length > 0 ||
  item.draft.ignoredFau ||
  item.evidence.notFound.length > 0;

/** The kinds of a section in the order its screen lists them (design-spec 6.7 ③). */
const KIND_ORDER = [
  "research_log_entry",
  "competitor",
  "cost_item",
  "number",
  "assumption",
  "risk",
  "execution_item",
  "question",
] as const;

/**
 * Where a change sits in its section: its rows (those it adds after them, in the
 * reply's numbering), its numbers in 18's order, then its questions in the template's.
 */
function templateOrder(context: ImportContext) {
  const rows = context.rows;
  const rowsOf: Record<string, readonly { id: string }[]> = {
    research_log_entry: rows?.researchLog ?? [],
    competitor: rows?.competitors ?? [],
    cost_item: rows?.costItems ?? [],
    assumption: rows?.assumptions ?? [],
    risk: rows?.risks ?? [],
    execution_item: rows?.executionItems ?? [],
  };
  const numbers = (context.numbers ?? []).map((number) => number.fieldKey);
  const questions = context.questions.map((question) => question.questionKey);
  const AFTER = 1_000_000;
  return (item: ReviewedV2): number => {
    const target = item.draft.target;
    const at = (kind: (typeof KIND_ORDER)[number], index: number) =>
      KIND_ORDER.indexOf(kind) * 10 * AFTER + index;
    switch (target.kind) {
      case "question":
        return at("question", questions.indexOf(target.questionKey));
      case "number":
        return at("number", numbers.indexOf(target.field as never));
      case "row":
        return at(
          target.rowKind,
          (rowsOf[target.rowKind] ?? []).findIndex(
            (row) => row.id === target.rowId,
          ),
        );
      case "new":
        return at(
          target.rowKind,
          AFTER + Number(target.ref.replace(/\D/gu, "") || 0),
        );
    }
  };
}

/** ③'s groups in 13's order (a plan's items by number), those with a change only. */
export function groupReview(
  reviewed: readonly ReviewedV2[],
  context: ImportContext,
): ReviewGroup[] {
  const order =
    context.target.type === "validation"
      ? [...VALIDATION_SCOPE_KEYS]
      : context.sections.map((section) => section.key);
  const place = templateOrder(context);
  return order.flatMap((key) => {
    const items = reviewed
      .filter((item) => item.section === key)
      .toSorted((a, b) => place(a) - place(b));
    const changed = items.filter((item) => item.isChanged || item.isBlocked);
    if (changed.length === 0) return [];
    const section = context.sections.find((s) => s.key === key);
    return [
      {
        key,
        title:
          context.target.type === "validation"
            ? `${sectionKeyText(key)} ${section?.title ?? ""}`.trim()
            : `${key} ${section?.title ?? ""}`.trim(),
        // Those to look at first, then the rest, each in the template's order.
        changed: [
          ...changed.filter(needsAttention),
          ...changed.filter((item) => !needsAttention(item)),
        ],
        unchanged: items.filter((item) => !item.isChanged && !item.isBlocked),
      },
    ];
  });
}

const join = (parts: (string | null)[]) =>
  parts.filter((part): part is string => part !== null).join(" · ");

const nonZero = (count: number, key: string, options = {}) =>
  count === 0 ? null : t(key, { count, ...options });

/** The counts beside a group's title (design-spec 6.7 ③). */
export function groupCount(
  group: ReviewGroup,
  kind: ImportContext["target"]["type"],
): string {
  const items = group.changed;
  const isNew = (item: ReviewedV2) => item.kind === "new";
  const rows = (rowKind: string) =>
    items.filter(
      (item) =>
        (item.draft.target.kind === "row" ||
          item.draft.target.kind === "new") &&
        item.draft.target.rowKind === rowKind,
    );
  if (kind === "business_plan") {
    const execution = rows("execution_item");
    if (execution.length > 0) {
      return join([
        nonZero(execution.filter(isNew).length, "ai:v2.review.count.new"),
        nonZero(
          execution.filter((item) => !isNew(item)).length,
          "ai:v2.review.count.updated",
        ),
      ]);
    }
    const tables = items.filter((item) => item.kind === "table").length;
    const texts = items.length - tables;
    return texts === 0 && tables > 0
      ? join([
          t("ai:v2.review.count.tables", { count: tables }),
          t("ai:v2.review.count.changes", { count: tables }),
        ])
      : t("ai:v2.review.count.changes", { count: items.length });
  }
  switch (group.key) {
    case "03":
    case "04": {
      const list = rows(
        group.key === "03" ? "research_log_entry" : "competitor",
      );
      return join([
        nonZero(list.filter(isNew).length, "ai:v2.review.count.new"),
        nonZero(
          list.filter((item) => !isNew(item)).length,
          "ai:v2.review.count.updated",
        ),
        group.key === "04"
          ? nonZero(
              items.filter((item) => item.kind === "question").length,
              "ai:v2.review.count.patterns",
            )
          : null,
      ]);
    }
    case "05":
      return t("ai:v2.review.count.rows", { count: items.length });
    case "06-08":
      return join([
        nonZero(
          items.filter((item) => item.kind === "number").length,
          "ai:v2.review.count.inputs",
        ),
        nonZero(
          items.filter((item) => item.kind === "question").length,
          "ai:v2.review.count.answers",
        ),
      ]);
    case "09": {
      const assumptions = rows("assumption");
      const risks = rows("risk");
      const text = join([
        nonZero(assumptions.length, "ai:v2.review.count.assumptions"),
        nonZero(risks.length, "ai:v2.review.count.risks"),
      ]);
      return items.every(isNew)
        ? t("ai:v2.review.count.allNew", { text })
        : text;
    }
    default:
      return t("ai:v2.review.count.changes", { count: items.length });
  }
}

/** A group's F/A/U as the AI left it and the Facts it left without evidence. */
export function groupFau(group: ReviewGroup) {
  const states = group.changed.map((item) => item.fauState);
  return {
    fact: states.filter((state) => state === "fact").length,
    assumption: states.filter((state) => state === "assumption").length,
    unknown: states.filter((state) => state === "unknown").length,
    needsEvidence: group.changed.filter(
      (item) => item.fauNote === "no_evidence",
    ).length,
  };
}

/** The words of a F/A/U note under a change (design-spec 6.7 ③). */
export function fauNoteText(note: FauNote, hasSavedValue: boolean): string {
  switch (note) {
    case "no_evidence":
      return t(
        hasSavedValue
          ? "ai:v2.review.notes.noEvidenceSaved"
          : "ai:v2.review.notes.noEvidenceNew",
      );
    case "needs_confidence":
      return t("ai:v2.review.notes.needsConfidence");
    case "unknown_with_value":
      return t("ai:v2.review.notes.unknownWithValue");
    case "unreadable":
      return t("ai:v2.review.notes.unreadable");
    case "none_from_ai":
      return t("ai:v2.review.notes.noneFromAi");
  }
}

/**
 * Where a row of ④ opens (design-spec 6.7 ④): the first thing it names, as 13's Next steps
 * open theirs. A question of 11 (or 15's patterns, 18's WORTH, a plan's sub-item on 21), a
 * cost row of 17, a number of 18, a plan item, or a section of 13 for a row not saved yet.
 */
export type ResultLink =
  | { kind: "question"; sectionKey: string; questionKey: string }
  | { kind: "cost_row"; rowId: string }
  | { kind: "number"; field: EconomicsField }
  | { kind: "plan_item"; itemNo: number; questionKey?: string }
  | { kind: "section"; key: string };

/** Where a change of ③ is to be fixed once applied. */
export function linkOf(item: ReviewedV2, context: ImportContext): ResultLink {
  const target = item.draft.target;
  const isPlan = context.target.type === "business_plan";
  if (target.kind === "question") {
    const question = context.questions.find(
      (q) => q.questionKey === target.questionKey,
    );
    const sectionKey = question?.sectionKey ?? item.section;
    return isPlan
      ? {
          kind: "plan_item",
          itemNo: Number(sectionKey),
          questionKey: target.questionKey,
        }
      : { kind: "question", sectionKey, questionKey: target.questionKey };
  }
  if (target.kind === "number")
    return { kind: "number", field: target.field as EconomicsField };
  if (target.kind === "row" && target.rowKind === "cost_item") {
    return { kind: "cost_row", rowId: target.rowId };
  }
  return isPlan
    ? { kind: "plan_item", itemNo: Number(item.section) }
    : { kind: "section", key: item.section };
}

/** One row of ④'s "Still needs you", in its order (design-spec 6.7 ④). */
export interface StillNeeded {
  kind:
    | "facts_without_evidence"
    | "without_fau"
    | "empty_cost_rows"
    | "items_not_complete"
    | "not_applied"
    | "not_imported";
  count: number;
  /** The things it names, as ③ names them. */
  names: string[];
  /** Where its arrow goes: the first thing it names; none for 4 and 5. */
  first: ResultLink | null;
}

/** A plan item's state after the import, as 20 reads it (P2). */
export interface PlanItemAfter {
  itemNo: number;
  title: string;
  filled: number;
  total: number;
}

/** Values of an execution row's fields after the changes applied to it. */
function rowValuesAfter(
  row: Record<string, unknown>,
  change: ReviewedV2 | undefined,
): Record<string, unknown> {
  if (change === undefined) return row;
  const values = { ...row };
  for (const field of change.fields) {
    if (field.value !== undefined) values[field.key] = field.value;
  }
  return values;
}

/**
 * ④'s "Still needs you" from what ③ left and what the import leaves (design-spec 6.7 ④):
 * the Facts left without evidence, the items left without F/A/U, the cost rows left Empty
 * (a plan's items not complete, those with starting execution rows to fill among them),
 * what was not applied and the blocks not imported. One operation applies all or none, so
 * the X2 read ③ held and the changes applied say what is left; a plan's answered counts
 * are 20's read after the import.
 */
export function stillNeeded(
  reviewed: readonly ReviewedV2[],
  discarded: readonly MatchedBlockV2[],
  context: ImportContext,
  planItems: readonly PlanItemAfter[] | null,
): StillNeeded[] {
  const applied = reviewed.filter(
    (item) => item.draft.apply && item.isChanged && !item.isBlocked,
  );
  const facts = applied.filter((item) => item.fauNote === "no_evidence");
  const withoutFau = applied.filter(
    (item) => item.fauNote !== null && item.fauNote !== "no_evidence",
  );
  const notApplied = reviewed.filter(
    (item) =>
      (item.isChanged || item.isBlocked) &&
      (!item.draft.apply || item.isBlocked),
  );
  const rows: StillNeeded[] = [];
  const push = (
    kind: StillNeeded["kind"],
    names: string[],
    first: ResultLink | null,
  ) => {
    if (names.length > 0) {
      rows.push({ kind, count: names.length, names, first });
    }
  };
  const firstOf = (items: readonly ReviewedV2[]) =>
    items[0] === undefined ? null : linkOf(items[0], context);
  push(
    "facts_without_evidence",
    facts.map((item) => item.label),
    firstOf(facts),
  );
  push(
    "without_fau",
    withoutFau.map((item) => item.label),
    firstOf(withoutFau),
  );
  const changeOf = (rowId: string) =>
    applied.find(
      (item) =>
        item.draft.target.kind === "row" && item.draft.target.rowId === rowId,
    );
  if (context.target.type === "validation") {
    const left = (context.rows?.costItems ?? []).filter((row) => {
      const change = changeOf(row.id);
      return change === undefined
        ? row.classification.state === "empty"
        : change.fauState === "empty";
    });
    const added = applied.filter(
      (item) =>
        item.draft.target.kind === "new" &&
        item.draft.target.rowKind === "cost_item" &&
        item.fauState === "empty",
    );
    push(
      "empty_cost_rows",
      [...left.map((row) => row.name), ...added.map((item) => item.title)],
      left[0] !== undefined
        ? { kind: "cost_row", rowId: left[0].id }
        : added[0] !== undefined
          ? { kind: "section", key: "05" }
          : null,
    );
  } else if (planItems !== null) {
    // Starting rows whose content or due date is still missing, by the item showing them:
    // the plan's completion counts the template's starting rows only, not rows added.
    const toFill = new Map<string, number>();
    for (const row of context.rows?.executionItems ?? []) {
      if (!row.fromPreset) continue;
      const values = rowValuesAfter(
        row as unknown as Record<string, unknown>,
        changeOf(row.id),
      );
      if (isExecutionRowFilled(row.type, values)) continue;
      const section = sectionOfRow(context, "execution_item", row.type);
      if (section !== null) toFill.set(section, (toFill.get(section) ?? 0) + 1);
    }
    const items = planItems.filter(
      (item) =>
        item.filled < item.total ||
        toFill.has(String(item.itemNo).padStart(2, "0")),
    );
    push(
      "items_not_complete",
      items.map((item) => {
        const name = `${String(item.itemNo).padStart(2, "0")} ${item.title}`;
        const count = toFill.get(String(item.itemNo).padStart(2, "0"));
        return count === undefined
          ? `${name} · ${t("ai:v2.result.answered", { filled: item.filled, total: item.total })}`
          : t("ai:v2.result.rowsToFill", { item: name, count });
      }),
      items[0] === undefined
        ? null
        : { kind: "plan_item", itemNo: items[0].itemNo },
    );
  }
  push(
    "not_applied",
    notApplied.map((item) =>
      item.isBlocked
        ? t("ai:v2.result.fewerRows", { item: item.label })
        : item.label,
    ),
    null,
  );
  push(
    "not_imported",
    discarded.map((block) =>
      block.block.id === null
        ? t("ai:v2.result.noId", {
            text: (block.block.body ?? "").split("\n")[0]?.trim() ?? "",
          })
        : `[${block.block.id}]`,
    ),
    null,
  );
  return rows;
}
