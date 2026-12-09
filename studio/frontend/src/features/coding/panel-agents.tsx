// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import { Bot } from "lucide-react";
import { useSyncExternalStore } from "react";
import type { ChildView } from "./child-view";
import { duration } from "./format";
import type { CodingPanelController, PanelView } from "./panel-controller";
import { PanelEmpty } from "./panel-empty";
import type { CodingRun } from "./run-session";
import type { NativeUserRequest } from "./run-types";
import { StatusIcon, type StatusKind } from "./ui";
import { type SubagentStatus, toSubagents } from "./workspace-model";

const icons: Record<SubagentStatus, StatusKind> = {
  running: "running",
  waiting: "waiting",
  done: "done",
  failed: "idle",
  unknown: "idle",
};

const NO_REQUESTS: NativeUserRequest[] = [];
const unsubscribed = () => () => undefined;

function AgentList({
  view,
  run,
  panel,
  chat,
}: {
  view: ChildView;
  run: CodingRun | null;
  panel: CodingPanelController;
  chat: string;
}) {
  const state = useSyncExternalStore(
    view.subscribe,
    view.getSnapshot,
    view.getSnapshot,
  );
  const readRequests = () =>
    run?.getSnapshot().native?.user_requests ?? NO_REQUESTS;
  const requests = useSyncExternalStore(
    run?.subscribe ?? unsubscribed,
    readRequests,
    readRequests,
  );
  const agents = toSubagents(chat, state.attempts, requests);
  if (!agents.length)
    return <PanelEmpty icon={Bot} title="No subagents in this chat yet" />;
  return (
    <ul
      className="flex flex-col gap-0.5 overflow-y-auto p-3 font-heading"
      aria-label="Subagents"
    >
      {agents.map((agent) => (
        <li key={agent.id}>
          <button
            type="button"
            className="flex h-10 w-full min-w-0 items-center gap-2.5 rounded-[10px] px-2.5 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => panel.open({ kind: "agent", child: agent.identity })}
          >
            <StatusIcon kind={icons[agent.status]} />
            <span className="shrink-0 text-[13.5px] font-semibold">
              {agent.name}
            </span>
            <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">
              {agent.status === "failed"
                ? `Failed · ${agent.task}`
                : agent.task}
            </span>
            {agent.elapsedMs !== null && (
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {duration(agent.elapsedMs)}
              </span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}

export const agentsPanel: PanelView<"agents"> = {
  title: () => "Agents",
  icon: () => <Bot className="size-3.5 shrink-0" strokeWidth={1.75} />,
  Body: ({ host }) =>
    host.children ? (
      <AgentList
        view={host.children}
        run={host.run}
        panel={host.panel}
        chat={host.conversation?.id ?? ""}
      />
    ) : null,
};
