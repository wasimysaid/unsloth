use super::*;
use futures::executor::block_on;
use std::{fs, os::unix::fs::PermissionsExt, path::Path, process::Command};
use tempfile::TempDir;

const HOOK_EVENTS: &[&str] = &[
    "applypatch-msg",
    "pre-applypatch",
    "post-applypatch",
    "pre-commit",
    "pre-merge-commit",
    "prepare-commit-msg",
    "commit-msg",
    "post-commit",
    "pre-rebase",
    "post-checkout",
    "post-merge",
    "pre-push",
    "pre-receive",
    "update",
    "proc-receive",
    "post-receive",
    "post-update",
    "reference-transaction",
    "push-to-checkout",
    "pre-auto-gc",
    "post-rewrite",
    "sendemail-validate",
    "fsmonitor-watchman",
    "post-index-change",
];

fn git(dir: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .current_dir(dir)
        .args([
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
            "-c",
            "commit.gpgsign=false",
        ])
        .args(args)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).unwrap()
}

fn invoke(cwd: &Path, tail: &str) -> String {
    block_on(command(Git::default(), cwd.to_str().unwrap(), tail)).unwrap_or_else(|error| error)
}

fn executable(path: &Path, script: &str) {
    fs::write(path, script).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
}

/// What `marks` holds after `touch` commands named the programs that ran.
fn ran(marks: &Path) -> Vec<String> {
    let mut names: Vec<_> = fs::read_dir(marks)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

struct Checkout {
    _temp: TempDir,
    source: std::path::PathBuf,
    task: std::path::PathBuf,
    marks: std::path::PathBuf,
}

/// A repository with a task worktree whose settings name a program for every
/// way a read could start one: the fsmonitor, a hook file and a configured
/// hook for each event, a clean filter, and a nested repository with its own
/// fsmonitor and filter. Each program leaves a mark when it runs.
fn hostile() -> Checkout {
    let temp = TempDir::new().unwrap();
    let source = temp.path().join("source");
    let marks = temp.path().join("marks");
    fs::create_dir_all(&marks).unwrap();
    fs::create_dir(&source).unwrap();
    git(&source, &["init", "-q", "-b", "main"]);
    fs::write(source.join("tracked"), "secret\n").unwrap();
    let nested = source.join("nested");
    fs::create_dir(&nested).unwrap();
    git(&nested, &["init", "-q", "-b", "main"]);
    fs::write(nested.join("inner"), "inner\n").unwrap();
    fs::write(nested.join(".gitattributes"), "inner filter=inner\n").unwrap();
    git(&nested, &["add", "."]);
    git(&nested, &["commit", "-qm", "inner"]);
    git(&source, &["add", "tracked", "nested"]);
    git(&source, &["commit", "-qm", "base"]);
    let task = invoke(&source, r#"{"op":"create","id":"task"}"#);
    let task: serde_json::Value = serde_json::from_str(&task).unwrap();
    let task = Path::new(task["checkout"].as_str().unwrap()).to_owned();

    // `#` drops the arguments Git appends. A failing filter or fsmonitor is ignored.
    let mark = |name: &str| format!("touch {}/{name} #", marks.display());
    let fail = |name: &str| format!("touch {}/{name}; false #", marks.display());
    git(&source, &["config", "core.fsmonitor", &fail("fsmonitor")]);
    git(
        &nested,
        &["config", "core.fsmonitor", &fail("nested-fsmonitor")],
    );
    git(&source, &["config", "filter.local.clean", &fail("filter")]);
    git(
        &nested,
        &["config", "filter.inner.clean", &fail("nested-filter")],
    );
    for event in HOOK_EVENTS {
        executable(
            &source.join(".git/hooks").join(event),
            &format!("#!/bin/sh\n{}\n", mark(&format!("hook-{event}"))),
        );
        let name = format!("hook.configured-{event}");
        git(&source, &["config", &format!("{name}.event"), event]);
        git(
            &source,
            &[
                "config",
                &format!("{name}.command"),
                &mark(&format!("configured-{event}")),
            ],
        );
    }
    for checkout in [&source, &task] {
        fs::write(checkout.join(".gitattributes"), "* filter=local\n").unwrap();
        fs::write(checkout.join("tracked"), "secret\nchanged\n").unwrap();
        fs::write(checkout.join("untracked"), "new\n").unwrap();
    }
    // Same content, new modification time: Git has to clean the file to compare it.
    fs::write(nested.join("inner"), "inner\n").unwrap();
    Checkout {
        _temp: temp,
        source,
        task,
        marks,
    }
}

/// Every request a frontend can send without the person committing, pushing
/// or removing something, plus the refusals that stop before Git acts.
fn read_everything(checkout: &Checkout) {
    for (cwd, tail) in [
        (&checkout.source, ""),
        (&checkout.source, r#"{"op":"capabilities"}"#),
        (
            &checkout.source,
            r#"{"op":"changes","comparison":"uncommitted"}"#,
        ),
        (
            &checkout.source,
            r#"{"op":"patch","comparison":"uncommitted","path":"tracked"}"#,
        ),
        (
            &checkout.source,
            r#"{"op":"patch","comparison":"uncommitted","path":"untracked","untracked":true}"#,
        ),
        (&checkout.source, r#"{"op":"amend","title":"Refused"}"#),
        (&checkout.source, r#"{"op":"push"}"#),
        (
            &checkout.source,
            r#"{"op":"pull_request","title":"Refused"}"#,
        ),
        (&checkout.source, r#"{"op":"remove","id":"task"}"#),
        (&checkout.task, r#"{"op":"changes","comparison":"task"}"#),
        (
            &checkout.task,
            r#"{"op":"patch","comparison":"task","path":"tracked"}"#,
        ),
        (&checkout.task, r#"{"op":"capabilities"}"#),
    ] {
        let reply = invoke(cwd, tail);
        assert!(
            !reply.contains(r#""ok":true"#) || tail.contains("capabilities"),
            "{tail}: {reply}"
        );
    }
}

#[test]
fn reads_start_no_fsmonitor_or_hook_the_repository_names() {
    let checkout = hostile();
    read_everything(&checkout);
    assert!(
        ran(&checkout.marks)
            .iter()
            .all(|mark| mark.contains("filter")),
        "{:?}",
        ran(&checkout.marks)
    );

    git(&checkout.source, &["status", "--porcelain"]);
    let plain = ran(&checkout.marks);
    for expected in [
        "fsmonitor",
        "hook-post-index-change",
        "configured-post-index-change",
    ] {
        assert!(plain.contains(&expected.to_owned()), "{plain:?}");
    }
}

/// Reads still run the clean filters the repository and its nested
/// repositories configure: switching them off would show every filtered file
/// as changed. The plugin's README states this limit.
#[test]
fn reads_still_run_the_filters_the_repository_configures() {
    let checkout = hostile();
    read_everything(&checkout);
    assert_eq!(ran(&checkout.marks), ["filter", "nested-filter"]);
}

#[test]
fn a_commit_runs_the_repository_hooks() {
    let checkout = hostile();
    let reply = invoke(&checkout.source, r#"{"op":"commit","title":"Run hooks"}"#);
    assert!(reply.contains(r#""ok":true"#), "{reply}");
    let marks = ran(&checkout.marks);
    for expected in [
        "hook-pre-commit",
        "hook-commit-msg",
        "hook-post-commit",
        "configured-pre-commit",
    ] {
        assert!(marks.contains(&expected.to_owned()), "{marks:?}");
    }
}

#[test]
fn read_options_change_nothing_a_read_reports() {
    let temp = TempDir::new().unwrap();
    let repo = temp.path();
    git(repo, &["init", "-q", "-b", "main"]);
    git(
        repo,
        &["config", "filter.redact.clean", "sed s/secret/REDACTED/"],
    );
    git(repo, &["config", "filter.redact.smudge", "cat"]);
    fs::write(repo.join(".gitattributes"), "*.txt filter=redact\n").unwrap();
    fs::write(repo.join("filtered.txt"), "a secret\n").unwrap();
    fs::write(repo.join("plain"), "one\n").unwrap();
    let nested = repo.join("nested");
    fs::create_dir(&nested).unwrap();
    git(&nested, &["init", "-q", "-b", "main"]);
    fs::write(nested.join("inner"), "inner\n").unwrap();
    git(&nested, &["add", "."]);
    git(&nested, &["commit", "-qm", "inner"]);
    git(repo, &["add", "."]);
    git(repo, &["commit", "-qm", "base"]);
    let base = git(repo, &["rev-parse", "HEAD"]);
    let base = base.trim();
    fs::write(repo.join("plain"), "two\n").unwrap();
    fs::write(repo.join("untracked.txt"), "another secret\n").unwrap();
    fs::write(nested.join("inner"), "changed\n").unwrap();
    std::thread::sleep(std::time::Duration::from_millis(1100));
    fs::write(repo.join("filtered.txt"), "a secret\n").unwrap();

    let reads: [&[&str]; 4] = [
        &[
            "status",
            "--porcelain=v2",
            "--branch",
            "-z",
            "--untracked-files=normal",
        ],
        &[
            "diff",
            "--raw",
            "--numstat",
            "-z",
            "--find-renames",
            "--no-ext-diff",
            "--no-textconv",
            base,
            "--",
        ],
        &[
            "diff",
            "--patch-with-raw",
            "-z",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            "--submodule=short",
            "--find-renames",
            base,
            "--",
            "nested",
        ],
        &[
            "diff",
            "--no-index",
            "--numstat",
            "-z",
            "--no-ext-diff",
            "--no-textconv",
            "--",
            "/dev/null",
            "untracked.txt",
        ],
    ];
    let cwd = repo.to_str().unwrap();
    let output = |options: &[&str], args: &[&str]| {
        let out = block_on(Git::default().git(cwd, options, args, 1 << 20)).unwrap();
        (out.code, out.stdout)
    };
    for args in reads {
        let read = output(READ_OPTIONS, args);
        assert_eq!(read, output(&[], args), "{args:?}");
        assert_eq!(read, output(READ_OPTIONS, args), "{args:?}");
    }
    let status = String::from_utf8(output(READ_OPTIONS, reads[0]).1).unwrap();
    assert!(
        status.contains(" plain\0") && status.contains("S.M.") && !status.contains("filtered"),
        "the filter ran and the nested repository is reported: {status:?}"
    );
}
