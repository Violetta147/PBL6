import json
from types import SimpleNamespace

import pytest
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from iot.edge import DeviceAPI, Edge, Measures, can_read_status, fetch_kiosk_m2_state, gateway, monitor_snapshot, vision_available
from iot.model_update import BUNDLE, FACTORY, Releases, digest, extract_c1_pair_bundle, header


def test_private_gateway():
    assert DeviceAPI("test", gateway(None)).base == "http://127.0.0.1:18080/api/v1/test/"
    assert DeviceAPI("test", gateway("100.109.58.58")).base == "http://100.109.58.58:28080/api/v1/test/"
    for host in ("example.com", "192.168.1.1", "8.8.8.8", "", "::1"):
        with pytest.raises(ValueError):
            gateway(host)


def test_read_only_status_accepts_only_homelab_tailnet_address():
    assert can_read_status("100.109.58.58", "100.109.58.58")
    assert not can_read_status("100.87.250.92", "100.109.58.58")
    assert not can_read_status("127.0.0.1", "100.109.58.58")
    assert not can_read_status("not-an-address", "100.109.58.58")


@pytest.mark.parametrize(("vision", "status"), [(None, "unknown"), (True, "online"), (False, "offline")])
def test_monitor_snapshot_excludes_sign_content_and_configuration(vision, status):
    assert monitor_snapshot({
        "running": False, "draining": False, "capture_fps": 0.0, "pose_fps": 0.0,
        "queue_depth": 0, "last_error": None, "utterances": ["private sentence"],
        "config": {"threshold": 0.2},
    }, vision) == {
        "running": False, "draining": False, "capture_fps": 0.0, "pose_fps": 0.0,
        "queue_depth": 0, "last_error": None, "vision_status": status,
    }


def test_signed_switch_recovery_and_bad_packages(tmp_path):
    key = Ed25519PrivateKey.generate()
    store = Releases(tmp_path, key.public_key().public_bytes_raw())
    version = "test.1"
    model = (BUNDLE / "slgcn_07b.onnx").read_bytes()
    data = key.sign(header(version, model)) + model
    release = dict(version=version, checksum=digest(data), size=len(data))
    with pytest.raises(ValueError, match="checksum"):
        store.prepare(release, data[:-1])
    with pytest.raises(InvalidSignature):
        store.prepare(dict(release, version="test.2"), data)
    candidate = store.prepare(release, data)
    from deployment.m2.pipeline import LiveSessionManager, load_frozen_config
    manager = LiveSessionManager(classifier_fn=lambda *_: None, config=load_frozen_config())
    controller = SimpleNamespace(bone_classifier=None)
    manager.start_manual_session()
    assert not store.activate(manager, controller, release, candidate)
    assert controller.bone_classifier is None and not store.pointer.exists()
    manager.stop_session()
    assert store.activate(manager, controller, release, candidate)
    assert controller.bone_classifier.identity["sw_version"] == version
    assert store.boot().identity["onnx_sha256"] == digest(model)
    store.package(release["checksum"]).write_bytes(b"broken")
    assert store.boot().identity["sw_version"] == FACTORY
    assert store.recovered and store.failed == release


def test_telemetry_keeps_counts_and_drops_content(tmp_path):
    path = tmp_path / "counts.json"
    measures = Measures(path)
    measures.observe({"type": "session_started", "session_id": "secret"})
    measures.observe({"type": "gloss_result", "wall_time": 1,
                      "gloss": {"raw": "secret", "timing": {"queue_and_classify_seconds": 0.25}}})
    state = dict(running=False, draining=False, last_error="secret", queue_depth=0)
    values, samples = measures.collect(state)
    assert "secret" not in json.dumps([values, samples])
    assert samples == [{"ts": 1000, "values": {"latency_ms": 250}}]
    assert "secret" not in path.read_text()
    measures = Measures(path)
    restored = measures.collect(state)[1]
    assert restored == samples
    measures.sent(restored)
    assert not Measures(path).collect(state)[1]
    assert not measures.collect(state)[1]
    assert Measures(path).totals == {"session_count": 1, "gloss_count": 1}


def test_offline_queue_stays_bounded_and_ack_does_not_erase_new_data(tmp_path):
    path = tmp_path / "counts.json"
    path.write_text('{"session_count":2,"gloss_count":4}')
    measures = Measures(path)
    for i in range(129):
        measures.observe({"type": "gloss_result", "wall_time": i,
                          "gloss": {"timing": {"queue_and_classify_seconds": 0.1}}})
    totals, batch = measures.checkpoint()
    assert totals == {"session_count": 2, "gloss_count": 133}
    assert len(batch) == 128 and batch[0]["ts"] == 1000
    measures.observe({"type": "gloss_result", "wall_time": 130,
                      "gloss": {"timing": {"queue_and_classify_seconds": 0.2}}})
    measures.sent(batch)
    assert Measures(path).checkpoint()[1] == [{"ts": 130000, "values": {"latency_ms": 200}}]


