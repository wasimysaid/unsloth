// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0
import assert from "node:assert/strict";
import test from "node:test";
import * as lucide from "lucide-react";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as jsxRuntime from "react/jsx-runtime";
import * as answerFocus from "../src/features/coding/answer-focus.ts";
import * as boundedContent from "../src/features/coding/bounded-content.ts";
import * as childTypes from "../src/features/coding/child-types.ts";
import * as replyProse from "../src/features/coding/reply-prose.ts";
import type * as Transcript from "../src/features/coding/transcript.tsx";
import type * as ToolReport from "../src/features/coding/tool-report.tsx";
import type { CodingRow } from "../src/features/coding/run-types.ts";
import {
  latestWindow,
  projectTranscript,
} from "../src/features/coding/transcript-model.ts";
import * as fileChanges from "../src/features/coding/file-changes.ts";
import type * as FileReport from "../src/features/coding/file-change-report.tsx";
import * as planTypes from "../src/features/coding/plan-types.ts";
import { loadWithStubs } from "./helpers/module-stubs.ts";

// Real React, rendered on the server: actual markup, not a stub tree.
const react = {
  ...React,
  // Server rendering needs a server snapshot; the client one is the same here.
  useSyncExternalStore: <T>(subscribe: () => () => void, snapshot: () => T) =>
    React.useSyncExternalStore(subscribe, snapshot, snapshot),
};
const stubs: Record<string, unknown> = {
  react,
  "@/lib/copy-to-clipboard": { copyToClipboard: async () => true },
  "react/jsx-runtime": jsxRuntime,
  "lucide-react": lucide,
  "@/components/markdown/markdown-preview": {
    MarkdownPreview: ({ markdown }: { markdown: string }) =>
      React.createElement("div", { "data-markdown": true }, markdown),
  },
  "@/components/ui/button": {
    Button: (props: Record<string, unknown>) =>
      React.createElement("button", props),
  },
  "./answer-focus": answerFocus,
  "./bounded-content": boundedContent,
  "./child-types": childTypes,
  "./coding-panels-context": {
    CodingPanels: React.createContext({
      openFiles: () => {}, openSubagents: () => {},
      hasProject: false, filesOpen: false,
    }),
  },
  "./file-changes": fileChanges,
  "./plan-card": { PlanCard: () => null },
  "./plan-types": planTypes,
  "./reply-prose": replyProse,
};
const fileReport = loadWithStubs<typeof FileReport>(
  new URL("../src/features/coding/file-change-report.tsx", import.meta.url),
  stubs,
);
stubs["./file-change-report"] = fileReport;
const toolReport = loadWithStubs<typeof ToolReport>(
  new URL("../src/features/coding/tool-report.tsx", import.meta.url),
  stubs,
);
stubs["./tool-report"] = toolReport;
stubs["./entry-content-status"] = loadWithStubs(
  new URL("../src/features/coding/entry-content-status.tsx", import.meta.url),
  stubs,
);
stubs["./subagent-card"] = loadWithStubs(
  new URL("../src/features/coding/subagent-card.tsx", import.meta.url),
  stubs,
);
const transcript = loadWithStubs<typeof Transcript>(
  new URL("../src/features/coding/transcript.tsx", import.meta.url),
  stubs,
);
const opened: unknown[] = [];
const childView = {
  subscribe: () => () => {},
  getSnapshot: () => ({
    attempts: [],
    inspection: null,
    connected: true,
    omitted: false,
  }),
  open: async (identity: unknown) => {
    opened.push(identity);
  },
};

test("multi-megabyte prose passes complete native text to the shared Markdown renderer", () => {
  const text =
    "EVAL_TRANSPORT_BEGIN " + "é中文😀z ".repeat(180000) + "EVAL_TRANSPORT_END";
  const row: CodingRow = {
    id: "large",
    entry_id: null,
    request_id: "r",
    kind: "assistant",
    text,
  };
  const markup = renderToStaticMarkup(
    React.createElement(transcript.TranscriptBlocks, {
      blocks: projectTranscript([row], latestWindow("r")),
      childView: null,
    }),
  );
  const markdown = markup.match(
    /<div data-markdown="true">([\s\S]*?)<\/div>/,
  )?.[1];
  assert.equal(markdown, text);
});

