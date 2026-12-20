import {
  type AiScope,
  applyBody,
  blockTitle,
  buildKeyMetrics,
  cellText,
  computeEconomics,
  currencyOf,
  type DraftV2,
  draftOf,
  formatMetric,
  type ImportTargetV2,
  isApplicable,
  isInScope,
  isRetiredQuestion,
  keyMetricOf,
  type MatchedBlockV2,
  matchBlocksV2,
  parseAiReplyV2,
  type ReviewedV2,
  reviewDrafts,
  toApply,
  VALIDATION_SCOPE_KEYS,
} from "@moonx/domain";
import { formatCheckName, formatRelativeTime } from "@moonx/i18n";
import {
  AI_FILE_MAX_BYTES,
  AI_PASTE_MAX_CHARS,
  type CheckResult,
  type CostItem,
  countChars,
  type EconomicsField,
  type EconomicsInput,
  type FauState,
  type ImportApplyResult,
  type ImportContext,
  type KeyMetrics,
  type PlanHome,
  type ValidationHome,
} from "@moonx/schemas";
import {
  Button,
  Checkbox,
  ComboBox,
  DatePicker,
  DiffText,
  DiffTextArea,
  Disclosure,
  Divider,
  EvidenceTags,
  FauButtons,
  type FauChange,
  FauPicker,
  FileTrigger,
  Flex,
  Grid,
  Heading,
  IllustratedMessage,
  ImportCard,
  ImportField,
  ImportFields,
  ImportGroup,
  ImportMark,
  ImportNotice,
  ImportResult,
  ImportResultList,
  ImportResultRow,
  ImportSummaryParts,
  ImportTable,
  ImportWarning,
  InlineAlert,
  MoonGlyph,
  Picker,
  Stack,
  StatusLight,
  StepsPattern,
  TagGroup,
  Text,
  TextArea,
  TextField,
  ToastQueue,
  useFauLabel,
  useIsNarrow,
  Well,
} from "@moonx/ui-web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowRight,
  FileCheck,
  FileUp,
  History,
  Info,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { parseScope, sectionKeyText } from "../lib/ai";
import {
  fauNoteText,
  groupCount,
  groupFau,
  groupReview,
  needsAttention,
  type ResultLink,
  type ReviewGroup,
  stillNeeded,
} from "../lib/ai-import-v2";
import { api, unwrap } from "../lib/api";
import { readUtf8 } from "../lib/files";
import {
  competitorsHref,
  costsHref,
  economicsHref,
  isQuestionSection,
  planItemHref,
  questionsHref,
  sectionHref,
} from "../lib/links";
import { useIsMounted } from "../lib/mounted";
import { useIsOnline } from "../lib/online";
import {
  economicsQuery,
  importContextQuery,
  planHomeQuery,
  validationHomeQuery,
} from "../lib/queries";
import { useSendThrough } from "../lib/send";
import { Header, ImportSteps } from "../screens/AiImportSkeleton";
import type { AiTarget } from "./AiTargetScreen";
import { answerKey, moonOf } from "./AnswerFields";
import { ModalBoundary } from "./ErrorBoundary";
import { EvidenceSheet, type EvidenceTargetType } from "./EvidenceSheet";
import { ApplyFailure } from "./ImportApplyFailure";
import { useFailureOnceClosed } from "./ideaActions";
import { checkReason } from "./ideaParts";
import { failureCode } from "./SendFailure";
import { costKey, numberKey } from "./worksheet";
import { useModal, useSearchModalAbout, useWorkspace } from "./workspace";

type V2Step = "paste" | "match" | "review" | "applied";

/** How long the toast of an import applied once 25 was left stays (as 25's of v1). */
const TOAST_MS = 5000;

/** The keys of 13 (a validation) or the items (a plan) the scope of 25 covers. */
function scopeKeysOf(context: ImportContext, scope: AiScope): string[] {
  if (context.target.type === "validation") {
    return scope.kind === "sections"
      ? VALIDATION_SCOPE_KEYS.filter((key) => scope.keys.includes(key))
      : [...VALIDATION_SCOPE_KEYS];
  }
  return context.sections
    .filter((section) => isInScope(scope, section.key, context.sections))
    .map((section) => section.key);
}

/** What ② does with a block: the question chosen for a question block, or discarded. */
interface ChoiceV2 {
  target: ImportTargetV2 | null;
  discarded: boolean;
}

/** One block of ② with the words of where it goes (design-spec 6.7 ②). */
function blockMessage(
  t: (key: string, options?: Record<string, unknown>) => string,
  block: MatchedBlockV2,
  choice: ChoiceV2,
  isDuplicate: boolean,
): { text: string; isQuiet: boolean } {
  if (choice.discarded) {
    return { text: t("ai:import.match.discarded"), isQuiet: true };
  }
  if (isDuplicate) {
    return { text: t("ai:import.match.duplicate"), isQuiet: false };
  }
  // Put on a question on ②: it goes there now, whatever it read as.
  if (choice.target !== null && block.status !== "not_importable") {
    return { text: t("ai:import.match.matched"), isQuiet: true };
  }
  const id = block.block.id ?? "";
  switch (block.status) {
    case "matched":
      return { text: t("ai:import.match.matched"), isQuiet: true };
    case "duplicate":
      return { text: t("ai:import.match.duplicate"), isQuiet: false };
    case "hidden":
      return { text: t("ai:import.match.hidden"), isQuiet: false };
    case "outOfScope":
      return { text: t("ai:import.match.outOfScope"), isQuiet: false };
    case "ambiguous":
      return { text: t("ai:v2.match.ambiguous", { id }), isQuiet: false };
    case "not_importable":
      return { text: t("ai:v2.match.notImportable"), isQuiet: true };
    case "unknownId":
      return /^(RL|CP|AS|RK|CO|EX|NU)\./u.test(id)
        ? { text: t("ai:v2.match.noRow", { id }), isQuiet: false }
        : { text: t("ai:import.match.unknownId", { id }), isQuiet: false };
    default:
      return { text: t("ai:import.match.unmatched"), isQuiet: false };
  }
}

/** A block as ② and ③ use it: as matched, with what ② chose. */
function chosenBlocks(
  matched: readonly MatchedBlockV2[],
  choices: readonly ChoiceV2[],
  context: ImportContext,
): MatchedBlockV2[] {
  return matched.flatMap((block, index) => {
    const choice = choices[index];
    if (choice === undefined || choice.discarded) return [];
    if (choice.target === null) return [];
    if (block.status === "matched" || block.status === "duplicate") {
      return [{ ...block, target: choice.target }];
    }
    // A block put on a question on ②: that question's own rules apply.
    if (choice.target.kind !== "question") return [];
    const question = context.questions.find(
      (q) =>
        choice.target?.kind === "question" &&
        q.questionKey === choice.target.questionKey,
    );
    return question === undefined
      ? []
      : [{ ...block, status: "matched" as const, target: choice.target }];
  });
}

const stateOf = (item: ReviewedV2): FauState => item.fauState ?? "empty";

/** The F/A/U of a change on ③: the AI's, chosen again, or why it is left Unclassified. */
function FauOfChange({
  item,
  label,
  onChange,
  onFactPress,
  hasSavedValue,
  isApplyFirst = false,
}: {
  item: ReviewedV2;
  label: string;
  onChange: (change: FauChange) => void;
  onFactPress: () => void;
  hasSavedValue: boolean;
  /** Fact was pressed on what has no saved value: it is applied first (6.7 ③). */
  isApplyFirst?: boolean;
}) {
  const { t } = useTranslation(["ai"]);
  const isOnline = useIsOnline();
  if (item.fauState === null) return null;
  const hasValue = item.fauState !== "empty";
  return (
    <Stack gap="space-100">
      <Flex gap="space-100" alignItems="center" wrap>
        <FauButtons
          aria-label={t("ai:import.review.fau", { question: label })}
          unclassified="label"
          state={stateOf(item)}
          confidence={item.confidence}
          hasValue={hasValue}
          isDisabled={!isOnline || item.errors.length > 0}
          onChange={onChange}
          onFactPress={onFactPress}
        />
        {item.fauNote === null &&
          item.draft.classification !== null &&
          !item.draft.chosen && (
            <Text variant="caption" tone="tertiary">
              {t("ai:v2.review.fromAi")}
            </Text>
          )}
      </Flex>
      {isApplyFirst && (
        <Text variant="body-sm" tone="notice" elementType="p">
          {t("ai:import.review.applyFirst")}
        </Text>
      )}
      {item.fauNote === "no_evidence" ? (
        <ImportWarning>
          {fauNoteText(item.fauNote, hasSavedValue)}
        </ImportWarning>
      ) : (
        item.fauNote !== null && (
          <Text variant="body-sm" tone="notice" elementType="p">
            {fauNoteText(item.fauNote, hasSavedValue)}
          </Text>
        )
      )}
    </Stack>
  );
}

