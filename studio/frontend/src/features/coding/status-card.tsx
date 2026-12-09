// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import { cn } from "@/lib/utils";
import {
  GitBranch,
  ListChecks,
  LoaderCircle,
  TriangleAlert,
} from "lucide-react";
import { type ReactElement, useSyncExternalStore } from "react";
import { useCodingPanel } from "./panel-controller";
import type { CodingRun, CodingRunState } from "./run-session";
import { DiffCount, StatusIcon } from "./ui";
import {
  type PillBranch,
  type WaitReason,
  deriveWorkspace,
} from "./workspace-model";

const waitLabels: Record<WaitReason["kind"], string> = {
  approval: "Approval needed",
  question: "Question for you",
  plan: "Plan ready for review",
  goal_blocked: "Goal blocked",
};

const SEGMENT =
  "flex h-full items-center gap-1.5 rounded-full px-1 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const Divider = () => (
  <span aria-hidden={true} className="h-3.5 w-px bg-coding-rule" />
);

function Branch({ branch }: { branch: PillBranch }) {
  const panel = useCodingPanel();
  return (
    <button
      type="button"
      className={SEGMENT}
      aria-label={`Review changes on ${branch.name}`}
      onClick={() => panel.open({ kind: "changes" })}
    >
      <GitBranch className="size-3.5" strokeWidth={1.75} aria-hidden={true} />
      <span className="max-w-48 truncate font-mono text-[11.5px] text-foreground">
        {branch.name}
      </span>
      {branch.changedFiles === 0 ? (
        <span className="text-muted-foreground">clean</span>
      ) : (
        <DiffCount added={branch.additions} removed={branch.deletions} />
      )}
    </button>
  );
}

/** The workspace's state, top-right of the transcript. */
export function StatusCard({
  conversationId,
  state,
  run,
}: {
  conversationId: string;
  state: CodingRunState;
  run: CodingRun;
}) {
  const panel = useCodingPanel();
  const children = useSyncExternalStore(
    run.childView.subscribe,
    run.childView.getSnapshot,
  );
  const { pill } = deriveWorkspace({
    conversationId,
    run: state,
    children: children.attempts,
    git: panel.git,
    finishedUnread: false,
  });
  const segments: ReactElement[] = [];
  const amber = pill.kind === "waiting" || pill.kind === "goal_blocked";
  if (pill.kind === "waiting")
    segments.push(
      <button
        key="waiting"
        type="button"
        className={cn(SEGMENT, "font-semibold text-coding-amber-text")}
        onClick={() =>
          document
            .querySelector('[data-testid="coding-composer-surface"]')
            ?.scrollIntoView({ block: "nearest" })
        }
      >
        <StatusIcon kind="waiting" />
        {waitLabels[pill.reasons[0].kind]}
      </button>,
    );
  if (pill.kind === "goal_blocked")
    segments.push(
      <span key="blocked" className="flex items-center gap-1.5 px-1">
        <TriangleAlert
          className="size-3.5 text-coding-amber-icon"
          strokeWidth={1.75}
          aria-hidden={true}
        />
        <span className="font-semibold text-coding-amber-text">
          Goal blocked
        </span>
        {pill.reason && (
          <span className="max-w-48 truncate">{pill.reason}</span>
        )}
      </span>,
    );
  if (pill.kind === "finished")
    segments.push(
      <span
        key="finished"
        className="flex items-center gap-1.5 px-1 font-semibold text-foreground"
      >
        <StatusIcon kind="done" />
        Done
      </span>,
    );
  if (pill.branch && pill.kind !== "goal_blocked")
    segments.push(<Branch key="branch" branch={pill.branch} />);
  if (pill.kind === "working" && pill.runningAgents > 0)
    segments.push(
      <button
        key="agents"
        type="button"
        className={SEGMENT}
        aria-label={`${pill.runningAgents} agents running`}
        onClick={() => panel.open({ kind: "agents" })}
      >
        <LoaderCircle
          className="size-3.5 animate-spin"
          strokeWidth={1.75}
          aria-hidden={true}
        />
        {pill.runningAgents}
      </button>,
    );
  if (pill.kind === "working" && pill.tasks)
    segments.push(
      <span
        key="tasks"
        className="flex items-center gap-1.5 px-1"
        aria-label={`${pill.tasks.done} of ${pill.tasks.total} tasks done`}
      >
        <ListChecks
          className="size-3.5"
          strokeWidth={1.75}
          aria-hidden={true}
        />
        {pill.tasks.done}/{pill.tasks.total}
      </span>,
    );
  if (!segments.length) return null;
  return (
    <output
      aria-label="Workspace status"
      data-testid="coding-status-pill"
      data-status={pill.kind}
      className={cn(
        "pointer-events-auto flex h-[34px] items-center gap-1.5 rounded-full border px-2.5 font-heading text-[12.5px] text-nav-fg shadow-[var(--popup-shadow)]",
        amber
          ? "border-coding-amber-border bg-coding-amber-tint"
          : "border-coding-border bg-card",
      )}
    >
      {segments.flatMap((segment, index) =>
        index
          ? [<Divider key={`before-${segment.key}`} />, segment]
          : [segment],
      )}
    </output>
  );
}
