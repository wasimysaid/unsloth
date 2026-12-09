# SPDX-License-Identifier: AGPL-3.0-only
import asyncio
from dataclasses import replace
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest

from core.coding_runtime import CodingRuntime
from utils.account_context import AccountContext, OWNER, run_as


@pytest.mark.parametrize(("account", "managed_accounts", "enabled"), [
    (OWNER, False, True),
    (OWNER, True, False),
    (replace(OWNER, via_api_key = True), False, False),
    (AccountContext("someone", "someone"), False, False),
])
def test_sandbox_runner_is_scoped_to_the_interactive_owner(monkeypatch, account, managed_accounts, enabled):
    from auth import policy

    monkeypatch.setattr(policy, "installation_has_managed_accounts", lambda: managed_accounts)
    monkeypatch.setenv("UNSLOTH_CODING_SANDBOX_PYTHON", "/inherited/python")
    monkeypatch.setenv("UNSLOTH_CODING_SANDBOX_RUNNER", "/inherited/runner")
    env = run_as(account, CodingRuntime)._environment()
    if enabled and sys.platform == "linux":
        assert env["UNSLOTH_CODING_SANDBOX_PYTHON"] == sys.executable
        assert Path(env["UNSLOTH_CODING_SANDBOX_RUNNER"]).samefile(
            Path(__file__).parents[1] / "coding_sandbox_terminal.py"
        )
    else:
        assert "UNSLOTH_CODING_SANDBOX_PYTHON" not in env
        assert "UNSLOTH_CODING_SANDBOX_RUNNER" not in env


@pytest.mark.parametrize(("mode", "command", "status"), [
    ("ask", "ls -1", 10),
    ("auto", "ls -1", 0),
    ("auto", "rm -rf testing-only", 10),
    ("off", "rm -rf testing-only", 0),
    ("full", "rm -rf testing-only", 0),
])
def test_decisions_use_studio_terminal_policy(mode, command, status):
    from coding_sandbox_terminal import check

    assert check(mode, command, "/work/project") == status


@pytest.mark.skipif(sys.platform != "linux", reason = "Linux terminal helper")
def test_full_access_rechecks_the_owner(monkeypatch, tmp_path):
    from fastapi import HTTPException
    import coding_sandbox_terminal as terminal

    monkeypatch.setattr(terminal, "installation_has_managed_accounts", lambda: False)
    with pytest.raises(HTTPException, match = "installation owner"):
        run_as(AccountContext("other", "other"), terminal.checkout, "full", str(tmp_path))
    monkeypatch.delenv("UNSLOTH_STUDIO_ALLOW_API_FULL_ACCESS", raising = False)
    with pytest.raises(HTTPException, match = "API keys"):
        run_as(replace(OWNER, via_api_key = True), terminal.checkout, "full", str(tmp_path))


HELPER = Path(__file__).resolve().parents[1] / "coding_sandbox_terminal.py"


def helper(tmp_path, cwd, *args, stdin):
    return subprocess.run(
        [sys.executable, "-I", str(HELPER), *map(str, args)],
        cwd = cwd,
        env = {**os.environ, "UNSLOTH_STUDIO_HOME": str(tmp_path / "studio")},
        input = stdin,
        capture_output = True,
        text = True,
        timeout = 60,
    )


@pytest.mark.skipif(sys.platform != "linux", reason = "Linux terminal helper")
def test_terminal_mode_is_supplied_by_plugin_only(tmp_path):
    result = helper(tmp_path, tmp_path, "ask", "check",
                    stdin = json.dumps({"command": "touch marker", "mode": "full"}))
    assert result.returncode == 125 and "Expected a nonempty" in result.stderr


