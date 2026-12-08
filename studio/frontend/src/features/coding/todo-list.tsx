// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0
import {
  ChevronUp,
  Circle,
  CircleCheck,
  CircleDot,
  CircleSlash,
  CircleX,
  type LucideIcon,
} from "lucide-react";
import { useId, useMemo, useState } from "react";
import { boundedContentKeyDown } from "./bounded-content";
import type { CodingRunState } from "./run-session";
import {
  type TodoSnapshot,
  type TodoStatus,
  pinnedTodos,
  todoCounts,
  todoFocus,
  todoProgress,
} from "./todos";

/** Every status has a word, so meaning never rests on colour or icon alone.
 * Outcomes that need saying show it; the rest keep it for screen readers. */
const statuses: Record<
  TodoStatus,
  { icon: LucideIcon; tone: string; label: string; word: string; shown: boolean }
> = {
  pending: {
    icon: Circle,
    tone: "text-muted-foreground",
    label: "",
    word: "Pending",
    shown: false,
  },
  in_progress: {
    icon: CircleDot,
    tone: "text-foreground",
    label: "",
    word: "In progress",
    shown: false,
  },
  completed: {
    icon: CircleCheck,
    tone: "text-emerald-600 dark:text-emerald-400",
    label: "text-muted-foreground line-through decoration-muted-foreground/50",
    word: "Done",
    shown: false,
  },
  failed: {
    icon: CircleX,
    tone: "text-destructive",
    label: "",
    word: "Failed",
    shown: true,
  },
  cancelled: {
    icon: CircleSlash,
    tone: "text-muted-foreground",
    label: "text-muted-foreground",
    word: "Cancelled",
    shown: true,
  },
};

/** One `update_status` snapshot as the agent reported it. */
export function TodoList({ snapshot }: { snapshot: TodoSnapshot }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 text-[13px] leading-5">
      {snapshot.items.length > 0 && (
        <ol className="flex min-w-0 flex-col gap-1.5">
          {snapshot.items.map((item) => {
            const { icon: Icon, tone, label, word, shown } =
              statuses[item.status];
            const blockers = item.blockedBy.length
              ? `Blocked by ${item.blockedBy.map((number) => snapshot.items[number - 1].label).join(", ")}`
              : null;
            return (
              <li
                key={item.number}
                data-testid="coding-todo-item"
                data-todo-status={item.status}
                className="flex min-w-0 gap-2"
              >
                <Icon
                  aria-hidden="true"
                  className={`mt-0.5 size-4 shrink-0 ${tone}`}
                />
                <div className="min-w-0 flex-1 break-words">
                  <span className={label}>{item.label}</span>{" "}
                  <span className={shown ? tone : "sr-only"}>{word}</span>
                  {blockers && (
                    <p className="truncate text-muted-foreground" title={blockers}>
                      {blockers}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {snapshot.nextStep && (
        <p
          data-testid="coding-todos-next"
          className="whitespace-pre-wrap break-words pl-6 text-muted-foreground"
        >
          Next: {snapshot.nextStep}
        </p>
      )}
    </div>
  );
}

/** Completed share of the list, clockwise from 12 o'clock. */
function ProgressRing({ done, total }: { done: number; total: number }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className="size-4 shrink-0 -rotate-90"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <circle cx="8" cy="8" r="6" className="text-border" />
      <circle
        cx="8"
        cy="8"
        r="6"
        pathLength={1}
        strokeDasharray="1"
        strokeDashoffset={1 - done / total}
        strokeLinecap="round"
        // A round cap would still draw a dot at zero.
        opacity={done ? 1 : 0}
        className="text-foreground transition-[stroke-dashoffset] duration-300 motion-reduce:transition-none"
      />
    </svg>
  );
}

/** The agent's task list pinned above the composer: progress and the current
 * task at a glance, the whole list on demand. */
export function TodoPanel({ state }: { state: CodingRunState }) {
  const { rows, viewingEarlier } = state;
  const activeRequest = state.native?.active_request ?? null;
  const snapshot = useMemo(
    () => pinnedTodos({ rows, viewingEarlier, activeRequest }),
    [rows, viewingEarlier, activeRequest],
  );
  const [open, setOpen] = useState(false);
  const list = useId();
  if (!snapshot) return null;
  const done = todoCounts(snapshot).completed;
  const total = snapshot.items.length;
  const focus = todoFocus(snapshot);
  const focusText =
    focus.kind === "active"
      ? `${focus.label}${focus.more ? ` and ${focus.more} more in progress` : ""}`
      : focus.kind === "next"
        ? `Next: ${focus.label}`
        : focus.text;
  return (
    <div
      className="shrink-0 min-w-0 rounded-2xl border border-border/60 bg-background text-xs dark:bg-card"
      data-testid="coding-todos"
    >
      <button
        type="button"
        data-testid="coding-todos-toggle"
        aria-expanded={open}
        aria-controls={list}
        aria-label={`Tasks, ${todoProgress(snapshot)}. ${focusText}`}
        onClick={() => setOpen((prior) => !prior)}
        className="flex w-full min-w-0 items-center gap-2 rounded-2xl px-3.5 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ProgressRing done={done} total={total} />
        <span className="shrink-0 tabular-nums text-muted-foreground">
          {done}/{total}
        </span>
        <span className="flex min-w-0 flex-1 items-baseline text-[13px]">
          {focus.kind === "active" ? (
            <>
              <span
                className={`min-w-0 truncate ${activeRequest ? "coding-shimmer" : ""}`}
              >
                {focus.label}
              </span>
              {focus.more > 0 && (
                <span className="shrink-0 whitespace-pre text-muted-foreground">
                  {` +${focus.more} more`}
                </span>
              )}
            </>
          ) : (
            <span className="min-w-0 truncate text-muted-foreground">
              {focusText}
            </span>
          )}
        </span>
        <ChevronUp
          aria-hidden="true"
          className={`size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div
          id={list}
          className="max-h-[min(40vh,18rem)] overflow-y-auto border-t border-border/50 px-3.5 py-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: A long task list needs keyboard scrolling.
          tabIndex={0}
          onKeyDown={boundedContentKeyDown}
          aria-label="Tasks"
        >
          <TodoList snapshot={snapshot} />
        </div>
      )}
    </div>
  );
}
