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


def health(port):
    conn = http.client.HTTPConnection(HOST, port, timeout=.45)
    try:
        conn.request("GET", "/health?lite=1", headers={"X-Cantor-Probe": "host"})
        response = conn.getresponse()
        doc = json.loads(response.read())
        if response.status == 200 and doc.get("ok") and doc.get("service") == "agent-control":
            return {**doc, "reload": response.getheader("X-Cantor-Reload"),
                    "work": response.getheader("X-Cantor-Work")}
    except (ConnectionError, OSError, ValueError, http.client.HTTPException):
        return False
    finally:
        conn.close()


def request_reload(port, boot_id):
    conn = http.client.HTTPConnection(HOST, port, timeout=8)
    try:
        conn.request("POST", "/api/update/restart", json.dumps({"bootId": boot_id}),
                     headers={"Content-Type": "application/json"})
        response = conn.getresponse()
        doc = json.loads(response.read())
        assert response.status == 200, (response.status, doc.get("error", {}).get("code"))
        assert doc["ok"] and doc["restarting"] and doc["status"]["restartPending"]
        assert doc["bootId"] == boot_id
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
    # Only the next test server process, never a provider or worker thread,
    # consumes this one-shot marker. No production source changes are needed.
    injector = lab / "startup-failure.cjs"
    armed = lab / "fail-next"
    failed = lab / "failed-once"
    injector.write_text("""
const fs = require("node:fs");
const path = require("node:path");
const marker = path.join(__dirname, "fail-next");
if (require("node:worker_threads").isMainThread &&
    path.basename(process.argv[1] || "") === "server.mjs" && fs.existsSync(marker) &&
    Number(fs.readFileSync(marker, "utf8")) !== process.pid) {
  fs.unlinkSync(marker);
  fs.writeFileSync(path.join(__dirname, "failed-once"), String(process.pid), {flag: "wx"});
  process.exit(42);
}
""", encoding="utf-8")
    env.update(PATH=os.pathsep.join(map(str, [NODE.parent, win / "System32", win])),
               NODE_OPTIONS='--require="' + injector.as_posix() + '"',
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
        try:
            proc = psutil.Process(pid)
            assert proc.ppid() == supervisor.pid and Path(proc.exe()).samefile(NODE)
            assert Path(proc.cwd()).samefile(PC) and proc.cmdline()[1:] == ["src/server.mjs"]
            assert proc.create_time() >= psutil.Process(supervisor.pid).create_time()
        except psutil.NoSuchProcess:
            return None
        children.append(pid)
        return proc

    def stop():
        if supervisor.poll() is None and owned_state():
            subprocess.run([exe, "--stop", "--port", str(port)], check=True, timeout=6, **opts)
            assert supervisor.wait(timeout=10) == 0

    def reload_node(current, fail_once=False):
        before = wait_for(lambda: health(port))
        assert before["reload"] == "supervised-node-v1" and before["work"] == "idle"
        assert owned_state()["nodePid"] == current.pid and current.is_running()
        assert any(c.status == "LISTEN" and c.laddr == (HOST, port) for c in current.net_connections())
        if fail_once:
            armed.write_text(str(current.pid), encoding="ascii")
        start = CLOCK()
        request_reload(port, before["bootId"])
        current.wait(timeout=10)
        if fail_once:
            # Do not mistake the transient startup failure for a working replacement.
            wait_for(lambda: (owned_state() or {}).get("lastExitCode") == 42, timeout=20)
            assert failed.is_file() and not armed.exists()
            failed_pid = int(failed.read_text("ascii"))
            assert failed_pid not in children and not psutil.pid_exists(failed_pid)
            children.append(failed_pid)
        new = wait_for(owned_child, timeout=20)
        after = wait_for(lambda: health(port))
        state = owned_state()
        assert state["nodePid"] == new.pid and new.is_running()
        assert state["lastExitCode"] == (42 if fail_once else 0)
        assert after["bootId"] != before["bootId"] and after["lineId"] == before["lineId"]
        assert after["reload"] == "supervised-node-v1"
        assert any(c.status == "LISTEN" and c.laddr == (HOST, port) for c in new.net_connections())
        report["failedStartupRecoveryMs" if fail_once else "supervisedReloadMs"] = round(1000 * (CLOCK() - start))
        return new

    try:
        assert wait_for(owned_state)["nodePid"] is None
        assert blocker.getsockname() == (HOST, port)
        report["portCollisionHandled"] = True
        blocker.close()
        start = CLOCK()
        first = wait_for(owned_child)
        wait_for(lambda: health(port))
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
        replacement = wait_for(owned_child)
        report["replacementMs"] = round(1000 * (CLOCK() - start))
        wait_for(lambda: health(port))
        report["recoveredHealthMs"] = round(1000 * (CLOCK() - start))
        reloaded = reload_node(replacement)
        recovered = reload_node(reloaded, fail_once=True)
        report["sameHostNewBoot"] = True
        child_env = {**env, "AGENT_CONTROL_DAEMON_CONTROL": "1", "PORT": str(port)}
        assert owned_state()["nodePid"] == recovered.pid
        blocked = subprocess.run([exe, "--stop", "--port", str(port)], timeout=6,
                                 **{**opts, "env": child_env})
        assert blocked.returncode == 2
        assert owned_state()["nodePid"] == recovered.pid and recovered.is_running() and health(port)
        report["nestedStopBlocked"] = True
        start = CLOCK()
        stop()
        report["stopMs"] = round(1000 * (CLOCK() - start))
        wait_for(lambda: not any(psutil.pid_exists(pid) for pid in children))
        assert get_state()["hostPid"] is None and get_state()["nodePid"] is None
        assert not health(port)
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
