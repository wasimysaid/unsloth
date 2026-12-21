// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import type { CodingRow } from "./run-types.ts";
import { readingRowKey } from "./transcript-model.ts";

export type ActivityState = "running" | "done" | "failed";

export interface ActivityCall {
  /** The transcript row's reading key, which also jumps to it. */
  key: string;
  title: string;
  detail: string | null;
  state: ActivityState;
}

function callState(tool: NonNullable<CodingRow["tool"]>): ActivityState {
  if (tool.status === "running" || tool.status === "pending") return "running";
  const outcome = tool.outcome?.kind;
  if (tool.status === "failed" || (outcome && outcome !== "completed"))
    return "failed";
  return "done";
}

/** The chat's tool calls, running first, then finished newest first. */
export function activityCalls(rows: readonly CodingRow[]): {
  running: ActivityCall[];
  finished: ActivityCall[];
} {
  const running: ActivityCall[] = [];
  const finished: ActivityCall[] = [];
  const seen = new Set<string>();
  for (let index = rows.length - 1; index >= 0; index--) {
    const row = rows[index];
    const tool = row?.tool;
    if (!row || row.kind !== "tool" || !tool || tool.quiet) continue;
    const key = readingRowKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    const call: ActivityCall = {
      key,
      title: tool.title || tool.name,
      detail: tool.target_path ?? tool.argument ?? null,
      state: callState(tool),
    };
    (call.state === "running" ? running : finished).push(call);
  }
  running.reverse();
  return { running, finished };
}

/** Paths the chat wrote or edited, newest first. */
export function changedPaths(rows: readonly CodingRow[]): string[] {
  const paths: string[] = [];
  for (let index = rows.length - 1; index >= 0; index--) {
    const tool = rows[index]?.tool;
    for (const file of tool?.output_profile?.files ?? [])
      if (!paths.includes(file.path)) paths.push(file.path);
    if (tool?.status === "running" && tool.target_path && !paths.includes(tool.target_path))
      paths.push(tool.target_path);
  }
  return paths;
}

const URL_PATTERN = /\bhttps?:\/\/[^\s"'<>)]+/g;

/** Pages the chat fetched or opened: URLs in its tool calls' inputs, first seen first. */
export function sourceUrls(rows: readonly CodingRow[]): string[] {
  const urls: string[] = [];
  for (const row of rows) {
    const tool = row.tool;
    if (!tool || tool.display_kind === "file_change") continue;
    for (const text of [tool.argument, tool.title])
      for (const url of text?.match(URL_PATTERN) ?? [])
        if (!urls.includes(url)) urls.push(url);
  }
  return urls;
}
