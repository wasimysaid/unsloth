// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import type { CodingRunState } from "../run-session.ts";
import type {
  CodingWorkspaceView,
  Subagent,
  WaitReason,
} from "../workspace-model.ts";

/** What a chat is doing, for the chat list. Today only the open chat reports
 * it; a per-chat summary stream will report the rest into the same store. */
export interface ChatActivity {
  /** Everything waiting on the user, from the chat's agent or its subagents. */
  waits: WaitReason[];
  running: boolean;
  /** One line of what it is working on, while it runs. */
  doing: string | null;
  subagents: Subagent[];
  model: string | null;
  /** When its latest turn ended, in ms; not reported yet. */
  turnEndedAt: number | null;
}

/** While running: the plan step it builds, else the task in progress. */
function doing(view: CodingWorkspaceView): string | null {
  const items = view.todos?.items ?? [];
  if (view.status.kind !== "running" || items.length === 0) return null;
  const current = items.findIndex((item) => item.status === "in_progress");
  if (view.plan?.status === "building") {
    const done = items.filter((item) => item.status === "completed").length;
    const step = current >= 0 ? current + 1 : Math.min(done + 1, items.length);
    return `Building · step ${step} of ${items.length}`;
  }
  return current >= 0 ? items[current].label : null;
}

export function openChatActivity(
  view: CodingWorkspaceView,
  run: CodingRunState,
): ChatActivity {
  return {
    waits: view.status.kind === "waiting" ? view.status.reasons : [],
    running: view.status.kind === "running",
    doing: doing(view),
    subagents: view.subagents,
    model: run.native?.configuration.model ?? null,
    turnEndedAt: null,
  };
}
