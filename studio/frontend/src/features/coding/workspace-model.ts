// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

// What the Coding workspace surfaces show, derived from native run state. A
// datum the harness does not supply yet is `null`, never zero or a guess.

import {
  type ChildAttempt,
  type ChildIdentity,
  childDescription,
  childKey,
} from "./child-types.ts";
import type { SessionUsage } from "./command-types.ts";
import type { GitChanges, GitWorkspace } from "./git-workspace-client.ts";
import { goalActionDisabledReason } from "./goal.ts";
import type { NativePlan } from "./plan-types.ts";
import {
  type OpenQuestionForm,
  composerQuestionForm,
} from "./question-flow.ts";
import type { CodingRunState, QuestionAnswerForm } from "./run-session.ts";
import type { GoalAction, NativeGoal, NativeUserRequest } from "./run-types.ts";
import { type TodoSnapshot, latestTodos, todoCounts } from "./todos.ts";

/** Who raised a request: the chat's own agent or one of its subagents. */
export type RequestOrigin = "main" | { subagentId: string };

export interface WaitReason {
  kind: "approval" | "question" | "plan" | "goal_blocked";
  from: RequestOrigin;
}

/** Waiting beats running, and running beats finished-unread. */
export type ChatStatus =
  | { kind: "waiting"; reasons: [WaitReason, ...WaitReason[]] }
  | { kind: "running" }
  | { kind: "done_unread" }
  | { kind: "idle" };

export function chatStatus(facts: {
  waits: readonly WaitReason[];
  running: boolean;
  finishedUnread: boolean;
}): ChatStatus {
  const [first, ...rest] = facts.waits;
  if (first) return { kind: "waiting", reasons: [first, ...rest] };
  if (facts.running) return { kind: "running" };
  if (facts.finishedUnread) return { kind: "done_unread" };
  return { kind: "idle" };
}

// Subagents

/** `unknown`: restored from history as running, never observed live. */
export type SubagentStatus =
  | "running"
  | "waiting"
  | "done"
  | "failed"
  | "unknown";
export interface Subagent {
  /** Stable across renders; `childKey` of the identity. */
  id: string;
  identity: ChildIdentity;
  parentChatId: string;
  /** The agent type, for example "Explore". */
  name: string;
  task: string;
  status: SubagentStatus;
  /** Latest one-line activity, when the harness reports a phase. */
  activity: string | null;
  model: string | null;
  tokens: number | null;
  elapsedMs: number | null;
  /** Not on the wire yet. */
  startedAt: number | null;
  /** Permission profile label ("Read-only"); not on the wire yet. */
  permissions: string | null;
}

const failedChild = new Set(["failed", "deadline", "interrupted"]);

export function toSubagent(
  parentChatId: string,
  child: ChildAttempt,
): Subagent {
  const presentation = child.presentation ?? null;
  return {
    id: childKey(child),
    identity: { handle: child.handle, attempt: child.attempt },
    parentChatId,
    name: presentation?.agent || child.profile || "Agent",
    task: childDescription(child),
    status:
      child.status === "queued" || child.status === "running"
        ? child.historical
          ? "unknown"
          : "running"
        : failedChild.has(child.status)
          ? "failed"
          : "done",
    activity: presentation?.phase || null,
    model: child.model ?? presentation?.model ?? null,
    tokens: presentation?.tokens ?? null,
    elapsedMs: presentation?.elapsed_ms ?? null,
    startedAt: null,
    permissions: null,
  };
}

// Goal

export interface GoalCheck {
  text: string;
  status: "pending" | "active" | "met";
  evidence: string | null;
}
interface GoalBase {
  id: string;
  objective: string;
  /** Only the start of a long objective or its evidence reached Studio. */
  clipped: boolean;
  /** Rounds started; the design calls them turns. */
  turn: number;
  maxTurns: number | null;
  startedAt: string;
  /** The done-when criteria, or the reviewer's checklist once verified. */
  checks: GoalCheck[];
}
/** Why a goal is paused: by the user, by a lost owner, by its turn limit, or for another reason. */
export type GoalStop = "you" | "interrupted" | "turn_limit" | "other";
export type Goal = GoalBase &
  (
    | { status: "running" }
    | {
        status: "paused";
        stop: GoalStop;
        /** What the agent needs, or the pause's detail. */
        reason: string | null;
        alternative: string | null;
      }
    | {
        status: "blocked";
        /** What the agent needs from the user. */
        reason: string | null;
        /** A way forward the agent can take once the user accepts it. */
        alternative: string | null;
      }
    | { status: "verified"; limitations: string | null; completedAt: string }
    /** Complete, but no reviewer checklist reached Studio. */
    | { status: "unverified" }
  );

