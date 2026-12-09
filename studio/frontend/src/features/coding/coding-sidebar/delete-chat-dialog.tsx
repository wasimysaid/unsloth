// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { useState } from "react";
import { PillButton } from "../ui";
import type { ChatRow } from "./model";

/** Removes a chat from the list, and its worktree when asked; its saved history
 * stays. A worktree with uncommitted changes is kept unless `discardChanges`
 * allows losing them. */
export type DeleteChat = (
  chat: ChatRow,
  options: { removeWorktree: boolean; discardChanges: boolean },
) => Promise<"deleted" | "uncommitted_changes">;

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : "The chat could not be removed.";

export function DeleteChatDialog({
  chat,
  worktree,
  onDelete,
  onClose,
  container,
}: {
  chat: ChatRow;
  /** The chat's task worktree and its branch, when it has one. */
  worktree: { branch: string | null } | null;
  onDelete: DeleteChat;
  onClose: () => void;
  /** Draws the dialog in place inside this element, without a backdrop. */
  container?: HTMLElement | null;
}) {
  const [removeWorktree, setRemoveWorktree] = useState(true);
  const [step, setStep] = useState<"confirm" | "discard">("confirm");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const discard = step === "discard";

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      const outcome = await onDelete(chat, {
        removeWorktree: worktree !== null && removeWorktree,
        discardChanges: discard,
      });
      if (outcome === "deleted") onClose();
      else setStep("discard");
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={true}
      modal={!container}
      onOpenChange={(open) => {
        if (!(open || busy)) onClose();
      }}
    >
      <DialogContent
        container={container}
        position={container ? "absolute" : "fixed"}
        showCloseButton={false}
        className="flex w-[280px] flex-col gap-2 rounded-2xl px-4 py-3.5 font-heading shadow-[var(--popup-shadow)] max-sm:h-auto sm:max-w-[280px]"
      >
        <DialogTitle className="text-ui-14p5 font-semibold">
          {discard ? "Discard uncommitted changes?" : "Remove from your list?"}
        </DialogTitle>
        {discard ? (
          <DialogDescription className="text-ui-13 leading-[18px] text-nav-fg">
            The worktree
            {worktree?.branch && (
              <>
                {" "}
                <span className="font-mono text-ui-11p5">
                  {worktree.branch}
                </span>
              </>
            )}{" "}
            has changes that are not committed. Removing it loses them.
          </DialogDescription>
        ) : (
          <DialogDescription className="text-ui-13 leading-[18px] text-nav-fg">
            <span className="sr-only">{chat.title}. </span>
            The chat leaves your list. Its history stays saved.
          </DialogDescription>
        )}
        {!discard && worktree && (
          // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox inside is the control.
          <label className="flex items-start gap-2 text-ui-13 leading-[18px] text-nav-fg">
            <Checkbox
              checked={removeWorktree}
              onCheckedChange={(checked) => setRemoveWorktree(checked === true)}
              className="mt-0.5 data-checked:border-action data-checked:bg-action data-checked:text-background dark:data-checked:bg-action"
            />
            <span>
              Also remove the worktree
              {worktree.branch && (
                <>
                  {" "}
                  <span className="inline-block break-all font-mono text-ui-11p5">
                    {worktree.branch}
                  </span>
                </>
              )}
            </span>
          </label>
        )}
        {error && (
          <p role="alert" className="text-ui-12 text-coding-red-text">
            {error}
          </p>
        )}
        <div className="mt-0.5 flex justify-end gap-1.5">
          <PillButton variant="secondary" size="lg" onClick={onClose}>
            Cancel
          </PillButton>
          <PillButton
            variant="primary"
            size="lg"
            aria-busy={busy || undefined}
            onClick={() => {
              if (!busy) void remove();
            }}
            className="bg-coding-destructive text-white"
          >
            {discard ? "Discard and remove" : "Remove"}
          </PillButton>
        </div>
      </DialogContent>
    </Dialog>
  );
}
