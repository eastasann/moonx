import { i18n, LOCALE } from "@moonx/i18n";
import {
  AI_EXPORT_FORMAT,
  AI_REPLY_FORMAT,
  type ImportContext,
} from "@moonx/schemas";
import { aiLabels } from "./ai-export";
import { scopeKeyOfQuestionSection } from "./ai-export-v2";
import { isEmptyText, labelKey } from "./ai-fields";
import {
  type AiRowKind,
  type ParsedAiId,
  parseAiId,
  rowsStartingWith,
} from "./ai-ids";
import { isQuestionShown } from "./validation";

// What 25 reads of a v2 reply for a validation or plan (design-spec 6.7 ①②), on the
// client: the blocks of a Markdown or JSON reply, each with its fields as written, and
// where each goes. Reading the fields' values is ai-fields.ts's; X3 checks again.

/** One block of a v2 reply, its fields still as written. */
export interface ReplyBlockV2 {
  /** Its place among the reply's blocks. */
  index: number;
  /** The ID it is headed by, upper-cased; null for text outside any block. */
  id: string | null;
  /** `**Label:** value` lines in order, a value continuing on the lines below it. */
  fields: { label: string; value: string }[];
  /**
   * A question's answer: under Current answer in an export pasted back, else what follows
   * the fields. Undefined when the block gives none (a JSON item without `text`).
   */
  body: string | undefined;
  /** The first Markdown table of the block, or a JSON table's rows by column label. */
  table: { columns: string[]; rows: string[][] } | null;
  /** A JSON item's value of a number. */
  value?: string | number | null;
}

/** A v2 reply split into blocks, and the format it was read as. */
export interface ParsedReplyV2 {
  format: "markdown" | "json";
  blocks: ReplyBlockV2[];
}

const normalizeId = (id: string) => {
  const trimmed = id.trim().toUpperCase();
  return trimmed === "" ? null : trimmed;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A JSON value as a field's text: lists joined by commas, numbers as written. */
const jsonText = (value: unknown): string => {
  if (value === null || value === undefined) return aiLabels().empty;
  if (Array.isArray(value)) return value.map(jsonText).join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
};

const jsonFields = (item: Record<string, unknown>) => {
  const fields: { label: string; value: string }[] = [];
  if (isRecord(item.fields)) {
    for (const [label, value] of Object.entries(item.fields)) {
      fields.push({ label, value: jsonText(value) });
    }
  }
  if (typeof item.fau === "string") {
    const confidence =
      typeof item.confidence === "string" && item.confidence.trim() !== ""
        ? ` (${item.confidence})`
        : "";
    fields.push({ label: aiLabels().fau, value: `${item.fau}${confidence}` });
  }
  if (Array.isArray(item.evidence) && item.evidence.length > 0) {
    fields.push({
      label: aiLabels().evidence,
      value: item.evidence.map((piece) => jsonText(piece)).join("; "),
    });
  }
  return fields;
};

function jsonTable(rows: unknown): { columns: string[]; rows: string[][] } {
  const list = (Array.isArray(rows) ? rows : []).filter(isRecord);
  const columns = [...new Set(list.flatMap((row) => Object.keys(row)))];
  return {
    columns,
    rows: list.map((row) =>
      columns.map((column) =>
        row[column] === null || row[column] === undefined
          ? ""
          : jsonText(row[column]),
      ),
    ),
  };
}

/** A `moonx-reply` (version 1 or 2) or `moonx-export` JSON as blocks, or null for neither. */
function parseJson(text: string): ReplyBlockV2[] | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(data)) return null;
  const items = (list: unknown) =>
    (Array.isArray(list) ? list : []).filter(isRecord);
  const idOf = (item: Record<string, unknown>) =>
    typeof item.id === "string" ? normalizeId(item.id) : null;
  const blocks: Omit<ReplyBlockV2, "index">[] = [];
  if (data.format === AI_REPLY_FORMAT) {
    for (const item of items(data.answers)) {
      blocks.push({
        id: idOf(item),
        fields: jsonFields(item),
        body:
          item.text === undefined
            ? undefined
            : item.text === null
              ? ""
              : jsonText(item.text),
        table: null,
      });
    }
    for (const item of items(data.rows)) {
      blocks.push({
        id: idOf(item),
        fields: jsonFields(item),
        body: undefined,
        table: null,
      });
    }
    for (const item of items(data.numbers)) {
      const value = item.value;
      blocks.push({
        id: idOf(item),
        fields: jsonFields(item),
        body: undefined,
        table: null,
        value:
          typeof value === "number" || typeof value === "string" ? value : null,
      });
    }
    for (const item of items(data.tables)) {
      blocks.push({
        id: idOf(item),
        fields: [],
        body: undefined,
        table: jsonTable(item.rows),
      });
    }
  } else if (data.format === AI_EXPORT_FORMAT) {
    // The export pasted back: each item as it holds it now (design-spec 6.7 ①).
    for (const item of items(data.questions)) {
      const answer = isRecord(item.answer) ? item.answer : {};
      const table = isRecord(item.table) ? item.table : null;
      blocks.push({
        id: idOf(item),
        fields: jsonFields({
          fau: answer.fau ?? undefined,
          evidence: answer.evidence,
        }),
        body:
          table === null
            ? answer.text === null || answer.text === undefined
              ? ""
              : jsonText(answer.text)
            : undefined,
        table: table === null ? null : jsonTable(table.rows),
      });
    }
    for (const list of [
      data.researchLog,
      data.competitors,
      data.assumptions,
      data.risks,
      data.costRows,
      data.executionItems,
    ]) {
      for (const item of items(list)) {
        blocks.push({
          id: idOf(item),
          fields: jsonFields(item),
          body: undefined,
          table: null,
        });
      }
    }
    for (const item of items(data.numbers)) {
      const fields = jsonFields(item);
      const value = fields.find(
        (entry) =>
          labelKey(entry.label) === labelKey(i18n.t("ai:v2.field.value")),
      )?.value;
      blocks.push({
        id: idOf(item),
        fields: fields.filter(
          (entry) =>
            labelKey(entry.label) !== labelKey(i18n.t("ai:v2.field.value")),
        ),
        body: undefined,
        table: null,
        value: value === undefined || isEmptyText(value) ? null : value,
      });
    }
  } else {
    return null;
  }
  return blocks.map((block, index) => ({ ...block, index }));
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/u;
const LEVEL_ONE = /^ {0,3}#(?:\s+(.*?))?\s*$/u;
const BLOCK_HEADING = /^ {0,3}#{2,3}\s+\[([^\]]*)\]/u;
/** A section heading of an export ("## 05 Costs"): it ends any block. */
const SECTION_HEADING = /^ {0,3}##\s/u;
const EXPORT_HEADER = /^\s*<!--\s*moonx-export\b.*-->\s*$/u;
const FIELD = /^\s*\*\*([^*\n]+?):\*\*\s?(.*)$/u;
const TABLE_LINE = /^\s*\|.*\|\s*$/u;

