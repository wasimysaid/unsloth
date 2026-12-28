// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0
import assert from "node:assert/strict";
import test from "node:test";
import { stackedPanelDefaultSize } from "../src/components/panel-sizing.ts";

test("the initial mobile split preserves edit controls without losing the dock", () => {
  assert.equal(stackedPanelDefaultSize(0), "40%");
  assert.equal(stackedPanelDefaultSize(600), "30%");
  assert.equal(stackedPanelDefaultSize(844), "40%");
  for (const height of [700, 740, 780, 820, 900]) {
    const dock = Number.parseFloat(stackedPanelDefaultSize(height));
    assert.ok(dock >= 30 && dock <= 40);
    assert.ok(Math.round(height * (1 - dock / 100)) >= 490);
  }
});
