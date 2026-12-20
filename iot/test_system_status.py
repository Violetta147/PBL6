"""Unit tests for CONNECT (+) unified system status & RGB LED driver."""
from __future__ import annotations

import json
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from iot.system_status import (  # noqa: E402
    COLOR_MASKS,
    RGB_PINS,
    RgbLedDriver,
    StatusService,
    make_http_server,
    resolve_system_state,
)


class FakeLgpio:
    def __init__(self):
        self.opened = False
        self.closed = False
        self.claimed_out: list[int] = []
        self.claimed_in: list[int] = []
        self.freed: list[int] = []
        self.writes: list[tuple[int, int]] = []

    def gpiochip_open(self, chip: int) -> int:
        assert chip == 0
        self.opened = True
        return 7

    def gpio_claim_output(self, h: int, pin: int, level: int) -> None:
        assert h == 7 and level == 0
        self.claimed_out.append(pin)

    def gpio_write(self, h: int, pin: int, level: int) -> None:
        assert h == 7
        self.writes.append((pin, level))

    def gpio_claim_input(self, h: int, pin: int) -> None:
        assert h == 7
        self.claimed_in.append(pin)

    def gpio_free(self, h: int, pin: int) -> None:
        assert h == 7
        self.freed.append(pin)

    def gpiochip_close(self, h: int) -> None:
        assert h == 7
        self.closed = True


class TestResolveSystemState(unittest.TestCase):
    def test_all_eight_priorities(self):
        now = 1000.0
        # 8. IDLE
        s = resolve_system_state({"running": False}, {"vision_status": "online"}, None, None, now)
        self.assertEqual((s["state"], s["ledColor"], s["ledPattern"]), ("IDLE", "green", "heartbeat"))
        s_off = resolve_system_state({"running": False}, None, None, None, now, idle_mode="off")
        self.assertEqual((s_off["state"], s_off["ledMask"], s_off["ledPattern"]), ("IDLE", 0, "off"))

        # 7. READY
        s = resolve_system_state({"running": True, "segmenter_state": "READY"}, {"vision_status": "online"}, None, None, now)
        self.assertEqual((s["state"], s["ledColor"], s["ledMask"]), ("READY", "green", COLOR_MASKS["green"]))

        # 6. ALIGN_NEEDED
        s = resolve_system_state({"running": True, "segmenter_state": "UNKNOWN"}, {"vision_status": "online"}, None, None, now)
        self.assertEqual((s["state"], s["ledColor"], s["ledMask"]), ("ALIGN_NEEDED", "yellow", COLOR_MASKS["yellow"]))

        # 5. PROCESSING (draining / translating / speaking)
        s = resolve_system_state({"running": True, "segmenter_state": "READY", "draining": True}, None, None, None, now)
        self.assertEqual((s["state"], s["ledColor"], s["ledPattern"]), ("PROCESSING", "blue", "blink_fast"))
        s = resolve_system_state({"running": False}, None, None, {"speaking": True, "ts": now - 1.0}, now)
        self.assertEqual((s["state"], s["ledColor"], s["ledPattern"]), ("PROCESSING", "blue", "blink_fast"))

        # 4. CAPTURING
        s = resolve_system_state({"running": True, "segmenter_state": "CAPTURING"}, None, None, None, now)
        self.assertEqual((s["state"], s["ledColor"], s["ledPattern"]), ("CAPTURING", "blue", "solid"))

        # 3. FRAMING
        s = resolve_system_state({"running": False}, None, {"state": "MOVE_CLOSER", "ts": now - 1.0}, None, now)
        self.assertEqual((s["state"], s["ledColor"], s["ledPattern"]), ("FRAMING", "purple", "blink_fast"))

        # 2. OTA_UPDATING
        s = resolve_system_state({"running": True, "segmenter_state": "READY"}, {"sw_state": "DOWNLOADING"}, None, None, now)
        self.assertEqual((s["state"], s["ledColor"], s["ledPattern"]), ("OTA_UPDATING", "purple", "blink_slow"))

        # 1. ERROR
        s = resolve_system_state(None, None, None, None, now, m2_ok=False)
        self.assertEqual((s["state"], s["ledColor"], s["ledPattern"]), ("ERROR", "red", "blink_slow"))
        s = resolve_system_state({"running": False}, {"sw_state": "FAILED"}, None, None, now)
        self.assertEqual((s["state"], s["ledColor"], s["ledPattern"]), ("ERROR", "red", "solid"))

    def test_precedence_and_ttl_expiry(self):
        now = 2000.0
        # ERROR beats CAPTURING
        s = resolve_system_state(
            {"running": True, "segmenter_state": "CAPTURING", "last_error": "boom"},
            None, None, None, now,
        )
        self.assertEqual(s["state"], "ERROR")

        # Stale framing (> 5s) and stale kiosk activity (> 6s) expire back to IDLE
        s = resolve_system_state(
            {"running": False},
            None,
            {"state": "TRACK", "ts": now - 5.1},
            {"speaking": True, "ts": now - 6.1},
            now,
        )
        self.assertEqual(s["state"], "IDLE")


class TestLedDriverAndHttp(unittest.TestCase):
    def test_led_claims_only_rgb_pins_and_restores_input_on_close(self):
        fake = FakeLgpio()
        drv = RgbLedDriver(enabled=True, lgpio_mod=fake)
        drv.start()
        drv.set_state(COLOR_MASKS["purple"], "solid")
        time.sleep(0.15)
        drv.close()

        self.assertTrue(fake.opened and fake.closed)
        self.assertEqual(tuple(fake.claimed_out), RGB_PINS)
        self.assertEqual(set(fake.claimed_in), set(RGB_PINS))
        self.assertEqual(set(fake.freed), set(RGB_PINS))
        # Ensure servo (12, 13) and I2S speaker (18, 19, 21) are never touched
        touched = set(fake.claimed_out) | set(fake.claimed_in) | {p for p, _ in fake.writes}
        self.assertTrue(touched.isdisjoint({12, 13, 18, 19, 21}))

    def test_http_get_and_post_kiosk_activity(self):
        with tempfile.TemporaryDirectory() as td:
            framing_file = Path(td) / "framing.json"
            framing_file.write_text(json.dumps({"state": "CENTERED", "ts": time.time()}), encoding="utf-8")
            svc = StatusService(
                m2_url="http://127.0.0.1:1/unreachable",
                pi_lab_url="http://127.0.0.1:1/unreachable",
                framing_path=str(framing_file),
            )
            srv = make_http_server(svc, port=0)
            port = srv.server_address[1]
            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            try:
                req = Request(
                    f"http://127.0.0.1:{port}/api/kiosk-activity",
                    data=json.dumps({"translating": True}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urlopen(req, timeout=2) as r:
                    self.assertEqual(r.status, 200)
                with urlopen(f"http://127.0.0.1:{port}/api/system-status", timeout=2) as r:
                    body = json.load(r)
                    self.assertTrue(body["available"])
                    self.assertEqual(body["state"], "ERROR")  # M2 unreachable takes Priority 1
            finally:
                srv.shutdown()
                srv.server_close()
                svc.stop()


if __name__ == "__main__":
    unittest.main()
