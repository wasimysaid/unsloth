// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import type { ChildStatus } from "./child-types.ts";
import type { StatusKind } from "./ui/status-icon.tsx";
import type { Subagent, SubagentStatus } from "./workspace-model.ts";

/** Stop and the message composer act on a live attempt only. */
export const canDirect = (agent: Subagent, connected: boolean) =>
  connected && (agent.status === "running" || agent.status === "waiting");

/** A row's second text: what the agent is doing or how it ended, else its task.
 * A restored attempt never observed live has no trustworthy activity. */
export function agentLine(agent: Subagent): string {
  if (agent.status === "failed") return `Failed · ${agent.task}`;
  const activity = agent.status === "unknown" ? null : agent.activity;
  return activity ? activity[0].toUpperCase() + activity.slice(1) : agent.task;
}

/** An input in an agent's own transcript: the person's message (framed by the
 * harness as theirs), a delegated task, or a later message from the parent. */
export type AgentInput =
  | { from: "you"; text: string }
  | {
      from: "parent";
      kind: "task" | "message";
      text: string;
      full: string | null;
    };

const USER_GUIDANCE = /^<user_guidance>\n[^\n]*\n([\s\S]*)\n<\/user_guidance>$/;
const OBJECTIVE = /## Objective\n([\s\S]*?)(?=\n\n## |\n<\/delegated_task>|$)/;

export function agentInput(text: string): AgentInput {
  const yours = USER_GUIDANCE.exec(text.trim());
  if (yours) return { from: "you", text: yours[1] };
  const objective = OBJECTIVE.exec(text)?.[1];
  return objective
    ? { from: "parent", kind: "task", text: objective.trim(), full: text }
    : { from: "parent", kind: "message", text, full: null };
}

export const agentIcon: Record<SubagentStatus, StatusKind> = {
  running: "running",
  waiting: "waiting",
  done: "done",
  failed: "idle",
  unknown: "idle",
};

/** The status chip's words; the waiting state comes from the model. */
export function statusWords(agent: Subagent, status: ChildStatus): string {
  if (agent.status === "waiting") return "Waiting on you";
  if (agent.status === "unknown") return "Status unknown";
  return {
    queued: "Queued",
    running: "Running",
    completed: "Done",
    failed: "Failed",
    deadline: "Timed out",
    stopped: "Stopped",
    interrupted: "Interrupted",
  }[status];
}
