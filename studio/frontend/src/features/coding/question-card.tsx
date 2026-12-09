// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import { Button } from "@/components/ui/button";
import {
  ArrowRight,
  ArrowUp,
  LoaderCircle,
  MessageCircleQuestionMark,
} from "lucide-react";
import {
  type KeyboardEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { DecisionProps, DecisionView } from "./composer-decisions";
import {
  type AttentionForm,
  type OpenQuestionForm,
  attentionLabels,
  hasAnswer,
  pickOption,
  questionLive,
  questionStatus,
} from "./question-flow";
import type { CodingRun } from "./run-session";
import type { NativeAnswer, NativeQuestion } from "./run-types";

// A pointer or digit pick on a single-choice page moves on after this beat, so
// the selection is seen before the next question replaces it.
const AUTO_ADVANCE_MS = 180;
/** Marks the controls that answer the question inside the composer shell. */
const CONTROL = "data-question-control";

interface QuestionWizard {
  form: OpenQuestionForm;
  ids: { heading: string; status: string; answer: string };
  index: number;
  count: number;
  question: NativeQuestion;
  answer: NativeAnswer;
  last: boolean;
  editable: boolean;
  canAdvance: boolean;
  status: string;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  statusRef: React.RefObject<HTMLOutputElement | null>;
  back: () => void;
  advance: () => void;
  pick: (label: string, auto: boolean) => void;
  type: (text: string) => void;
  /** Keyboard routing for the composer shell; ignores everything but answer controls. */
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}

/**
 * One native question asked inside the composer shell, one page at a time.
 * Its draft lives in the run (reconnects and paging keep it); the ordinary
 * prompt draft is never touched. Answers go out only by an explicit Next/Submit.
 */
export function useQuestionWizard({
  form,
  run,
  live,
  focus,
  onReleaseFocus,
}: {
  form: OpenQuestionForm | null;
  run: CodingRun | null;
  /** The current live view holds answer authority for this exact question. */
  live: boolean;
  /** Take focus on arrival (only while following latest activity). */
  focus: boolean;
  /** Controls holding focus went away; hand focus on deliberately. */
  onReleaseFocus: (questionId: string) => void;
}): QuestionWizard | null {
  const prefix = useId();
  const identity = form
    ? `${form.target.request_id}:${form.target.user_request_id}`
    : null;
  // Paging belongs to one exact question, across reconnects (new subscriptions).
  const [paging, setPaging] = useState({ identity, page: 0 });
  const page = paging.identity === identity ? paging.page : 0;
  const questions = form?.question.questions ?? [];
  const index = Math.min(page, Math.max(0, questions.length - 1));
  const question = questions[index];
  const answer = form?.answers.find(
    (item) => item.question_id === question?.id,
  );
  const last = index >= questions.length - 1;
  const editable = Boolean(
    form && live && ["waiting", "error"].includes(form.status),
  );
  const canAdvance = editable && hasAnswer(answer);
  const questionId = form?.target.user_request_id ?? null;

  const headingRef = useRef<HTMLHeadingElement>(null);
  const statusRef = useRef<HTMLOutputElement>(null);
  const heldFocus = useRef(false);
  const focusOnArrival = useRef(focus);
  focusOnArrival.current = focus;
  const releaseFocus = useRef(onReleaseFocus);
  releaseFocus.current = onReleaseFocus;
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelAdvance = () => {
    if (advanceTimer.current !== null) clearTimeout(advanceTimer.current);
    advanceTimer.current = null;
  };

  useEffect(() => {
    if (!questionId) return;
    heldFocus.current = false;
    const owned = (target: EventTarget | null) =>
      target instanceof Element && Boolean(target.closest(`[${CONTROL}]`));
    const interaction = (event: Event) => {
      // Clicking non-focusable text can blur to body with no relatedTarget;
      // that deliberate outside interaction is not focus lost to disabled controls.
      if (event.type === "focusin" && event.target === document.body) return;
      heldFocus.current = owned(event.target);
    };
    const leaveWindow = () => {
      heldFocus.current = false;
    };
    document.addEventListener("pointerdown", interaction, true);
    document.addEventListener("focusin", interaction, true);
    window.addEventListener("blur", leaveWindow);
    // Arrival focus never steals from another control or earlier reading.
    if (
      focusOnArrival.current &&
      (document.activeElement === document.body || !document.activeElement)
    ) {
      headingRef.current?.focus({ preventScroll: true });
      heldFocus.current = true;
    }
    return () => {
      document.removeEventListener("pointerdown", interaction, true);
      document.removeEventListener("focusin", interaction, true);
      window.removeEventListener("blur", leaveWindow);
      if (advanceTimer.current !== null) clearTimeout(advanceTimer.current);
      advanceTimer.current = null;
      // The controls are gone. Restore only focus that belonged to them;
      // never steal it from another input.
      if (heldFocus.current && document.activeElement === document.body)
        releaseFocus.current(questionId);
    };
  }, [questionId]);

  useLayoutEffect(() => {
    if (
      questionId &&
      !editable &&
      heldFocus.current &&
      (document.activeElement === document.body ||
        document.activeElement?.closest(`[${CONTROL}]`))
    )
      statusRef.current?.focus();
  }, [editable, questionId]);

  // Paging keeps keyboard focus with the question being asked.
  const paged = useRef(index);
  useLayoutEffect(() => {
    if (paged.current === index) return;
    paged.current = index;
    if (heldFocus.current) headingRef.current?.focus({ preventScroll: true });
  }, [index]);

  if (!form || !run || !question || !answer) return null;

  const change = (next: NativeAnswer) =>
    run.editAnswer(
      form.target,
      form.answers.map((item) =>
        item.question_id === next.question_id ? next : item,
      ),
    );
  const go = (next: number) => {
    cancelAdvance();
    setPaging({
      identity,
      page: Math.max(0, Math.min(questions.length - 1, next)),
    });
  };
  const advance = () => {
    cancelAdvance();
    if (!canAdvance) return;
    if (last) void run.answer(form.target);
    else go(index + 1);
  };
  const pick = (label: string, auto: boolean) => {
    if (!editable) return;
    change(pickOption(question, answer, label));
    // Single choice with nothing typed: a deliberate pick moves on. The last
    // page waits for Submit; an answer is never sent without asking.
    if (
      auto &&
      !last &&
      !question.allow_multiple &&
      !answer.freeform_text?.trim()
    ) {
      cancelAdvance();
      advanceTimer.current = setTimeout(() => {
        advanceTimer.current = null;
        setPaging({ identity, page: index + 1 });
      }, AUTO_ADVANCE_MS);
    }
  };
  const back = () => go(index - 1);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target;
    if (
      event.nativeEvent.isComposing ||
      !(target instanceof HTMLElement) ||
      !target.closest(`[${CONTROL}]`)
    )
      return;
    // Buttons act on their own Enter/Space; none of them submits a form.
    if (target instanceof HTMLButtonElement) return;
    const typed =
      target instanceof HTMLTextAreaElement && target.value.length > 0;
    const modified = event.altKey || event.ctrlKey || event.metaKey;
    if (/^[1-9]$/.test(event.key) && !modified && !typed) {
      const option = question.options[Number(event.key) - 1];
      if (!option) return;
      event.preventDefault();
      pick(option.label, true);
      return;
    }
    if (event.key === "Enter" && !event.shiftKey && !modified) {
      // Never an implicit submission of the composer's own form.
      event.preventDefault();
      if (editable) advance();
      return;
    }
    if (event.key === "Escape" && index > 0 && !typed) {
      event.preventDefault();
      back();
    }
  };
  return {
    form,
    ids: {
      heading: `${prefix}-heading`,
      status: `${prefix}-status`,
      answer: `${prefix}-answer`,
    },
    index,
    count: questions.length,
    question,
    answer,
    last,
    editable,
    canAdvance,
    status: questionStatus(form, live),
    headingRef,
    statusRef,
    back,
    advance,
    pick,
    type: (text) => {
      cancelAdvance();
      change({ ...answer, freeform_text: text || null });
    },
    onKeyDown,
  };
}