/** A criterion is met once a review gave it evidence. While the goal runs,
 * the first unmet one is the one being worked on. */
function goalChecks(goal: NativeGoal, running: boolean): GoalCheck[] {
  const active = running
    ? goal.done_when.findIndex((criterion) => criterion.evidence === null)
    : -1;
  return goal.done_when.map((criterion, index) => ({
    text: criterion.text,
    evidence: criterion.evidence,
    status:
      criterion.evidence !== null
        ? "met"
        : index === active
          ? "active"
          : "pending",
  }));
}

const stops: Record<string, GoalStop> = {
  user_paused: "you",
  manual: "you",
  restart: "interrupted",
  round_limit: "turn_limit",
};

export function toGoal(goal: NativeGoal | null | undefined): Goal | null {
  if (!goal || goal.phase === "cleared") return null;
  // A restart leaves an active goal that waits for an explicit resume.
  const running = goal.phase === "active" && goal.cause !== "restart";
  const base: GoalBase = {
    id: goal.id,
    objective: goal.objective,
    clipped: goal.display_clipped === true,
    turn: goal.rounds,
    maxTurns: goal.max_rounds,
    startedAt: goal.started_at,
    checks: goalChecks(goal, running),
  };
  if (running) return { ...base, status: "running" };
  switch (goal.phase) {
    case "complete":
      if (!goal.completion) return { ...base, status: "unverified" };
      return {
        ...base,
        status: "verified",
        checks: goal.done_when.length
          ? base.checks
          : goal.completion.checklist.map((item) => ({
              text: item.requirement,
              status: "met",
              evidence: item.evidence || null,
            })),
        limitations: goal.completion.limitations,
        completedAt: goal.completion.completed_at,
      };
    case "blocked":
      return {
        ...base,
        status: "blocked",
        reason: goal.reason,
        alternative: goal.alternative,
      };
    default:
      return {
        ...base,
        status: "paused",
        stop: stops[goal.cause] ?? "other",
        reason: goal.reason,
        alternative: goal.alternative,
      };
  }
}

/** Goal actions the user can take right now. Others are not shown. */
export function goalActions(state: CodingRunState): GoalAction[] {
  return (state.native?.goal_controls?.actions ?? [])
    .map((item) => item.action)
    .filter((action) => goalActionDisabledReason(state, action) === null);
}

// Plan

export type PlanStatus = "ready" | "saved" | "building" | "done" | "abandoned";
export interface PlanStep {
  text: string;
  file: string | null;
  status: "pending" | "active" | "done";
}
export interface Plan {
  id: string;
  title: string;
  markdown: string;
  status: PlanStatus;
  /** Ordinal of distinct revisions; not on the wire yet. */
  version: number | null;
  /** Structured steps; not on the wire yet. */
  steps: PlanStep[] | null;
  native: NativePlan;
}

const planStatus: Record<NativePlan["status"], PlanStatus> = {
  review_pending: "ready",
  saved_stopped: "saved",
  accepted: "building",
  implementing: "building",
  completed: "done",
  abandoned: "abandoned",
};

export function toPlan(plan: NativePlan | null | undefined): Plan | null {
  if (!plan) return null;
  return {
    id: plan.id,
    title: plan.name,
    markdown: plan.markdown,
    status: planStatus[plan.status],
    version: null,
    steps: null,
    native: plan,
  };
}

// Approval

export type ApprovalEffect = "read_only" | "runs_tests" | "writes" | "deletes";

