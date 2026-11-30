// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import type { CodingRunState, QuestionAnswerForm } from "./run-session.ts";
import type { NativeAnswer, NativeQuestion } from "./run-types.ts";

/** The form's exact question, under the current live view's answer authority. */
export function questionLive(
  state: Pick<CodingRunState, "answerTarget">,
  form: QuestionAnswerForm,
): boolean {
  const target = state.answerTarget;
  return Boolean(
    target &&
      target.subscription === form.target.subscription &&
      target.request_id === form.target.request_id &&
      target.user_request_id === form.target.user_request_id,
  );
}

const answered = (
  state: Pick<CodingRunState, "rows">,
  form: QuestionAnswerForm,
) =>
  state.rows.some(
    (row) =>
      row.answer?.request_id === form.target.request_id &&
      row.answer.user_request_id === form.target.user_request_id,
  );

/** Questions (not tool approvals) whose native answer row is not shown yet. */
export function unansweredQuestionForms(
  state: Pick<CodingRunState, "answerForms" | "rows" | "viewingEarlier">,
): QuestionAnswerForm[] {
  return state.answerForms.filter(
    (form) =>
      !form.question.approval &&
      !(state.viewingEarlier && form.status === "accepted") &&
      !answered(state, form),
  );
}

/** The one question the composer asks: the latest still open for an answer. */
export function composerQuestionForm(
  state: Pick<CodingRunState, "answerForms" | "rows" | "viewingEarlier">,
): QuestionAnswerForm | null {
  return (
    unansweredQuestionForms(state)
      .filter((form) =>
        ["waiting", "error", "submitting", "uncertain"].includes(form.status),
      )
      .at(-1) ?? null
  );
}

/**
 * Questions that need attention outside the composer: no longer live or
 * unconfirmed, and not the one the composer is asking. An ordinary pending
 * question gets no transcript marker (the native row and composer say it).
 */
export function questionsNeedingAttention(
  state: Pick<CodingRunState, "answerForms" | "rows" | "viewingEarlier">,
): QuestionAnswerForm[] {
  const asking = composerQuestionForm(state);
  return unansweredQuestionForms(state).filter(
    (form) =>
      form !== asking &&
      ["inactive", "uncertain", "error"].includes(form.status),
  );
}

/** Whether this page has an answer to carry: an option or typed text. */
export function hasAnswer(answer: NativeAnswer | undefined): boolean {
  return Boolean(
    answer &&
      (answer.selected_options.length > 0 || answer.freeform_text?.trim()),
  );
}

/** Pick (single) or toggle (multiple) one native option label. */
export function pickOption(
  question: NativeQuestion,
  answer: NativeAnswer,
  label: string,
): NativeAnswer {
  if (!question.allow_multiple) return { ...answer, selected_options: [label] };
  return {
    ...answer,
    selected_options: answer.selected_options.includes(label)
      ? answer.selected_options.filter((item) => item !== label)
      : [...answer.selected_options, label],
  };
}

/** The status line under an open question. Empty while simply waiting. */
export function questionStatus(
  form: QuestionAnswerForm,
  live: boolean,
): string {
  switch (form.status) {
    case "accepted":
      return "Accepted · confirmed by Mimir";
    case "submitting":
      return "Submitting… waiting for native acceptance";
    case "uncertain":
      return "Answer delivery unconfirmed · reconciling native state";
    case "inactive":
      return "Question no longer live · draft retained";
    default:
      if (!live)
        return "Answer controls unavailable until native state is confirmed";
      return form.status === "error"
        ? "Answer not accepted · review the error and draft"
        : "";
  }
}

/** The quiet transcript line for a question that needs attention. */
export function questionChipText(form: QuestionAnswerForm): string {
  switch (form.status) {
    case "accepted":
      return "Answered · waiting for Mimir to record it";
    case "submitting":
      return "Submitting your answer…";
    case "uncertain":
      return "Answer delivery unconfirmed";
    case "inactive":
      return "No longer live · answer unconfirmed";
    case "error":
      return "Answer not accepted";
    default:
      return "Awaiting your answer";
  }
}
