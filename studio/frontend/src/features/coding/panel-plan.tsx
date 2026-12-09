// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import { MarkdownPreview } from "@/components/markdown/markdown-preview";
import { Map as MapIcon } from "lucide-react";
import { useSyncExternalStore } from "react";
import type { PanelView } from "./panel-controller";
import { PanelEmpty } from "./panel-empty";
import type { CodingRun } from "./run-session";

function CurrentPlan({ run }: { run: CodingRun }) {
  const plan = useSyncExternalStore(
    run.subscribe,
    () => run.getSnapshot().native?.plan ?? null,
  );
  if (!plan)
    return <PanelEmpty icon={MapIcon} title="No plan in this chat yet" />;
  return (
    <article
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-[18px] py-4"
      aria-label="Plan"
    >
      <h3 className="font-heading text-[15px] font-semibold">{plan.name}</h3>
      <MarkdownPreview
        markdown={plan.markdown}
        className="max-h-none overflow-visible rounded-none border-0 bg-transparent p-0 text-sm leading-relaxed"
      />
    </article>
  );
}

export const planPanel: PanelView<"plan"> = {
  title: () => "Plan",
  icon: () => <MapIcon className="size-3.5 shrink-0" strokeWidth={1.75} />,
  Body: ({ host }) => (host.run ? <CurrentPlan run={host.run} /> : null),
};
