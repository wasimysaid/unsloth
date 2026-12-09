# SPDX-License-Identifier: AGPL-3.0-only
"""Studio's per-account Coding chat list: saved chat metadata."""
from __future__ import annotations

import asyncio
import json
import time

import httpx
import pytest

from auth import storage
from auth.authentication import create_access_token
from .test_coding import RuntimeDouble, coding_app  # Reuse the isolated authenticated app fixture.

DEFAULT = {"title": None, "pinned": False, "archived": False, "unread": False, "seen_at": None}
LIST = "/api/coding/conversations"


def meta(conversation_id: str) -> str:
    return f"{LIST}/{conversation_id}/meta"


def client(app, headers) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport = httpx.ASGITransport(app = app), base_url = "http://test", headers = headers)


class ListedChats(RuntimeDouble):
    async def command(self, method, params, *, expected_generation = None):
        assert method == "list"
        return {"sessions": [{"id": conversation_id, "cwd": "/project", "title": "Native title", "live": False}
                             for conversation_id in ("first", "second")], "next_cursor": None}


async def listed_meta(chats: httpx.AsyncClient) -> dict:
    response = await chats.get(LIST)
    assert response.status_code == 200
    return {row["id"]: row["meta"] for row in response.json()["conversations"]}


@pytest.fixture
def chats_app(coding_app, monkeypatch):
    from routes import coding

    app, owner = coding_app
    # Each account owns a runtime process; one double stands in for all of them.
    monkeypatch.setattr(coding, "runtime_for", lambda app: app.state.coding_runtime)
    app.state.coding_runtime = ListedChats()
    storage.create_initial_user("alice", "isolated-test-password", "isolated-managed-secret-long-enough")
    return app, owner, {"Authorization": "Bearer " + create_access_token("alice")}


@pytest.mark.asyncio
@pytest.mark.parametrize("method,path,body", [
    ("PATCH", "/conversations/first/meta", {"pinned": True}),
])
async def test_chat_routes_require_studio_auth(chats_app, method, path, body):
    app, _, _ = chats_app
    async with client(app, {}) as anonymous:
        for headers in ({}, {"Authorization": "Bearer invalid"}):
            response = await anonymous.request(method, "/api/coding" + path, json = body, headers = headers)
            assert response.status_code in (401, 403)


@pytest.mark.asyncio
async def test_listed_chats_carry_default_meta_until_the_account_saves_some(chats_app):
    app, owner, _ = chats_app
    async with client(app, owner) as chats:
        listed = (await chats.get(LIST)).json()["conversations"]
        assert [(row["id"], row["cwd"], row["title"], row["meta"]) for row in listed] == [
            ("first", "/project", "Native title", DEFAULT), ("second", "/project", "Native title", DEFAULT)]
        saved = await chats.patch(meta("first"), json = {"title": "Release notes", "pinned": True})
        assert saved.status_code == 200
        assert saved.json() == {**DEFAULT, "title": "Release notes", "pinned": True}
        assert await listed_meta(chats) == {"first": saved.json(), "second": DEFAULT}
        assert [row["title"] for row in (await chats.get(LIST)).json()["conversations"]] == ["Native title"] * 2


@pytest.mark.asyncio
async def test_meta_changes_are_validated_before_anything_is_saved(chats_app):
    app, owner, _ = chats_app
    async with client(app, owner) as chats:
        for body in ({}, {"color": "red"}, {"title": "   "}, {"title": "two\nlines"}, {"title": "one two"},
                     {"title": "x" * 161}, {"title": 5}, {"seen": False}, {"seen": None}, {"pinned": None},
                     {"pinned": "true"}, {"unread": 1}, {"pinned": True, "color": "red"}):
            assert (await chats.patch(meta("first"), json = body)).status_code == 422, body
        for body in ({}, {"title": "   "}, {"title": "two\nlines"}, {"title": "x" * 161}):
            detail = (await chats.patch(meta("first"), json = body)).json()["detail"]
            assert isinstance(detail, str) and detail, body
        for conversation_id in ("x" * 129, "tab%09id", "nul%00id"):
            response = await chats.patch(meta(conversation_id), json = {"pinned": True})
            assert response.status_code == 422 and isinstance(response.json()["detail"], str), conversation_id
        assert await listed_meta(chats) == {"first": DEFAULT, "second": DEFAULT}
        longest = await chats.patch(meta("x" * 128), json = {"title": "  " + "x" * 160 + "  "})
        assert longest.status_code == 200 and longest.json()["title"] == "x" * 160


@pytest.mark.asyncio
async def test_clearing_fields_restores_defaults(chats_app):
    app, owner, _ = chats_app
    async with client(app, owner) as chats:
        await chats.patch(meta("first"), json = {"title": "Renamed", "pinned": True, "archived": True, "unread": True})
        cleared = await chats.patch(meta("first"), json = {"title": None})
        assert cleared.json() == {**DEFAULT, "pinned": True, "archived": True, "unread": True}
        reset = await chats.patch(meta("first"), json = {"pinned": False, "archived": False, "unread": False})
        assert reset.json() == DEFAULT
        assert await listed_meta(chats) == {"first": DEFAULT, "second": DEFAULT}


@pytest.mark.asyncio
async def test_seen_stamps_server_time_and_unread_round_trips(chats_app):
    app, owner, _ = chats_app
    async with client(app, owner) as chats:
        before = time.time_ns() // 1_000_000
        seen = (await chats.patch(meta("first"), json = {"seen": True})).json()
        after = time.time_ns() // 1_000_000
        assert before <= seen["seen_at"] <= after
        assert seen == {**DEFAULT, "seen_at": seen["seen_at"]}
        unread = await chats.patch(meta("first"), json = {"unread": True})
        assert unread.json() == {**seen, "unread": True}
        assert (await listed_meta(chats))["first"] == unread.json()
        read = await chats.patch(meta("first"), json = {"unread": False})
        assert read.json() == seen


