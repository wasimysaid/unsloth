// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import { FilterHorizontalCircleIcon } from "@/lib/hugeicons-derived";
import {
  ContextMenuItem,
  ContextMenuShortcut,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tick02Icon } from "@/lib/tick-icon";
import { DragDropVerticalIcon, MoreHorizontalIcon, PinIcon, PinOffIcon, ThreeDViewIcon } from "@hugeicons/core-free-icons";
import { useShortcutLabel } from "@/features/settings/hooks/use-shortcut";
import type { ShortcutId } from "@/features/settings/lib/keyboard-shortcuts";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { type ReactNode, useState } from "react";
import {
  type OpenTileId,
  type OpenTilesStore,
  arrangeTiles,
  useOpenTilesStore,
} from "./open-tiles-store";
import { useBrowserStore } from "./store";
import {
  SURFACE_ORDER,
  type SurfaceEntry,
  type SurfaceId,
  type SurfaceView,
  usePanelRunSettings,
  useSurfaceViews,
} from "./surfaces";

export function SurfaceTabView({
  entry,
  active,
}: { entry: SurfaceEntry; active: boolean }) {
  const view = useSurfaceViews((state) => state.views[entry.surface]);
  if (!view) return null;
  const { component: Body } = view;
  return <Body entry={entry} active={active} />;
}

type TileBase = {
  id: OpenTileId;
  icon: IconSvgElement;
  label: string;
  view?: SurfaceView;
  run?: () => void;
  hint?: string;
  shortcut?: ShortcutId;
};

/** A launcher card, resolved: `open` is null while there's nothing for it, `hint` says why. */
export type LauncherTile = {
  id: string;
  icon: IconSvgElement;
  label: string;
  hint: string;
  open: (() => void) | null;
  shortcut?: ShortcutId;
};

function useTileBases(): TileBase[] {
  const t = useT();
  const views = useSurfaceViews((state) => state.views);
  const openRunSettings = usePanelRunSettings((state) => state.open);
  const tiles: TileBase[] = [];
  if (openRunSettings) {
    tiles.push({
      id: "runSettings",
      icon: FilterHorizontalCircleIcon,
      label: t("browser.surfaces.runSettings"),
      hint: t("browser.surfaces.runSettingsDescription"),
      run: openRunSettings,
    });
  }
  for (const id of SURFACE_ORDER) {
    const view = views[id];
    if (view) tiles.push({ id, icon: view.icon, label: t(view.title), view, shortcut: view.shortcut });
  }
  tiles.push({
    id: "editorPreview",
    icon: ThreeDViewIcon,
    label: t("browser.editorPreview"),
    hint: t("browser.editorPreviewDescription"),
    run: () => useBrowserStore.getState().openInternal("editor"),
    shortcut: "toggleEditorPreview",
  });
  return tiles;
}

function ViewTarget({
  base,
  view,
  tabId,
  children,
}: { base: TileBase; view: SurfaceView; tabId: string; children: (tile: LauncherTile) => ReactNode }) {
  const t = useT();
  const target = view.useTarget();
  return children({
    ...base,
    hint: t(target ? view.description : view.empty),
    open: target ? () => useBrowserStore.getState().openSurface(target, tabId) : null,
  });
}

function Resolved({ base, tabId, children }: { base: TileBase; tabId: string; children: (tile: LauncherTile) => ReactNode }) {
  if (base.view) return <ViewTarget base={base} view={base.view} tabId={tabId}>{children}</ViewTarget>;
  return <>{children({ ...base, hint: base.hint ?? base.label, open: base.run ?? null })}</>;
}

/** Each view's availability is a hook: resolved one per level, so every render calls the same hooks. */
function ResolveTiles({
  bases,
  tabId,
  resolved = [],
  children,
}: {
  bases: readonly TileBase[];
  tabId: string;
  resolved?: readonly LauncherTile[];
  children: (tiles: readonly LauncherTile[]) => ReactNode;
}) {
  const [base, ...rest] = bases;
  if (!base) return <>{children(resolved)}</>;
  return (
    <Resolved base={base} tabId={tabId}>
      {(tile) => (
        <ResolveTiles bases={rest} tabId={tabId} resolved={[...resolved, tile]}>
          {children}
        </ResolveTiles>
      )}
    </Resolved>
  );
}

