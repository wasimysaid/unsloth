// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

export function panelDefaultSize(width: number): string {
  if (width <= 0) return "50%";
  return `${Math.min(50, Math.max(30, (540 / width) * 100))}%`;
}

/** Leave room for the header, edit preview and approval controls on short screens. */
export function stackedPanelDefaultSize(height: number): string {
  if (height <= 0) return "40%";
  return `${Math.min(40, Math.max(30, 100 - (490 / height) * 100))}%`;
}
