// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

// /goal for smoke-coding-harness.html: the command menu, the draft in a composer shell, and the
// strip and card in each phase. Copy here is fixture content.

import { ComposerDecisionHost } from "@/features/coding/composer-decisions";
import { composerToolbarChips } from "@/features/coding/composer-toolbar";
import { goalStrip } from "@/features/coding/goal-strip";
import { CompletionList } from "@/features/coding/mention-list";
import { CodingPanel } from "@/features/coding/panel-controller";
import type { CodingRun, CodingRunState } from "@/features/coding/run-session";
import type { NativeGoal, NativeState } from "@/features/coding/run-types";
import {
  type ComposerDecision,
  composerDecision,
  dockStrips,
} from "@/features/coding/workspace-model";
import { Command, Paperclip } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { SmokeSection } from "./smoke-coding-harness-main";
import { runState } from "./tests/helpers/coding-fixtures";

const objective = "Make model downloads resume after a dropped connection";

const goal = (overrides: Partial<NativeGoal>): NativeGoal => ({
  id: "goal-1",
  objective,
  phase: "active",
  cause: "started",
  reason: null,
  review_gap: null,
  work_turns: 3,
  started_at: new Date(Date.now() - 252_000).toISOString(),
  completion: null,
  ...overrides,
});

const controls = (admitted: string[]): NativeState["goal_controls"] => ({
  revision: "rev",
  actions: (["start", "edit", "pause", "resume", "clear"] as const).map(
    (action) => ({
      action,
      admitted: admitted.includes(action),
      reason: null,
    }),
  ),
});

const state = (native: NativeGoal | null, admitted: string[]) =>
  runState({}, { goal: native, goal_controls: controls(admitted) });

const running = state(goal({}), ["edit", "pause", "clear"]);
const paused = state(goal({ phase: "paused", cause: "user_input" }), [
  "edit",
  "resume",
  "clear",
]);
const blocked = state(
  goal({
    phase: "blocked",
    cause: "blocked",
    work_turns: 2,
    reason:
      "The gated test model needs a Hugging Face token. Add HF_TOKEN under Settings › Secrets, or let the agent switch the test to the public mirror.",
  }),
  ["edit", "resume", "clear"],
);
const verified = state(
  goal({
    phase: "complete",
    cause: "review-accepted",
    work_turns: 6,
    started_at: "2026-12-01T10:43:00Z",
    completion: {
      checklist: [
        {
          requirement: "Partial file survives a dropped connection",
          evidence: "test_partial_kept · passed",
        },
        {
          requirement: "Download resumes with a Range request",
          evidence: "test_resume_after_drop · got 206",
        },
        { requirement: "Hub test suite passes", evidence: "9 passed in 6.8s" },
      ],
      limitations: "Checked against the test fixture, not a live mirror.",
      completed_at: "2026-12-01T10:52:12Z",
    },
  }),
  ["start", "clear"],
);
const drafting: CodingRunState = {
  ...state(null, ["start"]),
  goalDraft: { action: "start" },
};

/** A run whose goal actions stay on the page. */
function useFixtureRun(initial: CodingRunState) {
  const [current, setState] = useState(initial);
  const [run] = useState(
    () =>
      ({
        changeGoal: async () => false,
        draftGoal: (action: "start" | "edit" | null) =>
          setState((prior) => ({
            ...prior,
            goalDraft: action && { action },
          })),
      }) as unknown as CodingRun,
  );
  return { state: current, run };
}

const panel = {
  open() {},
  toggle() {},
  shown: null,
  hasProject: true,
  git: {
    branch: "fix/resume-downloads",
    changedFiles: 6,
    additions: 120,
    deletions: 14,
    baseBranch: "main",
    worktree: false,
  },
  refreshGit() {},
};

