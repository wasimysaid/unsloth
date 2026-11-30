// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

export type CodingMode = "build" | "plan";
export type PlanDecision = "implement" | "implement_fresh" | "save_and_stop";
export interface NativePlan {
  id: string;
  name: string;
  path: string;
  markdown: string;
  status:
    | "review_pending"
    | "saved_stopped"
    | "accepted"
    | "implementing"
    | "completed"
    | "abandoned";
  revision: string;
  clipped?: boolean;
  action_disabled_reason?: string | null;
}

const planText = (plan: NativePlan) =>
  plan.markdown.replaceAll("\r\n", "\n").trim();

/**
 * Whether two records of one plan carry the same document. Lifecycle records
 * (saved, accepted, implementing, implemented) repeat the proposal, sometimes
 * under a new native revision or without its text; only distinct text is a
 * revision worth showing again. A clipped record matches the text it starts.
 */
export function samePlanContent(a: NativePlan, b: NativePlan): boolean {
  if (a.id !== b.id) return false;
  const left = planText(a);
  const right = planText(b);
  if (!left || !right || left === right) return true;
  return Boolean(
    (a.clipped && right.startsWith(left)) ||
      (b.clipped && left.startsWith(right)),
  );
}

/** A lifecycle record over the fullest known text of the same revision. */
export function mergePlanRecord(
  earlier: NativePlan,
  later: NativePlan,
): NativePlan {
  const laterText = planText(later);
  const keepEarlier =
    !laterText ||
    (later.clipped && !earlier.clipped && planText(earlier).length > 0);
  return keepEarlier
    ? {
        ...later,
        name: later.name || earlier.name,
        path: later.path || earlier.path,
        markdown: earlier.markdown,
        clipped: earlier.clipped,
      }
    : later;
}

export function planDisabledExplanation(
  reason: string | null | undefined,
): string | null {
  if (!reason) return null;
  return (
    (
      {
        busy: "Native work is busy. Wait for running, queued, tool and child work to settle.",
        plan_finished:
          "This plan has finished. Start a new planning request to propose another plan.",
        plan_already_accepted:
          "Implementation was already admitted for this plan; it will not be replayed.",
        plan_file_unavailable:
          "The native plan file is unavailable. The saved plan record remains readable.",
        plan_content_clipped:
          "The current plan exceeds the action presentation bound. Inspect the complete native artifact before choosing through a native frontend.",
      } as Record<string, string>
    )[reason] ?? reason
  );
}
export interface PlanActionResult {
  conversation_id: string;
  plan_id: string;
  decision: PlanDecision;
  request_id: string | null;
}
export type PendingPlanControl =
  | { kind: "mode"; mode: CodingMode }
  | { kind: "plan"; plan_id: string; revision: string; decision: PlanDecision };