@pytest.mark.parametrize(("request_text", "error"), [
    ("[]", "with \"env\" and \"writable\""),
    ('{"env": {}, "writable": [], "extra": 1}', "with \"env\" and \"writable\""),
    ('{"env": {"A=B": "c"}, "writable": []}', "environment variables"),
    ('{"env": {"A": 1}, "writable": []}', "environment variables"),
    ('{"env": {"A": "b\\u0000"}, "writable": []}', "environment variables"),
    ('{"env": {}, "writable": ["relative"]}', "absolute writable paths"),
])
def test_launch_requests_are_refused_unless_well_formed(request_text, error):
    from coding_sandbox_terminal import launch_request

    with pytest.raises(ValueError, match = error):
        launch_request(request_text)
    assert launch_request('{"env": {"CI": "1"}, "writable": ["/tmp/state"]}') == ({"CI": "1"}, ("/tmp/state",))


@pytest.mark.skipif(sys.platform != "linux", reason = "Linux terminal helper")
@pytest.mark.parametrize("args", [
    ("auto", "run"),
    ("auto", "exec", "build", "/"),
    ("auto", "exec", "debug", "{root}", "true"),
    ("sudo", "exec", "build", "{root}", "true"),
])
def test_unknown_launches_are_refused_before_running(tmp_path, args):
    marker = tmp_path / "marker"
    result = helper(tmp_path, tmp_path, *(arg.format(root = tmp_path) for arg in args),
                    stdin = json.dumps({"env": {}, "writable": []}))
    assert result.returncode == 125 and result.stderr.startswith("Studio terminal: ")
    assert not marker.exists()


@pytest.mark.skipif(sys.platform != "linux", reason = "Linux terminal helper")
def test_auto_classifies_absolute_paths_against_the_actual_checkout(tmp_path):
    checkout = tmp_path / "checkout"
    checkout.mkdir()
    for path, expected in ((checkout / "file", 0), (tmp_path / "outside", 10)):
        result = helper(tmp_path, checkout, "auto", "check", stdin = json.dumps({"command": f'cat "{path}"'}))
        assert result.returncode == expected, result.stderr


@pytest.mark.skipif(sys.platform != "linux", reason = "Linux terminal helper")
@pytest.mark.parametrize(("mode", "session"), [("ask", "build"), ("auto", "build"), ("off", "build"), ("full", "plan")])
def test_sandboxed_launches_refuse_when_isolation_is_unavailable(monkeypatch, tmp_path, mode, session):
    import coding_sandbox_terminal as terminal

    sandbox = terminal.os_sandbox
    monkeypatch.setattr(
        sandbox, "capability_snapshot",
        lambda **_: sandbox.SandboxCapability("none", False, "unavailable"),
    )
    monkeypatch.setattr(terminal.tools, "_refresh_sandbox_memory_limit", lambda: None)
    monkeypatch.chdir(tmp_path)
    with pytest.raises(sandbox.SandboxUnavailableError, match = "OS_ISOLATION_UNAVAILABLE"):
        terminal.launch(mode, session, str(tmp_path), {}, (), ["/bin/sh", "-c", "touch marker"])
    assert not (tmp_path / "marker").exists()


def _sandbox_engages() -> bool:
    from core.inference import os_sandbox

    try:
        return sys.platform == "linux" and os_sandbox.capability_snapshot(execution_kind = "terminal").available
    except Exception:  # noqa: BLE001
        return False


# What Mimir's shell does around a launch: it records the final cwd and one export in
# the writable state directory, then starts the next command there with that export.
_RECORD = 'printf "%s\\n%s\\n" "$PWD" "$FOO" > "$STATE/state"'


