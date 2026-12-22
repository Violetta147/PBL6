"""Exercise the actual sketch and the Pi client together, without a physical port."""

from collections import deque
from contextlib import nullcontext
import importlib.util
from pathlib import Path
import shutil
import subprocess
import sys
from unittest.mock import patch

import pytest

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("bench", HERE.parent / "bench.py")
bench = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bench)


@pytest.fixture(scope="module")
def executable(tmp_path_factory):
    if not shutil.which("g++"):
        pytest.skip("Need g++ with C++17 to exercise the Uno firmware")
    binary = tmp_path_factory.mktemp("firmware") / "bench.exe"
    subprocess.run(["g++", "-std=c++17", "-I.", "firmware.cpp", "-o", str(binary)],
                   cwd=HERE, check=True)
    return binary


class Port:
    def __init__(self, process):
        self.process = process
        self.ms = 0
        self.frames = deque()
        self.rgb = []
        self.sent = []
        self.drop_stop = False

    def sleep(self, seconds):
        self.ms += max(1, round(seconds * 1000))

    def write(self, frame):
        self.sent.append(frame)
        self.process.stdin.write(f"{self.ms} ".encode() + frame)
        self.process.stdin.flush()
        while True:
            reply = self.process.stdout.readline().replace(b"\r\n", b"\n")
            assert reply, "Firmware simulator exited unexpectedly"
            if reply.startswith(b"RGB "):
                self.rgb.append(int(reply.split()[1]))
                return len(frame)
            if not (self.drop_stop and frame.endswith(b" STOP\n")):
                self.frames.append(reply)

    def read_until(self, size):
        if not self.frames:
            self.ms += 80
            return b""
        # Simulate a frame split across several pySerial timeouts.
        chunk = self.frames.popleft()
        n = min(size, 6)
        if len(chunk) > n:
            self.frames.appendleft(chunk[n:])
        return chunk[:n]


@pytest.fixture
def link(executable):
    with subprocess.Popen([str(executable)], stdin=subprocess.PIPE, stdout=subprocess.PIPE) as proc:
        port = Port(proc)
        with patch.object(bench, "time") as clock:
            clock.monotonic.side_effect = lambda: port.ms / 1000
            clock.sleep.side_effect = port.sleep
            try:
                yield bench.Uno(port)
            finally:
                proc.stdin.close()
                proc.wait(timeout=3)


def test_boot_and_rgb(link):
    with pytest.raises(bench.BenchError, match="RESET"):
        link.send("ARM PAN 1490 1500 1510", "ARM PAN 1500")
    link.connect()
    assert link.status() == ["IDLE", "0", "0"]
    bench.run_rgb(link)
    assert link.port.rgb[-7:] == [1, 2, 4, 3, 5, 0, 0]
    assert all(b" ARM " not in msg for msg in link.port.sent[1:])


@pytest.mark.parametrize("centers", [(("pan", 1490),), (("tilt", 1520),),
                                    (("pan", 1490), ("tilt", 1520))])
def test_complete_plan(link, centers):
    link.connect()
    bench.run_axes(link, centers, 10)
    moves = [msg.decode().split()[2:] for msg in link.port.sent if b" MOVE " in msg]
    assert moves == [[name.upper(), str(center + d)] for name, center in centers
                     for d in (10, 0, -10, 0)]
    with pytest.raises(bench.BenchError, match="NOT_ARMED"):
        link.send("MOVE PAN 1500", "MOVE PAN 1500")
    link.connect()
    with pytest.raises(bench.BenchError, match="RESET"):
        link.send("ARM TILT 1490 1500 1510", "ARM TILT 1500")


