// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import { isLoopbackUrl } from "@/features/browser/address";
import { BrowserPanel } from "@/features/browser/browser-panel";
import { grantLocalOrigin } from "@/features/browser/native-support";
import { holdNativePage, useNativeBrowser } from "@/features/browser/native-view";
import {
  type BrowserTab,
  currentEntry,
  useBrowserStore,
} from "@/features/browser/store";
import { useEffect, useRef, useState } from "react";
import type { PanelViewProps } from "./panel-controller";

/** The browser store's key for Coding's page; Chat's panel never shows it. */
const CODING_PAGE = "coding";

const codingPage = () =>
  useBrowserStore.getState().tabs.find((tab) => tab.chat === CODING_PAGE);

function pageAddress(page: BrowserTab | undefined): string | null {
  const entry = page ? currentEntry(page) : null;
  return entry?.kind === "web" ? (page?.displayUrl ?? entry.url) : null;
}

/** Opens `url` in Coding's page, making the page on first use. A local address
 * is granted first, as typing it in Chat's address bar does. */
function openPage(url: string, onMade: (id: string) => void): void {
  const store = useBrowserStore.getState();
  const local = useNativeBrowser.getState().enabled && isLoopbackUrl(url);
  const page = codingPage();
  if (page) {
    const go = () => useBrowserStore.getState().navigate(page.id, { url });
    if (local) void grantLocalOrigin(page.id, url).then(go, go);
    else go();
    return;
  }
  const id = store.openTabIn(CODING_PAGE, url, { background: true });
  if (!id) return;
  const made = () => {
    useBrowserStore.getState().activateTab(id);
    onMade(id);
  };
  if (local) void grantLocalOrigin(id, url).then(made, made);
  else made();
}

/** While `pageId` is shown, a new window its page opens (a `target=_blank` link,
 * a popup) loads in it instead. The desktop browser makes such a window another
 * page under Coding's key, which this panel never shows. */
export function followNewWindows(
  pageId: string,
  onMade: (id: string) => void,
): () => void {
  return useBrowserStore.subscribe(({ tabs, closeTab }) => {
    const opened = tabs.find(
      (tab) => tab.chat === CODING_PAGE && tab.id !== pageId,
    );
    if (!opened) return;
    const url = pageAddress(opened);
    closeTab(opened.id);
    if (url) openPage(url, onMade);
  });
}

/** The Chat panel's browser (address bar, menus, bookmarks, new tab page) on Coding's page,
 * without its own tab row: Coding's side panel is the tab row. */
export function BrowserPage({ tab, host, active }: PanelViewProps<"browser">) {
  const native = useNativeBrowser((state) => state.enabled);
  const [pageId, setPageId] = useState<string | null>(null);
  const page = useBrowserStore((state) =>
    state.tabs.find((candidate) => candidate.id === pageId),
  );
  const shown = useBrowserStore(
    (state) => state.chat === CODING_PAGE && state.activeTabId === pageId,
  );
  // The address the tab's `url` already stands for: a new `url` is a request to go there.
  const asked = useRef<string | null>(null);

  useEffect(() => {
    // A page left from before a reload belongs to no tab now.
    const store = useBrowserStore.getState();
    store.forgetChat(CODING_PAGE);
    store.showChat(CODING_PAGE);
    if (!tab.url) {
      store.newTab();
      setPageId(useBrowserStore.getState().activeTabId);
    }
    return () => {
      asked.current = null;
      setPageId(null);
      useBrowserStore.getState().forgetChat(CODING_PAGE);
    };
    // biome-ignore lint/correctness/useExhaustiveDependencies: Once per mount; `url` changes are handled below.
  }, []);

  const go = (url: string) => {
    asked.current = url;
    openPage(url, setPageId);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: A new address asked for is the trigger.
  useEffect(() => {
    if (tab.url && tab.url !== asked.current) go(tab.url);
    // The New tab's tile reopens this tab without an address: keep its page and label.
    else if (!tab.url && asked.current)
      host.panel.open({ kind: "browser", url: asked.current });
  }, [tab.url]);

  // The browser shows the store's current chat and tab: Coding's page while this tab is on screen.
  useEffect(() => {
    if (!active || !pageId || shown) return;
    const store = useBrowserStore.getState();
    store.showChat(CODING_PAGE);
    store.activateTab(pageId);
  }, [active, pageId, shown]);

  useEffect(
    () => (native && pageId ? holdNativePage(pageId) : undefined),
    [native, pageId],
  );
  useEffect(
    () => (pageId ? followNewWindows(pageId, setPageId) : undefined),
    [pageId],
  );

  const address = pageAddress(page);
  // The tab is labelled by where the page is now, after links, Back and redirects.
  // biome-ignore lint/correctness/useExhaustiveDependencies: The page moving is the trigger.
  useEffect(() => {
    if (!active || !address || address === tab.url) return;
    asked.current = address;
    host.panel.open({ kind: "browser", url: address });
  }, [active, address]);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-coding-browser="">
      {shown ? (
        <BrowserPanel active={active} embedded={true} allowFullView={false} />
      ) : null}
    </div>
  );
}
