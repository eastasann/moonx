import {
  draftOf,
  type MatchedBlockV2,
  matchBlocksV2,
  parseAiReplyV2,
  reviewDrafts,
  rowShortIds,
} from "@moonx/domain";
import type { ImportContext } from "@moonx/schemas";
import { describe, expect, test } from "vitest";
import { contextQuestion, planContext, validationContext } from "../test/ai";
import { executionItem } from "../test/plans";
import { costItem } from "../test/validation";
import { groupCount, groupReview, linkOf, stillNeeded } from "./ai-import-v2";

// ③'s groups and ④'s "Still needs you" (design-spec 6.7 ③④).

const RENT = "11112222-0000-4000-8000-000000000004";
const PERMITS = "11112222-0000-4000-8000-000000000005";
const MILESTONE = "22223333-0000-4000-8000-000000000001";

/** A validation with two template cost rows, both empty. */
const validation = (): ImportContext => {
  const base = validationContext();
  return {
    ...base,
    rows: {
      researchLog: [],
      competitors: [],
      assumptions: [],
      risks: [],
      costItems: [
        {
          ...costItem(RENT, "monthly_fixed", "Rent", {
            templateKey: "monthly.rent",
          }),
          shortId: "CO.MONTHLY.RENT",
        },
        {
          ...costItem(PERMITS, "initial", "Permits / Registration", {
            templateKey: "initial.permits",
          }),
          shortId: "CO.INITIAL.PERMITS",
        },
      ],
      executionItems: [],
    },
  };
};

/** ② and ③ of `text` against `context`, every block where it says. */
function review(text: string, context: ImportContext) {
  const keys = context.sections.map((section) => section.key);
  const matched = matchBlocksV2(parseAiReplyV2(text), context, keys);
  const drafts = matched.flatMap((block) => {
    const draft = draftOf(block, context);
    return draft === null ? [] : [draft];
  });
  return { matched, reviewed: reviewDrafts(context, drafts) };
}

describe("③'s groups", () => {
  test("in 13's order, those that need the user first; the counts by kind", () => {
    const context = validation();
    const { reviewed } = review(
      [
        "## [CO.MONTHLY.RENT]",
        "**Amount:** 24000",
        "**F/A/U:** Assumption (High)",
        "## [V.01.FREQUENCY]",
        "**F/A/U:** Assumption (High)",
        "",
        "Every working day.",
        "## [V.01.WHO]",
        "**F/A/U:** Fact",
        "",
        "Office workers near Lacson St.",
      ].join("\n"),
      context,
    );
    const groups = groupReview(reviewed, context);
    expect(groups.map((group) => group.key)).toEqual(["01", "05"]);
    // WHO is a Fact without evidence: first. FREQUENCY's F/A/U only: no text change.
    expect(groups[0]?.changed.map((item) => item.label)).toEqual([
      "01 · WHO",
      "01 · FREQUENCY",
    ]);
    const costs = groups[1];
    if (costs === undefined) throw new Error("No 05");
    expect(groupCount(costs, "validation")).toBe("1 row");
  });
});

