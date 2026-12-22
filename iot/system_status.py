"""Unified Kiosk & RGB LED status aggregator (CONNECT +) for Raspberry Pi 4."""
from __future__ import annotations

import argparse
import json
import logging
import os
import signal
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.error import URLError
from urllib.request import Request, urlopen

LOG = logging.getLogger("pbl6.system_status")

RGB_PINS = (17, 27, 22)  # BCM: R=17, G=27, B=22 (matches iot/pi4_bench/pi_bench.py)
COLOR_MASKS = {"off": 0, "red": 1, "green": 2, "yellow": 3, "blue": 4, "purple": 5}

FRAMING_TTL_SEC = 5.0
KIOSK_ACTIVITY_TTL_SEC = 6.0
DEFAULT_PORT = 18768
DEFAULT_M2_URL = "http://127.0.0.1:8765/api/state"
DEFAULT_PI_LAB_URL = "http://127.0.0.1:18766/api/state"
DEFAULT_FRAMING_PATH = "/run/user/1000/pbl6-framing.json"

_FRAMING_ACTIVE_DETAILS = {
    "NO_POSE": "Đứng vào khung hình để camera căn góc",
    "MOVE_CLOSER": "Tiến lại gần camera hơn",
    "STEP_BACK": "Lùi lại một bước để đủ vai và tay",
    "STAND_STILL": "Đứng yên để camera đo khung",
    "TRACK": "Đang tự chỉnh góc camera",
}


def _result(
    state: str,
    color: str,
    pattern: str,
    label: str,
    detail: str,
    severity: str,
    sources: dict[str, Any],
    now: float,
) -> dict[str, Any]:
    return {
        "available": True,
        "state": state,
        "ledColor": color,
        "ledMask": COLOR_MASKS[color],
        "ledPattern": pattern,
        "label": label,
        "detail": detail,
        "severity": severity,
        "sources": sources,
        "updatedAt": round(now, 3),
    }


