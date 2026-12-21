// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import { Tooltip, TooltipContent } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { BubbleChatIcon, SourceCodeIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { Tooltip as TooltipPrimitive } from "radix-ui";

export type StudioMode = "chat" | "code";

const MODES: { id: StudioMode; label: string; icon: IconSvgElement }[] = [
  { id: "chat", label: "Chat", icon: BubbleChatIcon },
  { id: "code", label: "Code", icon: SourceCodeIcon },
];

/** Chat or Code, one press apart: a segmented switch, as Claude's and ChatGPT's apps put at the top. */
export function ModeSwitch({
  mode,
  onChange,
  vertical = false,
  labelled = false,
  className,
}: {
  mode: StudioMode | null;
  onChange: (mode: StudioMode) => void;
  vertical?: boolean;
  /** Each half names its mode beside the icon and the pair fills the row. */
  labelled?: boolean;
  className?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Mode"
      data-mode-switch=""
      className={cn(
        "flex shrink-0 items-center gap-px rounded-full bg-[color-mix(in_oklab,var(--foreground)_calc(6%*var(--contrast-wash-gain,1)),transparent)] p-[calc(2px*var(--ui-space-scale,1))]",
        vertical && "flex-col",
        labelled && "w-full",
        className,
      )}
    >
      {MODES.map(({ id, label, icon }) => {
        const selected = mode === id;
        return (
          <Tooltip key={id}>
            <TooltipPrimitive.Trigger asChild={true}>
              <button
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={label}
                data-mode={id}
                onClick={() => onChange(id)}
                className={cn(
                  "inline-flex h-[calc(28px*var(--ui-space-scale,1))] cursor-pointer items-center justify-center gap-1.5 rounded-full text-ui-13 font-medium transition-colors",
                  labelled ? "flex-1" : "w-[calc(28px*var(--ui-space-scale,1))]",
                  "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                  selected
                    ? "bg-[color-mix(in_oklab,var(--foreground)_calc(12%*var(--contrast-wash-gain,1)),transparent)] text-foreground"
                    : "text-nav-fg-muted hover:text-foreground",
                )}
              >
                <HugeiconsIcon icon={icon} strokeWidth={1.75} className="size-icon" />
                {labelled ? label : null}
              </button>
            </TooltipPrimitive.Trigger>
            <TooltipContent side={vertical ? "right" : "bottom"} sideOffset={6} className="tooltip-compact">
              {label}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}
