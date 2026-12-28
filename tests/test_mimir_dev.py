"""Offline behavior checks for the local Studio developer launcher."""

import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

from scripts import mimir_dev as dev


class MimirDevTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.studio = self.root / "studio"
        self.bundled = self.studio / "mimir"
        self.external = self.root / "mimir"
        for source in (self.bundled, self.external):
            plugin = source / "plugins/studio-frontend/build.py"
            plugin.parent.mkdir(parents = True)
            plugin.touch()
        self.lock = self.studio / "mimir-runtime.lock.json"
        self.lock.write_text('{"mimir": {"repository": "wasimysaid/mimir"}, "frontend": {}}')
        self.enterContext(patch.multiple(dev, STUDIO = self.studio, LOCK = self.lock))
        self.enterContext(patch.dict(os.environ))
        os.environ.pop("MIMIR_SOURCE", None)
        os.environ.pop("CARGO_TARGET_DIR", None)

    def launch(self, *args):
        with (
            patch.object(sys, "argv", ["mimir_dev.py", *args]),
            patch.object(dev, "run") as run,
            patch.object(dev, "build_frontend"),
            patch.object(subprocess, "Popen") as backend,
        ):
            backend.return_value.returncode = 0
            self.assertEqual(dev.main(), 0)
            return run.call_args_list, backend.call_args.kwargs["env"]

    def test_default_and_overrides(self):
        for env, args, expected in (
            (None, [], self.bundled),
            (self.external, [], self.external),
            (self.external, ["--mimir", str(self.bundled)], self.bundled),
        ):
            with self.subTest(env = env, args = args):
                if env:
                    os.environ["MIMIR_SOURCE"] = str(env)
                calls, backend = self.launch(*args)
                self.assertEqual([call.args[1] for call in calls], [expected, expected])
                self.assertEqual(
                    backend["UNSLOTH_MIMIR_EXECUTABLE"], str(expected / "target/debug/mimir")
                )

    def test_target_paths_and_profile_settings(self):
        for path, target in (
            ("build/host", self.bundled / "build/host"),
            (str(self.root), self.root),
        ):
            os.environ["CARGO_TARGET_DIR"] = path
            for release in (False, True):
                with self.subTest(path = path, release = release):
                    (cargo, plugin), backend = self.launch(*(["--release"] if release else []))
                    profile = "release" if release else "debug"
                    self.assertEqual(
                        backend["UNSLOTH_MIMIR_EXECUTABLE"], str(target / profile / "mimir")
                    )
                    self.assertEqual(
                        backend["UNSLOTH_MIMIR_PLUGIN_PACKAGE"],
                        str(self.bundled / "target/studio-frontend-package"),
                    )
                    self.assertNotIn("CARGO_TARGET_DIR", plugin.kwargs["env"])
                    argv = cargo.args[0]
                    self.assertEqual("--release" in argv, release)
                    self.assertNotIn("--config", argv)

    def test_watch_ignores_target_and_reuses_dev_build(self):
        os.environ["CARGO_TARGET_DIR"] = "crates/cache"
        artifact = self.bundled / "crates/cache/output.json"
        artifact.parent.mkdir(parents = True)
        source = self.bundled / "crates/lib.rs"
        before = dev.snapshot(self.bundled)
        artifact.touch()
        self.assertEqual(dev.snapshot(self.bundled), before)
        for release in (False, True):
            with self.subTest(release = release):
                source.unlink(missing_ok = True)
                backend = Mock()
                backend.poll.side_effect = [None, 0]
                with (
                    patch.object(dev.time, "sleep", side_effect = lambda _: source.touch()),
                    patch.object(dev, "run") as run,
                    patch.object(dev, "restart_runtime") as restart,
                ):
                    dev.watch(self.bundled, release, backend, "http://localhost")
                self.assertEqual(run.call_count, 2)
                argv = run.call_args_list[0].args[0]
                self.assertEqual("--release" in argv, release)
                self.assertNotIn("--config", argv)
                restart.assert_called_once_with("http://localhost")

    def test_pin_refuses_bundled_source_without_touching_lock(self):
        original = self.lock.read_bytes()
        with (
            patch.object(sys, "argv", ["mimir_dev.py", "--pin"]),
            patch.object(dev, "build") as build,
        ):
            with self.assertRaisesRegex(SystemExit, "standalone Mimir checkout"):
                dev.main()
        build.assert_not_called()
        self.assertEqual(self.lock.read_bytes(), original)

    def test_pin_standalone_checkout(self):
        def git(*args):
            return subprocess.check_output(["git", *args], cwd = self.external, text = True).strip()

        git("init", "--quiet")
        git("add", ".")
        git(
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=test@example.invalid",
            "commit",
            "-qm",
            "snapshot",
        )
        git("update-ref", "refs/remotes/origin/main", "HEAD")
        package = self.external / "target/package"
        package.mkdir(parents = True)
        (package / "plugin.wasm").write_bytes(b"fixture")
        output = dev.output

        def command(argv, cwd):
            return "rustc fixture" if argv[0] == "rustc" else output(argv, cwd)

        with (
            patch.object(dev, "build", return_value = (None, package)),
            patch.object(dev, "output", command),
        ):
            dev.pin(self.external)
        lock = json.loads(self.lock.read_text())
        self.assertEqual(
            lock["mimir"], {"repository": "wasimysaid/mimir", "revision": git("rev-parse", "HEAD")}
        )
        self.assertEqual(
            lock["frontend"]["artifacts"]["plugin.wasm"], hashlib.sha256(b"fixture").hexdigest()
        )
