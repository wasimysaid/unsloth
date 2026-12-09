// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import { ListChecks } from "lucide-react";
import { useState } from "react";
import type { DecisionView } from "./composer-decisions";
import { ModelTargetPicker } from "./model-target-picker";
import {
  type CodingTarget,
  exactTargetName,
  friendlyModelName,
  useCodingTargets,
} from "./model-targets";
import type { NativePlan, PlanDecision } from "./plan-types";
import {
  type CodingRun,
  type CodingRunState,
  codingPlanDecisionReason,
} from "./run-session";
import { codingSession } from "./shared-session";
import { type NumberedOption, NumberedOptionCard } from "./ui";

// "Keep planning" in the design: native has no decision that keeps reviewing, so the third
// answer is named by what it does. Typing a message in the prompt below is the feedback path.
const choices: { decision: PlanDecision; label: string; detail: string }[] = [
  {
    decision: "implement",
    label: "Implement",
    detail: "Build it here, in this chat",
  },
  {
    decision: "implement_fresh",
    label: "Implement with fresh context",
    detail: "Plan only, context cleared",
  },
  {
    decision: "save_and_stop",
    label: "Save and stop",
    detail: "Keep the plan to build later",
  },
];

export function PlanDecisionPrompt({
  state,
  run,
}: { state: CodingRunState; run: CodingRun }) {
  const plan = state.native?.plan;
  if (
    !plan ||
    (plan.status !== "review_pending" && plan.status !== "saved_stopped")
  )
    return null;
  // A new revision starts over on the current model.
  return (
    <PlanDecisionChoices
      key={`${plan.id}:${plan.revision}`}
      state={state}
      run={run}
      plan={plan}
    />
  );
}

function PlanDecisionChoices({
  state,
  run,
  plan,
}: { state: CodingRunState; run: CodingRun; plan: NativePlan }) {
  const origin = state.native?.configuration ?? null;
  // `null` implements here on the current model; a target starts a new Build conversation.
  const [target, setTarget] = useState<CodingTarget | null>(null);
  const [picking, setPicking] = useState(false);
  const [starting, setStarting] = useState(false);
  const targets = useCodingTargets(
    state.native?.info.id ?? null,
    origin,
    picking || target !== null,
  );
  const saved = plan.status === "saved_stopped";
  const reason = codingPlanDecisionReason(state, plan);
  const decide = (decision: PlanDecision) => {
    if (decision !== "implement_fresh" || !target) {
      void run.decidePlan(plan, decision);
      return;
    }
    setStarting(true);
    void codingSession
      .implementPlanWithModel(state, plan, {
        provider: target.provider,
        model: target.model,
      })
      // Success replaces this conversation's view; failure shows on the page.
      .finally(() => setStarting(false));
  };
  // Only answers that would work now: none while the plan cannot be decided, and no second save.
  const options: NumberedOption[] = choices
    .filter(
      ({ decision }) => !reason && (!saved || decision !== "save_and_stop"),
    )
    .map(({ decision, label, detail }) => {
      if (decision !== "implement_fresh")
        return { id: decision, label, detail };
      return {
        id: decision,
        label: target
          ? `Implement with ${friendlyModelName(target.name)}`
          : label,
        detail: target ? "Starts a new chat from this plan" : detail,
        trailing: (
          <ModelTargetPicker
            targets={targets}
            origin={origin}
            value={target}
            onChange={setTarget}
            open={picking}
            onOpenChange={setPicking}
            includeOrigin={true}
            label="Search models to implement with"
            align="end"
          >
            <button
              type="button"
              disabled={starting}
              aria-label={`Change the model for fresh context. Now: ${target ? exactTargetName(target) : `current model, ${targets.originName}`}`}
              title={
                target
                  ? exactTargetName(target)
                  : `Current model: ${targets.originName}`
              }
              data-testid="coding-plan-fresh-model"
              className="inline-flex h-7 shrink-0 items-center rounded-full px-1 font-heading text-ui-13 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:text-foreground pointer-coarse:h-11"
            >
              Change model
            </button>
          </ModelTargetPicker>
        ),
      };
    });
  const prompt = (
    <div data-testid="coding-plan-decision">
      <NumberedOptionCard
        icon={<ListChecks strokeWidth={1.75} />}
        title="What should happen with this plan?"
        subtitle={null}
        pager={null}
        label={plan.name}
        options={options}
        disabled={starting}
        onChoose={(option) => decide(option.id as PlanDecision)}
      >
        {reason && (
          <output className="mx-1.5 block text-ui-12 text-muted-foreground">
            {reason}
          </output>
        )}
      </NumberedOptionCard>
    </div>
  );
  return saved ? (
    <details className="mx-1 mb-1">
      <summary className="cursor-pointer rounded-md px-2 py-1 text-sm text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring">
        Resume saved plan · {plan.name}
      </summary>
      {prompt}
    </details>
  ) : (
    prompt
  );
}

export const planDecision: DecisionView<"plan"> = {
  Component: PlanDecisionPrompt,
  ownsInput: false,
};
