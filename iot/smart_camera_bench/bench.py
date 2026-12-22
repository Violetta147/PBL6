"""PBL6 BENCH_V3. Keep servo power OFF before opening any serial port."""

import argparse
from contextlib import contextmanager
import os
import sys
import time

COLORS = {"red": 1, "green": 2, "blue": 4, "yellow": 3, "purple": 5, "off": 0}
AXES = {"pan": 1, "tilt": 2}
BAUD = 115200
REQUEST_TIMEOUT = 0.65
VERSION = "BENCH_V3"


class BenchError(Exception):
    pass


class Uno:
    def __init__(self, port, verbose=False):
        self.port = port
        self.verbose = verbose
        self.seq = 0

    def exchange(self, seq, command):
        if self.verbose:
            print("TX", seq, command, flush=True)
        frame = f"{seq} {command}\n".encode("ascii")
        if self.port.write(frame) != len(frame):
            raise BenchError("Ghi USB chưa đủ dòng.")
        deadline = time.monotonic() + REQUEST_TIMEOUT
        line = bytearray()
        while time.monotonic() < deadline:
            line.extend(self.port.read_until(size=96 - len(line)))
            if len(line) >= 96:
                raise BenchError("Phản hồi USB quá dài.")
            if not line.endswith(b"\n"):
                continue  # A short serial timeout can split one frame.
            fields = line.decode("ascii", errors="replace").split()
            line.clear()
            if self.verbose:
                print("RX", *fields, flush=True)
            if fields[:2] == ["EVENT", "TIMEOUT"] and command != "STOP":
                raise BenchError("UNO mất heartbeat, giữ xung cuối.")
            if len(fields) < 3 or fields[1] != str(seq):
                continue
            if fields[0] == "ERR":
                raise BenchError(f"UNO từ chối {command} • {' '.join(fields[2:])}")
            if fields[0] == "OK":
                return fields[2:]
        raise BenchError(f"Thiếu ACK cho {command} (seq={seq})")

    def connect(self):
        fields = self.exchange(0, "HELLO")
        if len(fields) != 2 or fields[0] != VERSION or not fields[1].isdigit():
            raise BenchError(f"Cần nạp {VERSION}. UNO trả về {fields!r}")
        self.seq = int(fields[1])

    def send(self, command, expected):
        self.seq += 1
        fields = self.exchange(self.seq, command)
        if fields != expected.split():
            raise BenchError(f"ACK sai cho {command} • nhận {fields}, cần {expected}")

    def status(self):
        self.seq += 1
        fields = self.exchange(self.seq, "STATUS")
        if (len(fields) != 4 or fields[0] != "STATUS"
                or fields[1] not in {"IDLE", "ARMED", "HOLD", "TIMEOUT"}
                or not all(p.isdigit() for p in fields[2:])):
            raise BenchError(f"STATUS sai định dạng {fields}")
        print(f"{VERSION} {fields[1]} | PAN={fields[2]} TILT={fields[3]} us", flush=True)
        return fields[1:]

    def hold_for(self, seconds, mask):
        end = time.monotonic() + seconds
        while True:
            self.send("PING", f"PING {mask}")
            remaining = end - time.monotonic()
            if remaining <= 0:
                return
            time.sleep(min(0.2, remaining))


@contextmanager
def serial_connection(name, verbose):
    import serial

    with serial.Serial(name, BAUD, timeout=0.08, write_timeout=0.25,
                       exclusive=True if os.name == "posix" else None) as port:
        time.sleep(2.0)  # Opening USB can reset the Uno.
        port.reset_input_buffer()
        uno = Uno(port, verbose)
        uno.connect()
        yield uno


def servo_plan(center, delta):
    if not 5 <= delta <= 20 or not 1000 <= center - delta < center + delta <= 2000:
        raise ValueError("Cần delta 5–20 us và tâm ± delta trong [1000, 2000] us.")
    return center - delta, center + delta, (center + delta, center, center - delta, center)


