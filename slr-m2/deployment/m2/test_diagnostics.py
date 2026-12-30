"""No camera, Pi, or external services required."""
from types import SimpleNamespace
from unittest.mock import patch

import cv2
from fastapi.testclient import TestClient
import numpy as np
import pytest
from starlette.websockets import WebSocketDisconnect

from deployment.m2.diagnostics import Monitor
from deployment.m2.pose_wire import POSE_FRAME_HEADER, POSE_WS_PATH
from deployment.m2.vision_backend import create_vision_app


def frame():
    xy = np.zeros((1, 50, 2), dtype=np.float32)
    xy[0, 6:8, 1] = 1
    xy[0, [3, 5], 1] = 1  # right arm at rest
    valid = np.ones((1, 50), bool)
    return dict(xy=xy, usable_mask=valid, observed_mask=valid.copy(), imputed_mask=~valid)


def test_coverage_excludes_resting_hand_and_imputed_points():
    m = Monitor()
    a = frame()
    m.observe("a", 0, a, [], .01)
    assert m.latest is None
    m.viewers = 1
    m.observe("a", 0, a, [[0, 2]], .01)
    a["imputed_mask"][0, 8:29] = True
    a["xy"][0, 9, 0] = np.nan
    m.observe("a", .08, a, [], .012)
    data = m.snapshot()
    assert data["hands"] == [False, True]
    assert data["points"][8:29] == [None]*21
    assert data["coverage"] == 50 and data["phase"] == 2
    m.observe("a", .2, frame(), [], .01)
    assert m.snapshot()["gap_ms"] == 200
    assert m.snapshot()["source_gap_ms"] == 120
    m.observe("a", 3.3, frame(), [], .01)
    assert m.snapshot()["active"] == 1
    m.observe("b", 4, frame(), [], .01)
    assert m.snapshot()["phase"] is None
    assert m.snapshot()["active"] == 1
    with patch("deployment.m2.diagnostics.time.monotonic", return_value=m.frames[-1][1]+2):
        assert m.snapshot() == {"state": "waiting"}


def client(enabled=True, peer="127.0.0.1", extractor=None):
    app = create_vision_app(enable_fallback_classifier=False,
                            vision_extractor=extractor or SimpleNamespace(), diagnostics=enabled)

    async def local_app(scope, receive, send):
        await app(dict(scope, client=(peer, 5555)), receive, send)

    return TestClient(local_app, base_url="http://127.0.0.1")


MONITOR = "ws://127.0.0.1/diagnostics/stream"
ORIGIN = {"origin": "http://127.0.0.1"}


def test_disabled_remote_and_cross_origin():
    with client(False) as c:
        assert c.get("/diagnostics").status_code == 404
    with client(peer="192.0.2.1") as c:
        assert c.get("/diagnostics").status_code == 403
        with pytest.raises(WebSocketDisconnect), c.websocket_connect(MONITOR, headers=ORIGIN):
            pass
    with client() as c:
        assert c.get("/diagnostics").status_code == 200
        assert c.get("/diagnostics", headers={"host":"untrusted.example"}).status_code == 403
        with pytest.raises(WebSocketDisconnect), c.websocket_connect(MONITOR, headers={"origin":"https://example.com"}):
            pass


def test_pose_socket_reuses_one_extraction_and_does_not_modify_reply():
    calls = []

    def process(image, run_hands):
        calls.append(run_hands)
        return [[0., 0.]]*8, [1.]*8, None, None, {}, .012

    extractor = SimpleNamespace(process_stream_frame=process, phase_landmarks=lambda *args: frame())
    tcn = SimpleNamespace(push=lambda ts, arrays: [[ts, 2]])
    packet = POSE_FRAME_HEADER.pack(1, 1., 0) + cv2.imencode(".jpg", np.zeros((32,32,3),np.uint8))[1].tobytes()
    with patch("deployment.m1.live_tcn.LiveTCN", return_value=tcn), client(extractor=extractor) as c:
        with c.websocket_connect(MONITOR, headers=ORIGIN) as display:
            display.send_text("next")
            assert display.receive_json() == {"state":"waiting"}
            with c.websocket_connect(POSE_WS_PATH+"?session_id=test&segmenter=front_dtw_v1") as ws:
                ws.send_bytes(packet)
                result = ws.receive_json()
                assert set(result) == {"pose", "visibility", "pose_seconds", "hands_ran", "seq", "front_dtw_v1"}
                assert result["front_dtw_v1"] == [[1., 2]]
                display.send_text("next")
                data = display.receive_json()
                assert data["state"] == "live" and len(data["points"]) == 50
                assert data["pose_ms"] == 12 and data["phase"] == 2
                assert calls == [True]
                assert c.post("/api/vision/pose-reset").status_code == 200
                display.send_text("next")
                assert display.receive_json() == {"state":"waiting"}
