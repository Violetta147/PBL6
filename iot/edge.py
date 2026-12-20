"""Start the split M2 server with telemetry and signed ThingsBoard software updates."""
from __future__ import annotations

import argparse
import ipaddress
import json
import logging
import subprocess
import signal
import threading
from collections import deque
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote

import paho.mqtt.client as mqtt
import requests

from .model_update import HOME, MAX_BYTES, TITLE, Releases, write_atomic

TELEMETRY = "v1/devices/me/telemetry"
ATTRIBUTES = "v1/devices/me/attributes"
SW_KEYS = "sw_title,sw_version,sw_checksum,sw_checksum_algorithm,sw_size"
SYNC_INTERVAL_KEYS = "sync_interval_sec,sync_interval_change_id"
ALLOWED_SYNC_INTERVALS = (30, 60, 120, 300, 600, 900, 1800)
LOG = logging.getLogger("pbl6.edge")


def gateway(host):
    if host is None:
        return "127.0.0.1"
    try:
        address = ipaddress.ip_address(host)
    except (TypeError, ValueError):
        raise ValueError("Expected a private Tailscale IPv4 address") from None
    if not isinstance(address, ipaddress.IPv4Address) or address not in ipaddress.ip_network("100.64.0.0/10"):
        raise ValueError("Expected a private Tailscale IPv4 address")
    return host


def tailscale_address():
    result = subprocess.run(
        ["tailscale", "ip", "-4"], capture_output=True, text=True, timeout=5, check=True
    )
    return gateway(result.stdout.strip())


def can_read_status(peer, trusted):
    try:
        return ipaddress.ip_address(peer) == ipaddress.ip_address(trusted)
    except (TypeError, ValueError):
        return False


def monitor_snapshot(state, vision):
    keys = ("running", "draining", "capture_fps", "pose_fps", "queue_depth", "last_error")
    status = "unknown" if vision is None else "online" if vision else "offline"
    return {**{key: state.get(key) for key in keys}, "vision_status": status}


def offline(status):
    return {"online": False, "edge_status": status, "running": False, "vision_status": "unknown"}


def vision_available(http, base):
    try:
        with http.get(base + "/api/vision/health", allow_redirects=False, timeout=(2, 3)) as response:
            if response.status_code != 200:
                return False
            health = response.json()
            return (isinstance(health, dict) and health.get("status") == "ok"
                    and health.get("role") == "vision_backend" and health.get("schema_version") == "m2.v1")
    except (requests.RequestException, ValueError):
        return False


def fetch_kiosk_m2_state(http, base, fallback):
    try:
        with http.get(base.rstrip("/") + "/api/state", allow_redirects=False, timeout=(1, 1.5)) as response:
            if response.status_code == 200:
                data = response.json()
                if isinstance(data, dict) and "running" in data:
                    return data
    except (requests.RequestException, ValueError):
        pass
    return fallback()


