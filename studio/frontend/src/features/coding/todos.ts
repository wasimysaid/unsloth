// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0
import type { CodingRow } from "./run-types.ts";

export type TodoStatus =
  | "pending"
  | "in_progress"
  | "completed"
  | "cancelled"
  | "failed";
export interface TodoItem {
  number: number;
  label: string;
  status: TodoStatus;
  blockedBy: number[];
}
export interface TodoSnapshot {
  items: TodoItem[];
  nextStep: string | null;
}

/** Native `update_status` item markers. */
const markers: Record<string, TodoStatus> = {
  x: "completed",
  ">": "in_progress",
  " ": "pending",
  "-": "cancelled",
  "!": "failed",
};
const header = /^Status updated \((\d+) items\):$/;
const itemLine = /^(\d+)\. \[(x|>| |-|!)\] (.*)$/;
const blockers = / \(blocked by (\d+(?:, \d+)*)\)$/;
const nextStepPrefix = "Next step: ";

/** The agent's complete task list from `update_status` public output, or null
 * when the text is not exactly that format (callers then show it raw). */
export function parseTodoSnapshot(output: string): TodoSnapshot | null {
  const [first, ...lines] = output.replace(/\r\n/g, "\n").trimEnd().split("\n");
  const declared = header.exec(first)?.[1];
  if (declared === undefined) return null;
  const items: TodoItem[] = [];
  let nextStep: string | null = null;
  for (const [index, line] of lines.entries()) {
    if (line.startsWith(nextStepPrefix)) {
      nextStep = [line.slice(nextStepPrefix.length), ...lines.slice(index + 1)]
        .join("\n")
        .trim();
      break;
    }
    const item = itemLine.exec(line);
    const previous = items.at(-1);
    if (item) {
      if (Number(item[1]) !== items.length + 1) return null;
      items.push({
        number: items.length + 1,
        label: item[3],
        status: markers[item[2]],
        blockedBy: [],
      });
    } else if (previous) {
      // Native labels may contain newlines.
      previous.label += ` ${line}`;
    } else return null;
  }
  if (items.length !== Number(declared)) return null;
  for (const item of items) {
    const match = item.status === "pending" ? blockers.exec(item.label) : null;
    const references = match?.[1].split(", ").map(Number) ?? [];
    if (
      match &&
      references.every(
        (reference) =>
          reference >= 1 &&
          reference <= items.length &&
          reference !== item.number,
      )
    ) {
      item.label = item.label.slice(0, match.index);
      item.blockedBy = references;
    }
  }
  return { items, nextStep };
}

/** A failed call left the previous list in place, and clipped output is not the
 * whole list, so only a complete, successful report is a snapshot. */
export function todoSnapshotOf(row: CodingRow): TodoSnapshot | null {
  const tool = row.tool;
  return tool?.name === "update_status" &&
    tool.status === "completed" &&
    !tool.clipped
    ? parseTodoSnapshot(tool.output)
    : null;
}

/** Implementing an accepted plan makes native replace the list with the plan's
 * stages, which never arrive as an `update_status` report. */
const replacesTodos = (row: CodingRow) =>
  row.plan?.status === "accepted" || row.plan?.status === "implementing";

export function latestTodos(
  rows: readonly CodingRow[],
): { row: CodingRow; snapshot: TodoSnapshot } | null {
  for (let index = rows.length - 1; index >= 0; index--) {
    if (replacesTodos(rows[index])) return null;
    const snapshot = todoSnapshotOf(rows[index]);
    if (snapshot) return { row: rows[index], snapshot };
  }
  return null;
}

export function todoCounts(snapshot: TodoSnapshot): Record<TodoStatus, number> {
  const counts: Record<TodoStatus, number> = {
    pending: 0,
    in_progress: 0,
    completed: 0,
    cancelled: 0,
    failed: 0,
  };
  for (const item of snapshot.items) counts[item.status]++;
  return counts;
}
