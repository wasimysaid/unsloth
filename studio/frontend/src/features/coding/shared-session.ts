// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import { AUTH_SESSION_CLEARED_EVENT, AUTH_SESSION_MARK_KEY } from "@/features/auth";
import { useChatPreferencesStore } from "../chat/stores/chat-preferences-store";
import { changePermissions } from "./terminal-permissions";
import { codingApi, codingRuntimeApi, createCodingRunApi } from "./api";
import { createRuntimeMaintenance } from "./runtime-maintenance";
import { createCodingSession } from "./session";

// The app sidebar lists the conversations the page opens, and the two are
// siblings in the shell, so they share one session for the life of the tab.
export const codingMaintenance = createRuntimeMaintenance(codingRuntimeApi);

export function inspectFreshRuntime() {
  codingMaintenance.invalidate();
  void codingMaintenance.refresh();
}

export const codingSession = createCodingSession(codingApi, {
  onOpened: inspectFreshRuntime,
  startingMode: () => useChatPreferencesStore.getState().codingStartingMode,
  async setInitialPermissions(conversation, change) {
    if (!conversation.runtime_generation)
      throw new Error("Reopen this project to check terminal permissions.");
    const confirmed = await changePermissions(
      conversation.id,
      createCodingRunApi(conversation.runtime_generation),
      change,
    );
    return confirmed.notice;
  },
});

if (typeof window !== "undefined") {
  window.addEventListener(AUTH_SESSION_CLEARED_EVENT, codingSession.clearAccount);
  window.addEventListener("storage", ({ key, newValue }) => {
    if ((key === AUTH_SESSION_MARK_KEY || key === null) && newValue === null)
      codingSession.clearAccount();
  });
}