const headingName = (text: string) =>
  text
    .replace(/\s*\([^)]*\)\s*$/u, "")
    .trim()
    .toLocaleLowerCase(LOCALE);

const unquoteLine = (line: string) => line.replace(/^ {0,3}> ?/u, "");
const trimLines = (text: string) =>
  text.replace(/^(?:[ \t]*\n)+/u, "").replace(/(?:\n[ \t]*)+$/u, "");
const isBlank = (line: string) => line.trim() === "";

/** The cells of a Markdown table line, `\|` read as a bar. */
const cellsOf = (line: string) =>
  line
    .trim()
    .replace(/^\|/u, "")
    .replace(/\|$/u, "")
    .split(/(?<!\\)\|/u)
    .map((cell) => cell.replaceAll("\\|", "|").trim());

/** The first Markdown table among `lines`: its header and its rows, the line under the header skipped. */
function tableOf(lines: readonly string[]) {
  const start = lines.findIndex((line) => TABLE_LINE.test(line));
  if (start === -1) return null;
  const rows: string[][] = [];
  let header: string[] | null = null;
  for (const line of lines.slice(start)) {
    if (!TABLE_LINE.test(line)) break;
    const cells = cellsOf(line);
    if (header === null) {
      header = cells;
    } else if (!cells.every((cell) => /^:?-{1,}:?$/u.test(cell))) {
      rows.push(cells);
    }
  }
  return header === null ? null : { columns: header, rows };
}

/**
 * The fields and answer of a Markdown block (design-spec 6.7 ①). Field lines are
 * `**Label:** value`; a value goes on over the lines below it (a quote unquoted once)
 * up to the next field line. A question's answer is what is under Current answer in an
 * export pasted back; otherwise what follows its leading field lines after a blank line
 * or from a table line, or the whole block when it starts with no field. Tables stay in
 * the answer; `table` is the first of them, for a table question.
 */
