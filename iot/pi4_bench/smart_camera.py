"""Pi 4 hardware PWM framing bench for PBL6 M2. Run separately from the kiosk."""
import argparse
from contextlib import contextmanager, ExitStack
import json
import os
from pathlib import Path
import signal
import statistics
import subprocess
import time
from urllib.request import Request, urlopen
import uuid

CHIP = Path("/sys/class/pwm/pwmchip0")
SLR = "http://127.0.0.1:8765/api"
CENTER = 1500
LIMIT = 70  # Loaded range verified on this rig, microseconds from center
STEP = 15
TOLERANCE = (0.055, 0.055)


def _framing_path() -> Path:
    return Path(os.environ.get("PBL6_FRAMING_STATE_PATH", "/run/user/1000/pbl6-framing.json"))


def write_framing_state(state: str) -> None:
    try:
        target = _framing_path()
        tmp = target.with_suffix(".tmp")
        tmp.write_text(json.dumps({"state": state, "ts": time.time()}), encoding="utf-8")
        tmp.replace(target)
    except OSError:
        pass


def clear_framing_state() -> None:
    try:
        _framing_path().unlink(missing_ok=True)
    except OSError:
        pass


def api(url, body=None, timeout=2):
    request = Request(url, body, {"Content-Type": "image/jpeg"})
    with urlopen(request, timeout=timeout) as response:
        return json.load(response)


def check_idle():
    state = api(SLR + "/state")
    if state["running"] or state["draining"]:
        raise RuntimeError("SLR busy")
    return api(SLR + "/health")["runtime"]["vision_backend_url"].rstrip("/")


def target(data):
    # M2 extract_pose_8: shoulders, elbows, wrists, hips. Coordinates are normalized.
    points, visibility = data["pose"], data["visibility"]
    if len(points) != 8 or len(visibility) != 8:
        raise ValueError("Unexpected M2 pose layout")
    for i in (0, 1, 6, 7):
        x, y, _ = points[i]
        if not (0.6 <= visibility[i] <= 1 and 0 < x < 1 and 0 < y < 1):
            return "NO_POSE", None
    shoulders = (points[0][1] + points[1][1]) / 2
    hips = (points[6][1] + points[7][1]) / 2
    height = hips - shoulders
    if height < 0.12:
        return "MOVE_CLOSER", None
    if height > 0.40:
        return "STEP_BACK", None
    # Approximate crown and knee line from upright torso. Verify actual hands separately.
    top, bottom = shoulders - 0.65 * height, hips + 0.85 * height
    x = statistics.mean(points[i][0] for i in (0, 1, 6, 7))
    return "TRACK", (x - 0.5, (top + bottom) / 2 - 0.5)


def correction(errors, signs, offsets):
    error = [statistics.median(axis) for axis in zip(*errors)]
    axis = max(range(2), key=lambda i: abs(error[i]) / TOLERANCE[i])
    if abs(error[axis]) <= TOLERANCE[axis]:
        return None
    # Positive measured sign means increasing PWM shifts the scene right/down.
    step = -signs[axis] * (STEP if error[axis] > 0 else -STEP)
    value = max(-LIMIT, min(LIMIT, offsets[axis] + step))
    if value == offsets[axis]:
        raise RuntimeError("LIMIT: move closer to the center of the field of view")
    return axis, value


@contextmanager
def channel(index):
    path = CHIP / f"pwm{index}"
    (CHIP / "export").write_text(str(index))
    try:
        time.sleep(0.2)
        (path / "period").write_text("20000000")
        (path / "duty_cycle").write_text("1500000")
        (path / "enable").write_text("1")
        yield path
    finally:
        try:
            (path / "enable").write_text("0")
        finally:
            (CHIP / "unexport").write_text(str(index))


def arm(stack):
    if any((CHIP / f"pwm{i}").exists() for i in (0, 1)):
        raise RuntimeError("PWM busy")
    mux = subprocess.check_output(["pinctrl", "get", "12,13"], text=True)
    if "GPIO12 = PWM0_0" not in mux or "GPIO13 = PWM0_1" not in mux:
        raise RuntimeError("Check hardware PWM pin mapping")
    return [stack.enter_context(channel(i)) for i in (0, 1)]


def move(channels, axis, offset):
    if abs(offset) > LIMIT:
        raise ValueError("Unsafe offset")
    print(("PAN", "TILT")[axis], CENTER + offset, flush=True)
    (channels[axis] / "duty_cycle").write_text(str((CENTER + offset) * 1000))
    time.sleep(0.35)


def frame(camera):
    # Discard the buffered exposure after each movement or network round trip.
    for _ in range(3):
        ok, image = camera.read()
        if not ok:
            raise RuntimeError("Webcam read failed")
    return image