/** The top of the composer shell while a question is open: prompt and choices. */
export function QuestionPrompt({ wizard }: { wizard: QuestionWizard }) {
  const { form, question, answer, index, count, ids } = wizard;
  const pointerPick = useRef(false);
  return (
    <section
      {...{ [CONTROL]: "" }}
      aria-labelledby={ids.heading}
      aria-describedby={ids.status}
      data-testid="coding-question-card"
      data-question-id={form.target.user_request_id}
      data-request-id={form.target.request_id}
      data-subscription={form.target.subscription}
      data-question-page={index + 1}
      className="mx-1 min-w-0 px-2 pt-1 text-sm"
    >
      <div className="flex min-w-0 items-start gap-2">
        <MessageCircleQuestionMark
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />
        <div className="min-w-0 flex-1">
          <h3
            ref={wizard.headingRef}
            id={ids.heading}
            tabIndex={-1}
            className="whitespace-pre-wrap break-words rounded font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {question.prompt}
          </h3>
          {question.allow_multiple && question.options.length > 0 && (
            <p className="mt-0.5 text-xs text-muted-foreground">
              Select any that apply.
            </p>
          )}
        </div>
        {count > 1 && (
          <div className="flex shrink-0 items-center gap-1">
            {index > 0 && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={form.status === "submitting"}
                data-testid="coding-question-back"
                className="h-5 px-1.5 text-[11px] text-muted-foreground"
                onClick={wizard.back}
              >
                Back
              </Button>
            )}
            <span
              className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] leading-4 font-medium text-muted-foreground tabular-nums"
              aria-label={`Question ${index + 1} of ${count}`}
              data-testid="coding-question-counter"
            >
              {index + 1}/{count}
            </span>
          </div>
        )}
      </div>
      {question.options.length > 0 && (
        <fieldset
          disabled={!wizard.editable}
          className="-mx-2 mt-1.5 grid max-h-[40dvh] min-w-0 gap-0.5 overflow-y-auto overscroll-contain"
          data-testid="coding-question-options"
        >
          <legend className="sr-only">{question.prompt}</legend>
          {question.options.map((option, optionIndex) => {
            const checked = answer.selected_options.includes(option.label);
            const descriptionId = `${ids.answer}-${index}-${optionIndex}`;
            return (
              <label
                key={option.label}
                onPointerDown={() => {
                  pointerPick.current = true;
                }}
                className={`flex min-h-8 min-w-0 cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 transition-colors has-[:focus-visible]:ring-1 has-[:focus-visible]:ring-ring has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 pointer-coarse:min-h-11 ${checked ? "bg-muted" : "hover:bg-muted/60"}`}
              >
                <input
                  type={question.allow_multiple ? "checkbox" : "radio"}
                  name={`${ids.answer}-${index}`}
                  value={option.label}
                  aria-label={option.label}
                  aria-describedby={
                    option.description ? descriptionId : undefined
                  }
                  checked={checked}
                  className="sr-only"
                  onChange={() => {
                    const auto = pointerPick.current;
                    pointerPick.current = false;
                    wizard.pick(option.label, auto);
                  }}
                  onKeyDown={() => {
                    pointerPick.current = false;
                  }}
                />
                <span
                  aria-hidden="true"
                  className={`grid size-5 shrink-0 place-items-center rounded-full text-xs leading-none font-semibold tabular-nums ${checked ? "bg-foreground text-background" : "bg-muted text-muted-foreground"}`}
                >
                  {optionIndex + 1}
                </span>
                <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                  <span className="min-w-0 break-words">{option.label}</span>
                  {option.description && (
                    <span
                      id={descriptionId}
                      className="min-w-0 whitespace-pre-wrap break-words text-xs text-muted-foreground"
                    >
                      {option.description}
                    </span>
                  )}
                </span>
              </label>
            );
          })}
        </fieldset>
      )}
      {form.error && (
        <p role="alert" className="mt-1 break-words text-xs text-destructive">
          {form.error}
        </p>
      )}
      <output
        ref={wizard.statusRef}
        id={ids.status}
        tabIndex={-1}
        aria-live="polite"
        data-testid="coding-answer-status"
        className={
          wizard.status
            ? "mt-1 block rounded text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            : "sr-only"
        }
      >
        {wizard.status || "Waiting for your answer"}
      </output>
    </section>
  );
}