def run_axes(uno, centers, delta):
    plans = [(axis, center, servo_plan(center, delta)) for axis, center in centers]
    mask = 0
    try:
        for axis, center, (low, high, _) in plans:
            name = axis.upper()
            uno.send(f"ARM {name} {low} {center} {high}", f"ARM {name} {center}")
            mask |= AXES[axis]
            print(f"ARM {name} {center} us", flush=True)
            uno.hold_for(1.2, mask)
        for axis, _, (_, _, steps) in plans:
            for pulse in steps:
                command = f"MOVE {axis.upper()} {pulse}"
                uno.send(command, command)
                print(f"ACK {command} us", flush=True)
                uno.hold_for(0.9, mask)
    finally:
        # Never turn a lost STOP acknowledgment into a passing test.
        uno.send("STOP", "HOLD")
    targets = dict(centers)
    expected = ["HOLD", str(targets.get("pan", 0)), str(targets.get("tilt", 0))]
    if uno.status() != expected:
        raise BenchError("Trạng thái sau STOP không khớp lệnh cuối.")
    print("Đã xác nhận STOP. Xung vẫn giữ, cần kiểm tra chuyển động bằng mắt.")


def run_rgb(uno):
    try:
        for color, value in COLORS.items():
            command = f"LED {value}"
            uno.send(command, command)
            print(f"ACK {color}", flush=True)
            time.sleep(1.2)
    finally:
        uno.send("STOP", "HOLD")


def confirm(prompt, token):
    if input(prompt).strip() != token:
        raise BenchError("Đã hủy, chưa gửi lệnh ARM.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="mode", required=True)
    modes.add_parser("simulate", help="Print a synthetic LED and servo command plan.")
    modes.add_parser("ports", help="List serial devices without opening them.")
    for name in ("ping", "status", "rgb", "servo", "pan-tilt"):
        command = modes.add_parser(name)
        command.add_argument("--port", required=True)
        command.add_argument("--verbose", action="store_true", help="Print TX/RX frames.")
        if name == "servo":
            command.add_argument("--axis", choices=("pan", "tilt"), required=True)
            command.add_argument("--center-us", type=int, required=True)
        if name == "pan-tilt":
            command.add_argument("--pan-center-us", type=int, required=True)
            command.add_argument("--tilt-center-us", type=int, required=True)
        if name in ("servo", "pan-tilt"):
            command.add_argument("--delta-us", type=int, default=10)
    args = parser.parse_args()
    try:
        if args.mode == "simulate":
            print("Mô phỏng LED", *COLORS)
            for axis in AXES:
                print(axis, "us", servo_plan(1500, 10)[2])
            return 0
        if args.mode == "ports":
            from serial.tools import list_ports
            ports = sorted(list_ports.comports())
            for port in ports:
                print(port.device, port.description, port.hwid)
            if not ports:
                raise BenchError("Không thấy cổng serial. Kiểm tra cáp USB dữ liệu.")
            return 0
        centers = ()
        if args.mode == "servo":
            centers = ((args.axis, args.center_us),)
        elif args.mode == "pan-tilt":
            centers = (("pan", args.pan_center_us), ("tilt", args.tilt_center_us))
        if centers:
            for axis, center in centers:
                print(axis, "tâm", center, "us →", servo_plan(center, args.delta_us)[2])
            confirm("Đã TẮT nguồn servo, tháo tải, có người tại mạch? Gõ OFF để mở USB > ", "OFF")
        with serial_connection(args.port, args.verbose) as uno:
            state = uno.status()
            if args.mode == "status":
                return 0
            if state != ["IDLE", "0", "0"]:
                raise BenchError("Tắt nguồn servo rồi reset UNO trước khi thử lại.")
            uno.send("PING", "PING 0")
            if args.mode == "ping":
                print("OK USB Serial")
            elif args.mode == "rgb":
                run_rgb(uno)
            else:
                try:
                    print("Kiểm tra nguồn riêng, dây đủ dòng, GND chung, tay rời trục.")
                    confirm("Người tại mạch bật nguồn servo và báo sẵn sàng. Gõ TEST để chạy > ", "TEST")
                    run_axes(uno, centers, args.delta_us)
                finally:
                    print("NGẮT NGUỒN SERVO NGAY bằng tay trước khi đổi dây hoặc mở lại USB.", flush=True)
    except ImportError as exc:
        print(f"Kiểm tra python3-serial • {exc}", file=sys.stderr)
        return 1
    except (BenchError, ValueError, OSError, EOFError, KeyboardInterrupt) as exc:
        print(f"Đã dừng • {exc or type(exc).__name__}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        if stream.encoding and stream.encoding.lower() != "utf-8":
            stream.reconfigure(encoding="utf-8")
    raise SystemExit(main())