/** The strip as the dock shows it; `open` presses its expand button once. */
function GoalDock({
  initial,
  open = false,
}: { initial: CodingRunState; open?: boolean }) {
  const { state: current, run } = useFixtureRun(initial);
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open)
      frame.current
        ?.querySelector<HTMLButtonElement>("button[aria-expanded]")
        ?.click();
  }, [open]);
  const View = goalStrip;
  return (
    <CodingPanel.Provider value={panel}>
      <div ref={frame}>
        {dockStrips(current).map((strip) =>
          strip.kind === "goal" ? (
            <View key="goal" strip={strip} state={current} run={run} />
          ) : null,
        )}
      </div>
    </CodingPanel.Provider>
  );
}

/** The composer shell as the Coding composer lays it out, with the draft typed in. */
function DraftComposer({ typed }: { typed: string }) {
  const { state: current, run } = useFixtureRun(drafting);
  const [input, setInput] = useState<HTMLElement | null>(null);
  const [action, setAction] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const field = input?.querySelector("textarea");
    if (!field) return;
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )?.set?.call(field, typed);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }, [input, typed]);
  const decision = composerDecision(current);
  if (!decision) return <p>No draft</p>;
  return (
    <div className="unsloth-composer-surface">
      <ComposerDecisionHost<ComposerDecision["kind"]>
        decision={decision}
        state={current}
        run={run}
        slots={{ input, action }}
        focusOnArrival={false}
        onReleaseFocus={() => {}}
      />
      <div className="unsloth-composer-line" data-expanded="true">
        <div ref={setInput} className="contents" />
        <div className="unsloth-composer-left">
          <button
            type="button"
            aria-label="Attach images"
            className="flex size-8 items-center justify-center rounded-full text-muted-foreground"
          >
            <Paperclip className="size-4.5" aria-hidden="true" />
          </button>
          {composerToolbarChips.map(({ id, Chip }) => (
            <Chip key={id} state={current} run={run} />
          ))}
        </div>
        <div className="aui-composer-action-wrapper flex min-w-0 shrink items-center gap-1">
          <span ref={setAction} className="contents" />
        </div>
      </div>
    </div>
  );
}

/** The registry's commands for a Studio chat, as the composer lists them. */
const commands = [
  ["plan", "Plan a task"],
  ["goal", "Run an autonomous objective"],
  ["compress", "Compress context (may discard some information)"],
  ["init", "Create project AGENTS.md"],
  ["plugins", "Reload installed plugins"],
].map(([name, description]) => ({
  id: `command:${name}`,
  kind: "command",
  icon: Command,
  label: `/${name}`,
  detail: description,
  disabled: null,
}));

function Menu() {
  return (
    <div className="relative mt-[262px]">
      <CompletionList
        id="smoke-commands"
        label="Commands"
        items={commands}
        active={1}
        status=""
        onSelect={() => {}}
        onActive={() => {}}
      />
    </div>
  );
}

export const goalSections: SmokeSection[] = [
  {
    id: "goal-command-menu",
    title: "Commands, with /goal chosen",
    width: 480,
    render: () => <Menu />,
  },
  {
    id: "goal-draft",
    title: "Goal draft in the composer",
    width: 480,
    render: () => <DraftComposer typed={objective} />,
  },
  {
    id: "goal-strip-running",
    title: "Running strip",
    width: 600,
    render: () => <GoalDock initial={running} />,
  },
  {
    id: "goal-card-running",
    title: "Running, opened from the strip",
    width: 600,
    render: () => <GoalDock initial={running} open={true} />,
  },
  {
    id: "goal-card-paused",
    title: "Paused, opened",
    width: 600,
    render: () => <GoalDock initial={paused} open={true} />,
  },
  {
    id: "goal-card-blocked",
    title: "Blocked, opened",
    width: 600,
    render: () => <GoalDock initial={blocked} open={true} />,
  },
  {
    id: "goal-card-verified",
    title: "Verified, opened",
    width: 600,
    render: () => <GoalDock initial={verified} open={true} />,
  },
];
