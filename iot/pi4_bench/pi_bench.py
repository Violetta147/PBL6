"""Pi 4 bench only. Disconnect servo power before wiring. BCM numbering."""
import argparse
from contextlib import ExitStack
from pathlib import Path
import re
import signal
import subprocess
import sys
import time

RGB = (17, 27, 22)
PAN, TILT = 12, 13
PHYSICAL = {17: 11, 27: 13, 22: 15, PAN: 32, TILT: 33}
AXES = {"pan": (PAN,), "tilt": (TILT,), "pair": (PAN, TILT)}
COLORS = (("đỏ", 1), ("xanh lá", 2), ("xanh dương", 4),
          ("vàng", 3), ("tím", 5), ("tắt", 0))


def plan(mode, pan, tilt, delta):
    axes = AXES[mode]
    centers = {PAN: pan, TILT: tilt}
    if not 5 <= delta <= 20:
        raise ValueError("Bước thử phải trong 5–20 µs")
    if any(centers[p] is None or not 1000+delta <= centers[p] <= 2000-delta for p in axes):
        raise ValueError("Cần tâm từng trục, tâm ± bước trong 1000–2000 µs")
    center = {p: centers[p] for p in axes}
    steps = [center]
    for axis in axes:
        for offset in (delta, 0, -delta, 0):
            steps.append({**center, axis: center[axis]+offset})
    return steps


def inspect_pins(lg, h, pins):
    _, lines, name, label = lg.gpio_get_chip_info(h)
    print(name, label, lines, "lines")
    if "bcm2711" not in label and "bcm2835" not in label:
        raise RuntimeError("Sai bộ điều khiển GPIO của Pi 4")
    blocked = []
    for p in pins:
        _, offset, flags, _, owner = lg.gpio_get_line_info(h, p)
        mux = subprocess.check_output(["pinctrl", "get", str(p)], text=True, timeout=3).strip()
        print(f"Chân {PHYSICAL[p]:2} | BCM {p} | {mux} | owner={owner!r}")
        if offset != p or flags & 1 or owner or not re.match(rf"^{p}:\s+ip\b", mux):
            blocked.append(p)
    if blocked:
        raise RuntimeError(f"Dừng. Kiểm tra chân đang bận hoặc không ở chế độ input {blocked}")


def confirm(word, text):
    if not sys.stdin.isatty() or input(f"{text} Gõ {word} > ").strip() != word:
        raise RuntimeError("Đã hủy")


def colors(lg, h):
    for color, mask in COLORS:
        for i, p in enumerate(RGB):
            lg.gpio_write(h, p, (mask >> i) & 1)
        print(color, flush=True)
        time.sleep(1.2)


def pulse_test(lg, h, steps):
    for step in steps:
        print("Xung µs", step, flush=True)
        for p, us in step.items():
            # Finite train, 35 periods at 50 Hz. Never queue the whole motion.
            lg.tx_servo(h, p, us, 50, 0, 35)
        deadline = time.monotonic() + 1.3
        time.sleep(0.68)
        while any(lg.tx_busy(h, p, lg.TX_PWM) for p in step):
            if time.monotonic() >= deadline:
                raise RuntimeError("Hết thời gian chờ xung")
            time.sleep(0.005)


def run(lg, args):
    mode = args.mode
    steps = None
    if mode in AXES:
        steps = plan(mode, args.pan_us, args.tilt_us, args.delta_us)
        print("Kế hoạch BCM → µs", steps)
    pins = AXES.get(mode, RGB if mode == "led" else tuple(PHYSICAL))
    lg.exceptions = True
    with ExitStack() as cleanup:
        h = lg.gpiochip_open(0)
        cleanup.callback(lg.gpiochip_close, h)
        inspect_pins(lg, h, pins)
        if mode == "check":
            print("CHECK OK • Chỉ đọc. Xác minh dây và thiết bị gắn ngoài bằng mắt.")
            return
        if mode == "led":
            confirm("LED", "Servo đã tháo, RGB âm chung có điện trở từng màu?")
        else:
            confirm("OFF", "Nguồn servo TẮT, đúng trục, dây đủ dòng, GND chung, tháo tải, tâm đã kiểm tra?")
        for p in pins:
            lg.gpio_claim_output(h, p, 0)
            cleanup.callback(lg.gpio_free, h, p)
            # Reclaiming the pin as input stops any PWM before releasing the line.
            cleanup.callback(lg.gpio_claim_input, h, p)
            if not steps:
                cleanup.callback(lg.gpio_write, h, p, 0)
        if steps:
            try:
                confirm("TEST", "Khoa bật nguồn riêng, tay rời trục, sẵn sàng ngắt ngay?")
                pulse_test(lg, h, steps)
            finally:
                print("KHOA NGẮT NGUỒN SERVO NGAY. Dừng xung có thể mất lực giữ.", flush=True)
        else:
            colors(lg, h)
    print("Đã kết thúc lệnh. Xác nhận kết quả bằng mắt.")


def interrupted(signum, frame):
    raise KeyboardInterrupt


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["check", "led", *AXES, "simulate"])
    parser.add_argument("--pan-us", type=int)
    parser.add_argument("--tilt-us", type=int)
    parser.add_argument("--delta-us", type=int, default=10)
    args = parser.parse_args()
    if args.mode == "simulate":
        print("Mô phỏng", COLORS, plan("pair", 1500, 1500, args.delta_us))
        return
    model = Path("/proc/device-tree/model").read_bytes().rstrip(b"\0").decode()
    print(model, sys.version.split()[0])
    if not model.startswith("Raspberry Pi 4 Model B"):
        raise RuntimeError("Chỉ dùng cho Pi 4 Model B")
    import lgpio
    for sig in (signal.SIGHUP, signal.SIGTERM):
        signal.signal(sig, interrupted)
    run(lgpio, args)


if __name__ == "__main__":
    try:
        main()
    except (Exception, KeyboardInterrupt) as exc:
        sys.exit(f"DỪNG • Ngắt nguồn servo. {exc or type(exc).__name__}")