/** "Evidence" and its tags, and the IDs that name nothing. */
function EvidenceLine({ item }: { item: ReviewedV2 }) {
  const { t } = useTranslation(["ai"]);
  if (item.evidence.tags.length === 0 && item.evidence.notFound.length === 0) {
    return null;
  }
  return (
    <Stack gap="space-75">
      {item.evidence.tags.length > 0 && (
        <Flex gap="space-100" alignItems="center" wrap>
          <Text variant="caption" tone="secondary">
            {t("ai:v2.review.evidence")}
          </Text>
          <EvidenceTags tags={item.evidence.tags} />
        </Flex>
      )}
      {item.evidence.notFound.length > 0 && (
        <Text variant="body-sm" tone="notice" elementType="p">
          {t("ai:v2.review.notFound", {
            ids: item.evidence.notFound.join(", "),
          })}
        </Text>
      )}
    </Stack>
  );
}

/** What the import drops of a block, under its change. */
function Ignored({ item }: { item: ReviewedV2 }) {
  const { t } = useTranslation(["ai"]);
  const fields = [
    ...item.draft.ignored,
    ...(item.draft.ignoredFau ? [t("ai:field.fau")] : []),
  ];
  return fields.length === 0 ? null : (
    <Text variant="caption" tone="tertiary" elementType="p">
      {t("ai:v2.review.ignored", { fields: fields.join(", ") })}
    </Text>
  );
}