/** The composer's own input slot, answering the open question. */
export function QuestionAnswerInput({ wizard }: { wizard: QuestionWizard }) {
  const { question, answer } = wizard;
  const label = question.options.length
    ? "Additional or custom answer"
    : "Your answer";
  return (
    <div className="coding-prompt-editor">
      <textarea
        {...{ [CONTROL]: "" }}
        id={wizard.ids.answer}
        aria-label={`${question.prompt} — ${label}`}
        aria-describedby={wizard.ids.status}
        placeholder={
          question.options.length
            ? answer.selected_options.length
              ? "Add details, or press Enter to use your choice"
              : "Pick an option, or type your own answer"
            : "Type your answer"
        }
        rows={1}
        disabled={!wizard.editable}
        className="aui-composer-input unsloth-composer-input max-h-60 [field-sizing:content] disabled:cursor-not-allowed"
        value={answer.freeform_text ?? ""}
        onChange={(event) => wizard.type(event.target.value)}
      />
    </div>
  );
}

/** Next / Submit answer, where Send sits. */
export function QuestionAnswerButton({ wizard }: { wizard: QuestionWizard }) {
  const submitting = wizard.form.status === "submitting";
  const label = wizard.last
    ? submitting
      ? "Submitting answer…"
      : "Submit answer"
    : "Next question";
  return (
    <Button
      {...{ [CONTROL]: "" }}
      type="button"
      size="icon"
      aria-label={label}
      title={wizard.last ? "Submit answer (Enter)" : "Next question (Enter)"}
      aria-describedby={wizard.ids.status}
      disabled={!wizard.canAdvance}
      data-testid={
        wizard.last ? "coding-submit-answer" : "coding-question-next"
      }
      className="aui-composer-send ml-1 size-8 shrink-0 rounded-full"
      onClick={wizard.advance}
    >
      {submitting ? (
        <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
      ) : wizard.last ? (
        <ArrowUp className="size-4" aria-hidden="true" />
      ) : (
        <ArrowRight className="size-4" aria-hidden="true" />
      )}
    </Button>
  );
}