const TILE =
  "relative flex h-[calc(88px*var(--ui-space-scale,1))] min-w-0 flex-col justify-between rounded-[calc(14px*var(--ui-space-scale,1))] bg-[color-mix(in_oklab,var(--foreground)_calc(5%*var(--contrast-wash-gain,1)),transparent)] px-5 pt-5 pb-4 text-start transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";
const TILE_LIVE =
  "cursor-pointer hover:bg-[color-mix(in_oklab,var(--foreground)_calc(8%*var(--contrast-wash-gain,1)),transparent)]";
const TILE_GLYPH = "size-[calc(16px*var(--ui-space-scale,1))] shrink-0";

function Tile({ tile }: { tile: LauncherTile }) {
  return (
    <button
      type="button"
      title={tile.hint}
      disabled={!tile.open}
      data-open-tile={tile.id}
      onClick={() => tile.open?.()}
      className={cn(TILE, tile.open ? TILE_LIVE : "cursor-default opacity-50")}
    >
      <HugeiconsIcon icon={tile.icon} strokeWidth={1.75} className={cn(TILE_GLYPH, "text-foreground")} />
      <span className="truncate text-ui-15 text-foreground">{tile.label}</span>
    </button>
  );
}

function EditTile({
  tile,
  shown,
  dragging,
  store,
  onDragStart,
  onDrop,
  onDragEnd,
}: {
  tile: LauncherTile;
  shown: boolean;
  dragging: boolean;
  store: OpenTilesStore;
  onDragStart: () => void;
  onDrop: () => void;
  onDragEnd: () => void;
}) {
  const [over, setOver] = useState(false);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={shown}
      data-open-tile={tile.id}
      draggable={true}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", tile.id);
        onDragStart();
      }}
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        // Or the grid's own drop, which places it last, runs next.
        event.stopPropagation();
        setOver(false);
        onDrop();
      }}
      onDragEnd={onDragEnd}
      onClick={() => store.getState().setShown(tile.id, !shown)}
      className={cn(TILE, TILE_LIVE, "cursor-grab", dragging && "opacity-40", over && !dragging && "ring-1 ring-primary/60")}
    >
      <span className="flex items-center justify-between">
        <span
          className={cn(
            "flex size-[calc(18px*var(--ui-space-scale,1))] items-center justify-center rounded-full",
            shown ? "bg-primary text-primary-foreground" : "border border-muted-foreground/50",
          )}
        >
          {shown ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.5} className="size-[calc(11px*var(--ui-space-scale,1))]" /> : null}
        </span>
        <HugeiconsIcon icon={DragDropVerticalIcon} strokeWidth={1.75} className={cn(TILE_GLYPH, "text-muted-foreground")} />
      </span>
      <span className={cn("truncate text-ui-15", shown ? "text-foreground" : "text-muted-foreground")}>{tile.label}</span>
    </button>
  );
}

function TileMenuRow({ tile, shown, store }: { tile: LauncherTile; shown: boolean; store: OpenTilesStore }) {
  const t = useT();
  const label = shown ? t("browser.surfaces.unpin") : t("browser.surfaces.pin");
  return (
    <DropdownMenuItem
      disabled={false}
      title={tile.open ? undefined : tile.hint}
      onSelect={() => tile.open?.()}
      className={cn(!tile.open && "text-muted-foreground")}
    >
      <HugeiconsIcon icon={tile.icon} strokeWidth={1.75} className="size-icon" />
      <span className="min-w-0 flex-1 truncate">{tile.label}</span>
      {tile.shortcut ? <MenuShortcut id={tile.shortcut} /> : null}
      <button
        type="button"
        aria-label={`${label}: ${tile.label}`}
        aria-pressed={shown}
        title={label}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          event.preventDefault();
          store.getState().setShown(tile.id, !shown);
        }}
        onKeyDown={(event) => event.stopPropagation()}
        className={cn(
          "-me-1 ms-1 flex size-6 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-[color-mix(in_oklab,var(--foreground)_calc(10%*var(--contrast-wash-gain,1)),transparent)]",
          shown ? "text-foreground" : "text-muted-foreground/60",
        )}
      >
        <HugeiconsIcon icon={shown ? PinIcon : PinOffIcon} strokeWidth={1.75} className="size-3.5" />
      </button>
    </DropdownMenuItem>
  );
}