class Measures:
    """Count only events emitted by M2. Never put the event payload on the wire."""

    def __init__(self, path: Path):
        self.path = path
        self.totals = {"session_count": 0, "gloss_count": 0}
        self.samples = deque(maxlen=128)
        if path.exists():
            saved = json.loads(path.read_bytes())
            self.totals = {k: int(saved[k]) for k in self.totals}
            for row in saved.get("pending", []):
                # Keep the allowlist even when reading from disk.
                self.samples.append({"ts": int(row["ts"]),
                                     "values": {"latency_ms": float(row["values"]["latency_ms"])}})
        self.changed = threading.Event()
        self.lock = threading.Lock()
        self.file_lock = threading.Lock()
        self.saved = (self.totals.copy(), list(self.samples))

    def observe(self, event):
        with self.lock:
            if event["type"] == "session_started":
                self.totals["session_count"] += 1
            elif event["type"] == "gloss_result":
                self.totals["gloss_count"] += 1
                seconds = event["gloss"]["timing"]["queue_and_classify_seconds"]
                self.samples.append({"ts": int(event["wall_time"] * 1000),
                                     "values": {"latency_ms": round(seconds * 1000, 1)}})
            elif event["type"] != "session_stopped":
                return
        self.changed.set()

    def checkpoint(self):
        with self.file_lock:
            return self._save()

    def _save(self):
        with self.lock:
            totals = self.totals.copy()
            samples = list(self.samples)
        if (totals, samples) != self.saved:
            write_atomic(self.path, json.dumps({**totals, "pending": samples}, allow_nan=False).encode())
            self.saved = (totals, samples)
        return totals, samples

    def collect(self, state, vision=None):
        totals, samples = self.checkpoint()
        status = ("Đang kiểm tra Vision" if vision is None else "Mất kết nối Vision" if not vision
                  else "Lỗi nhận dạng" if state["last_error"] else "Đang xử lý" if state["draining"]
                  else "Đang nhận dạng" if state["running"] else "Sẵn sàng")
        values = {**totals, "online": True, "edge_status": status, "running": state["running"],
                  "vision_status": "unknown" if vision is None else "online" if vision else "offline",
                  "queue_depth": state["queue_depth"], "recognition_error": bool(state["last_error"]),
                  "last_seen": datetime.now().astimezone().strftime("%H:%M:%S · %d/%m/%Y %z")}
        if state["running"]:
            for key in ("capture_fps", "pose_fps"):
                if state[key] > 0:
                    values[key] = state[key]
        return values, samples

    def sent(self, samples):
        with self.lock:
            for sample in samples:
                if self.samples and self.samples[0] is sample:
                    self.samples.popleft()
        self.checkpoint()


class DeviceAPI:
    """Use the local tunnel or the private ThingsBoard gateway."""

    def __init__(self, token, host="127.0.0.1"):
        port = 18080 if host == "127.0.0.1" else 28080
        self.base = f"http://{host}:{port}/api/v1/" + quote(token, safe="") + "/"
        self.http = requests.Session()
        self.http.trust_env = False

    def assigned(self):
        with self.http.get(self.base + "attributes", params={"sharedKeys": SW_KEYS},
                           timeout=(3, 8), allow_redirects=False) as r:
            if r.status_code != 200:
                raise ConnectionError("Cannot read assigned release")
            attrs = r.json().get("shared", {})
        if not attrs.get("sw_title"):
            return None
        if attrs["sw_title"] != TITLE or attrs.get("sw_checksum_algorithm") != "SHA256":
            raise ValueError("Unexpected software title or checksum type")
        size = int(attrs["sw_size"])
        if not 64 < size <= MAX_BYTES:
            raise ValueError("Invalid software size")
        return {"version": attrs["sw_version"], "checksum": attrs["sw_checksum"].lower(), "size": size}

    def download(self, release):
        params = {"title": TITLE, "version": release["version"]}
        with self.http.get(self.base + "software", params=params, stream=True,
                           timeout=(5, 45), allow_redirects=False) as r:
            if r.status_code != 200:
                raise ConnectionError("Package unavailable")
            data = bytearray()
            for block in r.iter_content(65536):
                data.extend(block)
                if len(data) > release["size"]:
                    raise ValueError("Unexpected software size")
        if len(data) != release["size"]:
            raise ConnectionError("Incomplete download")
        return bytes(data)

    def assigned_sync_interval(self):
        with self.http.get(self.base + "attributes", params={"sharedKeys": SYNC_INTERVAL_KEYS},
                           timeout=(3, 8), allow_redirects=False) as r:
            if r.status_code != 200:
                raise ConnectionError("Cannot read sync interval")
            attrs = r.json().get("shared", {})
        raw_sec = attrs.get("sync_interval_sec")
        change_id = attrs.get("sync_interval_change_id")
        if raw_sec is None or not isinstance(change_id, str) or not change_id.strip():
            return None
        try:
            sec = int(raw_sec)
        except (TypeError, ValueError):
            return None
        if sec not in ALLOWED_SYNC_INTERVALS:
            return None
        return {"sec": sec, "change_id": change_id.strip()}


