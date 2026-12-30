"""With the signed app open: the agent is in Studio's folder and answers through the app's Studio.
usage: desktop_install.py first|updated"""
import hashlib, json, os, subprocess, sys, threading, time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STAGE = sys.argv[1]
NOTE = ROOT.parent / "before.json"
sys.path.insert(0, str(ROOT / "studio/tools"))
from coding_provider_fixture import ProviderFixture
from unsloth_cli._inference import ensure_studio_backend_path, find_studio_server, verify_studio_identity

ensure_studio_backend_path(seed_cache_env = False)
from core import coding_install
from storage import providers_db


def wait(what, probe, seconds):
    start = time.monotonic()
    while not (value := probe()):
        if time.monotonic() - start > seconds:
            raise SystemExit(f"FAIL: no {what} after {seconds} s")
        time.sleep(0.5)
    print(f"{what}: {value} ({time.monotonic() - start:.1f} s)", flush = True)
    return value


def build():
    agent = coding_install.locate()
    return agent and Path(agent.executable).parent.name


before = json.loads(NOTE.read_text()) if STAGE == "updated" else {}
name = wait("agent", lambda: (b := build()) and b != before.get("build") and b, 180)
agent = coding_install.locate()
root = Path(agent.executable).parents[1]
folder = sorted(p.name for p in root.iterdir())
print("folder:", folder, sorted(p.name for p in Path(agent.plugins).iterdir()))
if STAGE == "updated":
    # The app under test predates the fix that keeps the previous build until the next update.
    print("previous build kept:", before["build"] in folder)
if sys.platform == "darwin":
    subprocess.run(["codesign", "--verify", "--strict", "-vv", agent.executable], check = True)
    flags = subprocess.run(["xattr", "-l", agent.executable], capture_output = True, text = True).stdout
    print("attributes:", flags or "none")
    assert "com.apple.quarantine" not in flags
base = wait("studio", lambda: find_studio_server(timeout = 1.0), 240)
assert verify_studio_identity(base)

provider = ProviderFixture()
profile = coding_install.profile_dir()
settings = profile / "settings.json"


def chats():
    return {str(p.relative_to(profile)): hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted((profile / "sessions").rglob("*.jsonl"))}


if STAGE == "first":
    import sqlite3
    for attempt in range(10):
        try:  # The app's Studio may still be creating the same tables.
            providers_db.create_provider("lab", "custom", "Lab", provider.base_url, models = ["scripted"])
            break
        except sqlite3.OperationalError as error:
            print("database busy:", error)
            time.sleep(2)
    profile.mkdir(parents = True, exist_ok = True)
    settings.write_text(json.dumps({"defaultProvider": "studio-connection-lab", "defaultModel": "scripted"}))
else:
    assert settings.read_text() == before["settings"], "settings changed"
    now, then = chats(), before["chats"]
    print("chats before:", len(then), "now:", len(now), "new:", sorted(set(now) - set(then)))
    assert then and all(now.get(name) == digest for name, digest in then.items()), "a saved chat changed"
    print("kept:", len(before["chats"]), "chat(s), settings and the connection:", bool(providers_db.get_provider("lab")))
    providers_db.update_provider("lab", base_url = provider.base_url)
project = ROOT.parent / "a project"
project.mkdir(exist_ok = True)
reply = f"Hello from the {STAGE} app"
OPEN = 'from unsloth_cli.commands.agent import installed, open_agent\nraise SystemExit(open_agent(installed(), ["run", "--no-approve", "Hello"]))'
started = time.monotonic()
run = subprocess.Popen([sys.executable, "-c", OPEN], cwd = project, stdin = subprocess.DEVNULL, stdout = subprocess.PIPE, stderr = subprocess.STDOUT, text = True, encoding = "utf-8")
threading.Timer(150, run.kill).start()
try:
    provider.request(140).text(reply)
except AssertionError:
    run.kill()
output = run.communicate()[0]
print(f"unsloth run ({time.monotonic() - started:.1f} s):", output, flush = True)
assert run.returncode == 0 and reply in output
assert chats(), "the run saved a chat"

if sys.platform != "win32":
    import fcntl, pty, select, struct, termios
    unsloth = Path(sys.executable).with_name("unsloth")
    # After an update, continue the chat made before it.
    arguments, wanted = (["-c"], b"Hello from the") if STAGE == "updated" else ([], b"Ask anything")
    pid, screen = pty.fork()
    if pid == 0:
        os.chdir(project)
        os.environ["TERM"] = "xterm-256color"
        os.execv(unsloth, [str(unsloth), *arguments])
    fcntl.ioctl(screen, termios.TIOCSWINSZ, struct.pack("HHHH", 36, 110, 0, 0))
    seen, started = b"", time.monotonic()
    import re
    # A terminal skips blank cells, so words arrive with cursor moves between them.
    drawn = lambda: re.sub(rb"[\s]+", b"", re.sub(rb"\x1b\[[0-9;?]*[a-zA-Z]", b"", seen))
    wanted = wanted.replace(b" ", b"")
    while time.monotonic() < started + 40 and wanted not in drawn():
        if select.select([screen], [], [], 1)[0]:
            seen += os.read(screen, 65536)
            if b"\x1b[6n" in seen[-64:]:
                os.write(screen, b"\x1b[1;1R")
    print(f"`unsloth {' '.join(arguments)}` drew its screen: {wanted in drawn()} ({time.monotonic() - started:.1f} s)")
    os.kill(pid, 9)
    assert wanted in drawn(), seen[-3000:]
time.sleep(3)
NOTE.write_text(json.dumps({"build": name, "settings": settings.read_text(), "chats": chats()}))
print("PASS", STAGE, flush = True)
os._exit(0)
