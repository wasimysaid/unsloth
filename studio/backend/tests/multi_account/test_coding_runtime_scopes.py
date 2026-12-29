# SPDX-License-Identifier: AGPL-3.0-only
from dataclasses import replace
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI

from core import coding_connections
from core.coding_runtime import CodingRuntimeError, connection_account_for, runtime_for
from utils.account_context import arun_as, as_api_caller, current_account_id, run_as


@pytest.mark.asyncio
async def test_live_connections_follow_the_account_and_auth_method(accounts, monkeypatch):
    app = FastAPI()
    alice = replace(accounts["alice"], credential_gen = "first")
    bob = replace(accounts["bob"], credential_gen = "second")
    runtime = run_as(alice, runtime_for, app)
    assert runtime is not run_as(as_api_caller(alice), runtime_for, app)
    assert runtime is not run_as(bob, runtime_for, app)
    assert runtime is run_as(alice, runtime_for, app)
    runtime.process = SimpleNamespace(returncode = None)
    runtime._request = AsyncMock(return_value = {})
    runtime._connection_origin = "http://127.0.0.1:8902"
    monkeypatch.setattr(
        coding_connections,
        "provider_snapshot",
        lambda origin, token: [
            {"name": current_account_id(), "token": token},
        ],
    )
    await arun_as(alice, runtime._sync_connections(0))
    first = runtime._request.call_args.args[1]["providers"][0]
    assert first["name"] == alice.account_id
    assert connection_account_for(app, first["token"]) is alice
    await arun_as(alice, runtime._sync_connections(0))
    assert runtime._request.await_count == 1

    renewed = replace(alice, credential_gen = "reset")
    await arun_as(renewed, runtime._sync_connections(0))
    second = runtime._request.call_args.args[1]["providers"][0]
    assert connection_account_for(app, first["token"]) is None
    assert connection_account_for(app, second["token"]) is renewed
    runtime.process.returncode = 0
    assert connection_account_for(app, second["token"]) is None


@pytest.mark.asyncio
async def test_unconfirmed_sync_is_retried_even_if_connection_was_removed(accounts, monkeypatch):
    account = replace(accounts["alice"], credential_gen = "generation")
    runtime = run_as(account, runtime_for, FastAPI())
    snapshots = iter(([{"name": "ephemeral"}], []))
    monkeypatch.setattr(coding_connections, "provider_snapshot", lambda *_: next(snapshots))
    runtime._request = AsyncMock(side_effect = [CodingRuntimeError("uncertain", "Lost ACK"), {}])
    with pytest.raises(CodingRuntimeError, match = "Lost ACK"):
        await arun_as(account, runtime._sync_connections(0))
    await arun_as(account, runtime._sync_connections(0))
    assert runtime._request.call_args.args == ("sync_providers", {"providers": []})


@pytest.mark.asyncio
@pytest.mark.parametrize("supports_responses", [True, False])
async def test_subscription_registration_respects_installed_plugin_format_support(
    accounts, monkeypatch, supports_responses
):
    account = replace(accounts["alice"], credential_gen = "first")
    runtime = run_as(account, runtime_for, FastAPI())
    rows = [{"id": "ordinary"}, {"id": "subscription", "api_format": "responses"}]
    monkeypatch.setattr(coding_connections, "provider_snapshot", lambda *_: rows)

    async def handle(method, params, **_kwargs):
        if method == "connection_formats":
            return ["chat_completions", "responses"] if supports_responses else ["chat_completions"]
        assert method == "sync_providers"
        assert params["providers"] == (rows if supports_responses else rows[:1])

    runtime._request = AsyncMock(side_effect = handle)
    await arun_as(account, runtime._sync_connections(0))
    await arun_as(account, runtime._sync_connections(0))
    assert runtime._request.await_count == 2


@pytest.mark.asyncio
@pytest.mark.parametrize("rotation", ["rename", "password"])
async def test_managed_login_changes_cannot_grant_host_runtime_access(accounts, rotation):
    import httpx

    from auth import storage
    from routes.coding import router
    from .support import bearer

    app = FastAPI()
    app.include_router(router, prefix = "/api/coding")
    alice = accounts["alice"]
    path = "/api/coding/runtime/restart"
    body = {"scope": "all_hosted_conversations"}
    previous = bearer("alice")
    async with httpx.AsyncClient(
        transport = httpx.ASGITransport(app = app), base_url = "http://test"
    ) as client:
        assert (await client.post(path, headers = previous, json = body)).status_code == 403
        name = "alice"
        if rotation == "rename":
            name = "renamed"
            storage.rename_account(alice.account_id, name)
        else:
            _, hashed, secret, _ = storage.get_user_and_secret(name)
            assert storage.update_account_password(
                name,
                "new-account-password",
                expect_password_hash = hashed,
                expect_secret = secret,
            )
        assert (await client.post(path, headers = previous, json = body)).status_code == 401
        current = bearer(name)
        assert (await client.post(path, headers = current, json = body)).status_code == 403
        assert (
            await client.get("/api/coding/conversations/saved/overlap", headers = current)
        ).status_code == 403
    assert not hasattr(app.state, "coding_runtime")
    assert not getattr(app.state, "coding_account_runtimes", {})


@pytest.mark.asyncio
async def test_owner_restart_after_password_rotation_rebinds_only_after_drain(
    accounts, monkeypatch, tmp_path
):
    import httpx

    from auth import storage
    from routes.coding import router
    from ..test_coding_recovery import replacement_frontend
    from .support import bearer

    app = FastAPI()
    app.include_router(router, prefix = "/api/coding")
    owner = accounts["unsloth"]
    runtime = run_as(owner, runtime_for, app)
    replacement_frontend(tmp_path, runtime)
    monkeypatch.setenv("UNSLOTH_MIMIR_STUDIO_URL", "http://127.0.0.1:8800")
    path = "/api/coding/runtime/restart"
    body = {"scope": "all_hosted_conversations"}
    previous = bearer("unsloth")
    try:
        async with httpx.AsyncClient(
            transport = httpx.ASGITransport(app = app), base_url = "http://test"
        ) as client:
            assert (await client.post(path, headers = previous, json = body)).status_code == 200
            original, process = runtime.local_serving, runtime.process
            name = "unsloth"
            assert storage.update_password(name, "new-owner-password", revoke_refresh_tokens = True)
            assert (await client.post(path, headers = previous, json = body)).status_code == 401
            current = bearer(name)
            ordinary = await client.get("/api/coding/conversations/saved/overlap", headers = current)
            assert ordinary.status_code == 200
            assert runtime._local_subject == "unsloth"
            for other in (accounts["bob"], as_api_caller(owner)):
                with pytest.raises(CodingRuntimeError) as denied:
                    await arun_as(other, runtime.restart())
                assert denied.value.code == "denied"
            assert runtime.local_serving is original and process.returncode is None
            assert storage.validate_api_key(original.key) == name
            result = await client.post(path, headers = current, json = body)
            assert result.status_code == 200, result.text
            assert process.returncode is not None and original.closing
            assert storage.validate_api_key(original.key) is None
            assert runtime.local_serving.subject == name
            assert (
                storage.validate_api_key_account(runtime.local_serving.key)[0]["account_id"]
                == owner.account_id
            )
    finally:
        await runtime.close()
