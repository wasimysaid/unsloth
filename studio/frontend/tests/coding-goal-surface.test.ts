// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0
import assert from "node:assert/strict";
import test from "node:test";
import {
  goalButtons,
  goalChangeFromDraft,
  goalStatusLine,
  goalStripModel,
} from "../src/features/coding/goal.ts";
import type {
  GoalAction,
  NativeGoal,
} from "../src/features/coding/run-types.ts";
import {
  type Goal,
  composerDecision,
  dockStrips,
  toGoal,
} from "../src/features/coding/workspace-model.ts";
import { runState } from "./helpers/coding-fixtures.ts";

const all: GoalAction[] = ["start", "edit", "pause", "resume", "clear"];

const native = (overrides: Partial<NativeGoal> = {}): NativeGoal => ({
  id: "g1",
  objective: "Make downloads resume",
  phase: "active",
  cause: "started",
  reason: null,
  review_gap: null,
  work_turns: 3,
  started_at: "2026-12-01T10:41:00Z",
  completion: null,
  ...overrides,
});
const goal = (overrides: Partial<NativeGoal> = {}): Goal => {
  const value = toGoal(native(overrides));
  assert.ok(value);
  return value;
};
const verified = goal({
  phase: "complete",
  work_turns: 6,
  completion: {
    checklist: [
      { requirement: "Partial file survives", evidence: "test_partial_kept" },
      { requirement: "Suite passes", evidence: "9 passed" },
    ],
    limitations: "Checked against the fixture.",
    completed_at: "2026-12-01T10:50:12Z",
  },
});
const blocked = goal({ phase: "blocked", reason: "Needs an HF token" });

test("the strip names each phase and offers only its admitted button", () => {
  const running = goalStripModel(goal(), all);
  assert.deepEqual(
    [running.label, running.body, running.count, running.action],
    ["Goal", "Make downloads resume", "turn 3", "pause"],
  );
  assert.equal(
    goalStripModel(goal(), ["edit", "clear"]).action,
    null,
    "no Pause when pausing is not admitted",
  );
  const paused = goalStripModel(goal({ phase: "paused" }), all);
  assert.deepEqual([paused.label, paused.action], ["Goal paused", "resume"]);
  assert.equal(
    goalStripModel(goal({ phase: "paused", cause: "restart" }), all).label,
    "Goal interrupted",
  );
  const stuck = goalStripModel(blocked, all);
  assert.deepEqual(
    [stuck.tone, stuck.label, stuck.body, stuck.action],
    ["amber", "Goal blocked", "Needs an HF token", "resume"],
  );
  const done = goalStripModel(verified, all);
  assert.deepEqual(
    [done.label, done.count, done.action],
    ["Goal verified", "6 turns", null],
  );
  assert.equal(
    goalStripModel(goal({ phase: "complete" }), all).label,
    "Goal ended",
    "complete without the reviewer's checklist is not verified",
  );
  assert.equal(
    goalStripModel(goal({ work_turns: 0 }), all).count,
    null,
    "no turn count before the first turn",
  );
});

test("the card offers only the actions valid in each phase, never a disabled one", () => {
  assert.deepEqual(goalButtons(goal(), all, true), ["pause", "edit", "clear"]);
  assert.deepEqual(goalButtons(goal({ phase: "paused" }), all, true), [
    "resume",
    "edit",
    "clear",
  ]);
  assert.deepEqual(goalButtons(blocked, all, true), [
    "resume",
    "edit",
    "clear",
  ]);
  assert.deepEqual(
    goalButtons(
      { ...blocked, alternative: "Use public mirror" } as Goal,
      all,
      true,
    ),
    ["resume", "accept", "edit", "clear"],
  );
  assert.deepEqual(goalButtons(verified, all, true), [
    "review",
    "new",
    "clear",
  ]);
  assert.deepEqual(
    goalButtons(verified, ["clear"], false),
    ["clear"],
    "no Review without Git, no New goal when starting is refused",
  );
  assert.deepEqual(goalButtons(goal(), [], true), []);
});

test("the card's status line reads from the goal and the clock", () => {
  const started = Date.parse("2026-12-01T10:41:00Z");
  assert.deepEqual(goalStatusLine(goal(), started + 252_000), {
    label: "Running",
    tone: "ink",
    detail: ["turn 3", "4m 12s"],
  });
  assert.deepEqual(goalStatusLine(blocked, started), {
    label: "Blocked",
    tone: "amber",
    detail: ["turn 3"],
  });
  const done = goalStatusLine(verified, started);
  assert.deepEqual([done.label, done.tone], ["Verified", "green"]);
  assert.match(done.detail[0], /^10:50/, "the finish time in the user's clock");
  assert.deepEqual(done.detail.slice(1), ["6 turns", "9m 12s"]);
});

test("Start sends the trimmed objective with the current revision", () => {
  assert.deepEqual(
    goalChangeFromDraft("start", "rev", { objective: "  Ship it \n" }),
    { revision: "rev", action: "start", objective: "Ship it" },
  );
});

test("an open goal draft owns the composer after any request from the agent", () => {
  assert.deepEqual(
    composerDecision(runState({ goalDraft: { action: "start" } })),
    {
      kind: "goal_draft",
      action: "start",
    },
  );
  assert.equal(
    composerDecision(runState({ goalDraft: { action: "edit" } })),
    null,
    "nothing to edit without a goal",
  );
  assert.equal(
    composerDecision(
      runState({ goalDraft: { action: "edit" } }, { goal: native() }),
    )?.kind,
    "goal_draft",
  );
  const question = runState(
    { goalDraft: { action: "start" } },
    {
      plan: {
        id: "p",
        revision: "r",
        name: "Plan",
        markdown: "",
        status: "review_pending",
      } as never,
    },
  );
  assert.equal(composerDecision(question)?.kind, "plan");
});

test("the goal strip shows for a goal, or while one is being started", () => {
  const kinds = (state: ReturnType<typeof runState>) =>
    dockStrips(state).map((strip) => strip.kind);
  assert.deepEqual(kinds(runState()), []);
  assert.deepEqual(kinds(runState({ goalNotice: "Refused" })), []);
  assert.deepEqual(kinds(runState({ goalChanging: "start" })), ["goal"]);
  assert.deepEqual(kinds(runState({}, { goal: native() })), ["goal"]);
  assert.deepEqual(
    kinds(runState({}, { goal: native({ phase: "cleared" }) })),
    [],
  );
});