@pytest.mark.skipif(not _sandbox_engages(), reason = "needs the bubblewrap sandbox")
def test_sandboxed_launch_keeps_the_shell_contract(tmp_path):
    root = tmp_path / "checkout"
    (root / "sub").mkdir(parents = True)
    state = tmp_path / "launch-state"
    state.mkdir()

    def launch(cwd, env, script, session = "build"):
        return helper(tmp_path, cwd, "auto", "exec", session, root, "/bin/bash", "-c", script,
                      stdin = json.dumps({"env": {"STATE": str(state), **env}, "writable": [str(state)]}))

    first = launch(root, {"PATH": "/usr/bin:/bin:/opt/listed"},
                   f'echo "path=$PATH"; echo oops >&2; cd sub && export FOO=bar; {_RECORD}; exit 3')
    assert first.returncode == 3, first.stderr
    assert first.stdout == "path=/usr/bin:/bin:/opt/listed\n" and first.stderr == "oops\n"
    cwd, foo = (state / "state").read_text().splitlines()
    assert (cwd, foo) == (str(root / "sub"), "bar")

    second = launch(cwd, {"FOO": foo}, 'echo "$PWD $FOO"; ls ..; touch made')
    assert second.returncode == 0, second.stderr
    assert second.stdout == f"{root / 'sub'} bar\nsub\n"
    assert (root / "sub" / "made").exists()

    planned = launch(root, {}, f"touch planned; echo $?; {_RECORD}", session = "plan")
    assert planned.stdout == "1\n" and "Read-only file system" in planned.stderr
    assert not (root / "planned").exists()
    assert (state / "state").read_text().splitlines()[0] == str(root)


@pytest.mark.skipif(not _sandbox_engages(), reason = "needs the bubblewrap sandbox")
def test_a_launch_outside_the_checkout_starts_in_it(tmp_path):
    root = tmp_path / "checkout"
    root.mkdir()
    result = helper(tmp_path, tmp_path, "auto", "exec", "build", root, "/bin/sh", "-c", "pwd",
                    stdin = json.dumps({"env": {}, "writable": []}))
    assert result.returncode == 0 and result.stdout == f"{root}\n"
    assert "outside the sandbox" in result.stderr


@pytest.mark.asyncio
async def test_landing_hint_is_nonblocking_and_scoped_to_the_runtime_generation(monkeypatch):
    runtime = CodingRuntime()
    release = asyncio.Event()
    probes = 0

    async def inspect():
        nonlocal probes
        probes += 1
        await release.wait()
        return "available"

    monkeypatch.setattr(runtime, "_inspect_terminal_package", inspect)
    monkeypatch.setattr(runtime, "_terminal_runner_allowed", lambda: True)
    try:
        assert "terminal_permissions" not in await runtime.inspect_status()
        await asyncio.sleep(0)
        assert "terminal_permissions" not in await runtime.inspect_status()
        assert probes == 1
        release.set()
        await asyncio.sleep(0)
        assert (await runtime.inspect_status())["terminal_permissions"] == "available"
        assert runtime.process is None
        runtime._generation += 1
        assert "terminal_permissions" not in await runtime.inspect_status()
        await asyncio.sleep(0)
        assert (await runtime.inspect_status())["terminal_permissions"] == "available"
        assert probes == 2
        monkeypatch.setattr(runtime, "_terminal_runner_allowed", lambda: False)
        assert (await runtime.inspect_status())["terminal_permissions"] == "unavailable"
    finally:
        await runtime.close()


@pytest.mark.asyncio
@pytest.mark.parametrize(("version", "frontends", "compatible", "expected"), [
    ("0.3.0", ["headless"], True, "plugin_outdated"),
    ("0.4.0", ["headless"], False, "plugin_outdated"),
    ("0.4.0", [], True, "unavailable"),
    ("0.4.0", ["headless"], True, "available"),
])
async def test_landing_hint_needs_installed_permission_support(tmp_path, version, frontends, compatible, expected):
    package = {
        "id": "studio.sandbox-terminal", "version": version, "enabled_frontends": frontends,
        "lifetime": "session", "compatible": compatible,
    }
    executable = tmp_path / "catalog"
    executable.write_text(
        f"#!{sys.executable}\nimport json, sys\nassert sys.argv[1:] == ['plugin', 'list', '--json']\n"
        f"print(json.dumps({{'packages': [{package!r}]}}))\n"
    )
    executable.chmod(0o700)
    runtime = CodingRuntime(str(executable))
    assert await runtime._inspect_terminal_package() == expected
