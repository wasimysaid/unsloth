# SPDX-License-Identifier: AGPL-3.0-only
"""Run against the paired CLI and Wasm packages built by scripts/mimir_dev.py."""

import asyncio
import json
import os
from pathlib import Path
import subprocess
import uuid

import httpx
import pytest

from .test_coding import coding_app


pytestmark = pytest.mark.skipif(
    not (os.environ.get("UNSLOTH_MIMIR_EXECUTABLE") and os.environ.get("UNSLOTH_MIMIR_PLUGINS")),
    reason = "requires a paired Mimir build",
)


@pytest.mark.asyncio
async def test_selected_commit_and_shared_worktree_through_studio(coding_app, tmp_path, monkeypatch):
    app, headers = coding_app
    monkeypatch.setenv("MIMIR_CODING_AGENT_DIR", str(tmp_path / "agent"))
    monkeypatch.setenv("UNSLOTH_MIMIR_LOCAL_SERVING", "0")
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", os.devnull)
    repo = tmp_path / "project"
    repo.mkdir()

    def git(*args):
        return subprocess.check_output(["git", *args], cwd = repo, text = True).strip()

    git("init", "-q", "-b", "main")
    git("config", "user.name", "Fixture")
    git("config", "user.email", "fixture@example.invalid")
    git("config", "commit.gpgsign", "false")
    (repo / "existing").write_text("original")
    git("add", "existing")
    git("commit", "-qm", "base")
    (repo / "existing").write_text("staged")
    git("add", "existing")
    (repo / "existing").write_text("working")
    (repo / "selected").write_text("selected")
    url = "/api/coding/conversations"
    async with httpx.AsyncClient(
        transport = httpx.ASGITransport(app = app), base_url = "http://test", headers = headers
    ) as client:
        async def create(folder):
            reply = await client.post(url, json = {"cwd": str(folder)})
            assert reply.status_code == 201, reply.text
            return reply.json()["id"]

        async def command(chat, op, **args):
            generation = app.state.coding_runtime.status()["generation"]
            reply = await client.post(
                f"{url}/{chat}/commands",
                headers = {"X-Mimir-Runtime-Generation": str(generation)},
                json = {
                    "operation_id": str(uuid.uuid4()),
                    "name": "dev.mimir.git-workspace:git-workspace",
                    "tail": json.dumps({"op": op, **args}),
                },
            )
            assert reply.status_code == 200, reply.text
            return json.loads(reply.json()["text"])

        try:
            chat = await create(repo)
            changes = await command(chat, "changes", comparison = "uncommitted")
            assert {item["path"] for item in changes["files"]} == {"existing", "selected"}
            (repo / "late").write_text("unreviewed")

            def selection(listing):
                return {
                    "branch": "main",
                    "head": listing["base"],
                    "paths": {
                        item["path"]: item["version"]
                        for item in listing["files"]
                        if item["path"] == "selected"
                    },
                }

            (repo / "selected").write_text("replaced")
            stale = await command(chat, "commit", title = "Old", selection = selection(changes))
            assert stale["code"] == "stale_selection", stale
            (repo / "selected").write_text("selected")
            refreshed = await command(chat, "changes", comparison = "uncommitted")
            result = await command(
                chat, "commit", title = "Selected", selection = selection(refreshed)
            )
            assert result["ok"], result
            assert git("show", "HEAD:existing") == "original"
            assert git("show", ":existing") == "staged"
            assert git("show", "HEAD:selected") == "selected"
            assert git("status", "--porcelain") == "MM existing\n?? late"
            remote = tmp_path / "remote.git"
            git("remote", "add", "origin", str(remote))
            revision = {"branch": result["branch"], "head": result["head"]}
            refused = await command(chat, "push", expected = revision)
            assert refused["code"] == "push_failed", refused
            git("init", "--bare", "-q", "-b", "main", str(remote))
            assert (await command(chat, "push", expected = revision))["ok"]
            assert git("rev-parse", "@{upstream}") == git("rev-parse", "HEAD") == revision["head"]
            assert git("rev-list", "--count", "HEAD") == "2"

            workspace = await command(chat, "create", id = "shared")
            checkout = Path(workspace["checkout"])
            first = await create(checkout)
            second = await create(checkout)
            (checkout / "unfinished").write_text("keep")
            reply = await client.request(
                "DELETE", f"{url}/{first}", json = {"remove_worktree": True, "discard": True}
            )
            assert reply.status_code == 409 and "Another chat" in reply.text, reply.text
            assert (checkout / "unfinished").read_text() == "keep"
            reply = await client.request("DELETE", f"{url}/{first}", json = {})
            assert reply.json()["ok"], reply.text
            assert (await command(second, "inspect"))["id"] == "shared"
            reply = await client.request(
                "DELETE", f"{url}/{second}", json = {"remove_worktree": True, "discard": True}
            )
            assert reply.json()["ok"] and not checkout.exists(), reply.text
        finally:
            if runtime := getattr(app.state, "coding_runtime", None):
                await runtime.close()


@pytest.mark.asyncio
async def test_native_launches_wait_for_a_busy_peer(coding_app, tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2] / "tools"))
    from coding_provider_fixture import ProviderFixture

    app, headers = coding_app
    agent = tmp_path / "agent"
    project = tmp_path / "project"
    agent.mkdir()
    project.mkdir()
    monkeypatch.setenv("MIMIR_CODING_AGENT_DIR", str(agent))
    monkeypatch.setenv("UNSLOTH_MIMIR_LOCAL_SERVING", "0")
    provider = ProviderFixture()
    url = "/api/coding/conversations"
    try:
        provider.configure(agent)
        async with httpx.AsyncClient(
            transport = httpx.ASGITransport(app = app), base_url = "http://test", headers = headers
        ) as client:
            chats = []
            for _ in range(2):
                reply = await client.post(url, json = {"cwd": str(project)})
                assert reply.status_code == 201, reply.text
                chats.append(reply.json()["id"])
            first, second = chats
            client.headers["X-Mimir-Runtime-Generation"] = str(
                app.state.coding_runtime.status()["generation"]
            )
            reply = await client.post(
                f"{url}/{first}/prompts", json = {"submission_key": "hold", "text": "Wait here"}
            )
            assert reply.status_code == 202, reply.text
            waiting = await asyncio.to_thread(provider.request, 15)
            # Even a client without a route hint must pass overlap admission
            # before Mimir can process a stale plan or goal revision.
            for endpoint, body in [
                ("goal", {"action": "start", "objective": "work", "revision": "old"}),
                ("goal", {"action": "resume", "revision": "old"}),
                *[
                    ("plan-actions", {
                        "plan_id": "plan",
                        "revision": "review_pending:" + "a" * 64,
                        "decision": decision,
                    })
                    for decision in ("implement", "implement_fresh")
                ],
            ]:
                reply = await client.post(f"{url}/{second}/{endpoint}", json = body)
                assert reply.status_code == 409, reply.text
                detail = reply.json()["detail"]
                assert detail["code"] == "overlap_required", detail
                assert detail["overlap"]["conversations"] == [{"id": first}]
            provider.assert_no_request()
            waiting.text("Done")
    finally:
        await asyncio.to_thread(provider.close)
        if runtime := getattr(app.state, "coding_runtime", None):
            await runtime.close()
