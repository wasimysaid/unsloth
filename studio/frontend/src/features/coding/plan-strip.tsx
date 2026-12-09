// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import { LoaderCircle, PanelRight } from "lucide-react";
import type { StripView } from "./dock-strips";
import { useCodingPanel } from "./panel-controller";
import { IconButton, Strip } from "./ui";

export const planStrip: StripView<"plan"> = ({ strip }) => {
  const panel = useCodingPanel();
  return (
    <Strip
      tone="neutral"
      icon={<LoaderCircle className="animate-spin" />}
      label="Building"
      body={strip.plan.title}
      trailing={
        <IconButton
          label="Open the plan in the panel"
          onClick={() => panel.open({ kind: "plan" })}
        >
          <PanelRight strokeWidth={1.75} />
        </IconButton>
      }
    />
  );
};
