// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import { Switch } from "@/components/ui/switch";
import { useBrowserAgentStore } from "@/features/browser/agent/agent-store";
import {
  type OpenTilesStore,
  createOpenTilesStore,
} from "@/features/browser/open-tiles-store";
import { type LauncherTile, TileLaunchers } from "@/features/browser/surface-tab";
import { FilterHorizontalCircleIcon } from "@/lib/hugeicons-derived";
import { cn } from "@/lib/utils";
import {
  Activity01Icon,
  AiBrowserIcon,
  CheckListIcon,
  ComputerTerminal01Icon,
  FolderLibraryIcon,
  GitCompareIcon,
  RoboticIcon,
} from "@hugeicons/core-free-icons";
import {
  Activity,
  Bot,
  ChevronDown,
  ChevronUp,
  File,
  FileDiff,
  Globe,
  LayoutGrid,
  ListChecks,
  type LucideIcon,
  Map as MapIcon,
  Search,
  SquareTerminal,
} from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { typedAddress } from "./browser-address";
import { childDescription } from "./child-types";
import { shortAge } from "./format";
import type {
  PanelHost,
  PanelTarget,
  PanelView,
  RecentTab,
} from "./panel-controller";
import { useCodingPanelPrefs } from "./panel-prefs";
import { projectFilesApi } from "./project-files-api";
import { useCodingRunSettings } from "./run-settings-state";
import { type PanelTabKind, todoList, toPlan } from "./workspace-model";

const kindIcons: Record<PanelTabKind, LucideIcon> = {
  new: LayoutGrid,
  file: File,
  changes: FileDiff,
  agent: Bot,
  agents: Bot,
  plan: MapIcon,
  activity: Activity,
  browser: Globe,
  terminal: SquareTerminal,
};

type TileId =
  | "runSettings"
  | "plan"
  | "activity"
  | "files"
  | "changes"
  | "agents"
  | "browser"
  | "terminal";

const TILE_ORDER: readonly TileId[] = [
  "runSettings",
  "plan",
  "activity",
  "files",
  "changes",
  "agents",
  "browser",
  "terminal",
];

/** Its own order and pins: Coding's views aren't Chat's. */
export const useCodingOpenTiles = createOpenTilesStore<TileId>(
  "unsloth_coding_panel_open_tiles",
  TILE_ORDER,
);

const NO_ROWS = { rows: [], native: null } as const;

/** Every view the panel can open, greyed with a reason while the chat has nothing for it. */
export function useCodingTiles(host: PanelHost): LauncherTile[] {
  const run = host.run;
  const state = useSyncExternalStore(
    run?.subscribe ?? (() => () => {}),
    run?.getSnapshot ?? (() => null),
  );
  const settingsHosts = useCodingRunSettings((settings) => settings.hosts);
  const openSettings = useCodingRunSettings((settings) => settings.setOpen);
  const hasPlan = Boolean(state && (toPlan(state) || todoList(state)));
  const hasActivity =
    hasPlan ||
    (state ?? NO_ROWS).rows.some((row) => row.kind === "tool") ||
    Boolean(host.children?.getSnapshot().attempts.length);
  const opener = (target: PanelTarget, available: boolean) =>
    available ? () => host.panel.open(target) : null;
  const tile = (
    id: TileId,
    icon: LauncherTile["icon"],
    label: string,
    open: (() => void) | null,
    detail: string,
    empty: string,
    shortcut?: LauncherTile["shortcut"],
  ): LauncherTile => ({
    id,
    icon,
    label,
    open,
    hint: open ? detail : empty,
    shortcut,
  });
  return [
    tile(
      "runSettings",
      FilterHorizontalCircleIcon,
      "Run settings",
      settingsHosts > 0 ? () => openSettings(true) : null,
      "Model and inference settings",
      "Choose a model first",
    ),
    tile(
      "plan",
      CheckListIcon,
      "Plan",
      opener({ kind: "plan" }, hasPlan),
      "The current plan",
      "No plan in this chat yet",
      "openSidePanelPlan",
    ),
    tile(
      "activity",
      Activity01Icon,
      "Activity",
      opener({ kind: "activity" }, Boolean(run) && hasActivity),
      "Tool calls, subagents and progress",
      "Nothing has run in this chat yet",
      "openSidePanelActivity",
    ),
    tile(
      "files",
      FolderLibraryIcon,
      "Files",
      opener({ kind: "file" }, Boolean(host.files)),
      "Browse and read",
      "Open a project folder to browse its files",
      "openSidePanelFiles",
    ),
    tile(
      "changes",
      GitCompareIcon,
      "Changes",
      opener({ kind: "changes" }, Boolean(host.git)),
      "Review and commit",
      "The project isn't a Git repository",
    ),
    tile(
      "agents",
      RoboticIcon,
      "Agents",
      opener({ kind: "agents" }, Boolean(host.children)),
      "Subagents and runs",
      "Start a conversation to run subagents",
    ),
    tile(
      "browser",
      AiBrowserIcon,
      "Browser",
      opener({ kind: "browser" }, true),
      "Pages, dev servers",
      "",
    ),
    tile(
      "terminal",
      ComputerTerminal01Icon,
      "Terminal",
      opener({ kind: "terminal" }, true),
      "Project shell",
      "",
    ),
  ];
}