interface ApprovalBase {
  /** The native user request id. */
  id: string;
  from: RequestOrigin;
  tool: string;
  cwd: string;
  reason: string;
  /** What the command does; null when Studio cannot tell. */
  effect: ApprovalEffect | null;
  /** Whether it reaches outside the project; null when Studio cannot tell. */
  outsideProject: boolean | null;
}
/** A file edit held for approval: a replacement inside the file, or the whole new content. */
export type EditChange =
  | { kind: "replace"; before: string; after: string; everywhere: boolean }
  | { kind: "write"; content: string };
export type Approval = ApprovalBase &
  /** `alwaysAllow` is the prefix Studio would stop asking about; null when not offered. */
  (
    | { kind: "command"; command: string; alwaysAllow: string | null }
    | { kind: "edit"; path: string; change: EditChange }
    /** Any other tool, with its raw input. `null` input was too large to send. */
    | { kind: "tool"; input: unknown }
  );

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function editChange(
  tool: string,
  input: Record<string, unknown>,
): EditChange | null {
  if (
    tool === "edit_file" &&
    typeof input.old_string === "string" &&
    typeof input.new_string === "string"
  )
    return {
      kind: "replace",
      before: input.old_string,
      after: input.new_string,
      everywhere: input.replace_all === true,
    };
  if (tool === "write_file" && typeof input.content === "string")
    return { kind: "write", content: input.content };
  return null;
}

export function toApproval(request: NativeUserRequest): Approval | null {
  const details = request.approval;
  if (!details) return null;
  const policy = details.policy;
  const base: ApprovalBase = {
    id: request.id,
    from: "main",
    tool: details.tool,
    cwd: details.cwd,
    reason: details.reason,
    effect: policy?.effect ?? null,
    outsideProject: policy?.outside_project ?? null,
  };
  const input = details.input;
  if (
    isRecord(input) &&
    typeof input.command === "string" &&
    Object.keys(input).length === 1
  )
    return {
      ...base,
      kind: "command",
      command: input.command,
      alwaysAllow: policy?.always_allow ?? null,
    };
  if (isRecord(input) && typeof input.path === "string") {
    const change = editChange(details.tool, input);
    if (change) return { ...base, kind: "edit", path: input.path, change };
  }
  return { ...base, kind: "tool", input };
}

/** Deletes, or reaches outside the project: amber, Deny first, never always-allowed. */
export const approvalDestructive = (approval: Approval) =>
  approval.effect === "deletes" || approval.outsideProject === true;

// Composer decision: what the composer asks the user before anything else.

export type ComposerDecision =
  | { kind: "approval"; approval: Approval; form: QuestionAnswerForm }
  | { kind: "question"; form: OpenQuestionForm }
  | { kind: "plan"; plan: Plan }
  /** `goal` is the one an edit replaces. */
  | { kind: "goal_draft"; action: "start" }
  | { kind: "goal_draft"; action: "edit"; goal: Goal };

/** An approval's form under the current request, while it is still open. */
function approvalForm(state: CodingRunState): QuestionAnswerForm | null {
  const request = state.native?.user_request;
  const form = state.answerForms.find(
    (item) =>
      item.target.user_request_id === request?.id &&
      item.target.request_id === state.native?.active_request,
  );
  return form &&
    form.status !== "accepted" &&
    form.status !== "inactive" &&
    form.question.questions[0]
    ? form
    : null;
}

/** A pending approval owns the composer even before its form is answerable. */
export function composerDecision(
  state: CodingRunState,
): ComposerDecision | null {
  const request = state.native?.user_request;
  const approval = request ? toApproval(request) : null;
  if (approval) {
    const form = approvalForm(state);
    return form ? { kind: "approval", approval, form } : null;
  }
  const question = composerQuestionForm(state);
  if (question) return { kind: "question", form: question };
  const plan = toPlan(state.native?.plan);
  if (plan && (plan.status === "ready" || plan.status === "saved"))
    return { kind: "plan", plan };
  const draft = state.goalDraft;
  if (draft?.action === "start") return { kind: "goal_draft", action: "start" };
  const goal = toGoal(state.native?.goal);
  if (draft?.action === "edit" && goal)
    return { kind: "goal_draft", action: "edit", goal };
  return null;
}