def test_limits_replay_and_timeout(link):
    link.connect()
    for bounds in ("990 1000 1010", "1470 1500 1530", "1490 1500 1511"):
        with pytest.raises(bench.BenchError, match="RANGE"):
            link.send(f"ARM PAN {bounds}", "ARM PAN 1500")
    link.send("ARM PAN 1480 1500 1520", "ARM PAN 1500")
    with pytest.raises(bench.BenchError, match="RATE"):
        link.send("MOVE PAN 1520", "MOVE PAN 1520")
    link.port.ms = 150
    link.send("MOVE PAN 1520", "MOVE PAN 1520")
    with pytest.raises(bench.BenchError, match="STALE"):
        link.exchange(link.seq, "MOVE PAN 1500")
    link.port.ms = 350
    for value in (1521, 1480):
        with pytest.raises(bench.BenchError, match="RANGE"):
            link.send(f"MOVE PAN {value}", "ignored")
    link.port.ms = 1000
    with pytest.raises(bench.BenchError, match="heartbeat"):
        link.send("MOVE PAN 1500", "MOVE PAN 1500")
    link.send("STOP", "HOLD")
    assert link.status() == ["TIMEOUT", "1520", "0"]
    assert link.port.rgb[-1] == 1
    with pytest.raises(bench.BenchError, match="RESET"):
        link.send("ARM TILT 1490 1500 1510", "ARM TILT 1500")


def test_corrupted_commands(link):
    link.connect()
    for frame in (b"1 AR\rM PAN 1490 1500 1510\n", b"2 LED 1" + b" " * 90 + b"\n"):
        link.port.write(frame)
        assert link.port.frames.popleft() == b"ERR 0 INVALID_LINE\n"
    assert link.status() == ["IDLE", "0", "0"]


def test_wrong_ack_aborts_and_sends_stop(link):
    link.connect()
    link.port.frames.append(b"OK 1 ARM TILT 1500\n")
    with pytest.raises(bench.BenchError, match="ACK"):
        bench.run_axes(link, (("pan", 1500),), 10)
    assert link.port.sent[-1].endswith(b" STOP\n")
    assert not any(b" MOVE " in msg for msg in link.port.sent)


def test_missing_stop_is_failure(link):
    link.connect()
    link.port.drop_stop = True
    with pytest.raises(bench.BenchError, match="STOP"):
        bench.run_axes(link, (("tilt", 1500),), 10)


@pytest.mark.parametrize("delta,center", [(4, 1500), (21, 1500), (10, 1000), (10, 1999)])
def test_invalid_plan(delta, center):
    with pytest.raises(ValueError):
        bench.servo_plan(center, delta)


@pytest.mark.parametrize("token", ["OFF", "cancel"])
def test_cli_requires_both_confirmations(token, monkeypatch):
    monkeypatch.setattr(sys, "argv", ["bench.py", "servo", "--port", "mock",
                                     "--axis", "pan", "--center-us", "1500"])
    with patch("builtins.input", side_effect=[token, "cancel"]), \
            patch.object(bench, "serial_connection") as opening:
        uno = opening.return_value.__enter__.return_value
        uno.status.return_value = ["IDLE", "0", "0"]
        assert bench.main() == 1
        assert opening.called == (token == "OFF")
        assert all("ARM" not in call.args[0] for call in uno.send.call_args_list)


@pytest.mark.parametrize("drop_stop", [False, True])
def test_cli_pair(link, monkeypatch, drop_stop):
    link.port.drop_stop = drop_stop
    monkeypatch.setattr(sys, "argv", [
        "bench.py", "pan-tilt", "--port", "mock", "--verbose",
        "--pan-center-us", "1490", "--tilt-center-us", "1520",
    ])
    link.connect()
    with patch("builtins.input", side_effect=["OFF", "TEST"]), \
            patch.object(bench, "serial_connection", return_value=nullcontext(link)):
        assert bench.main() == int(drop_stop)
    assert sum(b" MOVE " in frame for frame in link.port.sent) == 8


def test_lost_axis_stops_pair(link):
    link.connect()
    original = link.port.write

    def lose_tilt(frame):
        result = original(frame)
        if frame.endswith(b" PING\n") and link.port.frames[-1].endswith(b"PING 3\n"):
            link.port.frames[-1] = link.port.frames[-1].replace(b"PING 3", b"PING 1")
        return result

    link.port.write = lose_tilt
    with pytest.raises(bench.BenchError, match="PING"):
        bench.run_axes(link, (("pan", 1500), ("tilt", 1510)), 10)
    assert not any(b" MOVE " in msg for msg in link.port.sent)
    assert link.port.sent[-1].endswith(b" STOP\n")