def calibrate(camera, channels):
    import cv2
    signs = []
    time.sleep(0.6)

    def gray():
        return cv2.cvtColor(frame(camera), cv2.COLOR_BGR2GRAY).astype("float32")

    for axis in (0, 1):
        start = gray()
        move(channels, axis, 50)
        side = gray()
        move(channels, axis, 0)
        end = gray()
        shifts = []
        for center in (start, end):
            shift, score = cv2.phaseCorrelate(center, side)
            print("image shift px", tuple(round(x, 1) for x in shift), "score", round(score, 2))
            if not (score >= 0.2 and 5 <= abs(shift[axis]) <= 140
                    and abs(shift[1 - axis]) < abs(shift[axis]) * 0.5):
                raise RuntimeError("Unclear motion. Check power, cable and static background")
            shifts.append(shift[axis])
        if shifts[0] * shifts[1] <= 0 or abs(shifts[0] - shifts[1]) > 12:
            raise RuntimeError("Inconsistent return to center")
        signs.append(1 if shifts[0] > 0 else -1)
    print("CALIBRATED --signs", *signs)


def hold_for_signing():
    # The operator starts a normal kiosk session. Never take over or stop a session.
    print("LOCKED: start signing in the kiosk within 12s", flush=True)
    write_framing_state("LOCKED")
    deadline = time.monotonic() + 12
    session = None
    while time.monotonic() < deadline:
        state = api(SLR + "/state", timeout=1)
        if session is None and state["running"]:
            session = state["session_id"]
            print("SIGNING: fixed angle", flush=True)
            write_framing_state("SIGNING")
            deadline = time.monotonic() + 30
        if session and (not state["running"] or state["session_id"] != session):
            print("SIGNING_ENDED", flush=True)
            write_framing_state("SIGNING_ENDED")
            return
        time.sleep(0.25)
    print("HOLD_TIMEOUT: releasing PWM", flush=True)


def align(camera, url, signs, stack, seconds):
    import cv2
    samples = []
    offsets = [0, 0]
    channels = None
    session = uuid.uuid4().hex
    endpoint = url + "/api/vision/pose-frame?session_id=" + session
    deadline = time.monotonic() + seconds
    last_status = None
    previous_move = None
    while time.monotonic() < deadline:
        image = frame(camera)
        started = time.monotonic()
        ok, jpeg = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 80])
        if not ok:
            raise RuntimeError("JPEG encoding failed")
        data = api(endpoint, jpeg.tobytes(), timeout=1.5)
        status, error = target(data)
        if time.monotonic() - started > 0.45:
            status, error = "STALE", None
        if status != last_status:
            print(status, flush=True)
            write_framing_state(status)
            last_status = status
        if error is None:
            samples.clear()
            if channels:
                raise RuntimeError("Lost reliable pose, releasing PWM")
            continue
        samples.append(error)
        if len(samples) < 4:
            continue
        batch = samples
        samples = []
        if any(max(values) - min(values) > 0.045 for values in zip(*batch)):
            print("STAND_STILL", flush=True)
            write_framing_state("STAND_STILL")
            continue
        if time.monotonic() >= deadline:
            break
        print("offset %", [round(100 * v, 1) for v in error], flush=True)
        if signs:
            if check_idle() != url:
                raise RuntimeError("Vision server changed")
            if time.monotonic() - started > 0.45:
                raise RuntimeError("Late frame")
        if signs and not channels:
            channels = arm(stack)
            time.sleep(0.5)
            continue  # Remeasure at center
        if previous_move:
            axis, prior = previous_move
            if abs(error[axis]) > prior + 0.025:
                raise RuntimeError("Error increased: check direction and subject movement")
        action = correction(batch, signs or (1, 1), offsets)
        if action is None:
            print("CENTERED", offsets, flush=True)
            write_framing_state("CENTERED")
            if channels:
                camera.release()
                hold_for_signing()
            return
        if channels:
            axis, offsets_value = action
            previous_move = axis, abs(error[axis])
            move(channels, axis, offsets_value)
            offsets[axis] = offsets_value
    raise RuntimeError("Timeout without stable framing")


def interrupt(*_):
    raise KeyboardInterrupt


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["preview", "calibrate", "align"])
    parser.add_argument("--signs", nargs=2, choices=(-1, 1), type=int)
    parser.add_argument("--seconds", type=int, default=18, choices=range(5, 31))
    args = parser.parse_args()
    if (args.mode == "align") != bool(args.signs):
        parser.error("Use --signs PAN TILT only with align, from calibrate")
    import cv2
    signal.signal(signal.SIGTERM, interrupt)
    signal.signal(signal.SIGHUP, interrupt)
    url = check_idle()
    if args.mode != "calibrate":
        health = api(url + "/api/vision/health")
        if health.get("role") != "vision_backend" or health.get("status") != "ok":
            raise RuntimeError("Vision unavailable")
    with ExitStack() as stack:
        stack.callback(clear_framing_state)
        camera = cv2.VideoCapture(0, cv2.CAP_V4L2)
        stack.callback(camera.release)
        camera.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
        camera.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
        camera.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        frame(camera)
        if args.mode == "calibrate":
            calibrate(camera, arm(stack))
        else:
            align(camera, url, args.signs, stack, args.seconds)


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, ValueError, OSError, KeyboardInterrupt) as error:
        raise SystemExit(f"STOP: {error}") from error