class Edge:
    def __init__(self, folder, config, kiosk_m2_url=None, sync_timer_dropin=None, sync_timer_unit="pbl6-conversation-sync.timer"):
        self.store = Releases(folder / "models", bytes.fromhex(config["public_key"]))
        self.measures = Measures(folder / "counts.json")
        self.host = gateway(config.get("tailscale_ip"))
        self.api = DeviceAPI(config["token"], self.host)
        self.kiosk_m2_url = kiosk_m2_url
        self.m2_http = requests.Session()
        self.m2_http.trust_env = False
        self.sync_timer_dropin = Path(sync_timer_dropin) if sync_timer_dropin else None
        self.sync_timer_unit = sync_timer_unit
        self.sync_state_path = folder / "sync-interval.json"
        self.sync_state = None
        if self.sync_state_path.exists():
            try:
                self.sync_state = json.loads(self.sync_state_path.read_bytes())
            except (OSError, ValueError):
                self.sync_state = None
        self.stop = threading.Event()
        self.check = threading.Event()
        self.mqtt = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=config["id"])
        self.mqtt.username_pw_set(config["token"])
        self.mqtt.max_queued_messages_set(48)
        self.mqtt.reconnect_delay_set(1, 30)
        self.mqtt.will_set(TELEMETRY, json.dumps(offline("Mất kết nối")), qos=1)
        self.mqtt.on_connect = self.connected
        self.mqtt.on_message = lambda *_: self.check.set()
        self.status = "Chưa cập nhật"
        self.confirm = True
        self.sync_confirm = True
        self.threads = []
        self.vision = None
        self.monitor_server = None

    def current_m2_state(self):
        if self.kiosk_m2_url:
            return fetch_kiosk_m2_state(self.m2_http, self.kiosk_m2_url, self.manager.snapshot)
        return self.manager.snapshot()

    def connected(self, client, userdata, flags, code, properties):
        if code.is_failure:
            LOG.warning("MQTT connection rejected (%s)", code)
            return
        client.subscribe(ATTRIBUTES, qos=1)
        self.confirm = True
        self.sync_confirm = True
        self.measures.changed.set()
        self.check.set()

    def send_attributes(self, values):
        if not self.mqtt.is_connected():
            return False
        receipt = self.mqtt.publish(ATTRIBUTES, json.dumps(values, allow_nan=False), qos=1)
        if receipt.rc != mqtt.MQTT_ERR_SUCCESS:
            return False
        receipt.wait_for_publish(timeout=4)
        return receipt.is_published()

    def send(self, values):
        if not self.mqtt.is_connected():
            return False
        receipt = self.mqtt.publish(TELEMETRY, json.dumps(values, allow_nan=False), qos=1)
        if receipt.rc != mqtt.MQTT_ERR_SUCCESS:
            return False
        receipt.wait_for_publish(timeout=4)
        return receipt.is_published()

    def identity(self):
        model = self.controller.bone_classifier.identity
        return {
            "current_sw_title": TITLE,
            "current_sw_version": model.get("sw_version", "unknown"),
            "model_id": model.get("model_id", TITLE),
            "model_sha256": model.get("onnx_sha256", ""),
            "ota_status": self.status,
        }

    def report(self, stage, label):
        self.status = label
        ident = self.identity()
        LOG.info("OTA %s · %s (version=%s, model=%s)", stage, label, ident["current_sw_version"], ident["model_id"])
        self.send({**ident, "sw_state": stage})

    def monitor_vision(self):
        with requests.Session() as http:
            http.trust_env = False
            while not self.stop.is_set():
                available = vision_available(http, self.controller.vision_backend_url)
                if available != self.vision:
                    self.vision = available
                    self.measures.changed.set()
                self.stop.wait(10)

    def telemetry(self):
        while not self.stop.is_set():
            self.measures.changed.clear()
            state = self.current_m2_state()
            try:
                values, samples = self.measures.collect(state, self.vision)
                if self.mqtt.is_connected():
                    if samples and self.send(samples):
                        self.measures.sent(samples)
                    if not self.stop.is_set():
                        self.send({**values, **self.identity()})
            except (OSError, RuntimeError, ValueError) as exc:
                LOG.warning("Telemetry retry (%s)", type(exc).__name__)
            if not self.stop.is_set():
                self.measures.changed.wait(2 if state["running"] else 15)

    def update(self):
        release = self.api.assigned()
        if not release or release == self.store.active:
            if self.store.failed and release != self.store.failed:
                self.store.clear_failure()
            if release and (self.confirm or self.status not in ("Thành công", "Đã cài")):
                self.report("UPDATED", "Đã cài")
                self.confirm = False
            elif not release and not self.store.recovered:
                self.status = "Đã cài" if self.store.active else "Chưa cập nhật"
            return
        if release == self.store.failed:
            return
        if self.busy():
            self.status = "Chờ hết phiên"
            return
        self.report("DOWNLOADING", "Đang tải")
        data = self.api.download(release)
        self.report("DOWNLOADED", "Đã tải")
        try:
            candidate = self.store.prepare(release, data)
        except Exception as exc:
            LOG.warning("Model rejected (%s)", type(exc).__name__)
            self.store.reject(release)
            self.report("FAILED", "Giữ bản cũ")
            return
        self.report("VERIFIED", "Đã kiểm tra")
        if self.stop.is_set() or release != self.api.assigned():
            self.status = "Đã hủy"
            return
        self.report("UPDATING", "Đang chuyển")
        if not self.store.activate(self.manager, self.controller, release, candidate):
            self.status = "Chờ hết phiên"
            return
        self.report("UPDATED", "Thành công")
        self.confirm = False
        self.store.prune()

    def busy(self):
        state = self.current_m2_state()
        return state["running"] or state["draining"] or state["queue_depth"]

    def apply_sync_interval(self):
        desired = self.api.assigned_sync_interval()
        if not desired:
            return
        already = (
            isinstance(self.sync_state, dict)
            and self.sync_state.get("change_id") == desired["change_id"]
            and self.sync_state.get("sec") == desired["sec"]
        )
        if already:
            if self.sync_confirm and self.send_attributes({
                "sync_interval_applied_sec": self.sync_state["sec"],
                "sync_interval_applied_change_id": self.sync_state["change_id"],
                "sync_interval_applied_at": self.sync_state["applied_at"],
            }):
                self.sync_confirm = False
            return
        if self.sync_timer_dropin is not None:
            content = f"[Timer]\nOnUnitInactiveSec=\nOnUnitInactiveSec={desired['sec']}s\n"
            write_atomic(self.sync_timer_dropin, content.encode("utf-8"))
            subprocess.run(["systemctl", "--user", "daemon-reload"], timeout=8, check=True)
        applied = {
            "sec": desired["sec"],
            "change_id": desired["change_id"],
            "applied_at": datetime.now().astimezone().isoformat(),
        }
        write_atomic(self.sync_state_path, json.dumps(applied).encode("utf-8"))
        self.sync_state = applied
        LOG.info("Sync interval applied: %ss", desired["sec"])
        if self.send_attributes({
            "sync_interval_applied_sec": applied["sec"],
            "sync_interval_applied_change_id": applied["change_id"],
            "sync_interval_applied_at": applied["applied_at"],
        }):
            self.sync_confirm = False

    def updates(self):
        while not self.stop.is_set():
            self.check.wait(3 if self.status == "Chờ hết phiên" else 60)
            self.check.clear()
            if not self.mqtt.is_connected() or self.stop.is_set():
                continue
            try:
                if self.store.recovered:
                    self.report("FAILED", "Đã khôi phục")
                    self.store.recovered = False
                if not (self.status == "Chờ hết phiên" and self.busy()):
                    self.update()
                self.apply_sync_interval()
            except (requests.RequestException, ConnectionError) as exc:
                LOG.warning("Cannot reach ThingsBoard (%s)", type(exc).__name__)
                self.status = "Chờ kết nối"
            except Exception as exc:
                # Never log a transport error URL, which may include the device token.
                LOG.warning("OTA retry (%s)", type(exc).__name__)
                self.report("FAILED", "Sẽ thử lại")

    def start(self, manager, controller):
        self.manager, self.controller = manager, controller
        if self.store.active:
            self.status = "Đã cài"
        if self.store.failed:
            self.status = "Giữ bản cũ"
        if self.host != "127.0.0.1":
            edge = self

            class StatusHandler(BaseHTTPRequestHandler):
                def send_json(self, code, values):
                    data = json.dumps(values, allow_nan=False).encode("utf-8")
                    self.send_response(code)
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)

                def do_GET(self):
                    if not can_read_status(self.client_address[0], edge.host):
                        self.send_json(403, {"error": "forbidden"})
                    elif self.path != "/api/state":
                        self.send_json(404, {"error": "not found"})
                    else:
                        self.send_json(200, monitor_snapshot(edge.current_m2_state(), edge.vision))

                def do_POST(self):
                    self.send_json(405, {"error": "method not allowed"})

                def log_message(self, format, *args):
                    LOG.info("Monitor request from %s", self.client_address[0])

            self.monitor_server = ThreadingHTTPServer(
                (tailscale_address(), 18766), StatusHandler
            )
            self.monitor_server.daemon_threads = True
            monitor_thread = threading.Thread(
                target=self.monitor_server.serve_forever, name="monitor-status", daemon=True
            )
            monitor_thread.start()
            self.threads.append(monitor_thread)
        port = 11883 if self.host == "127.0.0.1" else 21883
        self.mqtt.connect_async(self.host, port=port, keepalive=30)
        self.mqtt.loop_start()
        for target in (self.monitor_vision, self.telemetry, self.updates):
            thread = threading.Thread(target=target, daemon=True, name=target.__name__)
            thread.start()
            self.threads.append(thread)

    def close(self):
        self.stop.set()
        self.measures.changed.set()
        self.check.set()
        if self.monitor_server:
            self.monitor_server.shutdown()
            self.monitor_server.server_close()
        for thread in self.threads:
            thread.join(timeout=5)
        try:
            self.measures.checkpoint()
        finally:
            try:
                self.send(offline("Đã dừng"))
            finally:
                self.mqtt.disconnect()
                self.mqtt.loop_stop()
                self.api.http.close()
                self.m2_http.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--folder", type=Path, default=HOME / "iot-laptop")
    parser.add_argument("--vision", default="http://127.0.0.1:18767")
    parser.add_argument("--kiosk-m2", default=None)
    parser.add_argument(
        "--sync-timer-dropin",
        type=Path,
        default=Path.home() / ".config/systemd/user/pbl6-conversation-sync.timer.d/20-thingsboard-interval.conf",
    )
    parser.add_argument("--sync-timer-unit", default="pbl6-conversation-sync.timer")
    parser.add_argument("--port", type=int, default=18765)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    config = json.loads((args.folder / "device.json").read_bytes())
    edge = Edge(
        args.folder,
        config,
        kiosk_m2_url=args.kiosk_m2,
        sync_timer_dropin=args.sync_timer_dropin,
        sync_timer_unit=args.sync_timer_unit,
    )
    model = edge.store.boot()
    from deployment.m2.remote_clients import SplitClassifierClient
    from deployment.m2.server import create_app
    import uvicorn
    import socket

    controller = SplitClassifierClient(args.vision, bone_classifier=model, mode="pi-split",
                                       fallback_threshold_seconds=0)
    app = create_app(inference_mode="pi-split", vision_backend_url=args.vision,
                     runtime_controller=controller, measure_pose=True, event_listener=edge.measures.observe)
    # Uvicorn re-raises the stop signal after shutdown. Let finally publish offline.
    previous_term = signal.signal(signal.SIGTERM, signal.default_int_handler)
    try:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", args.port))
            edge.start(app.state.manager, controller)
            server = uvicorn.Server(uvicorn.Config(app, access_log=False))
            server.run(sockets=[sock])
    except KeyboardInterrupt:
        pass
    finally:
        signal.signal(signal.SIGTERM, previous_term)
        if edge.threads:
            edge.close()
        controller.close()


if __name__ == "__main__":
    main()