def resolve_system_state(
    m2_state: dict[str, Any] | None,
    pi_lab_state: dict[str, Any] | None,
    framing_state: dict[str, Any] | None,
    kiosk_activity: dict[str, Any] | None,
    now: float,
    *,
    m2_ok: bool = True,
    idle_mode: str = "heartbeat",
) -> dict[str, Any]:
    """Resolve all subsystem snapshots into one prioritized system state & RGB LED pattern."""
    m2 = m2_state if isinstance(m2_state, dict) else {}
    pi_lab = pi_lab_state if isinstance(pi_lab_state, dict) else {}

    framing_active: dict[str, Any] | None = None
    if isinstance(framing_state, dict):
        ts = framing_state.get("ts")
        if isinstance(ts, (int, float)) and 0 <= now - float(ts) <= FRAMING_TTL_SEC:
            framing_active = framing_state

    kiosk_active: dict[str, Any] | None = None
    if isinstance(kiosk_activity, dict):
        ts = kiosk_activity.get("ts")
        if isinstance(ts, (int, float)) and 0 <= now - float(ts) <= KIOSK_ACTIVITY_TTL_SEC:
            kiosk_active = kiosk_activity

    running = bool(m2.get("running"))
    draining = bool(m2.get("draining"))
    queue_depth = int(m2.get("queue_depth") or 0)
    seg_state = str(m2.get("segmenter_state") or "UNKNOWN")
    vision_status = pi_lab.get("vision_status")
    sw_state = str(pi_lab.get("sw_state") or "")
    framing_code = str((framing_active or {}).get("state") or "")

    sources = {
        "m2Connected": m2_ok,
        "running": running,
        "segmenterState": seg_state,
        "visionStatus": vision_status or "unknown",
        "swState": sw_state or None,
        "framingState": framing_code or None,
        "kioskRecording": bool((kiosk_active or {}).get("recording")),
        "kioskTranslating": bool((kiosk_active or {}).get("translating")),
        "kioskSpeaking": bool((kiosk_active or {}).get("speaking")),
    }

    # Priority 1: ERROR
    if not m2_ok:
        return _result("ERROR", "red", "blink_slow", "Mất kết nối nhận dạng", "Dịch vụ M2 :8765 không phản hồi", "error", sources, now)
    if running and vision_status == "offline":
        return _result("ERROR", "red", "blink_slow", "Mất kết nối Vision", "Không thấy máy xử lý hình ảnh khi đang bật phiên", "error", sources, now)
    if m2.get("last_error"):
        return _result("ERROR", "red", "solid", "Lỗi nhận dạng", str(m2["last_error"]), "error", sources, now)
    if sw_state == "FAILED":
        return _result("ERROR", "red", "solid", "Lỗi cập nhật OTA", "Gói model mới bị từ chối, đang giữ bản cũ", "error", sources, now)
    if framing_code in ("ERROR", "LIMIT"):
        return _result("ERROR", "red", "solid", "Lỗi căn khung camera", "Đứng gần tâm khung hình hơn hoặc kiểm tra servo", "error", sources, now)

    # Priority 2: OTA_UPDATING
    if sw_state in ("DOWNLOADING", "DOWNLOADED", "VERIFIED", "UPDATING"):
        return _result("OTA_UPDATING", "purple", "blink_slow", "Đang cập nhật mô hình", "Hệ thống đang tải và kiểm tra gói AI mới", "info", sources, now)

    # Priority 3: FRAMING
    if framing_code in _FRAMING_ACTIVE_DETAILS:
        pattern = "solid" if framing_code == "TRACK" else "blink_fast"
        return _result("FRAMING", "purple", pattern, "Đang căn khung camera", _FRAMING_ACTIVE_DETAILS[framing_code], "info", sources, now)

    # Priority 4: CAPTURING
    if (running and seg_state == "CAPTURING") or bool((kiosk_active or {}).get("recording")):
        detail = "Đang thu âm giọng nói" if (kiosk_active or {}).get("recording") else "Giữ người và hai tay trong khung"
        return _result("CAPTURING", "blue", "solid", "Đang nhận ký hiệu" if running else "Đang nghe", detail, "active", sources, now)

    # Priority 5: PROCESSING
    if (
        draining
        or queue_depth > 0
        or (running and seg_state == "END_PENDING")
        or bool((kiosk_active or {}).get("translating"))
        or bool((kiosk_active or {}).get("speaking"))
    ):
        if (kiosk_active or {}).get("speaking"):
            label, detail = "Đang phát loa", "Đang đọc câu tiếng Việt"
        elif (kiosk_active or {}).get("translating"):
            label, detail = "Đang dịch câu", "ViT5 đang ghép câu tiếng Việt"
        else:
            label, detail = "Đang xử lý", "Đang chốt và nhận dạng đoạn ký"
        return _result("PROCESSING", "blue", "blink_fast", label, detail, "active", sources, now)

    # Priority 6: ALIGN_NEEDED
    if running and seg_state == "UNKNOWN":
        return _result("ALIGN_NEEDED", "yellow", "solid", "Chưa thấy rõ người ký", "Đưa vai và hai tay vào khung", "warn", sources, now)

    # Priority 7: READY
    if (running and seg_state == "READY") or framing_code in ("CENTERED", "LOCKED"):
        detail = "Camera đã khóa góc, bấm bắt đầu ký" if not running else "Bạn có thể bắt đầu ký hiệu tiếp theo"
        return _result("READY", "green", "solid", "Sẵn sàng ký", detail, "ok", sources, now)

    # Priority 8: IDLE
    if idle_mode == "off":
        return _result("IDLE", "off", "off", "Hệ thống sẵn sàng", "Chưa mở phiên nhận dạng", "idle", sources, now)
    return _result("IDLE", "green", "heartbeat", "Hệ thống sẵn sàng", "Chưa mở phiên nhận dạng", "idle", sources, now)


