# SPDX-License-Identifier: AGPL-3.0-only
"""The latest status of each open conversation in one Mimir process, for every chat list watching."""
from __future__ import annotations

import asyncio
from typing import Any

# A watcher this far behind gets the whole board instead of every change it missed.
BACKLOG = 256


class SummaryBoard:
    def __init__(self) -> None:
        self._summaries: dict[str, dict[str, Any]] = {}
        self._watchers: set[asyncio.Queue] = set()

    def _snapshot(self) -> dict[str, Any]:
        return {"type": "reset", "summaries": list(self._summaries.values())}

    def _send(self, item) -> None:
        for queue in self._watchers:
            if queue.qsize() >= BACKLOG and not isinstance(item, Exception):
                while not queue.empty():
                    queue.get_nowait()
                queue.put_nowait(self._snapshot())
            else:
                queue.put_nowait(item)

    def apply(self, event: Any) -> None:
        """One `summaries` subscription frame's event from the plugin."""
        if not isinstance(event, dict):
            return
        if event.get("type") == "summary":
            summary = event.get("summary")
            if not (isinstance(summary, dict) and isinstance(summary.get("conversation_id"), str)):
                return
            self._summaries[summary["conversation_id"]] = summary
        elif event.get("type") == "summary_closed" and isinstance(event.get("conversation_id"), str):
            self._summaries.pop(event["conversation_id"], None)
        else:
            return
        self._send(event)

    def watch(self) -> asyncio.Queue:
        queue: asyncio.Queue = asyncio.Queue()
        queue.put_nowait(self._snapshot())
        self._watchers.add(queue)
        return queue

    def unwatch(self, queue: asyncio.Queue) -> None:
        self._watchers.discard(queue)

    def end(self, error: Exception) -> None:
        """The process this board describes is gone; each watcher hears why, then leaves."""
        self._summaries.clear()
        self._send(error)
        self._watchers.clear()