// Strips above the composer, in display order.

export type DockStrip =
  | { kind: "goal"; goal: Goal | null }
  | { kind: "plan"; plan: Plan & { status: "building" } };

export function dockStrips(state: CodingRunState): DockStrip[] {
  const strips: DockStrip[] = [];
  const goal = toGoal(state.native?.goal);
  // A goal being started shows before the harness reports it.
  if (
    goal ||
    state.goalChanging === "start" ||
    state.reconcilingGoal === "start"
  )
    strips.push({ kind: "goal", goal });
  const plan = toPlan(state.native?.plan);
  if (plan?.status === "building" && !state.viewingEarlier)
    strips.push({ kind: "plan", plan: { ...plan, status: "building" } });
  return strips;
}

// Git

export interface GitSummary {
  /** Branch name, a short head for a detached checkout, else null. */
  branch: string | null;
  /** Changed files against the task base, or uncommitted without one. */
  changedFiles: number | null;
  additions: number | null;
  deletions: number | null;
  /** The branch the work merges into, when the worktree recorded it. */
  baseBranch: string | null;
  /** Whether the checkout is a linked worktree rather than the main one. */
  worktree: boolean;
}

/** The changed-file listing's totals, as `changes` reports them. */
export type GitChangeTotals = Pick<
  GitChanges,
  "total" | "additions" | "deletions"
>;

export function toGitSummary(
  workspace: GitWorkspace | null,
  changes: GitChangeTotals | null,
): GitSummary | null {
  if (!workspace) return null;
  return {
    branch: workspace.branch ?? workspace.head?.slice(0, 8) ?? null,
    changedFiles: changes?.total ?? null,
    additions: changes?.additions ?? null,
    deletions: changes?.deletions ?? null,
    baseBranch: workspace.base_branch,
    worktree: workspace.linked_worktree,
  };
}

// Context usage

const HIGH_CONTEXT_PERCENT = 85;
export interface ContextUsage {
  used: number;
  window: number;
  percent: number;
  /** Includes tokens the harness estimated since the provider's last count. */
  estimated: boolean;
  high: boolean;
}

export function toContextUsage(
  usage: SessionUsage | null | undefined,
): ContextUsage | null {
  const used = usage?.prompt_tokens?.used_prompt_tokens;
  const window = usage?.context_window;
  if (typeof used !== "number" || typeof window !== "number" || window <= 0)
    return null;
  const percent = Math.min(100, Math.round((used / window) * 100));
  return {
    used,
    window,
    percent,
    estimated: !usage?.prompt_tokens?.provider_confirmed,
    high: percent >= HIGH_CONTEXT_PERCENT,
  };
}

// Tasks

/** The agent's task list. The one place its source is chosen: today the last
 * `update_status` report in the loaded rows, unknown while reading history. */
export function todoList(
  state: Pick<CodingRunState, "rows" | "viewingEarlier">,
): TodoSnapshot | null {
  if (state.viewingEarlier) return null;
  return latestTodos(state.rows)?.snapshot ?? null;
}

// Status pill

export interface PillBranch {
  name: string;
  changedFiles: number | null;
  additions: number | null;
  deletions: number | null;
}
export interface PillTasks {
  done: number;
  total: number;
}
export type StatusPill =
  | { kind: "idle"; branch: PillBranch | null }
  | {
      kind: "working";
      branch: PillBranch | null;
      runningAgents: number;
      tasks: PillTasks | null;
    }
  | {
      kind: "waiting";
      reasons: [WaitReason, ...WaitReason[]];
      branch: PillBranch | null;
    }
  | { kind: "goal_blocked"; reason: string | null; branch: PillBranch | null }
  | {
      kind: "finished";
      /** Turn duration; not on the wire yet. */
      elapsedMs: number | null;
      branch: PillBranch | null;
    };

// Panel tabs

