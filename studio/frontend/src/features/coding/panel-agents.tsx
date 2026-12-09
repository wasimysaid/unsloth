// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import { Bot } from "lucide-react";
import { useSyncExternalStore } from "react";
import type { ChildView } from "./child-view";
import type { PanelView } from "./panel-controller";
import { PanelEmpty } from "./panel-empty";
import type { CodingRun } from "./run-session";
import type { NativeUserRequest } from "./run-types";
import { AgentRows, useChildState } from "./subagent-card";
import { toSubagents } from "./workspace-model";

const NO_REQUESTS: NativeUserRequest[] = [];
const unsubscribed = () => () => undefined;

function AgentList({ view, run }: { view: ChildView; run: CodingRun | null }) {
  const state = useChildState(view);
  const readRequests = () =>
    run?.getSnapshot().native?.user_requests ?? NO_REQUESTS;
  const requests = useSyncExternalStore(
    run?.subscribe ?? unsubscribed,
    readRequests,
    readRequests,
  );
  const agents = toSubagents(
    view.conversationId,
    state?.attempts ?? [],
    requests,
  );
  if (!agents.length)
    return <PanelEmpty icon={Bot} title="No subagents in this chat yet" />;
  return (
    <section aria-label="Subagents" className="overflow-y-auto p-4">
      <AgentRows agents={agents} />
    </section>
  );
}

export const agentsPanel: PanelView<"agents"> = {
  title: () => "Agents",
  icon: () => <Bot className="size-3.5 shrink-0" strokeWidth={1.75} />,
  Body: ({ host }) =>
    host.children ? <AgentList view={host.children} run={host.run} /> : null,
};
