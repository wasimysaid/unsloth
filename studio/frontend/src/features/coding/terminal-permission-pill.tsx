// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import { AlertDialog } from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useFullAccessAllowed } from "@/features/auth";
import { FullAccessConfirmContent, type PermissionMode } from "@/features/chat";
import { PERMISSION_MODE_OPTIONS } from "@/features/chat/permission-mode-select";
import { ChevronDown, Lock } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  type CodingRun,
  type CodingRunState,
  codingModeControlReason,
} from "./run-session";

const TERMINAL_DETAIL: Record<PermissionMode, string> = {
  ask: "Ask before every terminal command",
  auto: "Ask only about commands that look risky",
  off: "Run commands in the project sandbox without asking",
  full: "Run commands outside the sandbox",
};

/** The pill names what most limits or widens the agent: Full access, then asking before edits. */
export function permissionsLabel(
  terminal: PermissionMode,
  edits: "ask" | "allow" | null,
) {
  const option = PERMISSION_MODE_OPTIONS.find(
    ({ value }) => value === terminal,
  );
  if (terminal !== "full" && edits === "ask")
    return { label: "Ask before edits", Icon: Lock };
  return { label: option?.label ?? terminal, Icon: option?.icon ?? Lock };
}

export function TerminalPermissionMenu({
  mode,
  edits = null,
  disabled,
  onChange,
  onEditsChange,
  onOpen,
  confirmRequested,
  onCloseRequest,
}: {
  mode: PermissionMode;
  /** Edit approval, when the session has one to change. */
  edits?: "ask" | "allow" | null;
  disabled?: boolean;
  onChange: (mode: PermissionMode) => void;
  onEditsChange?: (edits: "ask" | "allow") => void;
  onOpen?: () => void;
  confirmRequested?: boolean;
  onCloseRequest?: () => void;
}) {
  const fullAccessAllowed = useFullAccessAllowed();
  const [confirm, setConfirm] = useState(false);
  const close = () => {
    setConfirm(false);
    onCloseRequest?.();
  };
  if (disabled && confirm) setConfirm(false);
  useEffect(() => {
    if (disabled && confirmRequested) onCloseRequest?.();
  }, [disabled, confirmRequested, onCloseRequest]);
  const { label, Icon } = permissionsLabel(mode, edits);

  return (
    <>
      <DropdownMenu
        onOpenChange={(open) => {
          if (open) onOpen?.();
        }}
      >
        <DropdownMenuTrigger asChild={true}>
          <button
            type="button"
            className="composer-pill-btn composer-pill-permissions"
            data-pill-label={label}
            disabled={disabled}
            aria-label={`Permissions: ${label}`}
            title={`Permissions: ${label}`}
          >
            <span className="composer-pill-glyph">
              <Icon
                className="size-[calc(15px*var(--ui-space-scale,1))]"
                strokeWidth={2}
              />
            </span>
            <span>{label}</span>
            <ChevronDown
              aria-hidden="true"
              className="composer-pill-caret size-[calc(15px*var(--ui-space-scale,1))]"
              strokeWidth={1.5}
            />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="top"
          align="start"
          className="unsloth-plus-menu w-[calc(330px*var(--ui-space-scale,1))]"
        >
          <DropdownMenuLabel>Commands</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={mode}
            onValueChange={(value) => {
              const choice = value as PermissionMode;
              // Let the menu restore focus before the confirmation takes it.
              if (choice === "full") setTimeout(() => setConfirm(true), 0);
              else onChange(choice);
            }}
          >
            {PERMISSION_MODE_OPTIONS.filter(
              ({ value }) => value !== "full" || fullAccessAllowed,
            ).map(({ value, label: name }) => (
              <DropdownMenuRadioItem
                key={value}
                value={value}
                className="items-start"
              >
                <span className="flex flex-col">
                  <span>{name}</span>
                  <span className="text-xs text-muted-foreground">
                    {TERMINAL_DETAIL[value]}
                  </span>
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          {edits && onEditsChange && (
            <>
              <DropdownMenuLabel className="mt-2">File edits</DropdownMenuLabel>
              <DropdownMenuCheckboxItem
                checked={edits === "ask"}
                onCheckedChange={(checked) =>
                  onEditsChange(checked ? "ask" : "allow")
                }
                className="items-start"
              >
                <span className="flex flex-col">
                  <span>Ask before edits</span>
                  <span className="text-xs text-muted-foreground">
                    Approve each file change before it is written
                  </span>
                </span>
              </DropdownMenuCheckboxItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog
        open={Boolean(
          (confirm || confirmRequested) && fullAccessAllowed && !disabled,
        )}
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <FullAccessConfirmContent
          terminal
          onConfirm={() => {
            close();
            if (!disabled && fullAccessAllowed) onChange("full");
          }}
          onClose={close}
        />
      </AlertDialog>
    </>
  );
}

export function TerminalPermissionPill({
  run,
  state,
  conversationId,
}: {
  run: CodingRun;
  state: CodingRunState;
  conversationId: string;
}) {
  const channel = useRef<BroadcastChannel | null>(null);
  const connected = state.connection === "connected";
  const refresh = run.refreshTerminalPermissions;
  useEffect(() => {
    if (!connected) return;
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    const updates =
      typeof BroadcastChannel === "function"
        ? new BroadcastChannel(`studio-terminal-permissions:${conversationId}`)
        : null;
    if (updates) updates.onmessage = onFocus;
    channel.current = updates;
    return () => {
      window.removeEventListener("focus", onFocus);
      updates?.close();
      channel.current = null;
    };
  }, [connected, conversationId, refresh]);
  const control = state.terminalPermissions;
  if (!connected || !control || control.kind === "unavailable") return null;
  if (control.kind === "unknown")
    return (
      <button
        type="button"
        className="composer-pill-btn"
        onClick={() => void refresh()}
      >
        Check permissions
      </button>
    );
  const current =
    control.kind === "changing" ? control.previous : control.permissions;
  const change = async (
    next: Parameters<CodingRun["changePermissions"]>[0],
  ) => {
    try {
      await run.changePermissions(next);
      channel.current?.postMessage(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <TerminalPermissionMenu
      mode={current.terminal}
      edits={current.edits}
      disabled={
        control.kind === "changing" || Boolean(codingModeControlReason(state))
      }
      onOpen={() => void refresh()}
      onChange={(terminal) => void change({ terminal })}
      onEditsChange={(edits) => void change({ edits })}
      confirmRequested={state.confirmFullTerminalAccess}
      onCloseRequest={run.closeFullTerminalAccess}
    />
  );
}