class RgbLedDriver:
    """Thread-safe common-cathode RGB LED driver claiming ONLY GPIO 17/27/22."""

    def __init__(self, *, enabled: bool = True, lgpio_mod: Any = None):
        self._enabled = enabled
        self._lgpio = lgpio_mod
        self._handle: int | None = None
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._mask = 0
        self._pattern = "off"
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if self._enabled:
            if self._lgpio is None:
                import lgpio  # type: ignore[import-not-found]
                self._lgpio = lgpio
            h = self._lgpio.gpiochip_open(0)
            try:
                for pin in RGB_PINS:
                    self._lgpio.gpio_claim_output(h, pin, 0)
            except Exception:
                self._lgpio.gpiochip_close(h)
                raise
            self._handle = h
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()

    def set_state(self, mask: int, pattern: str) -> None:
        with self._lock:
            self._mask = mask
            self._pattern = pattern

    def _write_mask(self, mask: int) -> None:
        if self._handle is None or self._lgpio is None:
            return
        for idx, pin in enumerate(RGB_PINS):
            self._lgpio.gpio_write(self._handle, pin, (mask >> idx) & 1)

    def _loop(self) -> None:
        tick = 0
        last_written = -1
        while not self._stop.is_set():
            with self._lock:
                mask, pattern = self._mask, self._pattern
            if pattern == "off" or mask == 0:
                out = 0
            elif pattern == "solid":
                out = mask
            elif pattern == "blink_fast":
                out = mask if (tick % 4) < 2 else 0  # 2.5 Hz (200ms on / 200ms off)
            elif pattern == "blink_slow":
                out = mask if (tick % 10) < 5 else 0  # 1 Hz (500ms on / 500ms off)
            elif pattern == "heartbeat":
                out = mask if (tick % 40) < 2 else 0  # 200ms pulse every 4.0s
            else:
                out = mask
            if out != last_written:
                self._write_mask(out)
                last_written = out
            tick = (tick + 1) % 400
            self._stop.wait(0.1)

    def close(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=1.0)
        if self._handle is not None and self._lgpio is not None:
            try:
                self._write_mask(0)
            finally:
                for pin in RGB_PINS:
                    try:
                        self._lgpio.gpio_claim_input(self._handle, pin)
                    except Exception:
                        pass
                    try:
                        self._lgpio.gpio_free(self._handle, pin)
                    except Exception:
                        pass
                self._lgpio.gpiochip_close(self._handle)
                self._handle = None


def _fetch_json(url: str, timeout: float = 0.8) -> dict[str, Any] | None:
    try:
        with urlopen(Request(url, method="GET"), timeout=timeout) as resp:
            if resp.status != 200:
                return None
            data = json.load(resp)
            return data if isinstance(data, dict) else None
    except (OSError, URLError, ValueError):
        return None