def test_confirm_after_reconnect_without_downloading():
    release = {"version": "test"}
    reports = []
    edge = SimpleNamespace(api=SimpleNamespace(assigned=lambda: release),
                           store=SimpleNamespace(active=release, failed=None),
                           status="Chờ kết nối", confirm=True,
                           report=lambda stage, label: reports.append(stage))
    Edge.update(edge)
    assert reports == ["UPDATED"] and not edge.confirm


def test_vision_status_distinguishes_service_from_edge(tmp_path):
    from unittest.mock import MagicMock
    import requests

    measures = Measures(tmp_path / "counts.json")
    state = dict(running=False, draining=False, last_error=None, queue_depth=0)
    http = MagicMock()
    response = http.get.return_value.__enter__.return_value
    response.status_code = 200
    response.json.return_value = {"status": "ok"}
    assert not vision_available(http, "http://localhost")
    response.json.return_value.update(role="vision_backend", schema_version="m2.v1")
    assert vision_available(http, "http://localhost")
    http.get.side_effect = requests.Timeout()
    assert not vision_available(http, "http://localhost")
    for vision, label in [(None, "Đang kiểm tra Vision"), (False, "Mất kết nối Vision"), (True, "Sẵn sàng")]:
        values, _ = measures.collect(state, vision)
        assert values["online"] and values["edge_status"] == label


def test_fetch_kiosk_m2_state_falls_back_when_offline():
    from unittest.mock import MagicMock
    import requests

    http = MagicMock()
    response = http.get.return_value.__enter__.return_value
    response.status_code = 200
    response.json.return_value = {"running": True, "draining": False, "capture_fps": 24.5, "pose_fps": 22.0, "queue_depth": 1, "last_error": None}
    assert fetch_kiosk_m2_state(http, "http://127.0.0.1:8765", lambda: {"running": False})["capture_fps"] == 24.5
    http.get.side_effect = requests.Timeout()
    assert fetch_kiosk_m2_state(http, "http://127.0.0.1:8765", lambda: {"running": False}) == {"running": False}


def test_apply_sync_interval_writes_dropin_and_confirms_on_reconnect(tmp_path, monkeypatch):
    from unittest.mock import MagicMock
    import subprocess

    dropin = tmp_path / "pbl6-conversation-sync.timer.d" / "20-thingsboard-interval.conf"
    reloads = []
    monkeypatch.setattr(subprocess, "run", lambda cmd, **kw: reloads.append(cmd))
    published = []
    edge = SimpleNamespace(
        api=SimpleNamespace(assigned_sync_interval=lambda: {"sec": 120, "change_id": "chg-1"}),
        sync_timer_dropin=dropin,
        sync_timer_unit="pbl6-conversation-sync.timer",
        sync_state_path=tmp_path / "sync-interval.json",
        sync_state=None,
        sync_confirm=True,
        send_attributes=lambda payload: published.append(payload) or True,
    )
    Edge.apply_sync_interval(edge)
    assert "OnUnitInactiveSec=120s" in dropin.read_text(encoding="utf-8")
    assert len(reloads) == 1
    assert published[-1]["sync_interval_applied_sec"] == 120
    assert published[-1]["sync_interval_applied_change_id"] == "chg-1"
    assert edge.sync_confirm is False

    # Reconnect re-confirms without rewriting drop-in or reloading systemd.
    edge.sync_confirm = True
    Edge.apply_sync_interval(edge)
    assert len(reloads) == 1
    assert len(published) == 2


def test_extract_c1_pair_bundle_rejects_traversal_and_accepts_valid_pair(tmp_path):
    import io, tarfile

    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tf:
        for name, data in [("c1_joint.onnx", b"j"), ("c1_joint_motion.onnx", b"jm")]:
            info = tarfile.TarInfo(name)
            info.size = len(data)
            tf.addfile(info, io.BytesIO(data))
    out = extract_c1_pair_bundle(buf.getvalue(), tmp_path)
    assert out["c1_joint.onnx"].read_bytes() == b"j"
    assert out["c1_joint_motion.onnx"].read_bytes() == b"jm"

    bad = io.BytesIO()
    with tarfile.open(fileobj=bad, mode="w:gz") as tf:
        info = tarfile.TarInfo("../evil.onnx")
        info.size = 1
        tf.addfile(info, io.BytesIO(b"x"))
    with pytest.raises(ValueError, match="Unsupported"):
        extract_c1_pair_bundle(bad.getvalue(), tmp_path)
