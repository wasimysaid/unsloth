// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0
import assert from "node:assert/strict";
import test from "node:test";
import type { CodingRow } from "../src/features/coding/run-types.ts";
import {
  latestTodos,
  parseTodoSnapshot,
  pinnedTodos,
  todoFocus,
  todoProgress,
} from "../src/features/coding/todos.ts";

const inProgressReport =
  "Status updated (1 items):\n1. [>] Adding optional greeting name\nNext step: Update the function and CLI argument handling, then run both specified commands.";
const completedReport =
  "Status updated (1 items):\n1. [x] Add optional greeting name";

let rowCount = 0;
function report(
  output: string,
  options: {
    request?: string | null;
    status?: string;
    clipped?: boolean;
    name?: string;
  } = {},
): CodingRow {
  const id = `row-${++rowCount}`;
  const request = options.request === undefined ? "r1" : options.request;
  return {
    id,
    kind: "tool",
    request_id: request,
    tool: {
      invocation_id: id,
      call_id: `call-${id}`,
      request_id: request,
      name: options.name ?? "update_status",
      title: "Update status",
      status: options.status ?? "completed",
      output,
      clipped: options.clipped ?? false,
      quiet: true,
      row_group: null,
      display_kind: "status",
    },
  };
}

test("recorded native reports parse into numbered items and the next step", () => {
  assert.deepEqual(parseTodoSnapshot(inProgressReport), {
    items: [
      {
        number: 1,
        label: "Adding optional greeting name",
        status: "in_progress",
        blockedBy: [],
      },
    ],
    nextStep:
      "Update the function and CLI argument handling, then run both specified commands.",
  });
  assert.deepEqual(parseTodoSnapshot(completedReport), {
    items: [
      {
        number: 1,
        label: "Add optional greeting name",
        status: "completed",
        blockedBy: [],
      },
    ],
    nextStep: null,
  });
});

test("every native marker maps to its status", () => {
  const snapshot = parseTodoSnapshot(
    "Status updated (5 items):\n1. [x] Done\n2. [>] Doing\n3. [ ] Waiting\n4. [-] Dropped\n5. [!] Broke",
  );
  assert.deepEqual(
    snapshot?.items.map((item) => [item.label, item.status]),
    [
      ["Done", "completed"],
      ["Doing", "in_progress"],
      ["Waiting", "pending"],
      ["Dropped", "cancelled"],
      ["Broke", "failed"],
    ],
  );
});

test("valid blockers on pending items become references; anything else stays label text", () => {
  const blocked = parseTodoSnapshot(
    "Status updated (4 items):\n1. [>] Build\n2. [ ] Test (blocked by 1)\n3. [ ] Ship (blocked by 1, 2)\n4. [x] Plan (blocked by 1)",
  );
  assert.deepEqual(
    blocked?.items.map((item) => [item.label, item.blockedBy]),
    [
      ["Build", []],
      ["Test", [1]],
      ["Ship", [1, 2]],
      ["Plan (blocked by 1)", []],
    ],
  );
  const literal = parseTodoSnapshot(
    "Status updated (4 items):\n1. [ ] Out of range (blocked by 5)\n2. [ ] Zero (blocked by 0)\n3. [ ] Self (blocked by 3)\n4. [ ] Partly valid (blocked by 1, 9)",
  );
  assert.deepEqual(
    literal?.items.map((item) => [item.label, item.blockedBy]),
    [
      ["Out of range (blocked by 5)", []],
      ["Zero (blocked by 0)", []],
      ["Self (blocked by 3)", []],
      ["Partly valid (blocked by 1, 9)", []],
    ],
  );
});

test("a label spanning lines stays one item, and the next step keeps the rest of the text", () => {
  const snapshot = parseTodoSnapshot(
    "Status updated (2 items):\n1. [x] Write the\nparser\n2. [ ] Wire it\nup (blocked by 1)\nNext step: Run tests\nand review",
  );
  assert.deepEqual(snapshot, {
    items: [
      { number: 1, label: "Write the parser", status: "completed", blockedBy: [] },
      { number: 2, label: "Wire it up", status: "pending", blockedBy: [1] },
    ],
    nextStep: "Run tests\nand review",
  });
});

test("a cleared list is an empty snapshot, and CRLF output reads like LF", () => {
  assert.deepEqual(parseTodoSnapshot("Status updated (0 items):"), {
    items: [],
    nextStep: null,
  });
  assert.deepEqual(parseTodoSnapshot("Status updated (0 items):\n"), {
    items: [],
    nextStep: null,
  });
  assert.deepEqual(
    parseTodoSnapshot(inProgressReport.replaceAll("\n", "\r\n")),
    parseTodoSnapshot(inProgressReport),
  );
});

