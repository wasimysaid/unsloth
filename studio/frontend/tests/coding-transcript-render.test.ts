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
import type * as TodoList from "../src/features/coding/todo-list.tsx";
import * as todos from "../src/features/coding/todos.ts";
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
  "./todos": todos,
};
const fileReport = loadWithStubs<typeof FileReport>(
  new URL("../src/features/coding/file-change-report.tsx", import.meta.url),
  stubs,
);
stubs["./file-change-report"] = fileReport;
const todoList = loadWithStubs<typeof TodoList>(
  new URL("../src/features/coding/todo-list.tsx", import.meta.url),
  stubs,
);
stubs["./todo-list"] = todoList;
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
  // One verb whatever the status: completion never shifts the command.
  assert.match(live, /coding-shimmer">Run<\/span>/);
  assert.doesNotMatch(live, /Running<\/span>/);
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

const shellRow = (id: string, status: string, output: string): CodingRow => ({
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
const renderGroup = (
  blocks: ReturnType<typeof projectTranscript>,
  memory: Map<string, boolean>,
) =>
  renderToStaticMarkup(
    React.createElement(
      toolReport.DisclosureMemory,
      { value: memory },
      React.createElement(transcript.TranscriptBlocks, {
        blocks,
        childView: null,
      }),
    ),
  );
const rowsOf = (markup: string): [string, string, ...string[]] => {
  const rows = markup.match(/data-reading-key="invocation:[\s\S]*?(?=data-reading-key="invocation:|$)/g) ?? [];
  assert.ok(rows.length >= 2, "two rows rendered");
  return rows as [string, string, ...string[]];
};

test("tool rows branch off the trunk with elbows; output stays in the text column", () => {
  const blocks = projectTranscript(
    [shellRow("one", "completed", "one\n"), shellRow("two", "failed", "boom\n")],
    latestWindow(),
  );
  assert.equal(blocks.length, 1);
  // The reader opened the settled group and its last (failed) call.
  const markup = renderGroup(
    blocks,
    new Map([
      [blocks[0].key, true],
      ["invocation:two", true],
    ]),
  );
  assert.match(markup, /Ran 2 commands · 1 failed/);
  // The header chevron is centered on the trunk (x 12.5).
  assert.match(markup, /<span class="flex w-6\.25 shrink-0 justify-center"><svg[^>]*lucide-chevron-down/);
  const rows = rowsOf(markup);
  assert.equal(rows.length, 2);
  const elbow = 'd="M12.5 0V10.5Q12.5 16.5 18.5 16.5H28"';
  for (const row of rows) {
    assert.ok(row.includes(elbow), "every row bends into its own branch");
    assert.match(row, /class="relative min-w-0 pl-14"/);
    assert.match(row, /lucide-square-terminal absolute -left-6 top-2 size-4/);
  }
  // The trunk continues past the first row and ends in the last row's elbow.
  assert.match(rows[0], /data-rail="trunk"[\s\S]*data-rail-continue=""/);
  assert.match(rows[1], /data-rail="end"/);
  assert.doesNotMatch(rows[1], /data-rail-continue/);
  // Only the opened call is expanded, inside the padded text column.
  assert.match(rows[0], /aria-expanded="false"/);
  assert.match(rows[1], /aria-expanded="true" aria-controls="([^"]+)"[\s\S]*id="\1" class="min-w-0 pb-2"/);
  assert.match(rows[1], /boom/);
  assert.doesNotMatch(rows[0], /aria-label="Tool output"/);
  assert.match(rows[1], /text-destructive/);
  // Settled history never animates.
  assert.doesNotMatch(markup, /coding-arrive|data-arriving/);
});

test("rows arriving in a live group reveal once, staggered; seen, baseline and settled rows never replay", () => {
  const rows = [shellRow("a", "completed", ""), shellRow("b", "running", "")];
  const live = projectTranscript(rows, latestWindow("request"));
  assert.equal(live.length, 1);
  assert.equal((live[0] as { live: boolean }).live, true);

  // Before the transcript's first populated frame: the baseline, no motion.
  assert.doesNotMatch(renderGroup(live, new Map()), /coding-arrive/);

  // A wholly new group after attach: title first, then rows 90ms + 65ms apart.
  const fresh = renderGroup(live, new Map([["arrival:attached", true]]));
  assert.match(fresh, /<div class="coding-arrive" style="--arrive-delay:0ms"><button[^>]*data-reading-control="activity:/);
  const [first, second] = rowsOf(fresh);
  assert.match(first, /^data-reading-key="invocation:a" class="coding-arrive" style="--arrive-delay:90ms"/);
  assert.match(second, /^data-reading-key="invocation:b" class="coding-arrive" data-predecessor="" style="--arrive-delay:155ms"/);
  // The first row's trunk grows toward the arriving second row on its clock.
  assert.match(first, /data-rail-continue="" data-arriving="" style="--arrive-delay:155ms"/);

  // One new call joining a known group: only it arrives, without the title delay.
  const joined = renderGroup(
    live,
    new Map([
      ["arrival:attached", true],
      ["arrival:invocation:a", true],
    ]),
  );
  assert.doesNotMatch(joined, /<div class="coding-arrive"[^>]*><button[^>]*activity:/);
  const [kept, arriving] = rowsOf(joined);
  assert.doesNotMatch(kept, /^data-reading-key="invocation:a" class="coding-arrive"/);
  assert.match(arriving, /^data-reading-key="invocation:b" class="coding-arrive" data-predecessor="" style="--arrive-delay:0ms"/);

  // Remounts (history paging, reopen, live-to-saved) of seen rows stay still.
  const seen = new Map([
    ["arrival:attached", true],
    ["arrival:invocation:a", true],
    ["arrival:invocation:b", true],
  ]);
  assert.doesNotMatch(renderGroup(live, seen), /coding-arrive|data-arriving/);
  // A settled group never arrives, even if unseen.
  const settled = projectTranscript(
    [shellRow("a", "completed", ""), shellRow("b", "completed", "")],
    latestWindow(),
  );
  assert.equal((settled[0] as { live: boolean }).live, false);
  assert.doesNotMatch(
    renderGroup(settled, new Map([["arrival:attached", true], [settled[0].key, true]])),
    /coding-arrive|data-arriving/,
  );
});

test("thinking never arrives, so a thinking row re-keyed at its checkpoint cannot replay the group", () => {
  const thinking = (id: string): CodingRow => ({
    id,
    kind: "reasoning",
    request_id: "request",
    text: "Checking the tree",
  });
  const tool = shellRow("t", "running", "");
  // Live: provisional thinking identity; saved: the entry identity.
  const saved = projectTranscript([thinking("entry-1"), tool], latestWindow("request"));
  const memory = new Map([
    ["arrival:attached", true],
    ["arrival:row:live:request:0", true],
    ["arrival:invocation:t", true],
  ]);
  const markup = renderGroup(saved, memory);
  assert.match(markup, /data-testid="coding-reasoning"/);
  assert.doesNotMatch(markup, /coding-arrive|data-arriving/);
  // A brand-new group led by thinking still reveals its title and the call.
  const fresh = renderGroup(
    projectTranscript([thinking("entry-2"), shellRow("u", "running", "")], latestWindow("request")),
    new Map([["arrival:attached", true]]),
  );
  assert.match(fresh, /<div class="coding-arrive" style="--arrive-delay:0ms"><button/);
  assert.doesNotMatch(fresh, /data-reading-key="row:entry-2" class="coding-arrive"/);
  assert.match(fresh, /data-reading-key="invocation:u" class="coding-arrive" data-predecessor="" style="--arrive-delay:90ms"/);
});

test("arrival motion is disabled under both reduced-motion settings", async () => {
  const css = await import("node:fs").then((fs) =>
    fs.readFileSync(new URL("../src/index.css", import.meta.url), "utf8"),
  );
  for (const block of [
    // Settings > Reduce motion: Off (html.force-motion) opts out of the OS rule.
    css.slice(css.indexOf("@media (prefers-reduced-motion: reduce) {\n\thtml:not(.force-motion)\n\t\t:is(\n\t\t\t.coding-shimmer")),
    css.slice(css.indexOf("html.force-reduced-motion\n\t:is(\n\t\t.coding-shimmer")),
  ]) {
    const rule = block.slice(0, block.indexOf("}"));
    for (const selector of [
      ".coding-arrive,",
      ".coding-arrive [data-rail-in]",
      ".coding-arrive [data-row-content]",
      "[data-rail-continue][data-arriving]",
      ".coding-fold",
    ])
      assert.ok(rule.includes(selector), `${selector} in ${rule}`);
    assert.match(block, /animation: none/);
  }
});

const statusRow = (
  id: string,
  output: string,
  options: { status?: string; clipped?: boolean } = {},
): CodingRow => ({
  id,
  kind: "tool",
  request_id: "request",
  tool: {
    invocation_id: id,
    call_id: `call-${id}`,
    request_id: "request",
    name: "update_status",
    title: "Update status",
    status: options.status ?? "completed",
    output,
    clipped: options.clipped ?? false,
    quiet: true,
    row_group: null,
    display_kind: "status",
  },
});
const taskReport = [
  "Status updated (5 items):",
  "1. [x] Read the parser",
  "2. [>] Adding the task list",
  "3. [ ] Wire the dock (blocked by 2)",
  "4. [!] Old approach",
  "5. [-] Dropped idea",
  "Next step: Render the list",
].join("\n");
const withoutTextSeparators = (markup: string) =>
  markup.replaceAll("<!-- -->", "");

test("a task report row reads as progress and opens to the list; failed and clipped reports stay raw", () => {
  const render = (row: CodingRow) =>
    renderToStaticMarkup(
      React.createElement(
        toolReport.DisclosureMemory,
        { value: new Map([[`invocation:${row.id}`, true]]) },
        React.createElement(toolReport.ToolReport, { row }),
      ),
    );
  const report = render(statusRow("tasks", taskReport));
  assert.match(report, />Update status<\/span>/);
  assert.match(report, /title="1 of 5 done">1 of 5 done<\/span>/);
  assert.equal(report.match(/data-testid="coding-todo-item"/g)?.length, 5);
  assert.doesNotMatch(report, /Status updated|aria-label="Tool output"/);

  const failed = render(
    statusRow("refused", "Invalid status: item 3 is blocked by itself", {
      status: "failed",
    }),
  );
  assert.match(failed, /aria-label="Tool output">Invalid status/);
  assert.doesNotMatch(failed, /coding-todo-item|of \d+ done/);

  const clipped = render(statusRow("clipped", taskReport, { clipped: true }));
  assert.match(clipped, /aria-label="Tool output">Status updated \(5 items\)/);
  assert.match(clipped, /Output clipped/);
  assert.doesNotMatch(clipped, /coding-todo-item/);
});

test("the task list says every status in words, names blockers and ends with the next step", () => {
  const snapshot = todos.parseTodoSnapshot(taskReport);
  assert.ok(snapshot);
  const markup = withoutTextSeparators(
    renderToStaticMarkup(React.createElement(todoList.TodoList, { snapshot })),
  );
  const items = markup.match(/<li[\s\S]*?<\/li>/g) ?? [];
  assert.deepEqual(
    items.map((item) => item.match(/data-todo-status="([^"]+)"/)?.[1]),
    ["completed", "in_progress", "pending", "failed", "cancelled"],
  );
  const [done, active, blocked, failed, cancelled] = items;
  assert.ok(done);
  assert.match(done, /lucide-circle-check/);
  assert.match(done, /line-through[^"]*">Read the parser<\/span> <span class="sr-only">Done<\/span>/);
  assert.match(active, /lucide-circle-dot/);
  assert.match(active, />Adding the task list<\/span> <span class="sr-only">In progress<\/span>/);
  assert.match(blocked, /lucide-circle /);
  assert.match(blocked, />Wire the dock<\/span> <span class="sr-only">Pending<\/span>/);
  assert.match(
    blocked,
    /title="Blocked by Adding the task list">Blocked by Adding the task list</,
  );
  assert.match(failed, /lucide-circle-x/);
  assert.match(failed, />Old approach<\/span> <span class="text-destructive">Failed<\/span>/);
  assert.match(cancelled, /lucide-circle-slash/);
  assert.match(cancelled, />Dropped idea<\/span> <span class="text-muted-foreground">Cancelled<\/span>/);
  assert.match(
    markup,
    /<\/ol><p data-testid="coding-todos-next"[^>]*>Next: Render the list<\/p>/,
  );
});

test("the pinned task bar shows progress and the current task, and only for the latest open or running list", () => {
  const panel = (
    rows: CodingRow[],
    activeRequest: string | null,
    viewingEarlier = false,
  ) =>
    withoutTextSeparators(
      renderToStaticMarkup(
        React.createElement(todoList.TodoPanel, {
          state: { rows, viewingEarlier, native: { active_request: activeRequest } } as never,
        }),
      ),
    );
  const running = panel([statusRow("tasks", taskReport)], "request");
  assert.match(running, /data-testid="coding-todos"/);
  assert.match(
    running,
    /<button[^>]*data-testid="coding-todos-toggle" aria-expanded="false" aria-controls="[^"]+" aria-label="Tasks, 1 of 5 done\. Adding the task list"/,
  );
  assert.match(running, /stroke-dashoffset="0.8"/);
  assert.match(running, />1\/5<\/span>/);
  assert.match(running, /coding-shimmer">Adding the task list<\/span>/);
  assert.doesNotMatch(running, /coding-todo-item/, "collapsed by default");

  const idle = panel([statusRow("tasks", taskReport)], null);
  assert.match(idle, />Adding the task list<\/span>/);
  assert.doesNotMatch(idle, /coding-shimmer/, "only running work shimmers");

  assert.equal(panel([statusRow("tasks", taskReport)], "request", true), "");
  assert.equal(panel([], "request"), "");

  const parallel = panel(
    [statusRow("two", "Status updated (3 items):\n1. [>] Lint\n2. [>] Test\n3. [>] Build")],
    "request",
  );
  assert.match(parallel, />Lint<\/span><span[^>]*> \+2 more<\/span>/);
  assert.match(parallel, /aria-label="Tasks, 0 of 3 done\. Lint and 2 more in progress"/);

  const waiting = panel(
    [statusRow("next", "Status updated (2 items):\n1. [x] Plan\n2. [ ] Ship")],
    null,
  );
  assert.match(waiting, /text-muted-foreground">Next: Ship<\/span>/);

  const settled = statusRow(
    "settled",
    "Status updated (4 items):\n1. [x] A\n2. [x] B\n3. [!] C\n4. [-] D",
  );
  assert.match(panel([settled], "request"), />2 done · 1 failed · 1 cancelled<\/span>/);
  assert.equal(panel([settled], "a-later-request"), "");
  assert.equal(panel([settled], null), "");
  assert.match(
    panel([statusRow("done", "Status updated (1 items):\n1. [x] A")], "request"),
    />All done<\/span>/,
  );

  const refused = panel(
    [
      statusRow("tasks", taskReport),
      statusRow("refused", "Invalid status", { status: "failed" }),
    ],
    null,
  );
  assert.match(refused, /aria-label="Tasks, 1 of 5 done\. Adding the task list"/, "a refused update keeps the list");
});
