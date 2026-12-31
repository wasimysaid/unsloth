// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0
import type {
  CommitMessage,
  CommitSelection,
  GitCapabilities,
  GitResult,
  GitRevision,
  GitWorkspaceClient,
} from "./git-workspace-client.ts";

export interface CommitAction {
  id: "commit" | "commit_push" | "commit_pull_request" | "amend";
  label: string;
  done: string;
  allowed: (can: GitCapabilities) => boolean;
}

/** The commit box's split button, in menu order. */
const commitActions: readonly CommitAction[] = [
  {
    id: "commit",
    label: "Commit",
    done: "Committed.",
    allowed: (can) => can.commit,
  },
  {
    id: "commit_push",
    label: "Commit and push",
    done: "Committed and pushed.",
    allowed: (can) => can.commit && can.push,
  },
  {
    id: "commit_pull_request",
    label: "Commit and open PR",
    done: "Committed and opened a pull request.",
    allowed: (can) => can.commit && can.pull_request,
  },
  {
    id: "amend",
    label: "Amend last commit",
    done: "Amended the last commit.",
    allowed: (can) => can.amend,
  },
];

/** Menu options in display order. Amend always requires explicit selection. */
export function availableCommitActions(
  can: GitCapabilities | null,
): readonly CommitAction[] {
  return can ? commitActions.filter((action) => action.allowed(can)) : [];
}

export interface PublishRetry {
  revision: GitRevision;
  step: "push" | "pull_request";
  action: CommitAction;
  message: CommitMessage;
}

type Client = Pick<
  GitWorkspaceClient,
  "commit" | "amend" | "push" | "pullRequest"
>;
type Outcome = GitResult<{ url: string | null }> & { retry?: PublishRetry };

/** A publish failure keeps the completed commit and the exact next step. */
export async function publishCommit(
  client: Client,
  pending: PublishRetry,
): Promise<Outcome> {
  const { revision, action, message } = pending;
  let retry = pending;
  try {
    if (pending.step === "push") {
      const result = await client.push(revision);
      if (!result.ok) return { ...result, retry };
      if (action.id === "commit_push") return { ok: true, url: null };
      retry = { ...pending, step: "pull_request" };
    }
    const result = await client.pullRequest(message, revision);
    return result.ok ? { ok: true, url: result.url } : { ...result, retry };
  } catch (reason) {
    return {
      ok: false,
      code: "publish_unconfirmed",
      message: reason instanceof Error ? reason.message : "Git didn’t answer.",
      retry,
    };
  }
}

export async function runCommitAction(
  action: CommitAction,
  client: Client,
  message: CommitMessage,
  selection: CommitSelection,
): Promise<Outcome> {
  const request = { ...message, selection };
  const result =
    action.id === "amend"
      ? await client.amend(request)
      : await client.commit(request);
  if (!result.ok) return result;
  if (action.id === "commit" || action.id === "amend")
    return { ok: true, url: null };
  return publishCommit(client, {
    action,
    message,
    step: "push",
    revision: { branch: result.branch, head: result.head },
  });
}