/** The "Open" cards: pinned tiles with something to show, the rest in the "..." menu. */
export function TileLaunchers({
  title,
  tiles,
  store,
  menuItems,
  keepShown = [],
}: {
  title: string;
  tiles: readonly LauncherTile[];
  store: OpenTilesStore;
  menuItems?: ReactNode;
  /** Pinned tiles that stay in the grid, greyed with their reason, while there's nothing for them. */
  keepShown?: readonly string[];
}) {
  const t = useT();
  const order = store((state) => state.order);
  const hidden = store((state) => state.hidden);
  const [editing, setEditing] = useState(false);
  const [dragged, setDragged] = useState<string | null>(null);
  if (tiles.length === 0) return null;
  const byId = new Map(tiles.map((tile) => [tile.id, tile]));
  const arranged = arrangeTiles(tiles.map((tile) => tile.id), order).flatMap((id) => {
    const tile = byId.get(id);
    return tile ? [tile] : [];
  });
  const isShown = (id: string) => !hidden.includes(id);
  const visible = arranged.filter(
    (tile) => isShown(tile.id) && (tile.open || keepShown.includes(tile.id)),
  );
  return (
    <section className="flex flex-col gap-2.5" data-open-tiles={editing ? "editing" : ""}>
      <div className="flex h-8 items-center justify-between ps-1">
        <h2 className="text-ui-14 text-muted-foreground">{editing ? t("browser.surfaces.customize") : title}</h2>
        {editing ? (
          <button
            type="button"
            onClick={() => setEditing(false)}
            className="cursor-pointer rounded-md px-2 py-1 text-ui-14 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            {t("browser.surfaces.done")}
          </button>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild={true}>
              <button
                type="button"
                aria-label={t("browser.more")}
                className="flex size-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-[color-mix(in_oklab,var(--foreground)_calc(6%*var(--contrast-wash-gain,1)),transparent)] hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring aria-expanded:bg-[color-mix(in_oklab,var(--foreground)_calc(6%*var(--contrast-wash-gain,1)),transparent)] aria-expanded:text-foreground"
              >
                <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} className="size-icon" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={6} className="browser-menu library-actions-menu w-60">
              <DropdownMenuItem onSelect={() => setEditing(true)}>
                <HugeiconsIcon icon={FilterHorizontalCircleIcon} strokeWidth={1.75} className="size-icon" />
                {t("browser.surfaces.customize")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {arranged.map((tile) => (
                <TileMenuRow key={tile.id} tile={tile} shown={isShown(tile.id)} store={store} />
              ))}
              {menuItems ? (
                <>
                  <DropdownMenuSeparator />
                  {menuItems}
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {editing ? (
        <div
          className="grid grid-cols-2 gap-2 @md/browser:grid-cols-3"
          onDragOver={(event) => event.preventDefault()}
          onDrop={() => {
            if (dragged) store.getState().move(dragged, null);
            setDragged(null);
          }}
        >
          {arranged.map((tile) => (
            <EditTile
              key={tile.id}
              tile={{ ...tile, hint: tile.label, open: null }}
              shown={isShown(tile.id)}
              dragging={dragged === tile.id}
              store={store}
              onDragStart={() => setDragged(tile.id)}
              onDrop={() => {
                if (dragged && dragged !== tile.id) store.getState().move(dragged, tile.id);
                setDragged(null);
              }}
              onDragEnd={() => setDragged(null)}
            />
          ))}
        </div>
      ) : visible.length > 0 ? (
        // A view with nothing for this chat stays out of the grid (still in the "..." menu).
        <div className="grid grid-cols-2 gap-2 @md/browser:grid-cols-3">
          {visible.map((tile) => (
            <Tile key={tile.id} tile={tile} />
          ))}
        </div>
      ) : null}
    </section>
  );
}

export function SurfaceLaunchers({
  tabId,
  title,
  menuItems,
}: { tabId: string; title: string; menuItems?: ReactNode }) {
  const bases = useTileBases();
  if (bases.length === 0) return null;
  return (
    <ResolveTiles bases={bases} tabId={tabId}>
      {(tiles) => (
        <TileLaunchers
          title={title}
          tiles={tiles}
          store={useOpenTilesStore as unknown as OpenTilesStore}
          menuItems={menuItems}
        />
      )}
    </ResolveTiles>
  );
}

function MenuShortcut({ id }: { id: ShortcutId }) {
  const label = useShortcutLabel(id);
  return label ? (
    <DropdownMenuShortcut className="text-ui-11">{label}</DropdownMenuShortcut>
  ) : null;
}

function SurfaceMenuItem({ view }: { view: SurfaceView }) {
  const t = useT();
  const target = view.useTarget();
  if (!target) return null;
  return (
    <DropdownMenuItem
      onSelect={() => useBrowserStore.getState().openSurface(target)}
    >
      <HugeiconsIcon
        icon={view.icon}
        strokeWidth={1.75}
        className="size-icon"
      />
      {t(view.title)}
      {view.shortcut ? <MenuShortcut id={view.shortcut} /> : null}
    </DropdownMenuItem>
  );
}

function SurfaceContextRow({ view }: { view: SurfaceView }) {
  const t = useT();
  const target = view.useTarget();
  if (!target) return null;
  return (
    <ContextMenuItem onSelect={() => useBrowserStore.getState().openSurface(target)}>
      <HugeiconsIcon icon={view.icon} strokeWidth={1.75} className="size-icon" />
      {t(view.title)}
      {view.shortcut ? <ContextShortcut id={view.shortcut} /> : null}
    </ContextMenuItem>
  );
}

function ContextShortcut({ id }: { id: ShortcutId }) {
  const label = useShortcutLabel(id);
  return label ? <ContextMenuShortcut className="text-ui-11">{label}</ContextMenuShortcut> : null;
}

export function SurfaceContextItem({ id }: { id: SurfaceId }) {
  const view = useSurfaceViews((state) => state.views[id]);
  return view ? <SurfaceContextRow view={view} /> : null;
}

export function SurfaceMenuItems() {
  const views = useSurfaceViews((state) => state.views);
  return (
    <>
      {SURFACE_ORDER.map((id) => {
        const view = views[id];
        return view ? <SurfaceMenuItem key={id} view={view} /> : null;
      })}
    </>
  );
}

export function SurfaceHeader({
  icon,
  title,
  subtitle,
  meta,
  actions,
}: {
  icon: IconSvgElement;
  title: string;
  subtitle?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="shrink-0 border-b border-border/70 px-4 py-3.5">
      <div className="flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
          <HugeiconsIcon
            icon={icon}
            className="size-[calc(18px*var(--ui-space-scale,1))]"
          />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="font-heading text-ui-15 font-medium">{title}</h2>
          {subtitle ? (
            <p
              dir="auto"
              className="mt-0.5 line-clamp-2 break-words text-xs text-muted-foreground"
            >
              {subtitle}
            </p>
          ) : null}
          {meta ? (
            <p className="mt-1 text-ui-10p5 tabular-nums text-muted-foreground">
              {meta}
            </p>
          ) : null}
        </div>
        {actions}
      </div>
    </header>
  );
}