test("formatted prose continues through the Markdown renderer", () => {
  for (const text of [
    "**bold**",
    "_italic_",
    "a\\nb",
    "[link](https://example.com)",
    "x@example.com",
    "    indented code",
    "漢_🙂_字",
  ]) {
    const row: CodingRow = { id: "formatted", kind: "assistant", text };
    const markup = renderToStaticMarkup(
      React.createElement(transcript.TranscriptBlocks, {
        blocks: projectTranscript([row], latestWindow()),
        childView: null,
      }),
    );
    assert.match(markup, /data-markdown/, text);
  }
});

test("unresolved saved entries render explicit content feedback and a retry without claiming clipped transcript content", () => {
  const row: CodingRow = {
    id: "entry",
    entry_id: "entry",
    request_id: null,
    kind: "content_ref",
    content_ref: {
      cut: { journal: "root", leaf: "entry" },
      entry_id: "entry",
    },
    content: { status: "error", error: "Read failed", retry: () => {} },
  };
  const markup = renderToStaticMarkup(
    React.createElement(transcript.TranscriptBlocks, {
      blocks: projectTranscript([row], latestWindow()),
      childView: null,
    }),
  );
  assert.match(markup, /Saved entry content is not loaded/);
  assert.match(markup, /Read failed/);
  assert.match(markup, /Retry loading entry/);
  assert.doesNotMatch(markup, /Content clipped|Native activity|disabled/);
});

test("an agent launch is its own inspectable card; calls about the agent stay rows with their output", () => {
  const subagent = {
    agent_id: "child-h",
    attempt: 1,
    agent: "explorer",
    description: "Survey the repo",
    model: "gpt-test",
    status: "running" as const,
  };
  const agentTool = (
    id: string,
    name: string,
    title: string,
    status: string,
    output: string,
  ): CodingRow => ({
    id,
    kind: "tool",
    request_id: "request",
    tool: {
      invocation_id: id,
      call_id: `call-${id}`,
      request_id: "request",
      name,
      title,
      status,
      output,
      clipped: false,
      quiet: false,
      row_group: null,
      display_kind: "agent",
      subagent,
    },
  });
  const blocks = projectTranscript(
    [
      agentTool(
        "inv-1",
        "agent",
        "Explorer: Survey the repo",
        "completed",
        "Launched child-h attempt 1",
      ),
      agentTool(
        "inv-2",
        "send_subagent_message",
        "Send agent guidance",
        "failed",
        "Refused: not accepting messages",
      ),
    ],
    latestWindow(),
  );
  assert.deepEqual(
    blocks.map((block) => [
      block.kind,
      block.kind === "activity" ? block.agents : null,
    ]),
    [
      ["activity", true],
      ["activity", false],
    ],
  );
  // Reader has expanded the refused call; its actual output must be there.
  const memory = new Map([
    [blocks[1].key, true],
    ["invocation:inv-2", true],
  ]);
  const markup = renderToStaticMarkup(
    React.createElement(
      toolReport.DisclosureMemory,
      { value: memory },
      React.createElement(transcript.TranscriptBlocks, {
        blocks,
        childView: childView as never,
      }),
    ),
  );
  const cards = markup.match(
    /data-testid="coding-child-row"[^>]*data-child-handle="child-h"[^>]*data-child-attempt="1"/g,
  );
  assert.equal(cards?.length, 1, "only the launch is a card");
  assert.match(markup, /Survey the repo/);
  assert.match(markup, /gpt-test/);
  assert.doesNotMatch(markup, /data-invocation-id="inv-1"/);
  assert.match(markup, /data-invocation-id="inv-2"/);
  assert.match(markup, /data-tool-status="failed"/);
  assert.match(markup, /Refused: not accepting messages/);
});