@pytest.mark.asyncio
async def test_each_account_sees_and_changes_only_its_own_meta(chats_app):
    app, owner, managed = chats_app
    async with client(app, owner) as owner_chats, client(app, managed) as managed_chats:
        mine = {**DEFAULT, "title": "Owner name", "pinned": True, "unread": True}
        await owner_chats.patch(meta("first"), json = {"title": "Owner name", "pinned": True, "unread": True})
        assert await listed_meta(managed_chats) == {"first": DEFAULT, "second": DEFAULT}
        theirs = await managed_chats.patch(meta("first"), json = {"title": "Managed name", "archived": True})
        assert theirs.json() == {**DEFAULT, "title": "Managed name", "archived": True}
        assert await listed_meta(owner_chats) == {"first": mine, "second": DEFAULT}
        assert await listed_meta(managed_chats) == {"first": theirs.json(), "second": DEFAULT}


@pytest.mark.asyncio
async def test_concurrent_changes_on_one_account_all_land(chats_app, monkeypatch):
    from core import coding_chats

    app, owner, _ = chats_app
    read_setting = coding_chats.get_app_setting

    def read_then_pause(*args):
        value = read_setting(*args)
        time.sleep(0.05)
        return value

    monkeypatch.setattr(coding_chats, "get_app_setting", read_then_pause)
    async with client(app, owner) as chats:
        responses = await asyncio.gather(
            chats.patch(meta("first"), json = {"title": "Concurrent"}),
            chats.patch(meta("first"), json = {"pinned": True}),
            chats.patch(meta("second"), json = {"archived": True}),
        )
        assert [response.status_code for response in responses] == [200] * 3
        assert await listed_meta(chats) == {"first": {**DEFAULT, "title": "Concurrent", "pinned": True},
                                            "second": {**DEFAULT, "archived": True}}


@pytest.mark.asyncio
async def test_only_the_owner_reveals_an_existing_project_folder(chats_app, monkeypatch, tmp_path):
    from utils.paths import file_manager, path_utils

    app, owner, managed = chats_app
    revealed = []
    monkeypatch.setattr(file_manager, "file_manager_kind", lambda: "files")
    monkeypatch.setattr(path_utils, "reveal_in_file_manager", lambda path, expect_dir = False: revealed.append((path, expect_dir)))
    async with client(app, owner) as owner_chats, client(app, managed) as managed_chats:
        refused = await managed_chats.post("/api/coding/projects/reveal", json = {"path": str(tmp_path)})
        assert refused.status_code == 403 and revealed == []
        opened = await owner_chats.post("/api/coding/projects/reveal", json = {"path": str(tmp_path)})
        assert opened.status_code == 200 and revealed == [(tmp_path, True)]

        def missing(path, expect_dir = False):
            raise FileNotFoundError(str(path))

        monkeypatch.setattr(path_utils, "reveal_in_file_manager", missing)
        gone = await owner_chats.post("/api/coding/projects/reveal", json = {"path": str(tmp_path / "gone")})
        assert gone.status_code == 404
        monkeypatch.setattr(file_manager, "file_manager_kind", lambda: None)
        headless = await owner_chats.post("/api/coding/projects/reveal", json = {"path": str(tmp_path)})
        assert headless.status_code == 503


class GitChats(RuntimeDouble):
    def __init__(self, replies):
        self.replies = replies
        self.tails = []

    async def command(self, method, params, *, expected_generation = None):
        assert method == "command" and params["name"] == "git-workspace"
        self.tails.append(json.loads(params["tail"]))
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return {"conversation_id": params["conversation_id"], "operation_id": params["operation_id"],
                "outcome": "display", "text": json.dumps(reply), **(reply.pop("_reply", {}) if isinstance(reply, dict) else {})}


async def git_summary(app, owner, replies):
    app.state.coding_runtime = runtime = GitChats(replies)
    async with client(app, owner) as chats:
        response = await chats.get(f"{LIST}/first/git-summary")
    assert response.status_code == 200
    return response.json(), runtime.tails


INSPECT = {"checkout": "/w", "branch": "fix/cache", "head": "a", "base": "b", "id": "cache"}


@pytest.mark.asyncio
async def test_git_summary_reads_branch_and_line_counts(chats_app):
    app, owner, _ = chats_app
    summary, tails = await git_summary(app, owner, [INSPECT, {"files": [], "total": 2, "additions": 42, "deletions": 8}])
    assert summary == {"branch": "fix/cache", "additions": 42, "deletions": 8}
    assert tails[1] == {"op": "changes", "comparison": "task", "offset": 0}
    summary, tails = await git_summary(app, owner, [{**INSPECT, "base": None}, {"files": [], "total": 0}])
    assert summary == {"branch": "fix/cache", "additions": None, "deletions": None}
    assert tails[1]["comparison"] == "uncommitted"


@pytest.mark.asyncio
async def test_git_summary_is_null_when_git_cannot_be_read(chats_app):
    from core.coding_runtime import CodingRuntimeError

    app, owner, _ = chats_app
    for replies in ([CodingRuntimeError("not_found", "Not open.")],
                    [{**INSPECT, "_reply": {"clipped": True}}],
                    [{**INSPECT, "_reply": {"outcome": "handled"}}],
                    [{**INSPECT, "_reply": {"text": "not json"}}],
                    [{**INSPECT, "branch": 7}],
                    [INSPECT, CodingRuntimeError("failed", "Git failed.")]):
        summary, _ = await git_summary(app, owner, list(replies))
        assert summary is None, replies
