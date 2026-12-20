import {
  changeHistory,
  costItems,
  type Database,
  type DatabaseTransaction,
} from "@moonx/db";
import {
  hasText,
  KEY_METRIC_KEYS,
  type KeyMetricKey,
  METRIC_INPUTS,
} from "@moonx/domain";
import type { CostCategory, EconomicsField } from "@moonx/schemas";
import { and, eq, gt, inArray } from "drizzle-orm";

// "Numbers changed after this answer" (SDD 5.7「数字が変わった」, design-spec 6.2): an
// answer that uses key metrics is told when what they are calculated from changed after
// its text last took in the numbers.

type Executor = Database | DatabaseTransaction;

/** An answer as the notice reads it. */
export interface SeenAnswer {
  key: string;
  text: string | null;
  /** When its text took in the numbers; null before the column: `updatedAt`. */
  numbersSeenAt: Date | null;
  updatedAt: Date;
  /** The key metrics its question uses (`usesMetrics`). */
  metrics: readonly string[];
}

/** The inputs of 18 and the tables of 17 the metrics are calculated from. */
function inputsOf(metrics: readonly string[]) {
  const fields = new Set<EconomicsField>();
  const costs = new Set<CostCategory>();
  for (const key of metrics) {
    if (!(KEY_METRIC_KEYS as readonly string[]).includes(key)) continue;
    const inputs = METRIC_INPUTS[key as KeyMetricKey];
    for (const field of inputs.fields) fields.add(field);
    for (const cost of inputs.costs) costs.add(cost);
  }
  return { fields, costs };
}

const contentField = (content: unknown, key: string) =>
  typeof content === "object" && content !== null
    ? ((content as Record<string, unknown>)[key] ?? null)
    : null;

/**
 * Whether a change of a number or cost row moved a value the metrics read: F/A/U alone
 * does not. A number's first save is compared with no value, as 18 showed it Empty; a
 * cost row added, deleted or restored always counts.
 */
function movesValue(row: {
  targetType: string;
  action: string;
  before: unknown;
  after: unknown;
}): boolean {
  const isNumber = row.targetType === "economics_input";
  if (!isNumber && row.action !== "update") return true;
  const keys = isNumber
    ? ["value"]
    : ["amount", "percent", "inputMode", "category"];
  return keys.some(
    (key) =>
      JSON.stringify(contentField(row.before, key)) !==
      JSON.stringify(contentField(row.after, key)),
  );
}

/**
 * When the numbers each of `answers` uses last changed after it took them in, by
 * question ID; an answer told nothing is not in the map. Only answers with text are
 * told, and only changes of a value (a number, a cost row's amount, %, mode or table, a
 * row added, deleted or restored) count, from any source.
 */
export async function numbersChangedOf(
  db: Executor,
  validationId: string,
  answers: readonly SeenAnswer[],
): Promise<Map<string, Date>> {
  const told = answers
    .filter((answer) => hasText(answer.text) && answer.metrics.length > 0)
    .map((answer) => ({
      ...answer,
      seen: answer.numbersSeenAt ?? answer.updatedAt,
      ...inputsOf(answer.metrics),
    }))
    .filter((answer) => answer.fields.size > 0 || answer.costs.size > 0);
  const out = new Map<string, Date>();
  if (told.length === 0) return out;
  const since = new Date(
    Math.min(...told.map((answer) => answer.seen.getTime())),
  );
  const rows = await db
    .select({
      targetType: changeHistory.targetType,
      targetId: changeHistory.targetId,
      targetKey: changeHistory.targetKey,
      action: changeHistory.action,
      before: changeHistory.before,
      after: changeHistory.after,
      changedAt: changeHistory.changedAt,
    })
    .from(changeHistory)
    .where(
      and(
        eq(changeHistory.containerType, "validation"),
        eq(changeHistory.containerId, validationId),
        inArray(changeHistory.targetType, ["economics_input", "cost_item"]),
        gt(changeHistory.changedAt, since),
      ),
    );
  const moved = rows.filter(movesValue);
  if (moved.length === 0) return out;
  const costIds = [
    ...new Set(
      moved.flatMap((row) =>
        row.targetType === "cost_item" ? [row.targetId] : [],
      ),
    ),
  ];
  // Deleted rows keep their table: a deletion moves its table's totals too.
  const categories = new Map(
    costIds.length === 0
      ? []
      : (
          await db
            .select({ id: costItems.id, category: costItems.category })
            .from(costItems)
            .where(inArray(costItems.id, costIds))
        ).map((row) => [row.id, row.category]),
  );
  for (const answer of told) {
    for (const row of moved) {
      if (row.changedAt <= answer.seen) continue;
      const counts =
        row.targetType === "economics_input"
          ? answer.fields.has(row.targetKey as EconomicsField)
          : answer.costs.has(categories.get(row.targetId) as CostCategory);
      if (!counts) continue;
      const last = out.get(answer.key);
      if (last === undefined || row.changedAt > last) {
        out.set(answer.key, row.changedAt);
      }
    }
  }
  return out;
}