test("tool rows show the verb with its argument, and groups are titled even for one call", () => {
  const shell: CodingRow = {
    id: "shell",
    kind: "tool",
    request_id: "request",
    tool: {
      invocation_id: "shell",
      call_id: "call-shell",
      request_id: "request",
      name: "shell",
      title: "Run command",
      argument: "rg --files -g '*.md' | head -100",
      status: "completed",
      output: "README.md\n",
      clipped: false,
      quiet: false,
      row_group: null,
      display_kind: "shell",
    },
  };
  const read: CodingRow = {
    id: "read",
    kind: "tool",
    request_id: "request",
    tool: {
      invocation_id: "read",
      call_id: "call-read",
      request_id: "request",
      name: "read_file",
      title: "Read: crates/mimir-cli/src/main.rs",
      status: "completed",
      output: "fn main() {}",
      clipped: false,
      quiet: false,
      row_group: null,
      display_kind: "file_read",
    },
  };
  assert.deepEqual(toolReport.toolLabel(shell.tool!), {
    verb: "Run",
    subject: "rg --files -g '*.md' | head -100",
  });
  assert.deepEqual(toolReport.toolLabel(read.tool!), {
    verb: "Read",
    subject: "crates/mimir-cli/src/main.rs",
  });
  assert.deepEqual(
    toolReport.toolLabel({ ...shell.tool!, argument: null }),
    { verb: "Run command", subject: "" },
  );
  const blocks = projectTranscript([shell], latestWindow());
  const settled = renderToStaticMarkup(
    React.createElement(transcript.TranscriptBlocks, {
      blocks,
      childView: null,
    }),
  );
  assert.match(settled, /Ran 1 command/);
  assert.doesNotMatch(settled, /data-testid="coding-tool-row"/, "settled groups fold");
  const live = renderToStaticMarkup(
    React.createElement(transcript.TranscriptBlocks, {
      blocks: projectTranscript(
        [{ ...shell, tool: { ...shell.tool!, status: "running" } }, read],
        latestWindow("request"),
      ),
      childView: null,
    }),
  );
  assert.match(live, /coding-shimmer/, "a live group title shimmers");
  assert.match(live, /Running<\/span>/);
  assert.match(live, /head -100/);
  assert.match(live, /title="crates\/mimir-cli\/src\/main.rs"[^>]*>main.rs</);
});

test("accepted input uses the user bubble without a loading banner or native identity", () => {
  const message = { key: "pending-user:request", text: "hi", imageCount: 1 };
  const markup = renderToStaticMarkup(React.createElement(transcript.PendingUserBlock, { message }));
  assert.match(markup, /justify-end/);
  assert.match(markup, /whitespace-pre-wrap break-words/);
  assert.match(markup, />hi<\/p>/);
  assert.match(markup, /1 image/);
  assert.match(markup, /data-reading-key="pending-user:request"/);
  assert.doesNotMatch(markup, /data-native-entry|Message accepted|loading model/);
});

test("file reports distinguish a reported zero from an unknown count", () => {
  const file = {
    path: "calc.py", status: "updated" as const, binary: false,
    partial: false, truncated: false, hunks: [],
  };
  const render = (additions: number | null, deletions: number | null) =>
    renderToStaticMarkup(React.createElement(fileReport.FileChangeReport, {
      profile: { kind: "file_change", truncated: false, files: [{ ...file, additions, deletions }] },
    }));
  assert.match(render(0, null), />\+0</);
  assert.doesNotMatch(render(0, null), />−0</);
  assert.match(render(null, 0), />−0</);
  assert.doesNotMatch(render(null, 0), />\+0</);
});

