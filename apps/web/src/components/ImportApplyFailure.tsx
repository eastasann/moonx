import { Button, Flex, InlineAlert, Text } from "@moonx/ui-web";
import { useTranslation } from "react-i18next";
import { ApiError } from "../lib/api";
import { rejectionReason } from "../lib/autosave";
import { isTransient, useUnexpectedReference } from "../lib/failure";
import { isSessionLost } from "../lib/send";
import { failureCode, rateLimitWords } from "./SendFailure";

// 25's failure of Apply, shared by the import of a self-analysis and of a validation or
// plan (design-spec 6.7「反映の失敗」).

/**
 * "Couldn't apply" with Retry (design-spec 6.7「反映の失敗」): with why some questions can
 * no longer be imported, the reason of a refusal for good (6.0.2), the wait of a rate
 * limit, or the Ref of an unexpected failure. What was edited stays. A lost session takes
 * the app's way (M9 or the sign-in screen) and shows nothing here.
 */
export function ApplyFailure({
  error,
  onRetry,
  isRetryDisabled,
}: {
  error: unknown;
  onRetry: () => void;
  isRetryDisabled: boolean;
}) {
  const { t } = useTranslation(["ai", "app", "errors"]);
  const rateLimited = rateLimitWords(error);
  const code = failureCode(error);
  // A question hidden or gone since ③ read them: the words of its code.
  const changed =
    code === "NOT_IMPORTABLE" || code === "QUESTION_NOT_FOUND" ? code : null;
  const reason =
    error instanceof ApiError && changed === null
      ? rejectionReason(error)
      : null;
  const isUnexpected =
    rateLimited === null &&
    reason === null &&
    changed === null &&
    !isTransient(error);
  const reference = useUnexpectedReference(error, isUnexpected);
  if (isSessionLost(error)) return null;
  return (
    <InlineAlert variant="negative">
      <Flex gap="space-200" wrap alignItems="center">
        <Text>{t("ai:import.review.couldNotApply")}</Text>
        {rateLimited !== null && <Text tone="secondary">{rateLimited}</Text>}
        {changed !== null && (
          <Text tone="secondary">{t(`errors:${changed}`)}</Text>
        )}
        {reason !== null && (
          <Text tone="secondary">{t(`app:save.reason.${reason}`)}</Text>
        )}
        {reference !== null && (
          <Text variant="caption" tone="secondary">
            {t("app:state.ref", { ref: reference.slice(0, 8) })}
          </Text>
        )}
        <Button
          variant="secondary"
          size="S"
          onPress={onRetry}
          isDisabled={isRetryDisabled}
        >
          {t("app:state.retry")}
        </Button>
      </Flex>
    </InlineAlert>
  );
}
