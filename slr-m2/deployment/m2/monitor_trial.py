"""Watch one Pi Lite run in a terminal and optionally save samples to RAM."""

from __future__ import annotations

import argparse
from datetime import datetime
import json
import os
from pathlib import Path
import subprocess
import time
from urllib.error import HTTPError
from urllib.request import urlopen

API = "http://127.0.0.1:8765/api"
THERMAL = Path("/sys/class/thermal/thermal_zone0/temp")
STATE_KEYS = (
    "running", "draining", "session_id", "segmenter_state", "arms", "capture_fps", "pose_fps",
    "pose_dropped", "pose_max_gap_ms", "pose_gaps_over_150ms", "queue_depth", "last_error", "trial_recording",
)
SEGMENT_KEYS = ("segment_id", "start", "movement_start", "movement_end", "end", "quality", "timing", "crop_rescue")


def segment_text(segment: dict) -> str:
    rescue = segment.get("crop_rescue")
    rescue_text = "yes" if rescue is True else "no" if rescue is False else "?"
    quality = segment.get("quality") or {}
    label = segment.get("label") or quality.get("top1_label") or "-"
    confidence = segment.get("confidence")
    if confidence is None:
        confidence = quality.get("confidence")
    score = "" if confidence is None else f" {confidence:.0%}"
    reason = segment.get("reason")
    suffix = f" ({reason})" if reason else ""
    return f'#{segment["segment_id"]} {label}{score} rescue={rescue_text}{suffix}'


def system_ticks() -> tuple[int, int]:
    values = [int(value) for value in Path("/proc/stat").read_text().splitlines()[0].split()[1:9]]
    return sum(values), values[3] + values[4]


def process_ticks(pid: str) -> int:
    fields = Path("/proc", pid, "stat").read_text().rsplit(") ", 1)[1].split()
    return int(fields[11]) + int(fields[12])


def get_json(path: str) -> dict:
    with urlopen(f"{API}/{path}", timeout=2) as response:
        return json.load(response)


def display(sample: dict) -> None:
    if not sample["running"] and not sample["draining"]:
        print(f'Đang chờ ký | CPU Pi {sample["cpu"]}% | {sample["temp"]} °C', flush=True)
        return
    stage = "Saving" if sample["draining"] else sample["segmenter_state"]
    segments = " | ".join(
        segment_text(item) for item in sample["glosses"] + sample["events"] if item.get("segment_id") is not None
    )
    trial = sample.get("trial_recording") or {}
    status = sample.get("last_error") or trial.get("error") or trial.get("video", "")
    print(
        f'{sample["time"][11:23]} {sample["session_id"] or "-"} {stage} '
        f'Pi {sample["cpu"]}% M2 {sample["m2_cpu"]}% {sample["temp"]} C flags {sample["throttled"]} '
        f'FPS cam/pose {sample["capture_fps"]}/{sample["pose_fps"]} drops {sample["pose_dropped"]} '
        f'gap {sample["pose_max_gap_ms"]} ms p95 {sample["pose_roundtrip_p95_ms"]} ms {segments} {status}',
        flush=True,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seconds", type=int, default=1800)
    parser.add_argument("--log", type=Path, help="Optional JSONL log, normally under /run/user/<uid>.")
    args = parser.parse_args()
    pid = subprocess.check_output(
        ["systemctl", "--user", "show", "pbl6-split-slr.service", "-p", "MainPID", "--value"], text=True,
    ).strip()
    previous_cpu, previous_idle = system_ticks()
    previous_ticks = process_ticks(pid)
    start = previous_time = time.monotonic()
    hz = os.sysconf("SC_CLK_TCK")
    next_diagnostics = 0.0
    throttle = "?"
    p95 = None
    previous_session = None
    while time.monotonic() - start < args.seconds:
        time.sleep(0.45)
        try:
            state = get_json("state")
            now = time.monotonic()
            total, idle = system_ticks()
            ticks = process_ticks(pid)
            session = state.get("session_id")
            if session != previous_session:
                p95 = None
                next_diagnostics = now
                previous_session = session
            if now >= next_diagnostics:
                throttle = subprocess.check_output(["vcgencmd", "get_throttled"], text=True).strip().split("=")[-1]
                try:
                    report = get_json("metrics/pose")
                    timings = report.get("successful_frame_timings_ms", {}) if report.get("session_id") == session else {}
                    p95 = timings.get("pose_roundtrip_ms", {}).get("p95")
                except HTTPError as error:
                    if error.code not in (404, 409):
                        raise
                    p95 = None
                next_diagnostics = now + 2
            sample = {key: state.get(key) for key in STATE_KEYS}
            sample["glosses"] = [
                {key: item.get(key) for key in SEGMENT_KEYS}
                | {"label": item.get("raw", {}).get("top1_label"), "confidence": item.get("raw", {}).get("confidence")}
                for item in state.get("glosses", [])
            ]
            sample["events"] = [
                {key: item.get(key) for key in (*SEGMENT_KEYS, "status", "reason")}
                for item in state.get("incomplete_events", [])
            ]
            sample.update(
                time=datetime.now().astimezone().isoformat(timespec="milliseconds"),
                cpu=round(100 * (1 - (idle - previous_idle) / max(1, total - previous_cpu)), 1),
                m2_cpu=round(100 * (ticks - previous_ticks) / hz / (now - previous_time), 1),
                temp=round(int(THERMAL.read_text()) / 1000, 1),
                throttled=throttle, pose_roundtrip_p95_ms=p95,
            )
            if args.log:
                with args.log.open("a", encoding="utf-8") as log:
                    log.write(json.dumps(sample) + "\n")
            display(sample)
            previous_cpu, previous_idle, previous_ticks, previous_time = total, idle, ticks, now
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            print(f"Monitor: {error}", flush=True)


if __name__ == "__main__":
    main()
