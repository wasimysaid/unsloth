# SPDX-License-Identifier: AGPL-3.0-only
import pytest

from core.coding_command_policy import allows, classify

PROJECT = "/work/project"


@pytest.mark.parametrize(("command", "effect", "outside", "always_allow"), [
    ("git status", "read_only", False, "git status"),
    ("git log --oneline -5", "read_only", False, "git log"),
    ("ls -la src", "read_only", False, "ls"),
    ("find . -name '*.py'", "read_only", False, "find"),
    ("cat README.md | head -n 5", "read_only", False, None),
    ("grep -rn TODO . 2>/dev/null", "read_only", False, None),
    ("git status > /dev/null 2>&1", "read_only", False, None),
    ("pytest -q tests/test_x.py", "runs_tests", False, "pytest"),
    ("python -m pytest -x", "runs_tests", False, "python -m pytest"),
    ("npm test", "runs_tests", False, "npm test"),
    ("cargo test --workspace", "runs_tests", False, "cargo test"),
    ("go test ./...", "runs_tests", False, "go test"),
    ("cd sub && pytest", "runs_tests", False, None),
    ("mkdir -p build/out", "writes", False, "mkdir"),
    ("git commit -m 'Fix the parser'", "writes", False, "git commit"),
    ("git commit -m 'Fix it; again'", "writes", False, None),
    ("cp a /work/project/b", "writes", False, "cp"),
    ("echo done > status.txt", "writes", False, None),
    ("pytest > log.txt", "writes", False, None),
    ("rm -rf build", "deletes", False, None),
    ("/bin/rm notes.txt", "deletes", False, None),
    ("git clean -fdx", "deletes", False, None),
    ("git reset --hard HEAD~1", "deletes", False, None),
    ("find . -name '*.pyc' -delete", "deletes", False, None),
    ("find . -name '*.pyc' -exec rm {} \\;", "deletes", False, None),
    ("xargs rm < files.txt", "deletes", False, None),
    ("unknown-tool --flag && rm x", "deletes", False, None),
    ("echo $(rm -rf x)", "deletes", None, None),
    ('echo "`unlink x`"', "deletes", None, None),
    ("ls >(rm x)", "deletes", None, None),
    ("bash -c 'rm -rf build'", "deletes", False, None),
    ("bash -lc 'rm -rf build'", "deletes", False, None),
    ("eval 'rm -rf build'", "deletes", False, None),
    ("git clean -fdx $DIR", "deletes", None, None),
    ("FOO=1 rm x", "deletes", False, None),
    ("sudo -u someone rm x", "deletes", False, None),
    ("nice -n 5 xargs -n1 rm", "deletes", False, None),
    ("if true; then rm x; fi", "deletes", False, None),
    ("find . -name rm", "read_only", False, "find"),
    ("find . -name '*.py' -exec grep -l unlink {} +", None, False, None),
    ("timeout 5 grep rm notes.txt", None, False, None),
    ("command -v rm", None, False, None),
    ("make", None, False, None),
    ("npm run build", None, False, None),
    ("git status | sh", None, False, None),
    ("git -c core.pager=cat status", None, False, None),
    ("git diff --output=patch.diff", None, False, None),
    ("git fetch --upload-pack=helper origin", None, False, None),
    ("git rebase -x 'make test' main", None, False, None),
    ("git switch -f main", None, False, None),
    ("tree -o listing.txt", None, False, None),
    ("find . -exec grep x {} +", None, False, None),
    ("/usr/bin/env ls", None, False, None),
    ("LD_PRELOAD=hook.so ls", None, False, None),
    ("GIT_EXTERNAL_DIFF=rm git diff", None, False, None),
    ("PYTHONPATH=src pytest", None, False, None),
    ("cat $FILE", None, None, None),
    ('cat "$HOME/notes"', None, None, None),
    ("cat {..,x}/notes", None, None, None),
    ("echo `ls`", None, None, None),
    ("cat <<EOF\nhi\nEOF", None, None, None),
    ("echo 'unterminated", None, None, None),
    ("", None, None, None),
    ("$(" * 5000 + ")" * 5000, None, None, None),
    ("cat /etc/hosts", "read_only", True, None),
    ("ls ~", "read_only", True, None),
    ("ls ../other", "read_only", True, None),
    ("cat src/../../secret", "read_only", True, None),
    ("ls .*", "read_only", True, None),
    ("cd /tmp && ls", "read_only", True, None),
    ("cd && ls", "read_only", True, None),
    ("cd - && ls", "read_only", True, None),
    ("cat < /etc/passwd", "read_only", True, None),
    ("ls -I../other", "read_only", True, None),
    ("cp a /work/project-other/b", "writes", True, None),
    ("cp -t/etc notes.txt", "writes", True, None),
    ("echo hi > ~/.bashrc", "writes", True, None),
    ("pytest --basetemp=/tmp/x", "runs_tests", True, None),
    ("git -C /elsewhere status", None, True, None),
    ("GIT_DIR=/elsewhere/.git git status", None, True, None),
    ("ls > /dev/null", "read_only", False, None),
    ("git diff --cached", "read_only", False, "git diff"),
    ("cat .env", "read_only", False, "cat"),
])
def test_classifies_effect_paths_and_prefix(command, effect, outside, always_allow):
    assert classify(command, PROJECT) == {
        "effect": effect, "outside_project": outside, "always_allow": always_allow,
    }


@pytest.mark.parametrize("command", ["git status", "git status --short", "git  status -s"])
def test_a_stored_prefix_admits_the_same_simple_command(command):
    assert allows(command, PROJECT, ["pytest", "git status"])


@pytest.mark.parametrize("command", [
    "git status; rm -rf x",
    "git status && rm x",
    "git status || rm x",
    "git status & rm x",
    "git status | sh",
    "git status $(rm -rf x)",
    "git status `rm -rf x`",
    "git status > ~/.bashrc",
    "git status 2>&1",
    "git status < /etc/passwd",
    "git status\nrm x",
    "git status\rrm x",
    "git status \\\nrm x",
    "git status #; rm x",
    "FOO=1 git status",
    "GIT_DIR=/elsewhere git status",
    "env git status",
    "git status --output=/etc/x",
    "git status -C/etc",
    "git status ../outside",
    "git status .*",
    "git status {..,x}",
    "git status ~",
    "git status $'\\n'rm x",
    "git status\x0brm x",
    "git\u00a0status",
    "git -c x=y status",
    "(git status)",
    "{ git status; }",
    "! git status",
    "time git status",
    "'git status'",
    "git statusx",
    "git stash",
])
def test_a_stored_prefix_never_admits_anything_else(command):
    assert not allows(command, PROJECT, ["git status"])


def test_a_stored_prefix_never_admits_deletion_or_an_empty_prefix():
    assert not allows("rm x", PROJECT, ["rm"])
    assert not allows("git status", PROJECT, [""])
    assert allows("pytest -q", PROJECT, ["pytest"])
    assert not allows("pytest --basetemp=/tmp", PROJECT, ["pytest"])