describe("④'s Still needs you", () => {
  test("Facts without evidence, rows left Empty, what was not applied or imported, in that order", () => {
    const context = validation();
    const { matched, reviewed } = review(
      [
        "Some notes with no ID.",
        "## [V.01.WHO]",
        "**F/A/U:** Fact",
        "",
        "Office workers near Lacson St.",
        "## [CO.MONTHLY.RENT]",
        "**Amount:** 24000",
        "**F/A/U:** Assumption (High)",
        "## [V.01.PROBLEM]",
        "**F/A/U:** Assumption (Medium)",
        "",
        "Lunch takes too long.",
      ].join("\n"),
      context,
    );
    // The user unchecked PROBLEM on ③.
    const held = reviewed.map((item) =>
      item.label === "01 · PROBLEM"
        ? { ...item, draft: { ...item.draft, apply: false } }
        : item,
    );
    const discarded = matched.filter(
      (block): block is MatchedBlockV2 => block.target === null,
    );
    const rows = stillNeeded(held, discarded, context, null);
    expect(rows.map(({ kind, names }) => [kind, names])).toEqual([
      ["facts_without_evidence", ["01 · WHO"]],
      ["empty_cost_rows", ["Permits / Registration"]],
      ["not_applied", ["01 · PROBLEM"]],
      ["not_imported", ["“Some notes with no ID.” had no ID"]],
    ]);
    // 1 to 3 open the first they name; 4 and 5 have nowhere in the app to go.
    expect(rows.map((row) => row.first)).toEqual([
      { kind: "question", sectionKey: "01", questionKey: "V.01.WHO" },
      { kind: "cost_row", rowId: PERMITS },
      null,
      null,
    ]);
  });

  test("a plan: items not complete by 20's counts, those with starting rows to fill by the rows", () => {
    const base = planContext();
    const ADDED = "22223333-0000-4000-8000-000000000002";
    const milestones = rowShortIds("execution_item", [
      { id: MILESTONE },
      { id: ADDED },
    ]);
    const context: ImportContext = {
      ...base,
      sections: [
        ...base.sections,
        {
          key: "23",
          title: "Pre-launch Milestones",
          part: "b",
          importable: true,
        },
      ],
      questions: [
        ...base.questions,
        contextQuestion("P.23.1", "Milestones", "Milestones", {
          sectionKey: "23",
          answerType: "execution_view",
          options: { kind: "execution_view", executionType: "milestone" },
          hasFau: false,
          importable: false,
        }),
      ],
      rows: {
        researchLog: [],
        competitors: [],
        assumptions: [],
        risks: [],
        costItems: [],
        executionItems: [
          {
            ...executionItem("milestone", MILESTONE, "Business decision", {
              fromPreset: true,
            }),
            shortId: milestones.get(MILESTONE) as string,
          },
          // A row the user added, empty: the completion counts starting rows only.
          {
            ...executionItem("milestone", ADDED, "Pop-up stall"),
            shortId: milestones.get(ADDED) as string,
          },
        ],
      },
    };
    // The reply gives the milestone its goal and exit condition, but no due date.
    const { reviewed } = review(
      [
        `## [${milestones.get(MILESTONE)}]`,
        "**Goal:** Decide to open the shop.",
        "**Exit Condition:** The agreement is signed.",
      ].join("\n"),
      context,
    );
    const rows = stillNeeded(reviewed, [], context, [
      { itemNo: 1, title: "Executive Summary", filled: 5, total: 6 },
      { itemNo: 23, title: "Pre-launch Milestones", filled: 1, total: 1 },
    ]);
    expect(rows).toEqual([
      {
        kind: "items_not_complete",
        count: 2,
        names: [
          "01 Executive Summary · 5/6 answered",
          "23 Pre-launch Milestones · 1 row to fill",
        ],
        first: { kind: "plan_item", itemNo: 1 },
      },
    ]);
  });

  test("where a change is fixed: 15's patterns, 18's WORTH and numbers, a plan's 21", () => {
    const context = validation();
    const { reviewed } = review(
      ["## [NU.SELLING_PRICE]", "**Value:** 250", "**F/A/U:** Fact"].join("\n"),
      {
        ...context,
        numbers: [
          {
            fieldKey: "selling_price",
            value: null,
            classification: {
              fau: null,
              confidence: null,
              state: "empty",
              evidence: [],
            },
            commentCount: 0,
            lockVersion: 0,
            updatedAt: null,
            updatedBy: null,
            shortId: "NU.SELLING_PRICE",
          },
        ],
      },
    );
    expect(reviewed.map((item) => linkOf(item, context))).toEqual([
      { kind: "number", field: "selling_price" },
    ]);
  });
});
