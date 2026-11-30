// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0
import { ArrowUpRight, Bot, LoaderCircle } from "lucide-react";
import { useContext, useSyncExternalStore } from "react";
import {
  type ChildAttempt,
  type ChildIdentity,
  type ChildStatus,
  childKey,
  sameChild,
} from "./child-types";
import type { ChildView } from "./child-view";
import { CodingPanels } from "./coding-panels-context";
import type { CodingRow } from "./run-types";

const statusLabel: Partial<Record<ChildStatus, string>> = {
  failed: "Failed",
  deadline: "Timed out",
  stopped: "Stopped",
  interrupted: "Interrupted",
};

/** A delegated agent: one quiet line aligned with activity headers. The whole
 * line opens the agent's own transcript; there is no inline body to repeat it. */
function SubagentLine({
  description,
  model,
  status,
  identity,
  view,
  open,
}: {
  description: string;
  model?: string | null;
  status: ChildStatus;
  identity: ChildIdentity | null;
  view: ChildView | null;
  open: boolean;
}) {
  const panels = useContext(CodingPanels);
  const expanded = Boolean(panels.subagentsOpen && open);
  const running = status === "queued" || status === "running";
  const problem = statusLabel[status];
  const inspectable = Boolean(identity && view);
  return (
    <button
      type="button"
      data-testid="coding-child-row"
      data-child-handle={identity?.handle}
      data-child-attempt={identity?.attempt}
      data-child-status={status}
      data-reading-control={
        identity ? `child:${identity.handle}:${identity.attempt}` : undefined
      }
      aria-expanded={inspectable ? expanded : undefined}
      aria-label={`Agent ${description}${problem ? ` · ${problem}` : running ? " · running" : ""}`}
      disabled={!inspectable}
      onClick={() => {
        if (identity) {
          panels.openSubagents();
          void view?.open(identity);
        }
      }}
      className={`group/agent flex h-7.5 w-full min-w-0 items-center gap-1.5 rounded-md pr-1.5 text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default ${problem ? "text-destructive" : expanded ? "text-foreground" : "text-muted-foreground enabled:hover:text-foreground"} ${expanded ? "coding-wash-faint" : ""}`}
    >
      <span className="flex w-5.75 shrink-0 justify-center">
        <Bot className="size-3.5" aria-hidden="true" />
      </span>
      <span className={`shrink-0 ${running ? "coding-shimmer" : ""}`}>
        Agent
      </span>
      <span
        className={`min-w-0 flex-1 truncate ${problem ? "" : "text-foreground/80"}`}
        title={description}
      >
        {description}
      </span>
      {model && (
        <span className="hidden min-w-0 max-w-[30%] shrink truncate text-[11px] text-muted-foreground/70 sm:block">
          {model}
        </span>
      )}
      {problem && <span className="shrink-0 text-[11px]">{problem}</span>}
      {running && (
        <LoaderCircle
          className="size-3 shrink-0 animate-spin text-muted-foreground"
          aria-hidden="true"
        />
      )}
      {inspectable && (
        <ArrowUpRight
          className={`size-3.5 shrink-0 transition-opacity group-hover/agent:opacity-100 group-focus-visible/agent:opacity-100 ${expanded ? "opacity-100" : "opacity-40"}`}
          aria-hidden="true"
        />
      )}
    </button>
  );
}

const describe = (child: ChildAttempt) =>
  child.description ||
  child.presentation?.description ||
  child.profile ||
  "Delegated work";

function useChildView(view: ChildView | null) {
  return useSyncExternalStore(
    view?.subscribe ?? (() => () => {}),
    view?.getSnapshot ?? (() => null),
    view?.getSnapshot ?? (() => null),
  );
}

/** A subagent spawn call or delegated attempt in its chronological slot. The
 * native attempt observation, when present, is newer than the saved row. */
export function SubagentRow({
  row,
  identity,
  view,
}: {
  row: CodingRow;
  identity: ChildIdentity | null;
  view: ChildView | null;
}) {
  const state = useChildView(view);
  const observed =
    identity && state?.attempts.find((attempt) => sameChild(attempt, identity));
  const run = row.tool?.subagent ?? row.child?.presentation;
  const child = observed || row.child;
  // Before an attempt exists, the launch call's own status is the agent's.
  const launch = row.tool?.status;
  const status: ChildStatus =
    child?.status ??
    run?.status ??
    (launch === "failed"
      ? "failed"
      : launch === "cancelled"
        ? "stopped"
        : launch === "running"
          ? "running"
          : launch === "interrupted"
            ? "interrupted"
            : "completed");
  return (
    <SubagentLine
      description={
        child
          ? describe(child)
          : run?.description ||
            run?.agent ||
            row.tool?.title.replace(/^[^:]{1,40}: /, "") ||
            "Agent"
      }
      model={child?.model ?? run?.model}
      status={status}
      identity={identity}
      view={view}
      open={Boolean(
        identity && state?.inspection && sameChild(identity, state.inspection),
      )}
    />
  );
}

/** Live attempts the native view reported before any transcript row names them. */
export function ChildActivityRows({
  view,
  placed,
}: {
  view: ChildView;
  placed: ReadonlySet<string>;
}) {
  const state = useSyncExternalStore(
    view.subscribe,
    view.getSnapshot,
    view.getSnapshot,
  );
  const unplaced = state.attempts.filter(
    (child) =>
      !child.historical &&
      !placed.has(`child:${child.handle}:${child.attempt}`),
  );
  if (!unplaced.length) return null;
  return (
    <section aria-label="Delegated work">
      {unplaced.map((child) => (
        <SubagentLine
          key={childKey(child)}
          description={describe(child)}
          model={child.model}
          status={child.status}
          identity={child}
          view={view}
          open={Boolean(state.inspection && sameChild(child, state.inspection))}
        />
      ))}
    </section>
  );
}