export type PanelTab =
  | { kind: "new"; id: string }
  /** `path` null is the file browser before a file is open. `line` asks the
   * file view to reveal that line. */
  | { kind: "file"; path: string | null; line: number | null }
  | { kind: "changes" }
  | { kind: "agent"; child: ChildIdentity }
  | { kind: "agents" }
  | { kind: "plan" }
  | { kind: "browser"; url: string | null }
  | { kind: "terminal" };
export type PanelTabKind = PanelTab["kind"];

/** One tab per file, agent attempt, and singleton view; New tabs are distinct. */
export function panelTabId(tab: PanelTab): string {
  switch (tab.kind) {
    case "new":
      return `new:${tab.id}`;
    case "file":
      return `file:${tab.path ?? ""}`;
    case "agent":
      return `agent:${childKey(tab.child)}`;
    default:
      return tab.kind;
  }
}

// The whole workspace

export interface WorkspaceSources {
  conversationId: string;
  run: CodingRunState;
  children: readonly ChildAttempt[];
  git: GitSummary | null;
  /** The chat finished a turn the user has not looked at. */
  finishedUnread: boolean;
}
export interface CodingWorkspaceView {
  status: ChatStatus;
  pill: StatusPill;
  strips: DockStrip[];
  decision: ComposerDecision | null;
  goal: Goal | null;
  plan: Plan | null;
  subagents: Subagent[];
  todos: TodoSnapshot | null;
  git: GitSummary | null;
  context: ContextUsage | null;
}

function waitReasons(
  state: CodingRunState,
  goal: Goal | null,
  subagents: readonly Subagent[],
): WaitReason[] {
  const native = state.native;
  const reasons: WaitReason[] = [];
  if (native?.user_request)
    reasons.push({
      kind: native.user_request.approval ? "approval" : "question",
      from: "main",
    });
  if (native?.plan?.status === "review_pending")
    reasons.push({ kind: "plan", from: "main" });
  if (goal?.status === "blocked")
    reasons.push({ kind: "goal_blocked", from: "main" });
  for (const agent of subagents)
    if (agent.status === "waiting")
      reasons.push({ kind: "question", from: { subagentId: agent.id } });
  return reasons;
}

export function deriveWorkspace(
  sources: WorkspaceSources,
): CodingWorkspaceView {
  const { run: state, git } = sources;
  const native = state.native;
  const goal = toGoal(native?.goal);
  const subagents = sources.children.map((child) =>
    toSubagent(sources.conversationId, child),
  );
  const runningAgents = subagents.filter(
    (agent) => agent.status === "running",
  ).length;
  const running =
    Boolean(native?.active_request) ||
    Boolean(native?.requests.some((request) => request.status === "queued")) ||
    runningAgents > 0;
  const status = chatStatus({
    waits: waitReasons(state, goal, subagents),
    running,
    finishedUnread: sources.finishedUnread,
  });
  const todos = todoList(state);
  const branch: PillBranch | null = git?.branch
    ? {
        name: git.branch,
        changedFiles: git.changedFiles,
        additions: git.additions,
        deletions: git.deletions,
      }
    : null;
  const completion = state.completion;
  const finished =
    completion !== null &&
    !completion.error &&
    native?.requests.at(-1)?.id === completion.request_id &&
    native?.requests.at(-1)?.status === "completed";
  let pill: StatusPill;
  if (status.kind === "waiting") {
    const blocked = status.reasons.every(
      (item) => item.kind === "goal_blocked",
    );
    pill =
      blocked && goal?.status === "blocked"
        ? { kind: "goal_blocked", reason: goal.reason, branch }
        : {
            kind: "waiting",
            reasons: status.reasons,
            branch,
          };
  } else if (status.kind === "running") {
    pill = {
      kind: "working",
      branch,
      runningAgents,
      tasks: todos?.items.length
        ? { done: todoCounts(todos).completed, total: todos.items.length }
        : null,
    };
  } else if (finished) pill = { kind: "finished", elapsedMs: null, branch };
  else pill = { kind: "idle", branch };
  return {
    status,
    pill,
    strips: dockStrips(state),
    decision: composerDecision(state),
    goal,
    plan: toPlan(native?.plan),
    subagents,
    todos,
    git,
    context: toContextUsage(native?.usage),
  };
}