test("output that is not exactly the native format is not a snapshot", () => {
  for (const output of [
    "",
    "Invalid status: item 2 is blocked by a completed item",
    "Status updated (1 item):\n1. [x] Singular header",
    "Status Updated (1 items):\n1. [x] Wrong case",
    " Status updated (1 items):\n1. [x] Leading space",
    "Status updated (2 items):\n1. [x] One\n3. [ ] Three",
    "Status updated (2 items):\n2. [x] Starts at two\n3. [ ] Three",
    "Status updated (2 items):\n1. [x] Fewer than declared",
    "Status updated (1 items):\n1. [x] More\n2. [ ] than declared",
    "Status updated (1 items):\nstray text\n1. [x] Item",
    "Status updated (1 items):\n1. [?] Unknown marker",
    "Status updated (1 items):\nNext step: before any item",
  ])
    assert.equal(parseTodoSnapshot(output), null, JSON.stringify(output));
});

test("the latest list comes from the last complete, successful, parseable report", () => {
  const earlier = report(completedReport);
  const rows = [
    report(inProgressReport),
    earlier,
    report("Invalid status: duplicate blocker", { status: "failed" }),
    report(inProgressReport, { clipped: true }),
    report("Status updated (3 items):\n1. [x] Short"),
    report(inProgressReport, { status: "running" }),
    report(inProgressReport, { name: "another_tool" }),
  ];
  const latest = latestTodos(rows);
  assert.equal(latest?.row, earlier);
  assert.deepEqual(latest?.snapshot, parseTodoSnapshot(completedReport));
  assert.equal(latestTodos([]), null);
});

test("implementing a plan retires the earlier list until the agent reports again", () => {
  const planRecord = (status: NonNullable<CodingRow["plan"]>["status"]): CodingRow => ({
    id: `plan-${++rowCount}`,
    kind: "plan",
    text: "",
    plan: { id: "p1", name: "Plan", path: "", markdown: "", status, revision: `${status}:x` },
  });
  const open = report(inProgressReport, { request: "older" });
  for (const status of ["accepted", "implementing"] as const)
    assert.equal(latestTodos([open, planRecord(status)]), null, status);
  for (const status of ["review_pending", "saved_stopped", "completed"] as const)
    assert.equal(latestTodos([open, planRecord(status)])?.row, open, status);
  const reported = report(completedReport, { request: "impl" });
  assert.equal(latestTodos([open, planRecord("implementing"), reported])?.row, reported);
});

test("the pinned list shows open work, and a finished list only while its own request runs", () => {
  const open = [report(inProgressReport, { request: "older" })];
  const finished = [report(completedReport, { request: "r1" })];
  const pinned = (
    rows: CodingRow[],
    activeRequest: string | null,
    viewingEarlier = false,
  ) => pinnedTodos({ rows, viewingEarlier, activeRequest });

  assert.deepEqual(pinned(open, null), parseTodoSnapshot(inProgressReport));
  assert.deepEqual(pinned(open, "r2"), parseTodoSnapshot(inProgressReport));
  assert.equal(pinned(open, null, true), null, "a historical window pins nothing");
  assert.equal(pinned([], "r1"), null);
  assert.equal(
    pinned([...open, report("Status updated (0 items):", { request: "r1" })], "r1"),
    null,
    "a cleared list replaces the open one",
  );
  assert.deepEqual(pinned(finished, "r1"), parseTodoSnapshot(completedReport));
  assert.equal(pinned(finished, "r1", true), null);
  assert.equal(pinned(finished, "r2"), null);
  assert.equal(pinned(finished, null), null);
  assert.equal(
    pinned([report(completedReport, { request: null })], null),
    null,
    "a row without a request is never the running request's",
  );
});

test("progress counts completed items, and the focus names current, next, then the outcome", () => {
  const snapshot = (markers: string[]) => {
    const parsed = parseTodoSnapshot(
      [
        `Status updated (${markers.length} items):`,
        ...markers.map((marker, index) => `${index + 1}. [${marker}] Task ${index + 1}`),
      ].join("\n"),
    );
    assert.ok(parsed);
    return parsed;
  };
  assert.equal(todoProgress(snapshot(["x", "x", ">", " ", "!"])), "2 of 5 done");
  assert.equal(todoProgress(snapshot([])), "No tasks");
  assert.deepEqual(todoFocus(snapshot(["x", ">", " ", ">", ">"])), {
    kind: "active",
    label: "Task 2",
    more: 2,
  });
  assert.deepEqual(todoFocus(snapshot(["x", "-", " ", " "])), {
    kind: "next",
    label: "Task 3",
  });
  assert.deepEqual(todoFocus(snapshot(["x", "x"])), {
    kind: "settled",
    text: "All done",
  });
  assert.deepEqual(todoFocus(snapshot(["x", "!", "x", "-", "x", "x"])), {
    kind: "settled",
    text: "4 done · 1 failed · 1 cancelled",
  });
  assert.deepEqual(todoFocus(snapshot(["-", "-"])), {
    kind: "settled",
    text: "2 cancelled",
  });
});
