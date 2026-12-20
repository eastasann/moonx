import { formatMetric } from "@moonx/domain";
import type { MetricValue, ValidationAnswer } from "@moonx/schemas";
import { Button, Flex, Link, Stack, Text } from "@moonx/ui-web";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api, inPath, unwrap } from "../lib/api";
import { costsHref } from "../lib/links";
import { ideaKey } from "../lib/queries";
import { useWorkspace } from "./workspace";

/**
 * The key metrics a validation question uses, beside it (design-spec 6.2): their values
 * now, or "Fill 05–08 first" before there are any; and when they changed after the
 * answer, "Numbers changed after this answer" with "Mark as reviewed".
 */
export function NumbersUsed({
  keys,
  metrics,
  answer,
  validationId,
  ideaId,
  canEdit,
}: {
  /** The question's `usesMetrics`. */
  keys: readonly string[];
  metrics: Readonly<Record<string, MetricValue>>;
  answer: ValidationAnswer | undefined;
  validationId: string;
  ideaId: string;
  canEdit: boolean;
}) {
  const { t } = useTranslation(["validation", "common"]);
  const { workspace } = useWorkspace();
  const queryClient = useQueryClient();
  const review = useMutation({
    mutationFn: (current: ValidationAnswer) =>
      unwrap(
        api()
          .api.v1.validations({ validationId: inPath(validationId) })
          .answers({ questionKey: inPath(current.questionKey) })
          .put({
            numbersSeenThrough: current.numbersChangedAt ?? undefined,
            lockVersion: current.lockVersion,
          }),
      ),
    onSettled: () =>
      void queryClient.invalidateQueries({ queryKey: ideaKey(ideaId) }),
  });
  if (keys.length === 0) return null;
  const values = keys.flatMap((key) => {
    const metric = metrics[key];
    return metric === undefined ? [] : [{ key, metric }];
  });
  const none = values.every(({ metric }) => metric.value === null);
  return (
    <Stack gap="space-100">
      {none ? (
        <Text variant="caption" tone="secondary">
          <Link href={costsHref(workspace.id, ideaId)} variant="secondary">
            {t("validation:numbers.fillFirst")}
          </Link>
        </Text>
      ) : (
        <Text variant="caption" tone="secondary">
          {t("validation:numbers.uses", {
            list: values
              .map(({ key, metric }) =>
                t("validation:numbers.value", {
                  label: t(`common:metric.${key}` as never),
                  value: formatMetric(key, metric, workspace.currency),
                }),
              )
              .join(" · "),
          })}
        </Text>
      )}
      {answer?.numbersChanged === true && (
        <Flex gap="space-100" alignItems="center" wrap>
          <Text variant="body-sm" tone="notice">
            {t("validation:numbers.changed")}
          </Text>
          {canEdit && (
            <Button
              variant="secondary"
              size="S"
              onPress={() => review.mutate(answer)}
              isPending={review.isPending}
            >
              {t("validation:numbers.markReviewed")}
            </Button>
          )}
        </Flex>
      )}
    </Stack>
  );
}
