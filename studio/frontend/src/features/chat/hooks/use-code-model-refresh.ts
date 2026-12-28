// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from "react";
import { subscribeModelLifecycle } from "@/lib/model-lifecycle-events";
import { isExternalModelId } from "../external-providers";
import { useChatRuntimeStore } from "../stores/chat-runtime-store";

// The Chat page stays mounted in Code. Coalesce changes while hidden, and
// also catch a Code load that finishes after the user returns to Chat.
export function useCodeModelRefresh(
  active: boolean,
  refresh: (options: { includeLoras: false }) => Promise<void>,
) {
  const [changed, setChanged] = useState(false);
  useEffect(
    () => subscribeModelLifecycle(({ source }) => {
      if (source === "code") setChanged(true);
    }),
    [],
  );
  useEffect(() => {
    if (!active || !changed) return;
    setChanged(false);
    const { params, residentCheckpoint, modelLoading, loadingModelPick } =
      useChatRuntimeStore.getState();
    // An unserved pick can be an intentional, staged selection. For a serving
    // pick, refresh already targets that copy and guards against newer choices.
    if (modelLoading || loadingModelPick || isExternalModelId(params.checkpoint)) return;
    if (params.checkpoint && !residentCheckpoint) return;
    void refresh({ includeLoras: false });
  }, [active, changed, refresh]);
}