function readBlock(
  lines: readonly string[],
  isQuestion: boolean,
): Pick<ReplyBlockV2, "fields" | "body" | "table"> {
  const table = tableOf(lines);
  const currentAnswer = labelKey(aiLabels().currentAnswer);
  const fields: { label: string; value: string[] }[] = [];
  let body: string[] | null = null;
  // The lines under Current answer, and whether they are still being read.
  let quoted: string[] | null = null;
  let inQuote = false;
  for (const line of lines) {
    if (body !== null) {
      body.push(line);
      continue;
    }
    // A table among a question's fields starts its answer: a text answer keeps it as
    // written, a table question reads it as rows. A row's block has no table.
    if (!inQuote && TABLE_LINE.test(line)) {
      if (isQuestion) body = [line];
      continue;
    }
    const match = FIELD.exec(line);
    if (match !== null) {
      const label = match[1] ?? "";
      if (isQuestion && labelKey(label) === currentAnswer) {
        quoted = [];
        inQuote = true;
        fields.push({ label, value: [] });
        continue;
      }
      inQuote = false;
      fields.push({ label, value: [match[2] ?? ""] });
      continue;
    }
    if (inQuote && quoted !== null) {
      quoted.push(line);
      continue;
    }
    const last = fields.at(-1);
    if (isQuestion && (fields.length === 0 || isBlank(line))) {
      // The answer starts after the fields' blank line, or at once with no field.
      if (fields.length === 0 && isBlank(line)) continue;
      body = fields.length === 0 ? [line] : [];
      continue;
    }
    if (last !== undefined) last.value.push(unquoteLine(line));
  }
  let answer: string | undefined;
  if (
    quoted !== null ||
    fields.some((f) => labelKey(f.label) === currentAnswer)
  ) {
    const lines = quoted ?? [];
    const first = lines.findIndex((line) => !isBlank(line));
    const last = lines.findLastIndex((line) => !isBlank(line));
    answer =
      first === -1
        ? ""
        : lines
            .slice(first, last + 1)
            .map(unquoteLine)
            .join("\n");
  } else if (body !== null) {
    answer = trimLines(body.join("\n"));
  } else if (isQuestion && table === null) {
    answer = "";
  }
  return {
    fields: fields
      .filter((f) => labelKey(f.label) !== currentAnswer)
      .map((f) => ({
        label: f.label.trim(),
        value: trimLines(f.value.join("\n")).trim(),
      })),
    body: answer,
    table,
  };
}

/** Whether an ID names a question or sub-item rather than a row or number. */
const namesQuestion = (id: string | null) =>
  id !== null && parseAiId(id).kind === "question";

/**
 * Splits a Markdown reply into blocks (design-spec 6.7 ①): a block starts at a
 * `## [ID]` or `### [ID]` heading and runs to the next one or to a `## ` heading. The Instructions,
 * Prompt, Reference and How to reply of an export pasted back are skipped, with its
 * header comment, its section headings and its "None yet." lines; headings in a code
 * fence are text. Text outside blocks is a block without an ID.
 */
function parseMarkdown(text: string): ReplyBlockV2[] {
  const labels = aiLabels();
  const skipped = new Set(
    [
      i18n.t("ai:v2.heading.instructions"),
      labels.prompt,
      labels.reference,
      labels.howToReply,
    ].map(headingName),
  );
  const containers = new Set(
    [i18n.t("ai:v2.heading.currentState"), labels.questions].map(headingName),
  );
  const noRows = i18n.t("ai:v2.noRows").trim();
  const raw: { id: string | null; lines: string[] }[] = [];
  let current: { id: string | null; lines: string[] } | null = null;
  let loose: string[] = [];
  let skipping = false;
  let fence: string | null = null;

  const flush = () => {
    if (current !== null) raw.push(current);
    current = null;
    const outside = trimLines(
      loose.filter((line) => line.trim() !== noRows).join("\n"),
    );
    if (outside.trim() !== "")
      raw.push({ id: null, lines: outside.split("\n") });
    loose = [];
  };
  const add = (line: string) => {
    if (skipping) return;
    if (current === null) loose.push(line);
    else current.lines.push(line);
  };

  for (const line of text.replace(/\r\n?/gu, "\n").split("\n")) {
    const fenceMark = FENCE.exec(line)?.[1];
    if (fence !== null) {
      if (
        fenceMark !== undefined &&
        fenceMark[0] === fence[0] &&
        fenceMark.length >= fence.length
      ) {
        fence = null;
      }
      add(line);
      continue;
    }
    if (fenceMark !== undefined) {
      fence = fenceMark;
      add(line);
      continue;
    }
    const levelOne = LEVEL_ONE.exec(line);
    if (levelOne !== null) {
      flush();
      const name = headingName(levelOne[1] ?? "");
      skipping = skipped.has(name);
      if (!skipping && !containers.has(name)) loose.push(line);
      continue;
    }
    if (skipping) continue;
    const block = BLOCK_HEADING.exec(line);
    if (block !== null) {
      flush();
      current = { id: normalizeId(block[1] ?? ""), lines: [] };
      continue;
    }
    if (SECTION_HEADING.test(line)) {
      // An export's section heading ("## 05 Costs"): a block ends there. Deeper
      // headings inside an answer stay its text.
      flush();
      continue;
    }
    if (current === null && loose.every(isBlank) && EXPORT_HEADER.test(line)) {
      continue;
    }
    add(line);
  }
  flush();
  return raw.map((block, index) =>
    block.id === null
      ? {
          index,
          id: null,
          fields: [],
          body: trimLines(block.lines.join("\n")),
          table: null,
        }
      : {
          index,
          id: block.id,
          ...readBlock(block.lines, namesQuestion(block.id)),
        },
  );
}