/** The open question in the composer: choices at the top of the shell, the
 * answer in the input slot and Next / Submit where Send sits. */
function QuestionDecision({
  decision,
  state,
  run,
  slots,
  focusOnArrival,
  onReleaseFocus,
}: DecisionProps<"question">) {
  const wizard = useQuestionWizard({
    form: decision.form,
    run,
    live: questionLive(state, decision.form),
    focus: focusOnArrival,
    onReleaseFocus,
  });
  if (!wizard) return null;
  return (
    <div className="contents" onKeyDown={wizard.onKeyDown}>
      <QuestionPrompt wizard={wizard} />
      {slots.input &&
        createPortal(<QuestionAnswerInput wizard={wizard} />, slots.input)}
      {slots.action &&
        createPortal(<QuestionAnswerButton wizard={wizard} />, slots.action)}
    </div>
  );
}

export const questionDecision: DecisionView<"question"> = {
  Component: QuestionDecision,
  ownsInput: true,
};

/** A quiet transcript line for a question no longer asked by the composer whose
 * answer is unconfirmed or no longer live. */
export function QuestionChip({ form }: { form: AttentionForm }) {
  return (
    <div
      className="flex min-h-8 min-w-0 items-center gap-2 rounded-xl border border-border/70 px-3 py-1.5 text-[13px] leading-5"
      data-testid="coding-question-chip"
      data-question-id={form.target.user_request_id}
      data-answer-status={form.status}
      title={form.error ?? undefined}
    >
      <MessageCircleQuestionMark
        aria-hidden="true"
        className="size-3.5 shrink-0 text-muted-foreground"
      />
      <span className="shrink-0 font-medium text-muted-foreground">
        Question
      </span>
      <span aria-hidden="true" className="text-muted-foreground/50">
        ·
      </span>
      <span className="sr-only">, </span>
      <span className="min-w-0 truncate text-foreground/85">
        {attentionLabels[form.status]}
      </span>
    </div>
  );
}
