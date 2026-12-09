// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import assert from "node:assert/strict";
import test from "node:test";
import type { ChildStatus } from "../src/features/coding/child-types.ts";
import {
  agentInput,
  agentLine,
  canDirect,
} from "../src/features/coding/subagent.ts";
import { toSubagent } from "../src/features/coding/workspace-model.ts";
import { childAttempt } from "./helpers/coding-fixtures.ts";

const agent = (status: ChildStatus, extra = {}) =>
  toSubagent("chat", childAttempt("agent-1", { status, ...extra }));

test("Stop and the message composer are offered only while the agent can act on them", () => {
  for (const status of ["queued", "running"] as const)
    assert.equal(canDirect(agent(status), true), true, status);
  for (const status of [
    "completed",
    "failed",
    "deadline",
    "stopped",
    "interrupted",
  ] as const)
    assert.equal(canDirect(agent(status), true), false, status);
  assert.equal(
    canDirect({ ...agent("running"), status: "waiting" }, true),
    true,
    "an agent waiting on the user can still be stopped or told something",
  );
  assert.equal(
    canDirect(agent("running", { historical: true }), true),
    false,
    "an attempt never observed live",
  );
  assert.equal(canDirect(agent("running"), false), false, "while disconnected");
});

test("a row shows what the agent is doing before its task, and a failure over both", () => {
  const task = { description: "Run the hub tests" };
  assert.equal(
    agentLine(agent("running", { ...task, activity: "Read: server.py" })),
    "Read: server.py",
  );
  assert.equal(
    agentLine(agent("running", { ...task, activity: "thinking" })),
    "Thinking",
  );
  assert.equal(agentLine(agent("running", task)), "Run the hub tests");
  assert.equal(
    agentLine(
      agent("completed", { ...task, activity: "No other retry paths" }),
    ),
    "No other retry paths",
  );
  assert.equal(
    agentLine(agent("failed", { ...task, activity: "provider error" })),
    "Failed · Run the hub tests",
  );
  assert.equal(
    agentLine(
      agent("running", { ...task, activity: "stale", historical: true }),
    ),
    "Run the hub tests",
  );
});

test("an agent's own transcript names who each input came from", () => {
  assert.deepEqual(
    agentInput(
      "<user_guidance>\nThe user, not your parent agent, sent you this message:\nCheck the fixture.\nThen report.\n</user_guidance>",
    ),
    { from: "you", text: "Check the fixture.\nThen report." },
  );
  const brief =
    "<delegated_task>\n## Objective\nRun `pytest hub/tests`.\nReport each failure.\n\n## Scope\nNo edits\n</delegated_task>";
  assert.deepEqual(agentInput(brief), {
    from: "parent",
    kind: "task",
    text: "Run `pytest hub/tests`.\nReport each failure.",
    full: brief,
  });
  assert.deepEqual(agentInput("Look at workers too."), {
    from: "parent",
    kind: "message",
    text: "Look at workers too.",
    full: null,
  });
});
