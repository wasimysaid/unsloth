# SPDX-License-Identifier: AGPL-3.0-only
# Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

"""Studio subjects authenticate independently; Mimir owns one host's history."""

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from routes import coding

from .factories import initialize_workspaces, snapshot_resource
from .factories_coding import CONVERSATION_ID, seed_conversation
from .support import bearer


@pytest.mark.parametrize("method,suffix", [("POST", "open"), ("GET", "events")])
def test_active_subjects_share_native_history_without_studio_profiles(
    accounts, coding_native_boundary, method, suffix
):
    initialize_workspaces(accounts)
    for account in accounts.values():
        seed_conversation(account)
    before = {name: snapshot_resource(account) for name, account in accounts.items()}
    app = FastAPI()
    app.include_router(coding.router, prefix = "/coding")
    subjects = ("alice", "bob", "unsloth")
    bodies = []
    with TestClient(app) as client:
        for username in subjects:
            response = client.request(
                method,
                f"/coding/conversations/{CONVERSATION_ID}/{suffix}",
                headers = {**bearer(username), "X-Mimir-Runtime-Generation": "1"},
            )
            assert response.status_code == 200, response.text
            bodies.append(response.text)

    assert bodies[0] == bodies[1] == bodies[2]
    assert coding_native_boundary.subjects == list(subjects)
    operation = "open" if suffix == "open" else "view"
    assert coding_native_boundary.operations == [operation] * 3
    assert coding_native_boundary.released == (
        ["matrix-view-1", "matrix-view-2", "matrix-view-3"] if suffix == "events" else []
    )
    assert {name: snapshot_resource(account) for name, account in accounts.items()} == before


def test_summary_model_is_private_and_snapshot_applies_only_to_new_conversations(
    accounts, monkeypatch
):
    seen = []
    model = {"id": "small", "reasoning": {"levels": ["low", "high"]}}

    async def command(request, method, params, **kwargs):
        if method == "catalog":
            return [
                {"id": "remote", "models": [model, {"id": "plain", "reasoning": "unsupported"}]}
            ]
        seen.append((method, params.get("summary_model")))
        return {"info": {"id": params.get("conversation_id", str(len(seen))), "cwd": "/project"}}

    monkeypatch.setattr(coding, "_command", command)
    app = FastAPI()
    app.include_router(coding.router, prefix = "/api/coding")
    url = "/api/coding/summary-model"
    chats = "/api/coding/conversations"
    target = {"provider": "remote", "model": "small", "thinking_effort": "low"}
    alice, bob = bearer("alice"), bearer("bob")
    with TestClient(app) as client:

        def save(value):
            return client.put(url, headers = alice, json = {"target": value})

        for bad in (
            {**target, "provider": "studio-local"},
            {**target, "model": "missing"},
            {**target, "thinking_effort": "medium"},
            {**target, "model": "plain"},
        ):
            assert save(bad).status_code == 422
        assert client.get(url, headers = alice).json() == {"target": None}
        assert save(target).json() == {"target": target}
        assert client.get(url, headers = alice).json() == {"target": target}
        assert client.get(url, headers = bob).json() == {"target": None}
        created = client.post(chats, headers = alice, json = {"cwd": "/project"})
        assert created.status_code == 201
        reopen = f"{chats}/{created.json()['id']}/open"
        assert save(None).json() == {"target": None}
        assert client.post(reopen, headers = alice).status_code == 200
        assert client.post(reopen, headers = bob).status_code == 200
        active = client.post(chats, headers = alice, json = {"cwd": "/project"})
        assert active.status_code == 201
        assert save(target).status_code == 200
        assert client.post(f"{chats}/{active.json()['id']}/open", headers = alice).status_code == 200
        assert seen == [
            ("create", target),
            ("open", target),
            ("open", None),
            ("create", None),
            ("open", None),
        ]
