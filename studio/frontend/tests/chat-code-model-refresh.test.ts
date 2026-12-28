// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import * as events from "../src/lib/model-lifecycle-events.ts";
import * as providers from "../src/features/chat/external-providers.ts";
import * as preloader from "../src/features/coding/local-model-preload.ts";
import type * as Chat from "../src/features/chat/hooks/use-code-model-refresh.ts";
import type * as Code from "../src/features/coding/use-local-model.ts";
import { open, react } from "./helpers/component-view.ts";
import { loadWithStubs } from "./helpers/module-stubs.ts";

(globalThis as { window?: EventTarget }).window ??= new EventTarget();

function retainedChat() {
  const state = {
    params: { checkpoint: "" },
    residentCheckpoint: "",
    modelLoading: false,
    loadingModelPick: null as object | null,
  };
  const { useCodeModelRefresh } = loadWithStubs<typeof Chat>(
    new URL("../src/features/chat/hooks/use-code-model-refresh.ts", import.meta.url),
    {
      react,
      "@/lib/model-lifecycle-events": events,
      "../external-providers": providers,
      "../stores/chat-runtime-store": { useChatRuntimeStore: { getState: () => state } },
    },
  );
  let active = false;
  const calls: unknown[] = [];
  const refresh = async (options: unknown) => { calls.push(options); };
  const chat = open(() => useCodeModelRefresh(active, refresh));
  return { chat, state, calls, show: () => { active = true; return chat.settle(); } };
}

test("Code load and eject reconcile once on return and a late load reaches an already visible Chat", async (t) => {
  const { chat, state, calls, show } = retainedChat();
  t.after(chat.close);
  await chat.settle();
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  const { useLocalModel } = loadWithStubs<typeof Code>(
    new URL("../src/features/coding/use-local-model.ts", import.meta.url),
    {
      react,
      "@/lib/model-lifecycle-events": events,
      "@/hooks/use-gpu-info": { ensureGpuDeviceCache: async () => {} },
      "@/features/model-picker": { loadedModelsFromStatus: () => [] },
      "@/features/chat": { getInferenceStatus: async () => ({}), syncKeepModelsLoaded() {} },
      "@/features/settings": {},
      "@/features/hub": { subscribeInventory: () => () => {} },
      "./local-model-preload": preloader,
      "./api": { codingLocalModels: {
        inventory: async () => [], state: async () => ({}),
        load: () => pending, unload: async () => {},
      } },
    },
  );
  let local!: ReturnType<typeof useLocalModel>;
  const code = open(() => {
    local = useLocalModel("model", () => {}, { loadFailed: assert.fail, unloadFailed: assert.fail });
  });
  t.after(code.close);
  await code.settle();
  state.params.checkpoint = state.residentCheckpoint = "model";
  await local.unload();
  await chat.settle();
  assert.equal(calls.length, 0);
  local.preload("model");
  code.close();
  await show();
  assert.deepEqual(calls, [{ includeLoras: false }]);
  state.params.checkpoint = state.residentCheckpoint = "";
  finish();
  await chat.settle();
  assert.equal(calls.length, 2);
});

test("unrelated lifecycle events and deliberate external, staged and in-flight Chat choices are left alone", async (t) => {
  const { chat, state, calls, show } = retainedChat();
  t.after(chat.close);
  await show();
  events.notifyModelLifecycle({ runtime: "chat", loading: false, model: null });
  await chat.settle();
  const changed = () => events.notifyModelLifecycle({
    source: "code", runtime: "chat", loading: false, model: null,
  });
  state.params.checkpoint = providers.buildExternalModelId("provider", "remote");
  state.residentCheckpoint = "old";
  changed(); await chat.settle();
  state.params.checkpoint = "staged";
  state.residentCheckpoint = "";
  changed(); await chat.settle();
  state.params.checkpoint = "";
  state.modelLoading = true;
  changed(); await chat.settle();
  state.modelLoading = false;
  state.loadingModelPick = { id: "local" };
  changed(); await chat.settle();
  state.loadingModelPick = null;
  await chat.settle();
  assert.deepEqual(calls, []);
});