test("delegated agents are quiet inspectable rows, not bordered cards", () => {
  const row = (id: string, status: "running" | "failed"): CodingRow => ({
    id,
    kind: "tool",
    request_id: "request",
    tool: {
      invocation_id: id,
      call_id: `call-${id}`,
      request_id: "request",
      name: "agent",
      title: `Explorer: ${id}`,
      status: "completed",
      output: "",
      clipped: false,
      quiet: false,
      row_group: null,
      display_kind: "agent",
      subagent: {
        agent_id: `h-${id}`,
        attempt: 1,
        agent: "explorer",
        description: `Task ${id}`,
        model: null,
        status,
      },
    },
  });
  const blocks = projectTranscript(
    [row("a", "running"), row("b", "failed")],
    latestWindow(),
  );
  assert.equal(blocks.length, 1);
  const markup = renderToStaticMarkup(
    React.createElement(transcript.TranscriptBlocks, {
      blocks,
      childView: childView as never,
    }),
  );
  assert.match(markup, /data-testid="coding-agent-group"/);
  const rows = markup.match(/<button[^>]*data-testid="coding-child-row"[^>]*>/g) ?? [];
  assert.equal(rows.length, 2);
  for (const button of rows) {
    // Inspect affordance and its state survive the lighter treatment.
    assert.match(button, /aria-expanded="false"/);
    assert.doesNotMatch(button, / disabled=""/);
    assert.doesNotMatch(button, /\bborder\b|rounded-\[9px\]|bg-destructive/);
  }
  assert.match(markup, /aria-label="Agent Task a · running"/);
  assert.match(markup, /aria-label="Agent Task b · Failed"/);
  assert.match(markup, /Failed<\/span>/);
});

test("an open tool group is one column: icons on the trunk under the chevron, output under the summary", () => {
  const tool = (id: string, status: string, output: string): CodingRow => ({
    id,
    kind: "tool",
    request_id: "request",
    tool: {
      invocation_id: id,
      call_id: `call-${id}`,
      request_id: "request",
      name: "shell",
      title: "Run command",
      argument: `echo ${id}`,
      status,
      output,
      clipped: false,
      quiet: false,
      row_group: null,
      display_kind: "shell",
    },
  });
  const blocks = projectTranscript(
    [tool("one", "completed", "one\n"), tool("two", "failed", "boom\n")],
    latestWindow(),
  );
  assert.equal(blocks.length, 1);
  // The reader opened the settled group and its last (failed) call.
  const memory = new Map([
    [blocks[0].key, true],
    ["invocation:two", true],
  ]);
  const markup = renderToStaticMarkup(
    React.createElement(
      toolReport.DisclosureMemory,
      { value: memory },
      React.createElement(transcript.TranscriptBlocks, {
        blocks,
        childView: null,
      }),
    ),
  );
  assert.match(markup, /Ran 2 commands · 1 failed/);
  // Header chevron and row icons share the gutter column.
  const header = markup.match(/<button[^>]*data-reading-control="activity:[^"]*"[^>]*>[\s\S]*?<\/button>/)?.[0] ?? "";
  assert.match(header, /<span class="flex w-5\.75 shrink-0 justify-center">/);
  const rows = markup.match(/data-testid="coding-tool-row"[\s\S]*?(?=data-testid="coding-tool-row"|$)/g) ?? [];
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.match(row, /<span class="flex w-5\.75 shrink-0 justify-center"><svg/);
    assert.doesNotMatch(row, /rounded-bl/, "no elbow connector");
  }
  // The trunk continues past the first row and ends at the last row's icon.
  assert.match(rows[0], /top-6\.5 w-px/);
  assert.doesNotMatch(rows[1], /top-6\.5 w-px/);
  // Only the opened call is expanded; its output sits in the text column and is
  // labelled by the toggle that controls it.
  assert.match(rows[0], /aria-expanded="false"/);
  assert.match(rows[1], /aria-expanded="true" aria-controls="([^"]+)"[\s\S]*id="\1" class="min-w-0 pb-2 pl-7\.25"/);
  assert.match(rows[1], /boom/);
  assert.doesNotMatch(rows[0], /aria-label="Tool output"/);
  // The caret follows the text instead of sitting at the far edge.
  assert.doesNotMatch(markup, /ml-auto size-3\.5/);
  assert.match(rows[1], /text-destructive/);
});
