// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

//! What a person with a local model meets: no model yet, a server that is not
//! ready or refuses, a stopped answer, a headless run in a terminal.

use super::{
    process::{ENTER, ProcessSandbox, PtyProcess},
    provider::ProviderServer,
};

const REFUSED_KEY: &str = r#"{"error":{"message":"Invalid API Key","code":401}}"#;

#[test]
fn a_refused_key_is_reported_once_with_the_next_step() {
    let provider = ProviderServer::start();
    let sandbox = ProcessSandbox::offline(provider.base_url());
    let mut tui = PtyProcess::spawn(&sandbox, &["--no-approve"], 34, 110);
    tui.wait_for_screen("offline");
    tui.type_text("Hello");
    tui.send(ENTER);
    provider
        .request()
        .reply("401 Unauthorized", "application/json", REFUSED_KEY);
    tui.wait_for_screen("refused the API key");
    // The next answer comes after everything the failed turn had to say.
    tui.type_text("Again");
    tui.send(ENTER);
    provider.request().text("SECOND_ANSWER");
    tui.wait_for_screen("SECOND_ANSWER");
    let screen = tui.screen();
    assert_eq!(screen.matches("HTTP 401").count(), 1, "{screen}");
}

#[test]
fn a_failed_headless_run_reports_on_stderr_what_to_do() {
    let provider = ProviderServer::start();
    let sandbox = ProcessSandbox::offline(provider.base_url());
    let output = std::thread::scope(|scope| {
        let run = scope.spawn(|| sandbox.run(&["run", "--no-approve", "Hello"], None));
        provider
            .request()
            .reply("401 Unauthorized", "application/json", REFUSED_KEY);
        run.join().unwrap()
    });
    assert_eq!(output.status.code(), Some(1));
    let (out, err) = (
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr),
    );
    assert!(!out.contains("HTTP 401"), "{out}");
    assert!(err.contains("refused the API key"), "{err}");
    // Nothing but the error: progress is for a terminal.
    assert!(!err.contains("Working with"), "{err}");

    let empty = ProcessSandbox::empty().run(&["run", "--no-approve", "Hello"], None);
    let err = String::from_utf8_lossy(&empty.stderr).into_owned();
    assert!(err.contains("/model"), "{err}");
}
