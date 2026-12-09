// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import { cn } from "@/lib/utils";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { type ReactNode, useState } from "react";
import { optionKeyAction } from "./option-keys";

export type NumberedOption = {
  id: string;
  label: string;
  detail: string | null;
  /** Esc picks it; at most one option sets this. */
  cancel?: boolean;
  /** A control beside the option, such as a model picker trigger. */
  trailing?: ReactNode;
};

export type OptionPager = {
  /** Zero-based position among the pending requests. */
  index: number;
  total: number;
  onPrevious: (() => void) | null;
  onNext: (() => void) | null;
};

/**
 * A decision answered in the composer (plan decision, approval): header, body, numbered options,
 * then `children`, the composer's own input and toolbar. Digits, Enter, Esc and the arrows act on
 * the options while `typing` is false. Selection starts at `defaultSelected`; key the card by
 * request so a new request starts fresh.
 */
export function NumberedOptionCard({
  icon,
  title,
  subtitle,
  pager,
  tone = "default",
  body,
  label,
  options,
  defaultSelected = 0,
  onChoose,
  typing,
  children,
}: {
  /** A lucide icon element, sized 15px here. */
  icon: ReactNode;
  title: ReactNode;
  /** Who asked, right-aligned: "Main agent", or an agent link. */
  subtitle: ReactNode | null;
  pager: OptionPager | null;
  tone?: "default" | "amber";
  body?: ReactNode;
  /** Names the option group for assistive tech. */
  label: string;
  options: readonly NumberedOption[];
  defaultSelected?: number;
  onChoose: (option: NumberedOption) => void;
  /** Whether the hosted input holds text; then keys type instead of choosing. */
  typing: boolean;
  children: ReactNode;
}) {
  const [selected, setSelected] = useState(defaultSelected);
  return (
    <div
      className="flex flex-col gap-2 rounded-[22px] border border-coding-border bg-card pt-3 pr-2.5 pb-2.5 pl-3 shadow-(--composer-shadow) dark:border-transparent"
      onKeyDownCapture={(event) => {
        // A focused button answers Enter itself.
        if (event.key === "Enter" && event.target instanceof HTMLButtonElement)
          return;
        const action = optionKeyAction(event, options, selected, typing);
        if (!action) return;
        event.preventDefault();
        event.stopPropagation();
        if (action.kind === "select") setSelected(action.index);
        else onChoose(options[action.index]);
      }}
    >
      <div className="flex h-6.5 items-center gap-2 pr-0.5 pl-1.5 font-heading">
        <span
          className={cn(
            "grid shrink-0 place-items-center [&>svg]:size-3.75",
            tone === "amber" ? "text-coding-amber-icon" : "text-chat-icon-fg",
          )}
        >
          {icon}
        </span>
        <span className="min-w-0 truncate text-ui-13p5 font-medium">
          {title}
        </span>
        <span className="flex-1" />
        {subtitle && (
          <span className="shrink-0 text-ui-12 text-muted-foreground">
            {subtitle}
          </span>
        )}
        {pager && <Pager {...pager} />}
      </div>
      {body}
      <fieldset aria-label={label} className="flex min-w-0 flex-col gap-0.5">
        {options.map((option, index) => {
          const isSelected = index === selected;
          const escHint = option.cancel && !isSelected;
          return (
            <div
              key={option.id}
              data-selected={isSelected || undefined}
              className={cn(
                "flex min-h-10 items-center rounded-md font-heading",
                isSelected ? "bg-secondary" : "hover:bg-secondary/60",
              )}
            >
              <button
                type="button"
                aria-keyshortcuts={String(index + 1)}
                onClick={() => onChoose(option)}
                className="flex min-h-10 min-w-0 flex-1 items-center gap-2.75 rounded-md pr-2.5 pl-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "grid size-5.5 shrink-0 place-items-center rounded-[7px] text-ui-12 font-semibold tabular-nums",
                    isSelected
                      ? "bg-action text-background"
                      : "bg-secondary text-chat-icon-fg",
                  )}
                >
                  {index + 1}
                </span>
                <span className="shrink-0 whitespace-nowrap text-ui-14 font-semibold text-foreground">
                  {option.label}
                </span>
                <span className="min-w-0 flex-1 truncate text-ui-12p5 text-muted-foreground">
                  {option.detail}
                </span>
                {(isSelected || escHint) && (
                  <span
                    aria-hidden="true"
                    className="shrink-0 text-ui-12 text-muted-foreground"
                  >
                    {isSelected ? "⏎" : "Esc"}
                  </span>
                )}
              </button>
              {option.trailing && (
                <span className="shrink-0 pr-2.5">{option.trailing}</span>
              )}
            </div>
          );
        })}
      </fieldset>
      {children}
    </div>
  );
}

function Pager({ index, total, onPrevious, onNext }: OptionPager) {
  const arrow =
    "grid size-5.5 place-items-center rounded-full text-chat-icon-fg hover:bg-chat-icon-bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <span className="ml-1.5 flex shrink-0 items-center gap-0.5 text-ui-12 text-muted-foreground tabular-nums">
      {onPrevious ? (
        <button
          type="button"
          aria-label="Previous request"
          onClick={onPrevious}
          className={arrow}
        >
          <ChevronLeft aria-hidden="true" className="size-3" strokeWidth={2} />
        </button>
      ) : (
        <span aria-hidden="true" className="size-5.5" />
      )}
      {`${index + 1} of ${total}`}
      {onNext ? (
        <button
          type="button"
          aria-label="Next request"
          onClick={onNext}
          className={arrow}
        >
          <ChevronRight aria-hidden="true" className="size-3" strokeWidth={2} />
        </button>
      ) : (
        <span aria-hidden="true" className="size-5.5" />
      )}
    </span>
  );
}