/**
 * Reads a pasted reply to a validation or plan (design-spec 6.7 ①): JSON when it parses
 * as JSON whose `format` is `moonx-reply` or `moonx-export` (either version), Markdown
 * otherwise.
 */
export function parseAiReplyV2(text: string): ParsedReplyV2 {
  const json = parseJson(text.trim());
  return json === null
    ? { format: "markdown", blocks: parseMarkdown(text) }
    : { format: "json", blocks: json };
}

// ---- Matching ----

/** Where a block goes. */
export type ImportTargetV2 =
  | { kind: "question"; questionKey: string }
  | { kind: "row"; rowKind: AiRowKind; rowId: string }
  | { kind: "new"; rowKind: AiRowKind; ref: string }
  | { kind: "number"; field: string };

/**
 * Where a block goes (design-spec 6.7 ②): `matched`; `unmatched` without an ID or out of
 * the scope; `unknownId` for an ID the target lacks; `ambiguous` for one more than one
 * row starts with; `not_importable` for a number sub-item or an execution view;
 * `hidden` for a question its display condition or a migration hides; `duplicate`
 * when blocks name the same place.
 */
export type MatchStatusV2 =
  | "matched"
  | "unmatched"
  | "unknownId"
  | "ambiguous"
  | "outOfScope"
  | "not_importable"
  | "hidden"
  | "duplicate"
  | "empty";

/** A block of the reply put on its place (or on none), as 25 ② lists it. */
export interface MatchedBlockV2 {
  block: ReplyBlockV2;
  status: MatchStatusV2;
  /** Where it goes; null when it goes nowhere yet. */
  target: ImportTargetV2 | null;
}

/** The row groups of X2 by kind. */
export const rowsOfKind = (
  rows: NonNullable<ImportContext["rows"]>,
  kind: AiRowKind,
): readonly { id: string; shortId: string }[] =>
  ({
    research_log_entry: rows.researchLog,
    competitor: rows.competitors,
    assumption: rows.assumptions,
    risk: rows.risks,
    cost_item: rows.costItems,
    execution_item: rows.executionItems,
  })[kind];

/** The section of 13 (validation) or plan item a row of `kind` belongs to. */
export function sectionOfRow(
  context: ImportContext,
  kind: AiRowKind,
  executionType?: string | null,
): string | null {
  switch (kind) {
    case "research_log_entry":
      return "03";
    case "competitor":
      return "04";
    case "cost_item":
      return "05";
    case "assumption":
    case "risk":
      return "09";
    case "execution_item": {
      const question = context.questions.find(
        (q) =>
          q.options?.kind === "execution_view" &&
          q.options.executionType === executionType,
      );
      return question?.sectionKey ?? null;
    }
  }
}

/** The kinds of rows each target takes. */
const KINDS: Record<"validation" | "business_plan", readonly AiRowKind[]> = {
  validation: [
    "research_log_entry",
    "competitor",
    "assumption",
    "risk",
    "cost_item",
  ],
  business_plan: ["execution_item"],
};

/**
 * Whether a question's block says nothing to it: an empty answer ("(empty)" in an export
 * pasted back) with no F/A/U, evidence or table. Left out, so the question keeps what it
 * holds (design-spec 6.7 ①); an import does not clear an answer.
 */