const RECENT_PAGE = 4;

function recentDetail({ tab }: RecentTab): string | null {
  if (tab.kind === "file")
    return tab.path?.split("/").slice(0, -1).join("/") || null;
  if (tab.kind === "agent") return "Subagent";
  if (tab.kind === "browser") return tab.url;
  return null;
}

const SECTION_LABEL = "text-ui-14 text-muted-foreground";
const ROW =
  "flex h-[calc(38px*var(--ui-space-scale,1))] min-w-0 items-center gap-[calc(11px*var(--ui-space-scale,1))] rounded-[10px] px-2 -mx-2 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function GoToField({ host }: { host: PanelHost }) {
  const [query, setQuery] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  const root = host.files?.root ?? null;
  useEffect(() => {
    if (!root || !query.trim()) {
      setFiles([]);
      return;
    }
    const abort = new AbortController();
    projectFilesApi
      .search(root, query.trim(), false, abort.signal)
      .then((page) =>
        setFiles(
          page.entries
            .filter((entry) => entry.kind === "file")
            .slice(0, 6)
            .map((entry) => entry.path),
        ),
      )
      .catch(() => {});
    return () => abort.abort();
  }, [root, query]);
  const needle = query.trim().toLowerCase();
  const agents = needle
    ? (host.children?.getSnapshot().attempts ?? [])
        .filter((child) =>
          `${child.presentation?.agent ?? ""} ${childDescription(child)}`
            .toLowerCase()
            .includes(needle),
        )
        .slice(0, 4)
    : [];
  const typed = typedAddress(query);
  const page = typed && {
    key: "url",
    label: typed.url,
    icon: Globe,
    target: { kind: "browser", url: typed.url } as const,
  };
  const matches: {
    key: string;
    label: string;
    icon: LucideIcon;
    target: PanelTarget;
  }[] = [
    ...(page && typed.sure ? [page] : []),
    ...agents.map((child) => ({
      key: `agent:${child.handle}:${child.attempt}`,
      label: childDescription(child),
      icon: Bot,
      target: {
        kind: "agent",
        child: { handle: child.handle, attempt: child.attempt },
      } as const,
    })),
    ...files.map((path) => ({
      key: `file:${path}`,
      label: path,
      icon: File,
      target: { kind: "file", path } as const,
    })),
    ...(page && !typed.sure ? [page] : []),
  ];
  return (
    <div className="flex flex-col gap-1">
      <div className="flex h-[calc(52px*var(--ui-space-scale,1))] items-center gap-3 rounded-full bg-[color-mix(in_oklab,var(--foreground)_calc(5%*var(--contrast-wash-gain,1)),transparent)] pr-4 pl-5 focus-within:ring-1 focus-within:ring-ring">
        <Search
          className="size-4 shrink-0 text-muted-foreground"
          strokeWidth={1.75}
          aria-hidden={true}
        />
        <input
          aria-label="Open in panel"
          placeholder={
            host.files
              ? "Search files or enter a URL"
              : "Search agents or enter a URL"
          }
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && matches[0])
              host.panel.open(matches[0].target);
          }}
          className="min-w-0 flex-1 bg-transparent text-ui-15 text-foreground outline-none placeholder:text-muted-foreground"
        />
      </div>
      {matches.length > 0 && (
        <ul aria-label="Matches" className="flex flex-col px-2">
          {matches.map(({ key, label, icon: Icon, target }) => (
            <li key={key}>
              <button
                type="button"
                className={`${ROW} w-full`}
                onClick={() => host.panel.open(target)}
              >
                <Icon
                  className="size-4 shrink-0 text-muted-foreground"
                  strokeWidth={1.75}
                  aria-hidden={true}
                />
                <span className="min-w-0 truncate font-mono text-[12.5px]">
                  {label}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Toggle({
  title,
  detail,
  checked,
  onChange,
}: {
  title: string;
  detail: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: The switch inside is the control.
    <label className="flex cursor-pointer items-center gap-3 px-3.5 py-3">
      <span className="flex flex-1 flex-col gap-0.5">
        <span className="text-[13.5px] font-medium">{title}</span>
        <span className="text-xs text-muted-foreground">{detail}</span>
      </span>
      <Switch checked={checked} onCheckedChange={onChange} />
    </label>
  );
}

function Recents({ host }: { host: PanelHost }) {
  const [page, setPage] = useState(0);
  const pages = Math.ceil(host.recent.length / RECENT_PAGE);
  const shownPage = Math.min(page, Math.max(pages - 1, 0));
  const shown = host.recent.slice(
    shownPage * RECENT_PAGE,
    (shownPage + 1) * RECENT_PAGE,
  );
  const pager =
    "grid size-8 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-35 disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";
  return (
    <section className="flex flex-col gap-2.5" aria-label="Recent">
      <div className="flex h-8 items-center justify-between ps-1">
        <h2 className={SECTION_LABEL}>Recents</h2>
        {pages > 1 && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Newer"
              className={pager}
              disabled={shownPage === 0}
              onClick={() => setPage(shownPage - 1)}
            >
              <ChevronUp className="size-4" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              aria-label="Older"
              className={pager}
              disabled={shownPage >= pages - 1}
              onClick={() => setPage(shownPage + 1)}
            >
              <ChevronDown className="size-4" strokeWidth={1.75} />
            </button>
          </div>
        )}
      </div>
      <div className="flex flex-col gap-1">
        {shown.map((item) => {
          const Icon = kindIcons[item.tab.kind];
          const detail = recentDetail(item);
          return (
            <button
              key={`${item.tab.kind}:${item.title}:${item.openedAt}`}
              type="button"
              title={detail ?? item.title}
              className="flex min-w-0 cursor-pointer items-center gap-4 rounded-md px-3 py-3 text-start transition-colors hover:bg-[color-mix(in_oklab,var(--foreground)_calc(4%*var(--contrast-wash-gain,1)),transparent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => host.panel.open(item.tab)}
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-[color-mix(in_oklab,var(--foreground)_calc(6%*var(--contrast-wash-gain,1)),transparent)] text-muted-foreground">
                <Icon className="size-5" strokeWidth={1.75} aria-hidden={true} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-ui-15 text-foreground">
                  {item.title}
                </span>
                {detail && (
                  <span className="block truncate text-ui-13 text-muted-foreground">
                    {detail}
                  </span>
                )}
              </span>
              <span className="shrink-0 text-ui-13 tabular-nums text-muted-foreground">
                {shortAge(Date.now() - item.openedAt, { nowBelowMinute: true })}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function NewTab({ host }: { host: PanelHost }): ReactNode {
  const openAgents = useCodingPanelPrefs((prefs) => prefs.openAgentsOnStart);
  const setOpenAgents = useCodingPanelPrefs(
    (prefs) => prefs.setOpenAgentsOnStart,
  );
  const browserUse = useBrowserAgentStore((state) => state.enabled);
  const setBrowserUse = useBrowserAgentStore((state) => state.setEnabled);
  const tiles = useCodingTiles(host);
  return (
    <div
      className="@container/browser min-h-0 flex-1 overflow-y-auto"
      data-testid="coding-panel-new-tab"
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-10 px-6 pb-10 pt-[clamp(2rem,16vh,10rem)]">
        <div className="flex flex-col gap-8">
          <GoToField host={host} />
          <TileLaunchers
            title="Open"
            tiles={tiles}
            store={useCodingOpenTiles as unknown as OpenTilesStore}
          />
        </div>
        {host.recent.length > 0 && <Recents host={host} />}
        <section
          className={cn(
            "flex flex-col rounded-[14px] bg-[color-mix(in_oklab,var(--foreground)_calc(5%*var(--contrast-wash-gain,1)),transparent)]",
          )}
          aria-label="Panel settings"
        >
          <Toggle
            title="Open agents here when they start"
            detail="Otherwise they stay in the chat"
            checked={openAgents}
            onChange={setOpenAgents}
          />
          <Toggle
            title="Browser use"
            detail="Let Chat models control the in-built browser"
            checked={browserUse}
            onChange={setBrowserUse}
          />
        </section>
      </div>
    </div>
  );
}

export const newTabPanel: PanelView<"new"> = {
  title: () => "New tab",
  icon: () => <LayoutGrid className="size-3.5 shrink-0" strokeWidth={1.75} />,
  Body: ({ host }) => <NewTab host={host} />,
};
