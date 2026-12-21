// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { ContextUsageBar } from "@/features/chat";
import { CHAT_MENU_TRIGGER } from "@/features/chat/components/chat-header-menu";
import {
  SummaryRow,
  SummarySection,
  SummaryViewAll,
  summaryGlyph,
} from "@/features/chat/components/chat-summary";
import type { LauncherTile } from "@/features/browser/surface-tab";
import { useShortcut, useShortcutLabel } from "@/features/settings/hooks/use-shortcut";
import type { ShortcutId } from "@/features/settings/lib/keyboard-shortcuts";
import { cn } from "@/lib/utils";
import {
  Activity01Icon,
  CheckListIcon,
  CodeIcon,
  Folder01Icon,
  GitBranchIcon,
  Globe02Icon,
  ListIcon,
  PanelRightIcon,
  PlusSignIcon,
  RoboticIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { activityCalls, changedPaths, sourceUrls } from "./activity-model";
import { codingModelApi } from "./api";
import {
  type CodingConfiguration,
  type CodingProviderChoice,
  findCodingModel,
} from "./model-selection";
import {
  type PanelHost,
  useCodingPanel,
  useCodingPanelHost,
} from "./panel-controller";
import { useCodingTiles } from "./panel-new-tab";
import { projectName } from "./project-name";
import type { CodingRun, CodingRunState } from "./run-session";
import { todoCounts } from "./todos";
import { toContextUsage, todoList } from "./workspace-model";

const NO_RUN = () => () => {};
const NO_STATE = () => null;

function useRunState(run: CodingRun | null): CodingRunState | null {
  return useSyncExternalStore(run?.subscribe ?? NO_RUN, run?.getSnapshot ?? NO_STATE);
}

/** Work going on that the closed panel would show: a call, a subagent or a request. */
function useRunning(host: PanelHost | null): boolean {
  const state = useRunState(host?.run ?? null);
  if (!state) return false;
  if (state.native?.active_request) return true;
  return activityCalls(state.rows).running.length > 0;
}

const SHORTCUT_TILES: Partial<Record<ShortcutId, string>> = {
  openSidePanelPlan: "plan",
  openSidePanelActivity: "activity",
  openSidePanelFiles: "files",
};

function TileShortcut({ id, tile }: { id: ShortcutId; tile: LauncherTile | undefined }) {
  useShortcut(id, () => tile?.open?.(), { enabled: Boolean(tile?.open) });
  return null;
}

/** Control+Option+P / A / F open Plan, Activity and Files, as in Chat. */
export function PanelShortcuts({ host }: { host: PanelHost }) {
  const tiles = useCodingTiles(host);
  return (
    <>
      {Object.entries(SHORTCUT_TILES).map(([id, tileId]) => (
        <TileShortcut
          key={id}
          id={id as ShortcutId}
          tile={tiles.find((tile) => tile.id === tileId)}
        />
      ))}
    </>
  );
}

function MenuShortcut({ id }: { id: ShortcutId }) {
  const label = useShortcutLabel(id);
  return label ? <DropdownMenuShortcut className="text-ui-11">{label}</DropdownMenuShortcut> : null;
}

function LauncherItems({ host }: { host: PanelHost }) {
  const tiles = useCodingTiles(host).filter((tile) => tile.open);
  return (
    <>
      {tiles.map((tile) => (
        <DropdownMenuItem key={tile.id} onSelect={() => tile.open?.()}>
          <HugeiconsIcon icon={tile.icon} strokeWidth={1.75} className="size-icon" />
          {tile.label}
          {tile.shortcut ? <MenuShortcut id={tile.shortcut} /> : null}
        </DropdownMenuItem>
      ))}
    </>
  );
}

const HOVER_OPEN_MS = 150;
const HOVER_CLOSE_MS = 200;

/** The header's panel button: a click shows or hides the panel, hovering lists what it can open. */
export function CodingPanelToggle() {
  const panel = useCodingPanel();
  const host = useCodingPanelHost();
  const running = useRunning(host);
  const [menu, setMenu] = useState(false);
  const timer = useRef<number | null>(null);
  const later = (open: boolean, delay: number) => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMenu(open), delay);
  };
  const cancel = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  // While open, the panel's own strip carries this button, as Chat's browser does.
  if (panel.shown) return null;
  return (
    <DropdownMenu open={menu} onOpenChange={setMenu} modal={false}>
      <DropdownMenuTrigger asChild={true}>
        <button
          type="button"
          aria-label="Show side panel"
          data-coding-panel-toggle=""
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") later(true, HOVER_OPEN_MS);
          }}
          onPointerLeave={() => later(false, HOVER_CLOSE_MS)}
          // A press toggles the panel; the menu is for hovering.
          onPointerDown={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") setMenu(true);
          }}
          onClick={() => {
            cancel();
            setMenu(false);
            panel.toggle();
          }}
          className={cn(CHAT_MENU_TRIGGER, "relative")}
        >
          <HugeiconsIcon icon={PanelRightIcon} strokeWidth={1.75} className="size-icon" />
          {running ? (
            <span
              aria-hidden={true}
              data-panel-running=""
              className="absolute top-1 right-1 size-1.5 rounded-full bg-primary"
            />
          ) : null}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={6}
        className="browser-menu w-56"
        onPointerEnter={cancel}
        onPointerLeave={() => later(false, HOVER_CLOSE_MS)}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <DropdownMenuItem onSelect={() => panel.open({ kind: "new" })}>
          <HugeiconsIcon icon={PlusSignIcon} strokeWidth={1.75} className="size-icon" />
          New tab
        </DropdownMenuItem>
        {host ? (
          <>
            <DropdownMenuSeparator />
            <LauncherItems host={host} />
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Context used of the model's window, as the chat header shows it. */
export function CodingContextUsage({ run }: { run: CodingRun | null }) {
  const state = useRunState(run);
  const usage = toContextUsage(state?.native?.usage);
  if (!usage) return null;
  return (
    <ContextUsageBar
      used={usage.used}
      total={usage.window}
      estimated={usage.estimated}
      limitAdvice="none"
    />
  );
}

const PREVIEW_ROWS = 5;

/** The catalog's name for the chat's model, "Name · Quant" split in two; null until read. */
function useModelName(
  conversationId: string | null,
  configuration: CodingConfiguration | null,
): [string, string | null] | null {
  const [catalog, setCatalog] = useState<CodingProviderChoice[] | null>(null);
  useEffect(() => {
    if (!conversationId) return;
    const abort = new AbortController();
    codingModelApi
      .catalog(conversationId, abort.signal)
      .then(setCatalog)
      .catch(() => {});
    return () => abort.abort();
  }, [conversationId]);
  const found = catalog && findCodingModel(catalog, configuration);
  if (!found) return null;
  const [name, quant] = found.model.name.split(" · ");
  return [name || found.model.name, quant ?? null];
}

function SummaryBody({ host, close }: { host: PanelHost; close: () => void }) {
  const state = useRunState(host.run);
  const rows = state?.rows ?? [];
  const go = (run: () => void) => {
    close();
    run();
  };
  const outputs = changedPaths(rows);
  const sources = sourceUrls(rows);
  const todos = state ? todoList(state) : null;
  const running = activityCalls(rows).running;
  const usage = toContextUsage(state?.native?.usage);
  const configuration = state?.native?.configuration ?? null;
  const [model, quant] = useModelName(host.conversation?.id ?? null, configuration) ?? [
    configuration?.model
      ? "Loading model…"
      : host.run
        ? "No model"
        : "Chosen when the chat starts",
    null,
  ];
  const git = host.panel.git;
  return (
    <>
      <SummarySection id="coding-outputs" label="Outputs" empty={outputs.length ? null : "No outputs yet"}>
        {outputs.slice(0, PREVIEW_ROWS).map((path) => (
          <SummaryRow
            key={path}
            icon={summaryGlyph(CodeIcon)}
            label={path.split("/").pop() ?? path}
            meta={path.includes("/") ? path.split("/").slice(0, -1).join("/") : undefined}
            onClick={host.files ? () => go(() => host.panel.open({ kind: "file", path })) : undefined}
          />
        ))}
        {outputs.length > 0 && (host.git || host.files) ? (
          <SummaryViewAll
            label={`Show all (${outputs.length})`}
            onClick={() => go(() => host.panel.open(host.git ? { kind: "changes" } : { kind: "file" }))}
          />
        ) : null}
      </SummarySection>
      <SummarySection id="coding-sources" label="Sources" empty={sources.length ? null : "No sources yet"}>
        {sources.slice(0, PREVIEW_ROWS).map((url) => {
          let host_ = url;
          try {
            host_ = new URL(url).host;
          } catch {}
          return (
            <SummaryRow
              key={url}
              icon={summaryGlyph(Globe02Icon)}
              label={url.replace(/^https?:\/\//, "")}
              meta={host_}
              onClick={() => go(() => host.panel.open({ kind: "browser", url }))}
            />
          );
        })}
      </SummarySection>
      <SummarySection
        id="coding-activity"
        label="Activity"
        empty={todos || running.length ? null : "No activity yet"}
      >
        {todos ? (
          <SummaryRow
            icon={summaryGlyph(CheckListIcon)}
            label="Plan"
            meta={`${todoCounts(todos).completed} of ${todos.items.length} done`}
            onClick={() => go(() => host.panel.open({ kind: "plan" }))}
          />
        ) : null}
        {running.length ? (
          <SummaryRow
            icon={summaryGlyph(Activity01Icon)}
            label={running[0]?.title ?? "Running"}
            meta={running.length > 1 ? `+${running.length - 1}` : undefined}
            onClick={() => go(() => host.panel.open({ kind: "activity" }))}
          />
        ) : null}
      </SummarySection>
      <SummarySection id="coding-environment" label="Environment">
        <SummaryRow icon={summaryGlyph(RoboticIcon)} label={model} meta={quant ?? undefined} />
        {configuration?.mode ? (
          <SummaryRow
            icon={summaryGlyph(CheckListIcon)}
            label="Mode"
            meta={configuration.mode === "plan" ? "Plan" : "Build"}
          />
        ) : null}
        {host.conversation?.cwd ? (
          <SummaryRow
            icon={summaryGlyph(Folder01Icon)}
            label={projectName(host.conversation.cwd)}
            meta={git?.branch ?? undefined}
            onClick={host.files ? () => go(() => host.panel.open({ kind: "file" })) : undefined}
          />
        ) : null}
        {git ? (
          <SummaryRow
            icon={summaryGlyph(GitBranchIcon)}
            label="Changes"
            meta={`+${git.additions} −${git.deletions}`}
            onClick={() => go(() => host.panel.open({ kind: "changes" }))}
          />
        ) : null}
        {usage ? (
          <SummaryRow
            icon={summaryGlyph(Activity01Icon)}
            label="Context"
            meta={`${usage.estimated ? "~" : ""}${usage.percent}%`}
          />
        ) : null}
      </SummarySection>
    </>
  );
}

/** The header's Summary: what the chat made, read and is doing, and what it runs on. */
export function CodingSummary() {
  const host = useCodingPanelHost();
  const [open, setOpen] = useState(false);
  if (!host) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild={true}>
        <button
          type="button"
          className={CHAT_MENU_TRIGGER}
          aria-label="Summary"
          title="Summary"
          data-chat-summary-trigger=""
        >
          <HugeiconsIcon icon={ListIcon} strokeWidth={1.75} className="size-icon" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={6}
        collisionPadding={{ top: 16, bottom: 16 }}
        aria-label="Summary"
        onOpenAutoFocus={(event) => event.preventDefault()}
        className="chat-files-popover unsloth-plus-menu w-[calc(340px*var(--ui-space-scale,1))] max-w-[calc(100vw-1rem)] gap-0 overflow-y-auto overscroll-contain !px-[calc(14px*var(--ui-space-scale,1))] !py-[calc(16px*var(--ui-space-scale,1))] ring-0"
        style={{
          maxHeight:
            "min(calc(var(--radix-popover-content-available-height) - 8px), calc(640px * var(--ui-space-scale, 1)))",
        }}
      >
        <SummaryBody host={host} close={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}