function saysNothingToQuestion(block: ReplyBlockV2): boolean {
  const said = new Set(
    [i18n.t("ai:field.fau"), i18n.t("ai:field.evidence")].map(labelKey),
  );
  return (
    (block.body === undefined ||
      block.body.trim() === "" ||
      isEmptyText(block.body)) &&
    (block.table === null || block.table.rows.length === 0) &&
    !block.fields.some((field) => said.has(labelKey(field.label)))
  );
}

/** Whether a block says nothing: no field, no answer, no table, no value. */
const isEmptyBlock = (block: ReplyBlockV2) =>
  block.fields.length === 0 &&
  (block.body === undefined || block.body.trim() === "") &&
  (block.table === null || block.table.rows.length === 0) &&
  (block.value === undefined || block.value === null);

/** Whether `key` of a validation or a plan item lies in the scope's `keys`. */
export const inScopeV2 = (
  context: ImportContext,
  scopeKeys: readonly string[],
  sectionKey: string,
) =>
  scopeKeys.includes(
    context.target.type === "validation"
      ? scopeKeyOfQuestionSection(sectionKey)
      : sectionKey,
  );

/**
 * Puts each block of `reply` on its place in `context` within the scope's `keys`
 * (design-spec 6.7 ②). A row's ID is matched by the start of its UUID; a new row by
 * its kind and `NEW_n`. Display conditions are decided after the reply's own answers
 * to the questions they name (`OCEAN`), the answers now otherwise.
 */
export function matchBlocksV2(
  reply: ParsedReplyV2,
  context: ImportContext,
  scopeKeys: readonly string[],
): MatchedBlockV2[] {
  const kind =
    context.target.type === "business_plan" ? "business_plan" : "validation";
  const rows = context.rows;
  const questions = new Map(
    context.questions.map((question) => [question.questionKey, question]),
  );
  const out = reply.blocks.flatMap((block): MatchedBlockV2[] => {
    if (isEmptyBlock(block)) return [];
    if (block.id === null)
      return [{ block, status: "unmatched", target: null }];
    const id: ParsedAiId = parseAiId(block.id);
    switch (id.kind) {
      case "question": {
        const question = questions.get(id.key);
        if (question === undefined) {
          return [{ block, status: "unknownId", target: null }];
        }
        const target = {
          kind: "question" as const,
          questionKey: question.questionKey,
        };
        if (saysNothingToQuestion(block)) return [];
        if (!question.importable) {
          return [{ block, status: "not_importable", target }];
        }
        if (!inScopeV2(context, scopeKeys, question.sectionKey)) {
          return [{ block, status: "outOfScope", target: null }];
        }
        return [{ block, status: "matched", target }];
      }
      case "number": {
        const number = context.numbers?.find((n) => n.fieldKey === id.field);
        if (number === undefined) {
          return [{ block, status: "unknownId", target: null }];
        }
        if (!scopeKeys.includes("06-08")) {
          return [{ block, status: "outOfScope", target: null }];
        }
        return [
          {
            block,
            status: "matched",
            target: { kind: "number", field: number.fieldKey },
          },
        ];
      }
      case "new": {
        if (rows === null || !KINDS[kind].includes(id.rowKind)) {
          return [{ block, status: "unknownId", target: null }];
        }
        const section =
          id.rowKind === "execution_item"
            ? null
            : sectionOfRow(context, id.rowKind);
        // A new research log goes in whatever the scope (design-spec 6.6): evidence
        // cites it. An execution item's item comes from its Type, read on ③.
        if (
          section !== null &&
          id.rowKind !== "research_log_entry" &&
          !scopeKeys.includes(section)
        ) {
          return [{ block, status: "outOfScope", target: null }];
        }
        return [
          {
            block,
            status: "matched",
            target: { kind: "new", rowKind: id.rowKind, ref: id.ref },
          },
        ];
      }
      default: {
        // A row the export listed, or a template cost row by its key.
        const rowKind = id.kind === "row" ? id.rowKind : "cost_item";
        if (rows === null || !KINDS[kind].includes(rowKind)) {
          return [{ block, status: "unknownId", target: null }];
        }
        const found =
          id.kind === "row"
            ? rowsStartingWith(rowsOfKind(rows, rowKind), id.hex)
            : rows.costItems.filter(
                (row) => row.templateKey?.toUpperCase() === id.key,
              );
        const [row] = found;
        if (found.length > 1)
          return [{ block, status: "ambiguous", target: null }];
        if (row === undefined)
          return [{ block, status: "unknownId", target: null }];
        const section = sectionOfRow(
          context,
          rowKind,
          "type" in row ? (row.type as string) : null,
        );
        if (section !== null && !scopeKeys.includes(section)) {
          return [{ block, status: "outOfScope", target: null }];
        }
        return [
          {
            block,
            status: "matched",
            target: { kind: "row", rowKind, rowId: row.id },
          },
        ];
      }
    }
  });
  return withConditions(withDuplicates(out), context);
}

