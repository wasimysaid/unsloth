// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0
import {
  PANEL_STRIP_BUTTON,
  PanelIconButton,
  PanelTabStrip,
  PanelWindowControls,
  type PanelTab as StripTab,
} from "@/components/panel-tabs";
import { claimRunSettingsDock } from "@/features/chat/stores/run-settings-dock";
import { PanelRightIcon, PlusSignIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "@/lib/utils";
import {
  WorkspacePane,
  useWorkspacePaneControls,
} from "@/components/workspace-pane";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { childKey, sameChild, terminalChild } from "./child-types";
import { type CommitAction, availableCommitActions } from "./commit-actions";
import {
  type GitCapabilities,
  type GitChanges,
  type GitWorkspace,
  gitWorkspace,
} from "./git-workspace-api";
import {
  CodingPanel,
  CodingPanelHost,
  type CodingPanelController,
  type PanelHost,
  type PanelTarget,
  type PanelView,
  type RecentTab,
} from "./panel-controller";
import { PanelShortcuts } from "./panel-chrome";
import { useCodingPanelPrefs } from "./panel-prefs";
import { panelViews } from "./panel-views";
import { type ReadState, createProjectFiles } from "./project-files";
import { projectFilesApi } from "./project-files-api";
import type { CodingRun } from "./run-session";
import type { CodingConversation } from "./types";
import {
  type PanelTab,
  type PanelTabKind,
  panelTabId,
  toGitSummary,
} from "./workspace-model";

type Active =
  | { kind: Exclude<PanelTabKind, "new"> }
  | { kind: "new"; id: string };

const viewOf = <K extends PanelTabKind>(tab: Extract<PanelTab, { kind: K }>) =>
  panelViews[tab.kind] as unknown as PanelView<K>;

const paneTestIds: Partial<Record<PanelTabKind, string>> = {
  file: "coding-files-panel",
  changes: "coding-git-panel",
  agent: "coding-subagent-panel",
};

// Recent survives switching chats within this page session.
const recentByConversation = new Map<string, RecentTab[]>();
const MAX_RECENT = 8;

function PanelBarActions({ onNewTab }: { onNewTab: () => void }) {
  const controls = useWorkspacePaneControls();
  return (
    <>
      <PanelIconButton
        label="New tab"
        onClick={onNewTab}
        className={cn(PANEL_STRIP_BUTTON, "me-1")}
      >
        <HugeiconsIcon
          icon={PlusSignIcon}
          strokeWidth={1.75}
          className="size-[calc(var(--icon-size)*1.1)]"
        />
      </PanelIconButton>
      <PanelWindowControls
        fullView={controls.fullView}
        fullViewLabel={controls.fullView ? "Shrink panel" : "Expand panel"}
        onToggleFullView={controls.toggleFullView}
        closeLabel="Close side panel"
        closeIcon={PanelRightIcon}
        onClose={controls.close}
      />
    </>
  );
}

/** Run settings open as a card over the conversation while the panel sits beside it, as in Chat. */
function RunSettingsDockSlot({ docked }: { docked: boolean }) {
  const controls = useWorkspacePaneControls();
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const dockable = docked && !controls.fullView;
  useEffect(
    () => (dockable && slot ? claimRunSettingsDock(slot) : undefined),
    [dockable, slot],
  );
  return (
    <div
      ref={setSlot}
      data-run-settings-dock=""
      className="pointer-events-none absolute inset-x-3 top-[calc(var(--studio-chat-header-height,48px)+4px)] bottom-[calc(12px*var(--ui-space-scale,1))] z-40 flex justify-end empty:hidden"
    />
  );
}

export function CodingWorkspace({
  run,
  project,
  conversation,
  children,
}: {
  run: CodingRun | null;
  project: string | null;
  conversation: CodingConversation | null;
  children: ReactNode;
}) {
  const view = run?.childView ?? null;
  const childState = useSyncExternalStore(
    view?.subscribe ?? (() => () => {}),
    view?.getSnapshot ?? (() => null),
  );
  const [files] = useState(() =>
    project ? createProjectFiles(project, projectFilesApi) : null,
  );
  const fileState = useSyncExternalStore(
    files?.subscribe ?? (() => () => {}),
    files?.getSnapshot ?? (() => null),
  );
  useEffect(() => () => files?.cancelRequests(), [files]);

  const git = useMemo(
    () =>
      conversation?.cwd && conversation.runtime_generation
        ? gitWorkspace(conversation)
        : null,
    [conversation],
  );
  const [workspace, setWorkspace] = useState<GitWorkspace | null>(null);
  const [changes, setChanges] = useState<ReadState<GitChanges>>({
    phase: "loading",
  });
  const [can, setCan] = useState<GitCapabilities | null>(null);
  const [commit, setCommit] = useState<CommitAction["id"] | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const refreshGit = useCallback(() => setRefreshKey((key) => key + 1), []);
  useEffect(() => {
    if (!git) return;
    let current = true;
    async function inspect() {
      if (!git || !(await git.available()) || !current) return;
      const info = await git.inspect();
      if (!current) return;
      setWorkspace(info);
      const next = await git.changes(info.base ? "task" : "uncommitted");
      if (current) setChanges({ phase: "ready", value: next });
      // What can be committed follows each listing: a commit, a push or a settled turn changes it.
      const allowed = await git.capabilities().catch(() => null);
      if (current) setCan(allowed?.ok ? allowed : null);
    }
    void inspect().catch((reason) => {
      if (current)
        setChanges({
          phase: "failed",
          message:
            reason instanceof Error
              ? reason.message
              : "Couldn’t read Git changes.",
        });
    });
    return () => {
      current = false;
    };
  }, [git, refreshKey]);

  // Tabs this panel owns; file and agent tabs come from their own stores.
  const [owned, setOwned] = useState<PanelTab[]>([]);
  const [lines, setLines] = useState<Record<string, number | null>>({});
  const [order, setOrder] = useState<string[]>([]);
  const [active, setActive] = useState<Active | null>(null);
  const [visible, setVisible] = useState(false);
  const newTabs = useRef(0);

  const fileTabs: PanelTab[] = (fileState?.tabs ?? []).map((tab) => ({
    kind: "file",
    path: tab.path,
    line: lines[tab.path] ?? null,
  }));
  const agentTabs: PanelTab[] = (childState?.tabs ?? [])
    .filter((identity) =>
      childState?.attempts.some((attempt) => sameChild(attempt, identity)),
    )
    .map((child) => ({ kind: "agent", child }));
  const position = (id: string) => {
    const index = order.indexOf(id);
    return index < 0 ? Number.POSITIVE_INFINITY : index;
  };
  const tabs = [
    ...owned.filter(
      (tab) =>
        (tab.kind !== "file" || fileTabs.length === 0) &&
        (tab.kind !== "changes" || workspace),
    ),
    ...fileTabs,
    ...agentTabs,
  ].sort(
    (left, right) => position(panelTabId(left)) - position(panelTabId(right)),
  );

  const activeId = (() => {
    if (!active) return null;
    switch (active.kind) {
      case "new":
        return `new:${active.id}`;
      case "file":
        return fileState?.selected ? `file:${fileState.selected}` : "file:";
      case "agent":
        return childState?.inspection
          ? `agent:${childKey(childState.inspection)}`
          : null;
      default:
        return active.kind;
    }
  })();
  const shownTab = tabs.find((tab) => panelTabId(tab) === activeId) ?? null;

  const ownTab = (tab: PanelTab) =>
    setOwned((prior) => {
      const id = panelTabId(tab);
      return prior.some((item) => panelTabId(item) === id)
        ? prior.map((item) => (panelTabId(item) === id ? tab : item))
        : [...prior, tab];
    });
  const show = (next: Active) => {
    setActive(next);
    setVisible(true);
  };
  function open(target: PanelTarget) {
    switch (target.kind) {
      case "new": {
        const id = String(++newTabs.current);
        ownTab({ kind: "new", id });
        show({ kind: "new", id });
        return;
      }
      case "file":
        if (!files) return;
        if (target.path) {
          const path = target.path;
          setLines((prior) => ({ ...prior, [path]: target.line ?? null }));
          void files.open(path, target.line ?? null);
        } else ownTab({ kind: "file", path: null, line: null });
        show({ kind: "file" });
        return;
      case "changes":
        if (!workspace) return;
        setCommit(target.commit ?? null);
        ownTab({ kind: "changes" });
        show({ kind: "changes" });
        return;
      case "agent":
        if (!view) return;
        void view.open(target.child);
        show({ kind: "agent" });
        return;
      case "browser":
        ownTab({ kind: "browser", url: target.url ?? null });
        show({ kind: "browser" });
        return;
      default:
        ownTab({ kind: target.kind });
        show({ kind: target.kind });
    }
  }
  function activate(tab: PanelTab) {
    if (tab.kind === "file" && tab.path && fileState?.selected !== tab.path)
      void files?.open(tab.path);
    if (
      tab.kind === "agent" &&
      (!childState?.inspection || !sameChild(childState.inspection, tab.child))
    )
      void view?.open(tab.child);
    show(tab.kind === "new" ? { kind: "new", id: tab.id } : { kind: tab.kind });
  }
  function close(tab: PanelTab) {
    const id = panelTabId(tab);
    if (tab.kind === "file" && tab.path) void files?.close(tab.path);
    else if (tab.kind === "agent") void view?.closeTab(tab.child);
    // The last file tab takes the file browser with it.
    if (tab.kind !== "file" || !tab.path || fileTabs.length === 1)
      setOwned((prior) =>
        prior.filter((item) =>
          tab.kind === "file" ? item.kind !== "file" : panelTabId(item) !== id,
        ),
      );
    if (id !== activeId) return;
    const index = tabs.indexOf(tab);
    const neighbor = tabs[index + 1] ?? tabs[index - 1];
    if (neighbor) activate(neighbor);
    else setVisible(false);
  }

  const panel: CodingPanelController = {
    open,
    toggle: () => {
      if (visible && shownTab) setVisible(false);
      else if (shownTab) setVisible(true);
      else if (tabs[0]) activate(tabs[0]);
      else open({ kind: "new" });
    },
    shown: visible ? shownTab : null,
    hasProject: Boolean(files),
    git: toGitSummary(
      workspace,
      changes.phase === "ready" ? changes.value : null,
    ),
    commitActions: availableCommitActions(can),
    refreshGit,
  };

  const [recent, setRecent] = useState<RecentTab[]>(
    () => recentByConversation.get(conversation?.id ?? "") ?? [],
  );
  const host: PanelHost = {
    conversation,
    run,
    files,
    children: view,
    git: workspace
      ? { workspace, changes, refreshKey, can, commit }
      : null,
    panel,
    recent,
  };
  const tabIds = tabs.map(panelTabId).join("\n");
  // biome-ignore lint/correctness/useExhaustiveDependencies: A tab first appearing is the trigger; titles are read then.
  useEffect(() => {
    const seen = new Set(recent.map((item) => panelTabId(item.tab)));
    const added = tabs
      .filter(
        (tab) =>
          tab.kind !== "new" &&
          !(tab.kind === "file" && !tab.path) &&
          !seen.has(panelTabId(tab)),
      )
      .map((tab) => ({
        tab,
        title: viewOf(tab).title(tab, host),
        openedAt: Date.now(),
      }));
    if (!added.length) return;
    const next = [...added.reverse(), ...recent].slice(0, MAX_RECENT);
    recentByConversation.set(conversation?.id ?? "", next);
    setRecent(next);
  }, [tabIds]);

  // A subagent that starts while this chat is open may open its own tab.
  const openAgents = useCodingPanelPrefs((prefs) => prefs.openAgentsOnStart);
  const knownAgents = useRef<Set<string> | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: New attempts are the trigger.
  useEffect(() => {
    if (!childState?.connected) return;
    const live = childState.attempts.filter(
      (child) => !child.historical && !terminalChild(child),
    );
    // Work already running when the chat opened is not newly started.
    if (!knownAgents.current) {
      knownAgents.current = new Set(childState.attempts.map(childKey));
      return;
    }
    const started = live.filter(
      (child) => !knownAgents.current?.has(childKey(child)),
    );
    for (const child of childState.attempts)
      knownAgents.current.add(childKey(child));
    const first = started[0];
    if (openAgents && first)
      open({
        kind: "agent",
        child: { handle: first.handle, attempt: first.attempt },
      });
  }, [childState?.attempts, childState?.connected]);

  const stripTabs: StripTab[] = tabs.map((tab) => ({
    id: panelTabId(tab),
    title: viewOf(tab).title(tab, host),
    icon: viewOf(tab).icon(tab, host),
  }));
  // Kept-mounted views render once each; any other view only while shown.
  const bodies = new Map<string, PanelTab>();
  for (const tab of tabs) {
    const keep = viewOf(tab).keepMounted;
    if (keep && !bodies.has(tab.kind)) bodies.set(tab.kind, tab);
  }
  if (shownTab)
    bodies.set(
      viewOf(shownTab).keepMounted ? shownTab.kind : panelTabId(shownTab),
      shownTab,
    );
  const pane = shownTab
    ? {
        id: "coding-tools",
        testId: paneTestIds[shownTab.kind] ?? `coding-${shownTab.kind}-panel`,
        label: "Workspace tools",
        focusKey: activeId,
        onClose: () => setVisible(false),
        content: (
          <div
            className="flex min-h-0 flex-1 flex-col bg-coding-panel"
            data-coding-panel=""
          >
            <PanelTabStrip
              tabs={stripTabs}
              activeTabId={activeId}
              label="Workspace tabs"
              closeTabLabel="Close tab"
              onActivate={(id) => {
                const tab = tabs.find((item) => panelTabId(item) === id);
                if (tab) activate(tab);
              }}
              onClose={(id) => {
                const tab = tabs.find((item) => panelTabId(item) === id);
                if (tab) close(tab);
              }}
              onMove={(id, index) => {
                const next = tabs.map(panelTabId).filter((item) => item !== id);
                next.splice(index, 0, id);
                setOrder(next);
              }}
              actions={
                <PanelBarActions onNewTab={() => open({ kind: "new" })} />
              }
            />
            {[...bodies].map(([key, tab]) => {
              const shown =
                tab.kind === shownTab.kind &&
                (viewOf(tab).keepMounted || panelTabId(tab) === activeId);
              const { Body } = viewOf(tab);
              return (
                <div
                  key={key}
                  className={shown ? "flex min-h-0 flex-1 flex-col" : "hidden"}
                >
                  <Body
                    tab={shown ? shownTab : tab}
                    host={host}
                    active={visible && shown}
                  />
                </div>
              );
            })}
          </div>
        ),
      }
    : null;
  return (
    <CodingPanel.Provider value={panel}>
      <CodingPanelHost.Provider value={host}>
      <PanelShortcuts host={host} />
      <WorkspacePane
        pane={pane}
        visible={visible && Boolean(shownTab)}
        focusFallback={'[aria-label="Code prompt"]'}
        testId="coding-workspace"
      >
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          {children}
          <RunSettingsDockSlot docked={visible && Boolean(shownTab)} />
        </div>
      </WorkspacePane>
      </CodingPanelHost.Provider>
    </CodingPanel.Provider>
  );
}
