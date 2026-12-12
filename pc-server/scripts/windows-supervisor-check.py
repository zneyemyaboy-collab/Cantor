"""Real Windows supervisor lifecycle smoke test. Uses only a private port and mock providers.

Run with Python 3.10+ and psutil, after installing the project's Node dependencies.
An existing instance is never signaled. The test starts its own supervisor and
only terminates a child whose parent, executable, arguments and cwd all match.
"""
import http.client
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import time
import psutil

ROOT = Path(__file__).resolve().parents[2]
PC = ROOT / "pc-server"
NODE = Path(shutil.which("node")).resolve()
HOST = "127.0.0.1"
FLAGS = subprocess.CREATE_NO_WINDOW
CLOCK = time.perf_counter


def wait_for(check, timeout=12):
    start = CLOCK()
    while CLOCK() - start < timeout:
        value = check()
        if value:
            return value
        time.sleep(.03)
    raise TimeoutError(check.__name__)


def healthy(port):
    conn = http.client.HTTPConnection(HOST, port, timeout=.45)
    try:
        conn.request("GET", "/health?lite=1")
        response = conn.getresponse()
        doc = json.loads(response.read())
        return response.status == 200 and doc.get("ok") and doc.get("service") == "agent-control"
    except (ConnectionError, OSError, ValueError, http.client.HTTPException):
        return False
    finally:
        conn.close()


def run(lab, blocker):
    env = {k: v for k, v in os.environ.items() if k.upper() in {
        "WINDIR", "SYSTEMROOT", "SYSTEMDRIVE", "COMSPEC", "PATHEXT", "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS"
    }}
    mock = str(PC / "tests" / "helpers" / "mock-codex-cli.mjs")
    assert Path(mock).is_file()
    win = Path(os.environ["WINDIR"])
    for sub in ["mock", "local", "roaming", "tmp"]:
        (lab / sub).mkdir()
    env.update(PATH=os.pathsep.join(map(str, [NODE.parent, win / "System32", win])),
               USERPROFILE=str(lab), HOME=str(lab), TEMP=str(lab / "tmp"), TMP=str(lab / "tmp"),
               LOCALAPPDATA=str(lab / "local"), APPDATA=str(lab / "roaming"),
               CODEX_BIN=mock, CLAUDE_BIN=mock, AGY_BIN=mock, DEEPSEEK_BIN=mock,
               AGENT_CONTROL_CODEX_HOMES=json.dumps([{"id": "default", "home": str(lab / "mock")}]),
               AGENT_CONTROL_AUTO_INSTALL_CLI="0", AGENT_CONTROL_DISABLE_USAGE_PING="1",
               AGENT_CONTROL_DISABLE_SEARCH_INDEX="1")
    exe = lab / "test-host.exe"
    compiler = win / "Microsoft.NET" / "Framework64" / "v4.0.30319" / "csc.exe"
    subprocess.run([compiler, "/nologo", "/target:winexe", "/out:" + str(exe),
                    ROOT / "scripts" / "LoomaHiddenHost.cs"], check=True, env=env, creationflags=FLAGS)
    blocker.bind((HOST, 0))
    blocker.listen()
    port = blocker.getsockname()[1]
    assert port != 43310
    # Framework versions may resolve the special folder via USERPROFILE or the shell.
    parent = Path(os.environ["LOCALAPPDATA"]).resolve() / "Looma" / "instances"
    folder = parent / str(port)
    assert not folder.exists() and folder.resolve().parent == parent
    states = [base / "Looma" / "instances" / str(port) / "logs" / "daemon-state.json"
              for base in [lab, lab / "local", lab / "AppData" / "Local", Path(os.environ["LOCALAPPDATA"])]]
    assert not any(state.exists() for state in states)
    assert not (PC / "Looma" / "instances" / str(port)).exists()
    args = [exe, "--port", str(port), "--root", ROOT, "--node", NODE, "--loopback-only"]
    opts = dict(creationflags=FLAGS, env=env, cwd=lab)
    supervisor = subprocess.Popen(args, **opts)
    children = []
    report = {}

    def get_state():
        for state in states:
            try:
                return json.loads(state.read_text("utf-8-sig"))
            except (OSError, ValueError):
                pass
        return {}

    def owned_state():
        assert supervisor.poll() is None
        doc = get_state()
        return doc if doc.get("hostPid") == supervisor.pid else None

    def owned_child():
        doc = owned_state()
        pid = doc and doc.get("nodePid")
        if not pid or pid in children:
            return None
        proc = psutil.Process(pid)
        assert proc.ppid() == supervisor.pid and Path(proc.exe()).samefile(NODE)
        assert Path(proc.cwd()).samefile(PC) and proc.cmdline()[1:] == ["src/server.mjs"]
        assert proc.create_time() >= psutil.Process(supervisor.pid).create_time()
        children.append(pid)
        return proc

    def stop():
        if supervisor.poll() is None and owned_state():
            subprocess.run([exe, "--stop", "--port", str(port)], check=True, timeout=6, **opts)
            assert supervisor.wait(timeout=10) == 0

    try:
        assert wait_for(owned_state)["nodePid"] is None
        assert blocker.getsockname() == (HOST, port)
        report["portCollisionHandled"] = True
        blocker.close()
        start = CLOCK()
        first = wait_for(owned_child)
        wait_for(lambda: healthy(port))
        report["initialHealthMs"] = round(1000 * (CLOCK() - start))
        host_dir = next(p for p in states if p.is_file()).parents[1]
        assert (host_dir / "data" / "instance.json").is_file()
        assert not (PC / "Looma" / "instances" / str(port)).exists()
        report["singleDataDirectory"] = True
        assert all(c.laddr.ip == HOST for c in first.net_connections() if c.status == "LISTEN")
        assert subprocess.run(args, timeout=6, **opts).returncode == 0
        assert owned_state()["nodePid"] == first.pid and first.is_running()
        report["singleton"] = True
        start = CLOCK()
        first.kill()
        wait_for(owned_child)
        report["replacementMs"] = round(1000 * (CLOCK() - start))
        wait_for(lambda: healthy(port))
        report["recoveredHealthMs"] = round(1000 * (CLOCK() - start))
        start = CLOCK()
        stop()
        report["stopMs"] = round(1000 * (CLOCK() - start))
        wait_for(lambda: not any(psutil.pid_exists(pid) for pid in children))
        assert get_state()["hostPid"] is None and get_state()["nodePid"] is None
        assert not healthy(port)
        report["remainingChildren"] = 0
        report["lastExitCode"] = get_state()["lastExitCode"]
        print(json.dumps(report), flush=True)
        assert report["lastExitCode"] == 0
        assert report["replacementMs"] <= 3000 and report["recoveredHealthMs"] <= 10000
    except BaseException:
        print("State candidates in temporary profile", [str(s.relative_to(lab)) for s in lab.rglob("daemon-state.json")])
        raise
    finally:
        if supervisor.poll() is None:
            try:
                stop()
            finally:
                if supervisor.poll() is None:
                    supervisor.kill()
                supervisor.wait(timeout=8)
        # Remove only our newly created, privately owned instance directory.
        if (children and states[-1].exists() and not any(p.exists() for p in states[:-1])
                and get_state().get("hostPid") is None and folder.exists()
                and folder.resolve() == parent / str(port) and not any(psutil.pid_exists(pid) for pid in children)):
            shutil.rmtree(folder)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Do not disable assertions for the supervisor test.")
    with tempfile.TemporaryDirectory(prefix="supervisor-smoke-") as tmp, socket.socket() as listener:
        run(Path(tmp).resolve(), listener)