const targetKey = (target: ImportTargetV2) =>
  target.kind === "question"
    ? `q:${target.questionKey}`
    : target.kind === "number"
      ? `n:${target.field}`
      : target.kind === "row"
        ? `r:${target.rowId}`
        : `new:${target.rowKind}:${target.ref}`;

function withDuplicates(blocks: MatchedBlockV2[]): MatchedBlockV2[] {
  const counts = new Map<string, number>();
  for (const { status, target } of blocks) {
    if (status === "matched" && target !== null) {
      const key = targetKey(target);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return blocks.map((matched) =>
    matched.status === "matched" &&
    matched.target !== null &&
    (counts.get(targetKey(matched.target)) ?? 0) > 1
      ? { ...matched, status: "duplicate" }
      : matched,
  );
}

/**
 * The answer a block gives the question it is put on, as display conditions read it: a
 * choice as the template spells it.
 */
export function conditionText(
  block: ReplyBlockV2,
  choices: readonly string[] | null,
): string | null | undefined {
  if (block.body === undefined) return undefined;
  const text = block.body.trim();
  if (text === "" || isEmptyText(text)) return null;
  if (choices === null) return text;
  const wanted = text.toLocaleLowerCase(LOCALE);
  return (
    choices.find((choice) => choice.toLocaleLowerCase(LOCALE) === wanted) ??
    text
  );
}

/**
 * The texts display conditions read once `blocks` are applied: the answers now, with
 * those the matched blocks write in their place (design-spec 6.7 ②, SDD 5.10 X3).
 */
export function textsAfter(
  context: ImportContext,
  blocks: readonly MatchedBlockV2[],
): Map<string, { text: string | null }> {
  const texts = new Map(
    context.questions.map((question) => [
      question.questionKey,
      { text: question.current.text },
    ]),
  );
  for (const { status, target, block } of blocks) {
    if (status !== "matched" || target?.kind !== "question") continue;
    const question = context.questions.find(
      (q) => q.questionKey === target.questionKey,
    );
    const choices =
      question?.options?.kind === "choice" ? question.options.choices : null;
    const text = conditionText(block, choices);
    if (text !== undefined) texts.set(target.questionKey, { text });
  }
  return texts;
}

/** Marks the matched questions their display condition hides once the reply's answers are in. */
function withConditions(
  blocks: MatchedBlockV2[],
  context: ImportContext,
): MatchedBlockV2[] {
  const texts = textsAfter(context, blocks);
  return blocks.map((matched) => {
    if (matched.status !== "matched" || matched.target?.kind !== "question") {
      return matched;
    }
    const { questionKey } = matched.target;
    const question = context.questions.find(
      (q) => q.questionKey === questionKey,
    );
    if (question === undefined) return matched;
    return isShownAfterImport(question, texts)
      ? matched
      : { ...matched, status: "hidden" };
  });
}

/**
 * Whether a question of X2 shows once the import's answers are in (design-spec 6.7 ②
 * ③): by its display condition, or with none as X2 says. A question a template
 * migration hid has none (SDD 5.10 X2), so it stays hidden whatever the reply says.
 */
export function isShownAfterImport(
  question: Pick<
    ImportContext["questions"][number],
    "displayCondition" | "hidden"
  >,
  texts: ReadonlyMap<string, { text: string | null }>,
): boolean {
  return question.displayCondition === null
    ? !question.hidden
    : isQuestionShown(
        {
          displayCondition: question.displayCondition,
        } as Parameters<typeof isQuestionShown>[0],
        texts as Map<string, { text: string | null }>,
      );
}

/** A question a template migration hid: hidden, with no condition 25 could meet. */
export const isRetiredQuestion = (
  question: Pick<
    ImportContext["questions"][number],
    "displayCondition" | "hidden"
  >,
) => question.hidden && question.displayCondition === null;
