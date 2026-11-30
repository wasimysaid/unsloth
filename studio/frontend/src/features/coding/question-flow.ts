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

type QuestionState = Pick<CodingRunState, "answerForms" | "rows">;
export type OpenQuestionForm = QuestionAnswerForm & {
  status: "waiting" | "error" | "submitting" | "uncertain";
};

function openQuestion(forms: QuestionAnswerForm[]) {
  return forms
    .filter(
      (form): form is OpenQuestionForm =>
        form.status !== "accepted" && form.status !== "inactive",
    )
    .at(-1);
}

function unansweredQuestions(state: QuestionState) {
  return state.answerForms.filter(
    (form) => !form.question.approval && !answered(state, form),
  );
}

export function composerQuestionForm(state: QuestionState) {
  return openQuestion(unansweredQuestions(state)) ?? null;
}

export const attentionLabels = {
  inactive: "No longer live · answer unconfirmed",
  uncertain: "Answer delivery unconfirmed",
  error: "Answer not accepted",
};
export type AttentionForm = QuestionAnswerForm & {
  status: keyof typeof attentionLabels;
};

export function questionsNeedingAttention(state: QuestionState) {
  const forms = unansweredQuestions(state);
  const current = openQuestion(forms);
  return forms.filter(
    (form): form is AttentionForm =>
      form !== current && form.status in attentionLabels,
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
export function questionStatus(form: OpenQuestionForm, live: boolean): string {
  switch (form.status) {
    case "submitting":
      return "Submitting… waiting for native acceptance";
    case "uncertain":
      return "Answer delivery unconfirmed · reconciling native state";
    default:
      if (!live)
        return "Answer controls unavailable until native state is confirmed";
      return form.status === "error"
        ? "Answer not accepted · review the error and draft"
        : "";
  }
}