def _read_json_file(path: str) -> dict[str, Any] | None:
    try:
        with open(path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
            return data if isinstance(data, dict) else None
    except (OSError, ValueError):
        return None


class StatusService:
    """Polls Pi services, resolves unified state, drives RGB LED, and serves HTTP."""

    def __init__(
        self,
        *,
        m2_url: str = DEFAULT_M2_URL,
        pi_lab_url: str = DEFAULT_PI_LAB_URL,
        framing_path: str = DEFAULT_FRAMING_PATH,
        idle_mode: str = "heartbeat",
        led: RgbLedDriver | None = None,
    ):
        self.m2_url = m2_url
        self.pi_lab_url = pi_lab_url
        self.framing_path = framing_path
        self.idle_mode = idle_mode
        self.led = led or RgbLedDriver(enabled=False)
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._kiosk_activity: dict[str, Any] = {}
        self._pi_lab_cache: dict[str, Any] | None = None
        self._last_pi_lab_poll = 0.0
        self._snapshot = resolve_system_state(None, None, None, None, time.time(), m2_ok=True, idle_mode=idle_mode)
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        self.led.start()
        self._thread = threading.Thread(target=self._poll_loop, daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=1.0)
        self.led.close()

    def update_kiosk_activity(self, payload: dict[str, Any]) -> dict[str, Any]:
        now = time.time()
        with self._lock:
            self._kiosk_activity = {
                "recording": bool(payload.get("recording")),
                "translating": bool(payload.get("translating")),
                "speaking": bool(payload.get("speaking")),
                "wsConnected": bool(payload.get("wsConnected", True)),
                "ts": now,
            }
        return self.refresh_once()

    def current_snapshot(self) -> dict[str, Any]:
        with self._lock:
            return dict(self._snapshot)

    def refresh_once(self) -> dict[str, Any]:
        now = time.time()
        m2 = _fetch_json(self.m2_url, timeout=0.6)
        if now - self._last_pi_lab_poll >= 2.0:
            self._pi_lab_cache = _fetch_json(self.pi_lab_url, timeout=0.6)
            self._last_pi_lab_poll = now
        framing = _read_json_file(self.framing_path)
        with self._lock:
            kiosk = dict(self._kiosk_activity) if self._kiosk_activity else None
        resolved = resolve_system_state(
            m2, self._pi_lab_cache, framing, kiosk, now,
            m2_ok=m2 is not None, idle_mode=self.idle_mode,
        )
        with self._lock:
            self._snapshot = resolved
        self.led.set_state(resolved["ledMask"], resolved["ledPattern"])
        return resolved

    def _poll_loop(self) -> None:
        while not self._stop.is_set():
            try:
                self.refresh_once()
            except Exception as exc:
                LOG.warning("Status poll error (%s)", type(exc).__name__)
            self._stop.wait(0.25)


def make_http_server(service: StatusService, host: str = "127.0.0.1", port: int = DEFAULT_PORT) -> ThreadingHTTPServer:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return

        def _send_json(self, code: int, body: dict[str, Any]) -> None:
            raw = json.dumps(body, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self) -> None:
            if self.path.split("?", 1)[0] != "/api/system-status":
                self._send_json(404, {"error": "Not found"})
                return
            self._send_json(200, service.current_snapshot())

        def do_POST(self) -> None:
            if self.path.split("?", 1)[0] != "/api/kiosk-activity":
                self._send_json(404, {"error": "Not found"})
                return
            length = int(self.headers.get("Content-Length") or "0")
            if length < 0 or length > 4096:
                self._send_json(413, {"error": "Payload too large"})
                return
            try:
                data = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
                if not isinstance(data, dict):
                    raise ValueError("Expected JSON object")
            except (UnicodeDecodeError, ValueError):
                self._send_json(400, {"error": "Invalid JSON"})
                return
            snapshot = service.update_kiosk_activity(data)
            self._send_json(200, {"ok": True, "state": snapshot["state"]})

    return ThreadingHTTPServer((host, port), Handler)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s:%(name)s:%(message)s")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=int(os.environ.get("PBL6_STATUS_PORT", DEFAULT_PORT)))
    parser.add_argument("--idle-mode", choices=("heartbeat", "off"), default=os.environ.get("PBL6_LED_IDLE_MODE", "heartbeat"))
    parser.add_argument("--no-gpio", action="store_true", help="Run HTTP aggregator without touching Raspberry Pi GPIO")
    args = parser.parse_args()

    use_gpio = not args.no_gpio and os.path.exists("/dev/gpiochip0")
    if not use_gpio and not args.no_gpio:
        LOG.info("/dev/gpiochip0 not found; running in no-GPIO mode")

    service = StatusService(
        m2_url=os.environ.get("PBL6_M2_STATE_URL", DEFAULT_M2_URL),
        pi_lab_url=os.environ.get("PBL6_PI_LAB_STATE_URL", DEFAULT_PI_LAB_URL),
        framing_path=os.environ.get("PBL6_FRAMING_STATE_PATH", DEFAULT_FRAMING_PATH),
        idle_mode=args.idle_mode,
        led=RgbLedDriver(enabled=use_gpio),
    )
    service.start()
    server = make_http_server(service, port=args.port)

    def shutdown(*_: Any) -> None:
        threading.Thread(target=server.shutdown, daemon=True).start()

    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, shutdown)

    LOG.info("System status LED service listening on 127.0.0.1:%d (gpio=%s)", args.port, use_gpio)
    try:
        server.serve_forever()
    finally:
        server.server_close()
        service.stop()


if __name__ == "__main__":
    main()