/** The screen's 25 for a validation or plan (design-spec 6.7, s25-review.html, s25-result.html). */
export function ImportFlowV2({
  target,
  scopeParam,
  modal,
  about,
}: {
  target: AiTarget;
  scopeParam: string | undefined;
  /** `?modal=evidence&about=…`: M2 opened by Fact on ③ (SDD 4章). */
  modal: string | undefined;
  about: string | undefined;
}) {
  const { t: translate } = useTranslation([
    "ai",
    "app",
    "errors",
    "validation",
  ]);
  const t = (key: string, options?: Record<string, unknown>) =>
    translate(key as never, options as never) as unknown as string;
  const fauLabel = useFauLabel();
  const formId = useId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const isOnline = useIsOnline();
  const isPhone = useIsNarrow();
  const isOpen = useIsMounted();
  const { kind, id, context } = target;
  const isValidation = kind === "validation";
  const ideaId = context.target.ideaId ?? "";
  const contextKey = importContextQuery(kind, id).queryKey;
  const [scope] = useState<AiScope>(() =>
    parseScope(kind, scopeParam, context.sections),
  );
  const scopeKeys = scopeKeysOf(context, scope);
  const [step, setStep] = useState<V2Step>("paste");
  const [pasted, setPasted] = useState("");
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [noIds, setNoIds] = useState(false);
  const [matched, setMatched] = useState<MatchedBlockV2[]>([]);
  const [choices, setChoices] = useState<ChoiceV2[]>([]);
  const [drafts, setDrafts] = useState<DraftV2[]>([]);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [result, setResult] = useState<ImportApplyResult | null>(null);
  // The checks (a plan's items) as ③ found them, for ④'s before and after.
  const before = useQuery({
    ...validationHomeQuery(ideaId),
    enabled: isValidation && step !== "paste",
  });
  const planBefore = useQuery({
    ...planHomeQuery(ideaId, id ?? ""),
    enabled: !isValidation && id !== undefined && step !== "paste",
  });
  const [checksBefore, setChecksBefore] = useState<
    typeof before.data | undefined
  >();
  const [planAtReview, setPlanAtReview] = useState<
    typeof planBefore.data | undefined
  >();
  // The versions the answers had when 25 opened: one saved since by someone else shows
  // "Updated by …" (6.7 ③).
  const [opened] = useState(
    () =>
      new Map(
        context.questions.map((question) => [
          question.questionKey,
          question.current.lockVersion,
        ]),
      ),
  );
  const { me } = useWorkspace();
  // X3 found items saved since ③ read them: Current shows the latest, the edits stay.
  const [conflict, setConflict] = useState(false);

  const reviewed = reviewDrafts(context, drafts);
  const groups = groupReview(reviewed, context);
  const applying = toApply(reviewed);
  const canApply =
    applying.length > 0 && applying.every(isApplicable) && isOnline;

  type Body = ReturnType<typeof applyBody>;
  const sendApply = (body: Body) =>
    unwrap(api().api.v1.ai.import.apply.post(body));
  const sendThrough = useSendThrough();
  /** An import that went through once 25 is left: a toast says so (design-spec 6.0.6). */
  const sayApplied = (applied: ImportApplyResult) => {
    void queryClient.invalidateQueries();
    ToastQueue.neutral(t("ai:v2.result.applied", { count: applied.applied }), {
      timeout: TOAST_MS,
    });
  };
  const failureOnceLeft = useFailureOnceClosed(
    async (body: Body) => sayApplied(await sendThrough(() => sendApply(body))),
    (error) => {
      const code = failureCode(error);
      if (code === "CONFLICT_MULTI") {
        return t("errors:CONFLICT_MULTI", { context: "import" });
      }
      return code === "NOT_IMPORTABLE" || code === "QUESTION_NOT_FOUND"
        ? t("errors:NOT_IMPORTABLE", { context: "closed" })
        : null;
    },
    "apply",
  );
  const apply = useMutation({
    mutationFn: sendApply,
    onSuccess: (applied) => {
      if (!isOpen.current) {
        sayApplied(applied);
        return;
      }
      void queryClient.invalidateQueries();
      setResult(applied);
      setStep("applied");
    },
    onError: (error, body) => {
      if (!isOpen.current) {
        failureOnceLeft(error, body);
        return;
      }
      if (failureCode(error) === "CONFLICT_MULTI") setConflict(true);
      void queryClient.invalidateQueries({ queryKey: contextKey });
    },
  });
  // ④ tells what this import left, as ③ held it when Apply was pressed: the reads after
  // the import see the changes as made, so held again they would change nothing.
  const [atApply, setAtApply] = useState<{
    reviewed: ReviewedV2[];
    context: ImportContext;
  } | null>(null);
  const applyNow = () => {
    setConflict(false);
    setAtApply({ reviewed, context });
    apply.mutate(applyBody(context, reviewed));
  };

  const back = () => void navigate({ href: target.returnHref });
  const header = <Header eyebrow={target.eyebrow} />;

  // ---- ① Paste ----
  const readReply = () => {
    if (pasted.trim() === "") {
      setPasteError(t("errors:input.required"));
      return;
    }
    if (countChars(pasted) > AI_PASTE_MAX_CHARS) {
      setPasteError(t("ai:import.tooLong"));
      return;
    }
    const reply = parseAiReplyV2(pasted);
    if (reply.blocks.every((block) => block.id === null)) {
      setNoIds(true);
      return;
    }
    const blocks = matchBlocksV2(reply, context, scopeKeys);
    setMatched(blocks);
    setChoices(
      blocks.map((block) => ({
        target:
          block.status === "matched" || block.status === "duplicate"
            ? block.target
            : null,
        discarded: false,
      })),
    );
    setNoIds(false);
    setStep("match");
  };
  // "No question IDs found": the whole paste goes on as one block without an ID, for
  // the user to put on a question (6.7 ①).
  const continueWithoutIds = () => {
    setMatched([
      {
        status: "unmatched",
        target: null,
        block: {
          index: 0,
          id: null,
          fields: [],
          body: pasted.trim(),
          table: null,
        },
      },
    ]);
    setChoices([{ target: null, discarded: false }]);
    setNoIds(false);
    setStep("match");
  };
  const readFile = async (files: FileList | null) => {
    const file = files?.[0];
    if (file === undefined) return;
    if (file.size > AI_FILE_MAX_BYTES) {
      setPasteError(t("ai:import.tooLong"));
      return;
    }
    const text = await readUtf8(file);
    if (text === null) {
      setPasteError(t("ai:import.unreadableFile"));
      return;
    }
    setPasted(text);
    setPasteError(null);
  };

  // ---- ② Match ----
  // A question a migration hid takes nothing: X3 refuses it (6.7 ②).
  const questionItems = context.questions
    .filter(
      (question) =>
        question.importable &&
        !isRetiredQuestion(question) &&
        scopeKeys.includes(
          isValidation && question.sectionKey === "08"
            ? "06-08"
            : question.sectionKey,
        ),
    )
    .map((question) => ({
      id: question.questionKey,
      label: t("ai:import.review.code", {
        section: question.sectionKey,
        title: question.title,
      }),
      description: question.prompt,
    }));
  const chosen = chosenBlocks(matched, choices, context);
  const counts = new Map<string, number>();
  for (const block of chosen) {
    const key = JSON.stringify(block.target);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const isDuplicateChoice = (choice: ChoiceV2 | undefined) =>
    choice !== undefined &&
    !choice.discarded &&
    choice.target !== null &&
    (counts.get(JSON.stringify(choice.target)) ?? 0) > 1;
  const hasDuplicates = [...counts.values()].some((count) => count > 1);
  const discardIdOf = (index: number) => `${formId}-discard-${index}`;
  const toReview = () => {
    const next = chosen.flatMap((block) => {
      const draft = draftOf(block, context);
      return draft === null ? [] : [draft];
    });
    setDrafts(next);
    const firstReviewed = reviewDrafts(context, next);
    setOpen(
      new Set(
        groupReview(firstReviewed, context)
          .filter((group) => group.changed.some(needsAttention))
          .map((group) => group.key),
      ),
    );
    setChecksBefore(before.data);
    setPlanAtReview(planBefore.data);
    void queryClient.invalidateQueries({ queryKey: contextKey });
    apply.reset();
    setStep("review");
  };

  // ---- ③ Review ----
  const edit = (index: number, change: Partial<DraftV2>) =>
    setDrafts((current) =>
      current.map((draft, at) =>
        at === index ? { ...draft, ...change } : draft,
      ),
    );
  const indexOf = (item: ReviewedV2) => drafts.indexOf(item.draft);
  // Fact pressed on what has no saved value yet: nothing for M2 to attach to (6.7 ③).
  const [applyFirst, setApplyFirst] = useState<ReadonlySet<number>>(new Set());
  const setFau = (item: ReviewedV2, change: FauChange) => {
    const at = indexOf(item);
    setApplyFirst((current) => {
      const next = new Set(current);
      next.delete(at);
      return next;
    });
    edit(at, {
      classification:
        change.fau === null
          ? null
          : { fau: change.fau, confidence: change.confidence ?? null },
      chosen: true,
    });
  };
  const modals = useModal();
  const forFact = useRouterState({
    select: (state) => state.location.state.evidenceForFact === true,
  });
  /** What M2 attaches to for a change: a saved answer, cost row or number. */
  const evidenceTargetOf = (item: ReviewedV2) => {
    const at = item.draft.target;
    if (at.kind === "question") {
      return {
        type: "validation_answer" as const,
        id: id ?? "",
        key: at.questionKey,
      };
    }
    if (at.kind === "number") {
      return { type: "economics_input" as const, id: id ?? "", key: at.field };
    }
    if (at.kind === "row" && at.rowKind === "cost_item") {
      return { type: "cost_item" as const, id: at.rowId, key: null };
    }
    return null;
  };
  const aboutOf = (ref: {
    type: EvidenceTargetType;
    id: string;
    key: string | null;
  }) => [ref.type, ref.id, ...(ref.key === null ? [] : [ref.key])].join(":");
  /** Whether what the change goes to holds a value now, which M2 can make a Fact. */
  const savedValue = (item: ReviewedV2) => {
    const at = item.draft.target;
    if (at.kind === "question") return item.current !== null;
    if (at.kind === "number") return item.current !== null;
    return item.fields.find((field) => field.key === "amount")?.current != null;
  };
  /**
   * Fact on ③ (design-spec 6.7 ③): evidence it counts makes it a Fact; without any, M2
   * attaches some to a saved value (V4 setFact), and an item with no saved value is told
   * to be applied first.
   */
  const pressFact = (item: ReviewedV2) => {
    const counted = item.evidence.kept + item.evidence.added.length;
    const ref = evidenceTargetOf(item);
    if (counted > 0) {
      setFau(item, { fau: "fact", confidence: null } as FauChange);
      return;
    }
    if (ref === null || !savedValue(item)) {
      setApplyFirst((current) => new Set(current).add(indexOf(item)));
      return;
    }
    modals.open("evidence", { about: aboutOf(ref), forFact: true });
  };
  const editField = (item: ReviewedV2, key: string, value: string) =>
    edit(indexOf(item), { fields: { ...item.draft.fields, [key]: value } });
  const checkbox = (item: ReviewedV2, label: string) => (
    <Checkbox
      aria-label={t("ai:v2.review.applyItem", { item: label })}
      isSelected={item.draft.apply && !item.isBlocked}
      isDisabled={item.isBlocked}
      onChange={(apply) => edit(indexOf(item), { apply })}
    />
  );

  /** "Updated by …" for an answer someone else saved since 25 opened (6.7 ③). */
  const updatedSince = (question: ImportContext["questions"][number]) => {
    const { current } = question;
    if (
      (opened.get(question.questionKey) ?? 0) === current.lockVersion ||
      current.updatedBy?.id === me.id ||
      current.updatedAt === null
    ) {
      return null;
    }
    const when = formatRelativeTime(current.updatedAt, {
      timeZone: me.timezone,
    });
    return current.updatedBy === null
      ? t("ai:import.review.updatedBySomeone", { when })
      : t("ai:import.review.updatedBy", {
          name: current.updatedBy.displayName,
          when,
        });
  };
  const questionCard = (item: ReviewedV2) => {
    const target = item.draft.target;
    const question = context.questions.find(
      (q) => target.kind === "question" && q.questionKey === target.questionKey,
    );
    if (question === undefined) return null;
    if (item.kind === "table") return tableCard(item);
    return (
      <ImportCard
        key={question.questionKey}
        select={checkbox(item, item.label)}
        code={
          isValidation
            ? item.label
            : t("ai:v2.review.rowLabel", {
                section: question.sectionKey,
                title: question.questionKey,
              })
        }
        title={question.prompt}
      >
        <Grid columns={{ mobile: 1, tablet: 2 }} gap="space-300">
          <Stack gap="space-100">
            <Flex gap="space-100" alignItems="center" wrap>
              <Text variant="caption" tone="secondary">
                {t("ai:import.review.current")}
              </Text>
              {updatedSince(question) !== null && (
                <Text variant="caption" tone="notice">
                  {updatedSince(question)}
                </Text>
              )}
              {question.current.classification !== null && (
                <Flex gap="space-75" alignItems="center">
                  <MoonGlyph
                    state={moonOf[question.current.classification.state]}
                    size="S"
                  />
                  <Text variant="caption" tone="secondary">
                    {fauLabel(question.current.classification.state, {
                      confidence: question.current.classification.confidence,
                      evidenceCount:
                        question.current.classification.evidence.length,
                    })}
                  </Text>
                </Flex>
              )}
            </Flex>
            {question.current.text === null ? (
              <Text variant="body-long" tone="tertiary">
                {t("ai:import.review.empty")}
              </Text>
            ) : (
              <DiffText
                variant="before"
                before={question.current.text}
                after={item.draft.text ?? question.current.text}
              />
            )}
          </Stack>
          <Stack gap="space-200">
            <Text variant="caption" tone="secondary">
              {t("ai:import.review.imported")}
              {t("ai:import.review.youCanEdit")}
            </Text>
            {item.draft.text !== undefined && (
              <DiffTextArea
                aria-label={t("ai:import.review.importedAnswer", {
                  question: item.label,
                })}
                before={question.current.text ?? ""}
                value={item.draft.text}
                onChange={(text) => edit(indexOf(item), { text })}
                errorMessage={item.errors[0]}
                isReadOnly={!isOnline}
              />
            )}
            <FauOfChange
              item={item}
              label={item.label}
              onChange={(change) => setFau(item, change)}
              onFactPress={() => pressFact(item)}
              hasSavedValue={question.current.text !== null}
              isApplyFirst={applyFirst.has(indexOf(item))}
            />
            <EvidenceLine item={item} />
            <Ignored item={item} />
          </Stack>
        </Grid>
      </ImportCard>
    );
  };

  const tableCard = (item: ReviewedV2) => {
    const target = item.draft.target;
    const question = context.questions.find(
      (q) => target.kind === "question" && q.questionKey === target.questionKey,
    );
    const columns =
      question?.options?.kind === "table" ? question.options.columns : [];
    const now = question?.current.rows ?? [];
    const currency = currencyOf(context);
    const typedRows = item.draft.table ?? [];
    const nowText = (index: number, column: (typeof columns)[number]) =>
      cellText(now[index]?.[column.key], column.type, currency);
    const isRowChanged = (index: number) =>
      index >= now.length ||
      columns.some(
        (column) =>
          column.key !== "name" &&
          (typedRows[index]?.[column.key] ?? "") !== nowText(index, column),
      );
    const updatedRows = typedRows.filter(
      (_, index) => index < now.length && isRowChanged(index),
    ).length;
    const newRows = Math.max(typedRows.length - now.length, 0);
    const code =
      question === undefined
        ? item.label
        : t("ai:v2.review.rowLabel", {
            section: question.sectionKey,
            title: question.questionKey,
          });
    return (
      <ImportCard
        key={question?.questionKey}
        select={checkbox(item, item.label)}
        code={code}
        title={question?.prompt ?? item.label}
        end={
          item.isBlocked
            ? undefined
            : [
                updatedRows > 0
                  ? t("ai:v2.review.count.updated", { count: updatedRows })
                  : null,
                newRows > 0
                  ? t("ai:v2.review.count.newRow", { count: newRows })
                  : null,
              ]
                .filter((part) => part !== null)
                .join(" · ") || undefined
        }
      >
        {item.isBlocked ? (
          <ImportWarning>{item.errors[0]}</ImportWarning>
        ) : (
          <ImportTable
            layout="rows"
            aria-label={item.label}
            columns={[
              { key: "#", label: "" },
              ...columns.map((column) => ({
                key: column.key,
                label: column.label,
              })),
            ]}
            rows={typedRows.map((typed, index) => {
              const isNew = index >= now.length;
              const changed = isRowChanged(index);
              const cells: Record<string, ReactNode> = {
                "#": isNew ? (
                  <ImportMark kind="new" />
                ) : (
                  <Text variant="caption">{index + 1}</Text>
                ),
              };
              for (const column of columns) {
                const value = typed[column.key] ?? "";
                cells[column.key] =
                  column.key === "name" ? (
                    isNew ? (
                      <Text variant="caption" tone="tertiary">
                        {t("ai:v2.review.nameAfter")}
                      </Text>
                    ) : (
                      <Text variant="body-sm">
                        {String(now[index]?.name ?? "")}
                      </Text>
                    )
                  ) : changed ? (
                    <DiffTextArea
                      aria-label={`${column.label} ${index + 1}`}
                      before={isNew ? "" : nowText(index, column)}
                      value={value}
                      onChange={(next) =>
                        edit(indexOf(item), {
                          table: typedRows.map((row, at) =>
                            at === index ? { ...row, [column.key]: next } : row,
                          ),
                        })
                      }
                      isReadOnly={!isOnline}
                    />
                  ) : (
                    <Text variant="body-sm" tone="secondary">
                      {value}
                    </Text>
                  );
              }
              return { id: String(index), cells };
            })}
          />
        )}
        {!item.isBlocked && item.errors.length > 0 && (
          <Text variant="body-sm" tone="negative" elementType="p">
            {item.errors.join(" ")}
          </Text>
        )}
        {columns.some((column) => column.key === "name") && now.length > 0 && (
          <Text variant="caption" tone="tertiary" elementType="p">
            {t("ai:v2.review.namesStay", {
              names: now
                .map((_, index) => t("ai:v2.tableName", { n: index + 1 }))
                .join(", "),
            })}
          </Text>
        )}
        <Ignored item={item} />
      </ImportCard>
    );
  };

  /** A field of a row's card in the input its kind takes (design-spec 6.7 ③). */
  const fieldInput = (
    item: ReviewedV2,
    field: ReviewedV2["fields"][number],
  ) => {
    const name = t("ai:v2.review.fieldOf", {
      field: field.label,
      item: item.title,
    });
    const change = (typed: string) => editField(item, field.key, typed);
    const labelOf = (value: string) =>
      field.options?.find((option) => option.value === value)?.label ?? value;
    // A value the AI wrote that does not read stays typed text, to be fixed in place.
    const unread = field.error !== null && field.typed.trim() !== "";
    if (field.kind === "choice" && field.options !== null && !unread) {
      return (
        <Picker
          aria-label={name}
          items={field.options.map((option) => ({
            id: option.value,
            label: option.label,
          }))}
          value={typeof field.value === "string" ? field.value : null}
          onChange={(value) => change(value === null ? "" : labelOf(value))}
          errorMessage={field.error ?? undefined}
          isDisabled={!isOnline}
        />
      );
    }
    if (field.kind === "choices" && field.options !== null && !unread) {
      return (
        <TagGroup
          aria-label={name}
          size="S"
          selectionMode="multiple"
          items={field.options.map((option) => ({
            id: option.value,
            label: option.label,
          }))}
          selectedKeys={Array.isArray(field.value) ? field.value : []}
          onSelectionChange={(keys) =>
            change(
              (field.options ?? [])
                .filter((option) => keys.has(option.value))
                .map((option) => option.label)
                .join(", "),
            )
          }
          isDisabled={!isOnline}
        />
      );
    }
    if (field.kind === "date" && !unread) {
      return (
        <DatePicker
          aria-label={name}
          value={typeof field.value === "string" ? field.value : null}
          onChange={(value) => change(value ?? "")}
          isDisabled={!isOnline}
        />
      );
    }
    if (field.kind === "long") {
      return (
        <TextArea
          aria-label={name}
          value={field.typed}
          onChange={change}
          errorMessage={field.error ?? undefined}
          isReadOnly={!isOnline}
          width="full"
        />
      );
    }
    return (
      <TextField
        aria-label={name}
        value={field.typed}
        onChange={change}
        errorMessage={field.error ?? undefined}
        isReadOnly={!isOnline}
        width="full"
      />
    );
  };
  /** The changes that cite a research log this reply adds. */
  const citing = (item: ReviewedV2) => {
    const target = item.draft.target;
    if (target.kind !== "new" || target.rowKind !== "research_log_entry") {
      return [];
    }
    return reviewed.filter((other) =>
      other.draft.evidence.some(
        (piece) =>
          piece.kind === "log" && piece.id.toUpperCase() === `RL.${target.ref}`,
      ),
    );
  };
  /** "Used as evidence by {n} items", or what unchecking it takes away. */
  const usedBy = (item: ReviewedV2) => {
    const items = citing(item);
    if (items.length === 0) return null;
    if (item.draft.apply) {
      return (
        <Text variant="caption" tone="secondary" elementType="p">
          {t("ai:v2.review.usedBy", { count: items.length })}
        </Text>
      );
    }
    const back = items.filter((other) => other.fauNote === "no_evidence");
    const lead = t("ai:v2.review.uncheckedLead", { count: items.length });
    return (
      <ImportWarning>
        {back.length === 0
          ? t("ai:v2.review.unchecked", { lead })
          : t("ai:v2.review.uncheckedBack", {
              lead,
              count: back.length,
              items: back.map((other) => other.label).join(", "),
            })}
      </ImportWarning>
    );
  };

  const rowCard = (item: ReviewedV2) => {
    const isNew = item.kind === "new";
    // An updated row shows the fields that change, each after what it holds now.
    const shown = isNew
      ? item.fields
      : item.fields.filter((field) => field.changed);
    return (
      <ImportCard
        key={`${item.draft.target.kind}:${JSON.stringify(item.draft.target)}`}
        select={checkbox(item, item.label)}
        mark={<ImportMark kind={isNew ? "new" : "updated"} />}
        title={item.title}
      >
        <ImportFields>
          {shown.map((field) => (
            <ImportField
              key={field.key}
              label={field.label}
              before={isNew ? null : field.current}
            >
              {fieldInput(item, field)}
            </ImportField>
          ))}
          {item.evidence.tags.length > 0 && (
            <ImportField label={t("ai:v2.review.evidence")}>
              <EvidenceTags tags={item.evidence.tags} />
            </ImportField>
          )}
        </ImportFields>
        {item.evidence.notFound.length > 0 && (
          <Text variant="body-sm" tone="notice" elementType="p">
            {t("ai:v2.review.notFound", {
              ids: item.evidence.notFound.join(", "),
            })}
          </Text>
        )}
        <FauOfChange
          item={item}
          label={item.label}
          onChange={(change) => setFau(item, change)}
          onFactPress={() => pressFact(item)}
          hasSavedValue={!isNew}
          isApplyFirst={applyFirst.has(indexOf(item))}
        />
        {usedBy(item)}
        {item.errors
          .filter(
            (error) => !item.fields.some((field) => field.error === error),
          )
          .map((error) => (
            <Text key={error} variant="body-sm" tone="negative" elementType="p">
              {error}
            </Text>
          ))}
        <Ignored item={item} />
      </ImportCard>
    );
  };

  /**
   * A cost row in ③'s table: its name with its table under it ("Variable, % of price"); a
   * new one its Name to type and its table to choose (design-spec 6.7 ③).
   */
  const costRowCell = (item: ReviewedV2, typed: string) => {
    const isPercent = typed.trim().endsWith("%");
    if (item.kind === "new") {
      const categories = ["initial", "monthly_fixed", "variable"] as const;
      return (
        <Stack gap="space-75">
          <Flex gap="space-75" alignItems="center">
            <ImportMark kind="new" />
            <TextField
              aria-label={t("ai:v2.review.fieldOf", {
                field: t("ai:v2.field.name"),
                item: item.title,
              })}
              value={item.draft.fields.name ?? ""}
              onChange={(value) => editField(item, "name", value)}
              isReadOnly={!isOnline}
            />
          </Flex>
          <Flex gap="space-75" alignItems="center">
            <Picker
              aria-label={t("ai:v2.review.fieldOf", {
                field: t("ai:v2.field.category"),
                item: item.title,
              })}
              size="S"
              items={categories.map((category) => ({
                id: category,
                label: t(`ai:v2.category.${category}`),
              }))}
              value={item.category}
              onChange={(value) =>
                editField(
                  item,
                  "category",
                  value === null ? "" : t(`ai:v2.category.${value}`),
                )
              }
              isDisabled={!isOnline}
            />
            {isPercent && (
              <Text variant="caption" tone="secondary">
                {t("ai:v2.review.ofPrice")}
              </Text>
            )}
          </Flex>
        </Stack>
      );
    }
    return (
      <Stack gap="space-25">
        <Text variant="body-sm">{item.title}</Text>
        {item.category !== null && (
          <Text variant="caption" tone="secondary">
            {isPercent
              ? t("ai:v2.review.categoryOfPrice", {
                  category: t(`ai:v2.category.${item.category}`),
                })
              : t(`ai:v2.category.${item.category}`)}
          </Text>
        )}
      </Stack>
    );
  };

  const valueTable = (items: readonly ReviewedV2[], isNumbers: boolean) => (
    <ImportTable
      layout="values"
      aria-label={
        isNumbers ? t("validation:sections.06-08") : t("validation:sections.05")
      }
      columns={[
        {
          key: "row",
          label: t(
            isNumbers ? "ai:v2.review.column.input" : "ai:v2.review.column.row",
          ),
        },
        { key: "current", label: t("ai:v2.review.column.current") },
        { key: "imported", label: t("ai:v2.review.column.imported") },
        { key: "fau", label: t("ai:v2.review.column.fau") },
        { key: "evidence", label: t("ai:v2.review.column.evidence") },
      ]}
      rows={items.map((item) => {
        const amount = item.fields.find((field) => field.key === "amount");
        const typed = isNumbers
          ? (item.draft.fields.value ?? "")
          : (amount?.typed ?? "");
        const current = isNumbers ? item.current : (amount?.current ?? null);
        return {
          id: item.label,
          select: checkbox(item, item.label),
          cells: {
            row: isNumbers ? (
              <Text variant="body-sm">{item.title}</Text>
            ) : (
              costRowCell(item, typed)
            ),
            current:
              current === null ? (
                <Text variant="caption" tone="tertiary">
                  {t("ai:v2.review.empty")}
                </Text>
              ) : (
                <Text variant="body-sm">{current}</Text>
              ),
            imported: (
              <TextField
                aria-label={t("ai:v2.review.fieldOf", {
                  field: t("ai:v2.review.column.imported"),
                  item: item.label,
                })}
                width="full"
                value={typed}
                onChange={(value) =>
                  editField(item, isNumbers ? "value" : "amount", value)
                }
                errorMessage={item.errors[0]}
                isReadOnly={!isOnline}
              />
            ),
            fau:
              item.fauState === null ? null : (
                <Stack gap="space-50">
                  <FauPicker
                    aria-label={t("ai:import.review.fau", {
                      question: item.title,
                    })}
                    state={stateOf(item)}
                    confidence={item.confidence}
                    evidenceCount={
                      item.evidence.kept + item.evidence.added.length
                    }
                    hasValue={item.fauState !== "empty" || typed.trim() !== ""}
                    onChange={(change) => setFau(item, change)}
                    onFactPress={() => pressFact(item)}
                    isReadOnly={!isOnline || item.errors.length > 0}
                    size="S"
                    layout="popover"
                  />
                  {item.fauNote !== null && item.fauNote !== "no_evidence" && (
                    <Text variant="caption" tone="notice" elementType="p">
                      {fauNoteText(item.fauNote, current !== null)}
                    </Text>
                  )}
                  {applyFirst.has(indexOf(item)) && (
                    <Text variant="caption" tone="notice" elementType="p">
                      {t("ai:import.review.applyFirst")}
                    </Text>
                  )}
                </Stack>
              ),
            evidence:
              item.fauNote === "no_evidence" ? (
                <ImportNotice>
                  {t("ai:v2.review.factWithoutEvidence")}
                </ImportNotice>
              ) : item.evidence.tags.length === 0 ? (
                <Text variant="caption" tone="tertiary">
                  {t("ai:v2.review.none")}
                </Text>
              ) : (
                <EvidenceTags tags={item.evidence.tags} />
              ),
          },
        };
      })}
    />
  );

  /**
   * What a section's head says before its F/A/U (design-spec 6.7 ③): the question that
   * decides others ("OCEAN: Mixed · 7 questions shown by it"), the checks new research logs
   * support, the cost rows left Empty.
   */
  const groupExtra = (group: ReviewGroup): string[] => {
    const out: string[] = [];
    for (const item of group.changed) {
      const target = item.draft.target;
      if (target.kind !== "question" || typeof item.draft.text !== "string") {
        continue;
      }
      const value = item.draft.text.trim();
      const shown = context.questions.filter((question) =>
        (question.displayCondition?.[target.questionKey] ?? []).includes(value),
      ).length;
      if (shown > 0) {
        out.push(
          t("ai:v2.review.summary.decides", {
            title: item.title,
            value,
            count: shown,
          }),
        );
      }
    }
    const logs = group.changed.filter(
      (item) =>
        (item.draft.target.kind === "new" ||
          item.draft.target.kind === "row") &&
        item.draft.target.rowKind === "research_log_entry",
    );
    if (logs.length > 0) {
      const tags = ["local_price", "permits", "demand_signal"] as const;
      const counts = tags
        .map((tag) => ({
          tag,
          count: logs.filter((item) => {
            const field = item.fields.find((f) => f.key === "supportsChecks");
            return Array.isArray(field?.value) && field.value.includes(tag);
          }).length,
        }))
        .filter(({ count }) => count > 0);
      if (counts.length > 0) {
        out.push(
          t("ai:v2.review.summary.supports", {
            list: counts
              .map(({ tag, count }) =>
                t("ai:v2.review.summary.supportsCount", {
                  check: t(`ai:v2.review.summary.check.${tag}`),
                  count,
                }),
              )
              .join(" · "),
          }),
        );
      }
    }
    if (isValidation && group.key === "05") {
      const changes = new Map(
        reviewed
          .filter(
            (item) =>
              item.draft.apply &&
              item.draft.target.kind === "row" &&
              item.draft.target.rowKind === "cost_item",
          )
          .map((item) => [
            (item.draft.target as { rowId: string }).rowId,
            item,
          ]),
      );
      const leftEmpty = (context.rows?.costItems ?? []).filter((row) => {
        const change = changes.get(row.id);
        if (change === undefined) return row.classification.state === "empty";
        return change.fauState === "empty";
      }).length;
      if (leftEmpty > 0) {
        out.push(t("ai:v2.review.summary.leftEmpty", { count: leftEmpty }));
      }
    }
    return out;
  };

  const groupSummary = (group: ReviewGroup) => {
    const fau = groupFau(group);
    const parts = [
      fau.fact > 0 ? t("ai:v2.review.summary.fact", { count: fau.fact }) : null,
      fau.assumption > 0
        ? t("ai:v2.review.summary.assumption", { count: fau.assumption })
        : null,
      fau.unknown > 0
        ? t("ai:v2.review.summary.unknown", { count: fau.unknown })
        : null,
    ].filter((part): part is string => part !== null);
    const blocked = group.changed.some((item) => item.isBlocked);
    const extra = groupExtra(group);
    if (
      parts.length === 0 &&
      extra.length === 0 &&
      fau.needsEvidence === 0 &&
      !blocked
    )
      return undefined;
    return (
      <ImportSummaryParts>
        {[...extra, ...(parts.length > 0 ? [parts.join(" · ")] : [])].map(
          (part) => (
            <span key={part}>{part}</span>
          ),
        )}
        {fau.needsEvidence > 0 && (
          <ImportNotice>
            {t("ai:v2.review.summary.needsEvidence", {
              count: fau.needsEvidence,
            })}
          </ImportNotice>
        )}
        {blocked && (
          <ImportNotice>{t("ai:v2.review.summary.fewerRows")}</ImportNotice>
        )}
      </ImportSummaryParts>
    );
  };

  const groupBody = (group: ReviewGroup) => {
    const tableItems = group.changed.filter(
      (item) =>
        item.kind === "number" ||
        ((item.draft.target.kind === "row" ||
          item.draft.target.kind === "new") &&
          item.draft.target.rowKind === "cost_item"),
    );
    const cards = group.changed.filter((item) => !tableItems.includes(item));
    const shownCards = cards.slice(0, 2);
    const shownTable = tableItems.slice(0, 4);
    const rest = [...cards.slice(2), ...tableItems.slice(4)];
    const render = (item: ReviewedV2) =>
      item.kind === "question" || item.kind === "table"
        ? questionCard(item)
        : rowCard(item);
    return (
      <>
        {shownTable.length > 0 && valueTable(shownTable, group.key === "06-08")}
        {shownCards.map(render)}
        {rest.length > 0 && (
          <Disclosure
            title={t("ai:v2.review.more", {
              count: rest.length,
              section: group.key === "06-08" ? "06–08" : group.key,
            })}
            headingLevel={3}
          >
            <Stack gap="space-200">
              {rest.some((item) => tableItems.includes(item)) &&
                valueTable(
                  rest.filter((item) => tableItems.includes(item)),
                  group.key === "06-08",
                )}
              {rest.filter((item) => !tableItems.includes(item)).map(render)}
            </Stack>
          </Disclosure>
        )}
      </>
    );
  };

  const groupSelect = (group: ReviewGroup) => {
    const checkable = group.changed.filter((item) => !item.isBlocked);
    const selected = checkable.filter((item) => item.draft.apply).length;
    return (
      <Checkbox
        aria-label={t("ai:v2.review.applyGroup", { section: group.title })}
        isSelected={selected === checkable.length && selected > 0}
        isIndeterminate={selected > 0 && selected < checkable.length}
        onChange={(apply) =>
          setDrafts((current) =>
            current.map((draft) =>
              checkable.some((item) => item.draft === draft)
                ? { ...draft, apply }
                : draft,
            ),
          )
        }
      />
    );
  };

  // ---- ④ Result ----
  const after = useQuery({
    ...validationHomeQuery(ideaId),
    enabled: isValidation && step === "applied",
  });
  const planAfter = useQuery({
    ...planHomeQuery(ideaId, id ?? ""),
    enabled: !isValidation && id !== undefined && step === "applied",
  });
  // The numbers after the import: the break-even row says what it needs against the reach.
  const economicsAfter = useQuery({
    ...economicsQuery(ideaId, id ?? ""),
    enabled: isValidation && id !== undefined && step === "applied",
  });
  const discarded = matched.filter(
    (_, index) =>
      choices[index]?.discarded === true || choices[index]?.target === null,
  );

  let content: ReactNode;
  let actions: ReactNode;
  let note: ReactNode;
  if (target.archived !== null) {
    content = <InlineAlert>{t(`ai:archived.${target.archived}`)}</InlineAlert>;
  } else if (step === "paste") {
    content = (
      <Stack gap="space-300">
        <TextArea
          label={t("ai:import.reply")}
          placeholder={t("ai:import.replyPlaceholder")}
          value={pasted}
          onChange={(value) => {
            setPasted(value);
            setPasteError(null);
            setNoIds(false);
          }}
          errorMessage={pasteError ?? undefined}
          isRequired
          width="full"
        />
        <Flex gap="space-200" alignItems="center" wrap>
          <Text tone="secondary">{t("ai:import.or")}</Text>
          <FileTrigger
            acceptedFileTypes={[
              ".md",
              ".json",
              "text/markdown",
              "application/json",
              "text/plain",
            ]}
            onSelect={(files) => void readFile(files)}
          >
            <Button variant="secondary">
              <FileUp />
              {t("ai:import.upload")}
            </Button>
          </FileTrigger>
        </Flex>
        {noIds && (
          <InlineAlert variant="notice" title={t("ai:import.noIds")}>
            <Stack gap="space-200">
              <Text>{t("ai:import.expected")}</Text>
              <Well>
                <Text variant="body-long" elementType="div">
                  {[
                    t("ai:import.exampleHeading", {
                      id: questionItems[0]?.id ?? "",
                    }),
                    t("ai:import.expectedAnswer"),
                  ].join("\n")}
                </Text>
              </Well>
              <Flex>
                <Button variant="secondary" onPress={continueWithoutIds}>
                  {t("ai:import.continueAnyway")}
                </Button>
              </Flex>
            </Stack>
          </InlineAlert>
        )}
      </Stack>
    );
    actions = (
      <Button key="next" variant="primary" onPress={readReply}>
        {t("ai:nextStep")}
        <ArrowRight />
      </Button>
    );
  } else if (step === "match") {
    const isEmpty = chosen.length === 0;
    content = (
      <Stack gap="space-300">
        {isEmpty && (
          <InlineAlert variant="notice" title={t("ai:import.match.nothing")}>
            <Flex>
              <Button variant="secondary" onPress={() => setStep("paste")}>
                {t("ai:import.match.backToPaste")}
              </Button>
            </Flex>
          </InlineAlert>
        )}
        {hasDuplicates && (
          <InlineAlert variant="notice">
            {t("ai:import.match.duplicates")}
          </InlineAlert>
        )}
        <Stack gap="space-200">
          <Divider />
          {matched.map((block, index) => {
            const choice = choices[index] ?? { target: null, discarded: false };
            const message = blockMessage(
              t,
              block,
              choice,
              isDuplicateChoice(choice),
            );
            const isQuestion =
              block.block.id === null ||
              block.target?.kind === "question" ||
              /^(V|P)\./u.test(block.block.id ?? "");
            const name =
              block.block.id === null
                ? t("ai:import.match.unnamed", {
                    excerpt: (() => {
                      // A block's first line, cut at 40 characters as v1's (6.7 ②).
                      const line =
                        (block.block.body ?? "")
                          .trim()
                          .split("\n")[0]
                          ?.trim() ?? "";
                      const chars = Array.from(line);
                      return chars.length > 40
                        ? t("ai:import.match.truncated", {
                            text: chars.slice(0, 40).join("").trimEnd(),
                          })
                        : line;
                    })(),
                  })
                : (() => {
                    const title = blockTitle(block, context);
                    return title === null
                      ? t("ai:import.match.id", { id: block.block.id })
                      : t("ai:import.match.named", {
                          id: block.block.id,
                          title,
                        });
                  })();
            return (
              <Stack key={block.block.index} gap="space-200">
                <Flex
                  justifyContent="space-between"
                  alignItems="center"
                  gap="space-200"
                  wrap
                >
                  <Stack gap="space-50">
                    <Text variant="label">{name}</Text>
                    <Text
                      variant="body-sm"
                      tone={message.isQuiet ? "secondary" : "notice"}
                    >
                      {message.text}
                    </Text>
                  </Stack>
                  <Flex gap="space-100" alignItems="center" wrap>
                    {isQuestion &&
                      !choice.discarded &&
                      block.status !== "not_importable" && (
                        <ComboBox
                          aria-label={t("ai:import.match.question", {
                            block: name,
                          })}
                          placeholder={t("ai:import.match.choose")}
                          items={questionItems}
                          value={
                            choice.target?.kind === "question"
                              ? choice.target.questionKey
                              : null
                          }
                          onChange={(questionKey) =>
                            setChoices((current) =>
                              current.map((c, at) =>
                                at === index
                                  ? {
                                      discarded: false,
                                      target:
                                        questionKey === null
                                          ? null
                                          : { kind: "question", questionKey },
                                    }
                                  : c,
                              ),
                            )
                          }
                        />
                      )}
                    {isDuplicateChoice(choice) && (
                      <Button
                        variant="secondary"
                        onPress={() => {
                          // "Use this one": the other blocks going to the same place go.
                          const key = JSON.stringify(choice.target);
                          setChoices((current) =>
                            current.map((c, at) =>
                              at !== index &&
                              !c.discarded &&
                              JSON.stringify(c.target) === key
                                ? { ...c, discarded: true }
                                : c,
                            ),
                          );
                          // The button goes with the duplicate: focus stays in the row.
                          requestAnimationFrame(() =>
                            document
                              .getElementById(discardIdOf(index))
                              ?.focus(),
                          );
                        }}
                      >
                        {t("ai:import.match.useThis")}
                      </Button>
                    )}
                    <Button
                      id={discardIdOf(index)}
                      variant="secondary"
                      isQuiet
                      onPress={() =>
                        setChoices((current) =>
                          current.map((c, at) =>
                            at === index
                              ? { ...c, discarded: !c.discarded }
                              : c,
                          ),
                        )
                      }
                    >
                      {choice.discarded
                        ? t("ai:import.match.undo")
                        : t("ai:import.match.discard")}
                    </Button>
                  </Flex>
                </Flex>
                <Divider />
              </Stack>
            );
          })}
        </Stack>
      </Stack>
    );
    actions = (
      <>
        <Button key="back" variant="secondary" onPress={() => setStep("paste")}>
          <ArrowLeft />
          {t("ai:previousStep")}
        </Button>
        <Button
          key="next"
          variant="primary"
          onPress={toReview}
          isDisabled={isEmpty || hasDuplicates}
        >
          {t("ai:nextStep")}
          <ArrowRight />
        </Button>
      </>
    );
  } else if (step === "review") {
    const changes = groups.reduce(
      (sum, group) => sum + group.changed.length,
      0,
    );
    const noEvidence = reviewed.filter(
      (item) => item.draft.apply && item.fauNote === "no_evidence",
    ).length;
    const fewer = reviewed.filter((item) => item.isBlocked).length;
    const unchanged = groups.flatMap((group) => group.unchanged);
    content =
      changes === 0 ? (
        <IllustratedMessage
          icon={<FileCheck />}
          heading={t("ai:import.review.noChanges")}
          actions={
            <Button variant="secondary" onPress={back}>
              {t("ai:import.review.close")}
            </Button>
          }
        >
          {t("ai:import.review.noChangesBody")}
        </IllustratedMessage>
      ) : (
        <Stack gap="space-200">
          {conflict && (
            <InlineAlert variant="notice">
              {t("errors:CONFLICT_MULTI", { context: "import" })}
            </InlineAlert>
          )}
          <Stack gap="space-75">
            <Text variant="body-sm" tone="secondary">
              <strong>{t("ai:v2.review.lead", { count: changes })}</strong>
              {t(
                isValidation
                  ? "ai:v2.review.leadRest"
                  : "ai:v2.review.leadRestPlan",
                {
                  sections: groups.length,
                },
              )}
            </Text>
            {noEvidence > 0 && (
              <StatusLight variant="unclassified" size="S">
                {t("ai:v2.review.noEvidence", { count: noEvidence })}
              </StatusLight>
            )}
            {fewer > 0 && (
              <StatusLight variant="unclassified" size="S">
                {t("ai:v2.review.fewerRows", { count: fewer })}
              </StatusLight>
            )}
          </Stack>
          {groups.map((group) => (
            <ImportGroup
              key={group.key}
              select={groupSelect(group)}
              title={group.title}
              count={groupCount(group, kind)}
              summary={groupSummary(group)}
              isExpanded={open.has(group.key)}
              onExpandedChange={(isExpanded) =>
                setOpen((current) => {
                  const next = new Set(current);
                  if (isExpanded) next.add(group.key);
                  else next.delete(group.key);
                  return next;
                })
              }
            >
              {groupBody(group)}
            </ImportGroup>
          ))}
          {unchanged.length > 0 && (
            <Disclosure
              title={t("ai:v2.review.unchanged", { count: unchanged.length })}
              headingLevel={2}
            >
              <Stack gap="space-75">
                {unchanged.map((item) => (
                  <Text key={item.label} variant="body-sm" tone="secondary">
                    {item.label}
                  </Text>
                ))}
              </Stack>
            </Disclosure>
          )}
          {apply.isError && !conflict && (
            <ApplyFailure
              error={apply.error}
              onRetry={applyNow}
              isRetryDisabled={!canApply}
            />
          )}
        </Stack>
      );
    // A phone's bar holds the actions alone (design-spec 6.7 ③).
    note = isPhone ? undefined : t("ai:v2.review.note");
    actions = (
      <>
        <Button key="cancel" variant="secondary" isQuiet onPress={back}>
          {t("ai:import.review.cancel")}
        </Button>
        <Button
          key="apply"
          variant="primary"
          onPress={applyNow}
          isPending={apply.isPending}
          isDisabled={!canApply || apply.isPending}
        >
          {t("ai:import.review.applyCount", { count: applying.length })}
        </Button>
      </>
    );
  } else {
    content = (
      <ResultView
        result={result}
        reviewed={atApply?.reviewed ?? reviewed}
        context={atApply?.context ?? context}
        discarded={discarded}
        isValidation={isValidation}
        checksBefore={checksBefore?.checks ?? []}
        validationAfter={after.data ?? null}
        metricsAfter={
          economicsAfter.data === undefined
            ? null
            : metricsOf(economicsAfter.data)
        }
        planBefore={planAtReview ?? null}
        planAfter={planAfter.data ?? null}
        hrefOf={(link) =>
          resultHref(link, context.target.workspaceId ?? "", ideaId, id)
        }
      />
    );
    actions = (
      <Button key="back" variant="primary" onPress={back}>
        {t(
          isValidation
            ? "ai:v2.result.backValidation"
            : "ai:v2.result.backPlan",
        )}
      </Button>
    );
  }

  // M2 from Fact on ③ (6.0.3): what it attaches saves the item as a Fact at once. An M2
  // its URL opens is not from Fact (SDD 4章), so it opens none.
  const aboutItem =
    about === undefined
      ? undefined
      : reviewed.find((item) => {
          const ref = evidenceTargetOf(item);
          return ref !== null && aboutOf(ref) === about;
        });
  const evidenceFor = useSearchModalAbout(
    modal,
    "evidence",
    aboutItem,
    step === "review" && forFact && aboutItem !== undefined,
    true,
  );
  const evidenceRef =
    evidenceFor === undefined ? null : evidenceTargetOf(evidenceFor);
  const classificationNow = (item: ReviewedV2) => {
    const at = item.draft.target;
    if (at.kind === "question") {
      return (
        context.questions.find((q) => q.questionKey === at.questionKey)?.current
          .classification ?? null
      );
    }
    if (at.kind === "number") {
      return (
        context.numbers?.find((n) => n.fieldKey === at.field)?.classification ??
        null
      );
    }
    if (at.kind === "row") {
      return (
        context.rows?.costItems.find((row) => row.id === at.rowId)
          ?.classification ?? null
      );
    }
    return null;
  };
  const lockVersionOf = (item: ReviewedV2) => {
    const latest =
      queryClient.getQueryData<ImportContext>(contextKey) ?? context;
    const at = item.draft.target;
    if (at.kind === "question") {
      return (
        latest.questions.find((q) => q.questionKey === at.questionKey)?.current
          .lockVersion ?? 0
      );
    }
    if (at.kind === "number") {
      return (
        latest.numbers?.find((n) => n.fieldKey === at.field)?.lockVersion ?? 0
      );
    }
    if (at.kind === "row") {
      return (
        latest.rows?.costItems.find((row) => row.id === at.rowId)
          ?.lockVersion ?? 0
      );
    }
    return 0;
  };
  const evidenceSheet = evidenceFor !== undefined &&
    evidenceRef !== null &&
    id !== undefined && (
      <ModalBoundary key="evidence" onClose={modals.close}>
        <EvidenceSheet
          ideaId={ideaId}
          validationId={id}
          item={{
            target: evidenceRef,
            label: evidenceFor.label,
            noun: t("ai:import.review.noun"),
            evidence: classificationNow(evidenceFor)?.evidence ?? [],
            state: classificationNow(evidenceFor)?.state ?? "unclassified",
            hasValue: true,
          }}
          lockVersionNow={() => lockVersionOf(evidenceFor)}
          saveKey={
            evidenceRef.type === "validation_answer"
              ? answerKey(id, evidenceRef.key ?? "")
              : evidenceRef.type === "economics_input"
                ? numberKey(id, evidenceRef.key as EconomicsField)
                : costKey(evidenceRef.id)
          }
          forFact
          onChanged={(changed) => {
            const index = drafts.indexOf(evidenceFor.draft);
            // Evidence attached from Fact saved the item as a Fact (V4 setFact).
            if (changed.classification.fau === "fact") {
              edit(index, {
                classification: { fau: "fact", confidence: null },
                chosen: true,
              });
            }
            void queryClient.invalidateQueries({ queryKey: contextKey });
          }}
          onMarkFact={() =>
            edit(drafts.indexOf(evidenceFor.draft), {
              classification: { fau: "fact", confidence: null },
              chosen: true,
            })
          }
          onReload={() =>
            void queryClient.invalidateQueries({ queryKey: contextKey })
          }
          onClose={modals.close}
        />
      </ModalBoundary>
    );

  return (
    <>
      <StepsPattern
        header={header}
        steps={<ImportSteps current={step} />}
        note={note}
        actions={actions}
        focusKey={step}
      >
        {content}
      </StepsPattern>
      {evidenceSheet}
    </>
  );
}

/** The key metrics of 18's read (V12), as 18 calculates them. */
function metricsOf(data: {
  costItems: readonly CostItem[];
  inputs: readonly EconomicsInput[];
}): KeyMetrics {
  const input = {
    costRows: data.costItems.map((row) => ({
      category: row.category,
      templateKey: row.templateKey,
      inputMode: row.inputMode,
      amount: row.amount,
      percent: row.percent,
      fau: row.classification.fau,
    })),
    inputs: Object.fromEntries(
      data.inputs.map((row) => [
        row.fieldKey,
        { value: row.value, fau: row.classification.fau },
      ]),
    ),
  };
  return buildKeyMetrics(input, computeEconomics(input));
}

/** The route of what a row of ④ names (design-spec 6.7 ④). */
function resultHref(
  link: ResultLink,
  workspaceId: string,
  ideaId: string,
  planId: string | undefined,
): string | undefined {
  switch (link.kind) {
    case "question":
      if (link.sectionKey === "04") {
        return competitorsHref(workspaceId, ideaId, { q: link.questionKey });
      }
      if (link.sectionKey === "08") {
        return economicsHref(workspaceId, ideaId, { q: link.questionKey });
      }
      return isQuestionSection(link.sectionKey)
        ? questionsHref(workspaceId, ideaId, link.sectionKey, link.questionKey)
        : undefined;
    case "cost_row":
      return costsHref(workspaceId, ideaId, { row: link.rowId });
    case "number":
      return economicsHref(workspaceId, ideaId, {
        field: link.field,
      });
    case "plan_item":
      return planId === undefined
        ? undefined
        : planItemHref(workspaceId, ideaId, planId, link.itemNo, {
            ...(link.questionKey === undefined ? {} : { q: link.questionKey }),
          });
    case "section":
      return sectionHref(workspaceId, ideaId, link.key);
  }
}

/** ④: what the import did, what it left, where to go on (design-spec 6.7 ④). */
function ResultView({
  result,
  reviewed,
  context,
  discarded,
  isValidation,
  checksBefore,
  validationAfter,
  metricsAfter,
  planBefore,
  planAfter,
  hrefOf,
}: {
  result: ImportApplyResult | null;
  reviewed: readonly ReviewedV2[];
  context: ImportContext;
  discarded: readonly MatchedBlockV2[];
  isValidation: boolean;
  checksBefore: readonly CheckResult[];
  validationAfter: ValidationHome | null;
  metricsAfter: KeyMetrics | null;
  planBefore: PlanHome | null;
  planAfter: PlanHome | null;
  hrefOf: (link: ResultLink) => string | undefined;
}) {
  const { t: translate } = useTranslation(["ai", "common"]);
  const t = (key: string, options?: Record<string, unknown>) =>
    translate(key as never, options as never) as unknown as string;
  if (result === null) return null;
  const planItems =
    planAfter?.parts.flatMap((part) =>
      part.items.map(({ itemNo, title, filled, total }) => ({
        itemNo,
        title,
        filled,
        total,
      })),
    ) ?? null;
  const needed = stillNeeded(reviewed, discarded, context, planItems);
  const updated = result.sections.reduce((sum, s) => sum + s.updated, 0);
  const added = result.sections.reduce((sum, s) => sum + s.added, 0);
  const stateGlyph = (state: string) =>
    state === "done" ? "fact" : state === "partial" ? "assumption" : "unknown";
  const beforeAfter = (
    old: string | null,
    now: string,
    glyph: (state: string) => FauState,
    word: (state: string) => string,
    oldWord: (state: string) => string = word,
  ) => (
    <>
      {old !== null && old !== now && (
        <>
          <MoonGlyph state={moonOf[glyph(old)]} size="S" />
          <Text variant="caption" tone="tertiary">
            {oldWord(old)}
          </Text>
          <ArrowRight aria-hidden size={14} />
        </>
      )}
      <MoonGlyph state={moonOf[glyph(now)]} size="S" />
      <Text variant="caption">{word(now)}</Text>
    </>
  );
  const currency = currencyOf(context);
  /** A key metric as 13 and 18 write it, or null while it cannot be calculated. */
  const metric = (key: string) => {
    if (metricsAfter === null) return null;
    const value = keyMetricOf(metricsAfter, key);
    return value.value === null ? null : formatMetric(key, value, currency);
  };
  /** 13's reason for a check; for break-even, what it needs against the reach. */
  const reasonOf = (check: CheckResult) => {
    if (check.key === "break_even" && check.state === "done") {
      const units = metric("break_even_units_month");
      const customers = metric("break_even_customers_month");
      const reachable = metric("reachable_customers_month");
      return units === null || customers === null || reachable === null
        ? null
        : t("ai:v2.result.breakEvenReach", { units, customers, reachable });
    }
    return checkReason(check);
  };
  const main = isValidation ? (
    <Stack gap="space-200">
      <Text variant="label">{t("ai:v2.result.checks")}</Text>
      <ImportResultList>
        {(validationAfter?.checks ?? []).map((check) => {
          const old = checksBefore.find((c) => c.key === check.key);
          return (
            <ImportResultRow
              key={check.key}
              title={formatCheckName(check.key, check.params)}
              detail={reasonOf(check)}
              end={beforeAfter(
                old?.state ?? null,
                check.state,
                (state) => stateGlyph(state) as FauState,
                (state) => t(`common:checkState.${state}`),
              )}
            />
          );
        })}
      </ImportResultList>
    </Stack>
  ) : (
    <Stack gap="space-200">
      <Text variant="label">{t("ai:v2.result.items")}</Text>
      <ImportResultList>
        {(planAfter?.parts ?? []).map((part) => {
          const old = planBefore?.parts.find((p) => p.part === part.part);
          return (
            <ImportResultRow
              key={`part-${part.part}`}
              title={t("ai:v2.result.part", {
                part: part.part.toUpperCase(),
                title: t(`ai:v2.result.partName.${part.part}`),
              })}
              detail={t("ai:v2.result.partItems", { count: part.totalItems })}
              end={
                <>
                  {old !== undefined &&
                    old.completeItems !== part.completeItems && (
                      <>
                        <Text variant="caption" tone="tertiary">
                          {t("ai:v2.result.partComplete", {
                            complete: old.completeItems,
                            total: old.totalItems,
                          })}
                        </Text>
                        <ArrowRight aria-hidden size={14} />
                      </>
                    )}
                  <Text variant="label">
                    {t("ai:v2.result.partComplete", {
                      complete: part.completeItems,
                      total: part.totalItems,
                    })}
                  </Text>
                </>
              }
            />
          );
        })}
        {(planAfter?.parts ?? []).flatMap((part) =>
          part.items.flatMap((item) => {
            const old = planBefore?.parts
              .flatMap((p) => p.items)
              .find((i) => i.itemNo === item.itemNo);
            if (old !== undefined && old.filled === item.filled) return [];
            const stateOf = (filled: number, total: number): FauState =>
              filled >= total ? "fact" : filled > 0 ? "assumption" : "unknown";
            return [
              <ImportResultRow
                key={item.itemNo}
                title={`${String(item.itemNo).padStart(2, "0")} ${item.title}`}
                end={beforeAfter(
                  old === undefined ? null : `${old.filled}/${old.total}`,
                  `${item.filled}/${item.total}`,
                  (state) => {
                    const [filled = 0, total = 0] = state
                      .split("/")
                      .map(Number);
                    return stateOf(filled, total);
                  },
                  (state) => {
                    const [filled = 0, total = 0] = state
                      .split("/")
                      .map(Number);
                    return t("ai:v2.result.answered", { filled, total });
                  },
                  (state) => {
                    const [filled = 0, total = 0] = state
                      .split("/")
                      .map(Number);
                    return t("ai:v2.result.filled", { filled, total });
                  },
                )}
              />,
            ];
          }),
        )}
      </ImportResultList>
    </Stack>
  );
  const order = context.sections.map((section) => section.key);
  const sections = [...result.sections].sort((a, b) => {
    const at = (key: string) =>
      isValidation
        ? (VALIDATION_SCOPE_KEYS as readonly string[]).indexOf(key)
        : order.indexOf(key);
    return at(a.key) - at(b.key);
  });
  const aside = (
    <Stack gap="space-300">
      {needed.length > 0 && (
        <Stack gap="space-200">
          <Text variant="label">{t("ai:v2.result.stillNeedsYou")}</Text>
          <ImportResultList>
            {needed.map((row) => {
              const isAttention =
                row.kind !== "not_applied" && row.kind !== "not_imported";
              const names = row.names.join(", ");
              return (
                <ImportResultRow
                  key={row.kind}
                  mark={
                    isAttention ? (
                      <MoonGlyph state={moonOf.unclassified} size="S" />
                    ) : (
                      <Info aria-hidden size={16} />
                    )
                  }
                  title={t(`ai:v2.result.kind.${row.kind}`, {
                    count: row.count,
                  })}
                  detail={
                    row.kind === "not_imported"
                      ? t("ai:v2.result.discarded", { items: names })
                      : row.kind === "facts_without_evidence" ||
                          row.kind === "without_fau"
                        ? t("ai:v2.result.leftUnclassified", { items: names })
                        : names
                  }
                  href={
                    isAttention && row.first !== null
                      ? hrefOf(row.first)
                      : undefined
                  }
                />
              );
            })}
          </ImportResultList>
        </Stack>
      )}
      <Stack gap="space-200">
        <Text variant="label">
          {t(isValidation ? "ai:v2.result.bySection" : "ai:v2.result.byItem")}
        </Text>
        <ImportResultList>
          {sections.map((section) => (
            <ImportResultRow
              key={section.key}
              title={`${sectionKeyText(section.key)} ${
                context.sections.find((g) => g.key === section.key)?.title ?? ""
              }`}
              isEndNumeric
              end={[
                section.updated > 0
                  ? t("ai:v2.result.updated", { count: section.updated })
                  : null,
                section.added > 0
                  ? t("ai:v2.result.added", { count: section.added })
                  : null,
              ]
                .filter((part) => part !== null)
                .join(" · ")}
              href={hrefOf(
                isValidation
                  ? { kind: "section", key: section.key }
                  : { kind: "plan_item", itemNo: Number(section.key) },
              )}
            />
          ))}
        </ImportResultList>
      </Stack>
      <Flex gap="space-100" alignItems="center">
        <History aria-hidden size={16} />
        <Text variant="body-sm" tone="secondary">
          {t("ai:v2.result.history")}
        </Text>
      </Flex>
    </Stack>
  );
  return (
    <Stack gap="space-300">
      <Stack gap="space-75">
        <Heading level={2}>
          {t("ai:v2.result.applied", { count: result.applied })}
        </Heading>
        <Text variant="body-sm" tone="secondary">
          {[
            t("ai:v2.result.updated", { count: updated }),
            t("ai:v2.result.added", { count: added }),
            needed.length > 0
              ? t("ai:v2.result.stillNeedYou", { count: needed.length })
              : null,
          ]
            .filter((part) => part !== null)
            .join(" · ")}
        </Text>
      </Stack>
      <ImportResult main={main} aside={aside} />
    </Stack>
  );
}
