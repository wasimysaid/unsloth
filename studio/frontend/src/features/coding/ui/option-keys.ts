// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

const DIGIT = /^[1-9]$/;

export type OptionKey = {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
};

export type OptionKeyAction =
  | { kind: "choose"; index: number }
  | { kind: "select"; index: number }
  | null;

/**
 * What a key does in a numbered option card. Digits choose their option, Enter chooses the
 * selected one, Esc chooses the cancel option, and the arrows move the selection. While the user
 * has typed text the keys belong to the input, so nothing maps.
 */
export function optionKeyAction(
  event: OptionKey,
  options: readonly { cancel?: boolean }[],
  selected: number,
  typing: boolean,
): OptionKeyAction {
  if (typing || event.metaKey || event.ctrlKey || event.altKey) return null;
  if (DIGIT.test(event.key)) {
    const index = Number(event.key) - 1;
    return index < options.length ? { kind: "choose", index } : null;
  }
  switch (event.key) {
    case "Enter":
      return event.shiftKey || selected >= options.length
        ? null
        : { kind: "choose", index: selected };
    case "Escape": {
      const index = options.findIndex((option) => option.cancel);
      return index < 0 ? null : { kind: "choose", index };
    }
    case "ArrowDown":
      return selected + 1 < options.length
        ? { kind: "select", index: selected + 1 }
        : null;
    case "ArrowUp":
      return selected > 0 ? { kind: "select", index: selected - 1 } : null;
    default:
      return null;
  }
}
