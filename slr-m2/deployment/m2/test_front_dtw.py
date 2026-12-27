"""Streaming TCN regression tests and optional end-to-end C1 video replay."""
import json
import os
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlsplit

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from deployment.m1.common import DEFAULT_BUNDLE, ROOT
from deployment.m1.live_tcn import KEYS, LiveTCN
from deployment.m1.front_dtw_v1.features import stream_features
from deployment.m1.phase_segmenter import PhaseArms, PhaseSegmenter
from deployment.m2.remote_clients import RemotePoseClient, SplitClassifierClient
from deployment.m2.server import create_app
from deployment.m2.pipeline import PoseRateLimit
from deployment.m2.vision_backend import create_vision_app

WORKSPACE = Path(os.environ.get("PBL6_REPLAY_ROOT", ROOT.parents[2]))


@pytest.mark.parametrize("limit", [None, 20, 15, 10])
def test_camera_pose_limit(limit):
    gate = PoseRateLimit(limit)
    timestamps = [0.137 + i / 25 for i in range(250)]
    kept = [t for t in timestamps if gate.accept(t)]
    assert len(kept) == (limit or 25) * 10
    assert kept[0] == timestamps[0]
    slow = PoseRateLimit(limit)
    assert all(slow.accept(i/8) for i in range(20))


def test_simulation_timing():
    normal = PoseRateLimit()
    assert normal.simulate(1.0) == (0., False)
    gate = PoseRateLimit(20, 160, 240)
    delays, lost = zip(*(gate.simulate(i/25) for i in range(150)))
    assert min(delays) >= 0 and max(delays) <= .160 and len(set(delays)) > 1
    assert [i for i, v in enumerate(lost) if v] == list(range(25, 31)) + list(range(100, 106))
    assert gate.loss_frames == 12


def test_switch_live_limit_without_restarting_camera():
    from unittest.mock import Mock
    frame = np.zeros((32, 32, 3), np.uint8)
    camera = Mock()
    camera.read.return_value = (True, frame)
    app = create_app(classifier_fn=lambda *args: {}, inference_mode="pi-split",
                     learned_segmentation=True, pose_provider=lambda *a, **kw: (
        [[0., 0., 0.]] * 8, [0.] * 8, []))
    with TestClient(app) as api, patch.object(app.state.manager, "_open_capture", return_value=camera) as opened:
        assert api.post("/api/session/start", json={"pose_fps_limit": 12}).status_code == 422
        info = api.post("/api/session/start", json={"pose_fps_limit": 20}).json()
        assert info["state"]["pose_fps_limit"] == 20
        sid = info["session_id"]
        for limit in (15, 10, None):
            payload = {"session_id": sid, "pose_fps_limit": limit, "jitter_ms": 60, "loss_ms": 80}
            assert api.post("/api/session/pose-limit", json=payload).status_code == 200
            assert api.get("/api/state").json()["pose_fps_limit"] == limit
        assert api.post("/api/session/pose-limit", json={**payload, "session_id": "old"}).status_code == 409
        assert api.post("/api/session/stop").status_code == 200
        opened.assert_called_once()


def decode(phases):
    decoder = PhaseSegmenter()
    events = []
    for i, p in enumerate(phases):
        events.extend(decoder.feed((i+5)/25, PhaseArms(["rest", "rest"], [[i/25, p]])))
    return [e for e in events + decoder.finish() if "status" in e]


@pytest.mark.parametrize("unknown", [-1, -2])
def test_ready_retained_without_crediting_missing_onset(unknown):
    rest = [0]*15
    gap = [unknown]*6
    assert not decode(rest + [2]*5 + gap + [2]*6 + rest)
    event, = decode(rest + gap + [2]*15 + rest)
    assert event["movement_start"] == pytest.approx(21/25)
    assert event["status"] == "complete"
    assert not decode(rest + [unknown]*14 + [2]*20 + rest)
    assert not decode([0]*4 + gap + [2]*20 + rest)


def test_adaptive_delivery_requires_two_reliable_endpoints():
    mask = np.ones((1, 50), bool)
    frame = dict(xy=np.zeros((1, 50, 2), np.float32), usable_mask=mask,
                 observed_mask=mask, imputed_mask=~mask)
    missing = dict(frame, xy=np.full_like(frame["xy"], np.nan),
                   observed_mask=~mask, usable_mask=~mask)

    def gap_phases(period, endpoint, gap=.2):
        model = LiveTCN()
        ticks = []
        for t in np.arange(0, .801, period):
            ticks.extend(model.push(float(t), frame))
        ticks.extend(model.push(.8+gap, endpoint))
        for t in (1.3, 1.4, 1.5):
            ticks.extend(model.push(t, frame))
        return [p for t, p in ticks if .801 < t < .8+gap-.001]

    assert min(gap_phases(.1, frame)) >= 0
    assert set(gap_phases(.04, frame)) == {-2}
    assert set(gap_phases(.1, missing)) == {-1}
    assert set(gap_phases(.1, frame, .36)) == {-2}


def test_hold_context_and_loss():
    event, = decode([0]*15 + [1]*6 + [2]*22 + [-1]*2 + [2]*90 + [3]*8 + [0]*30)
    assert event["status"] == "complete"
    assert event["start"] == pytest.approx(.3)
    assert event["end"] == pytest.approx(143/25 + .2)
    assert event["finalized_at"] >= event["end"] + .2
    assert not decode([0]*100)
    assert decode([0]*15 + [1]*16 + [3]*9 + [0]*15)[0]["reason"] == "no_sign_phase"
    assert decode([0]*15 + [2]*17 + [-1]*16 + [0]*15)[0]["reason"] == "tracking_loss"
    assert decode([0]*15 + [2]*17)[0]["reason"] == "end_of_file"
    assert len(decode(([0]*15 + [2]*22 + [0]*15)*2)) == 2


def test_stream_matches_full_graph_and_resets():
    sample = ROOT / "outputs/sample_014159_landmarks.npz"
    if not sample.exists():
        pytest.skip("Missing deployment sample landmarks")
    with np.load(sample) as f:
        a = {k: np.tile(f[k], (3,) + (1,)*(f[k].ndim-1)) for k in KEYS}
    model = LiveTCN()
    logits = model.model.run(None, {"features": stream_features(a)[None]})[0][0]
    ticks = []
    for i in range(len(logits)):
        row = {k: v[i:i+1] for k, v in a.items()}
        ticks.extend(model.push(i/25, row))
    np.testing.assert_allclose([t for t, _ in ticks], np.arange(len(logits)-5)/25)
    np.testing.assert_array_equal([p for _, p in ticks], logits[:-5, :4].argmax(-1))
    assert not model.push(10., row)
    assert not model.push(10.01, row)
    assert len(model.push(10.14, row)) == 0
    assert len(model.push(10.25, row)) == 2


def test_incompatible_vision_fails_closed():
    client = RemotePoseClient("http://testserver", transport="websocket", learned_segmentation=True)
    with patch.object(client, "_request_websocket", return_value={"pose": [], "visibility": []}):
        with pytest.raises(RuntimeError, match="front_dtw_v1"):
            client.detect_pose_8(np.zeros((16, 16, 3), np.uint8), "test", ts=.1, seq=1)
    client.close()


def test_wrist_fallback_and_missing_time():
    model = LiveTCN()
    mask = np.ones((1, 50), dtype=bool)
    mask[0, [4, 6, 7]] = False
    row = {"xy": np.zeros((1, 50, 2), np.float32), "observed_mask": mask,
           "usable_mask": mask, "imputed_mask": np.zeros_like(mask)}
    row["xy"][~mask] = np.nan
    ticks = []
    for i in range(12):
        if i == 3:
            mask = mask.copy()
            mask[0, 8] = False
            row = {**row, "xy": row["xy"].copy(), "usable_mask": mask, "observed_mask": mask}
            row["xy"][~mask] = np.nan
        ticks.extend(model.push(i/25, row))
    assert all(p >= 0 for t, p in ticks[:3])
    assert [p for t, p in ticks[3:]] == [-1]*4


def test_transport_gap_aborts_without_a_second_sign():
    decoder = PhaseSegmenter()
    events = []
    for i, p in enumerate([0]*15 + [2]*25 + [None]*16 + [2]*20 + [0]*20):
        arms = [None, None] if p is None else PhaseArms(["rest", "rest"], [[i/25, p]])
        events.extend(decoder.feed((i+5)/25, arms))
    assert [(e["status"], e["reason"]) for e in events] == [("incomplete", "tracking_loss")]


def test_c1_resampling_irregular_clock(monkeypatch):
    if not (WORKSPACE / "handoff/auto20-c1-pi4/serve_c1_pair.py").is_file():
        pytest.skip("Requires companion C1 replay tools")
    monkeypatch.syspath_prepend(str(WORKSPACE / "handoff/auto20-c1-pi4"))
    from serve_c1_pair import nearest_25fps

    a = dict(timestamps=np.array([3., 3.07, 3.21]), frame_indices=np.arange(3),
             xy=np.arange(3), usable_mask=np.array([True, False, True]))
    sampled, count = nearest_25fps(a)
    assert count == 6
    np.testing.assert_array_equal(sampled["xy"], [0, 1, 1, 1, 2, 2])
    np.testing.assert_array_equal(sampled["usable_mask"], [True, False, False, False, True, True])
    np.testing.assert_array_equal(sampled["frame_indices"], np.arange(6))
    np.testing.assert_allclose(sampled["timestamps"], 3 + np.arange(6)/25)
    np.testing.assert_array_equal(a["frame_indices"], np.arange(3))
    with pytest.raises(ValueError):
        nearest_25fps(dict(a, timestamps=[3., 3., 3.1]))
    capped, count = nearest_25fps(dict(a, timestamps=[0., 4., 8.]))
    assert count == 201 and len(capped["xy"]) == 150


@pytest.mark.parametrize("fps,drop", [(25, False), (10, False), (25, True)])
def test_video_to_c1(monkeypatch, fps, drop):
    workspace = WORKSPACE
    clip = Path(os.environ.get("PBL6_M2_SAMPLE_CLIP", ROOT.parent/"slr-app/MVP/local_data/014159.mp4"))
    bundle = workspace / "outputs/c1_precision/bundle"
    if not clip.exists() or not (bundle/"c1-qdq-int8/c1_joint.onnx").exists():
        pytest.skip("Requires 014159.mp4 and local INT8 bundle")
    monkeypatch.syspath_prepend(str(workspace / "handoff/auto20-c1-pi4"))
    from serve_c1_pair import C1Pair

    model = C1Pair(bundle/"auto20-c1-fp32", DEFAULT_BUNDLE, graph_dir=bundle/"c1-qdq-int8",
                   resample_25=True)
    cap = cv2.VideoCapture(str(clip))
    frames = []
    while True:
        ok, bgr = cap.read()
        if not ok:
            break
        frames.append(bgr)
    cap.release()
    assert frames
    with TestClient(create_vision_app(enable_fallback_classifier=False)) as vision:
        controller = SplitClassifierClient("http://testserver", bone_classifier=model, http_client=vision)
        events = []
        app = create_app(runtime_controller=controller, inference_mode="pi-split",
                         vision_backend_url="http://testserver", learned_segmentation=True,
                         recover_tracking=True, event_listener=events.append)
        manager = app.state.manager
        remote = manager._pose_provider.__self__
        session_id = manager.start_manual_session()
        # Only replace the transport. Use the production JPEG, header, response and slicing code.
        with TestClient(app) as api, patch("deployment.m2.remote_clients.connect") as connect:
            assert api.get("/api/health").json()["model"]["segmenter"] == "front_dtw_v1"
            assert api.get("/api/health").json()["model"]["c1_resampling"] == "nearest_25fps"
            socket = remote._pose_socket(session_id)
            url = urlsplit(connect.call_args.args[0])
            with vision.websocket_connect(url.path + "?" + url.query) as ws:
                socket.send.side_effect = ws.send_bytes
                socket.recv.side_effect = lambda **kw: ws.receive_text()
                padded = [frames[0]]*18 + frames + [frames[-1]]*25
                for i in range(len(padded)*fps//25):
                    bgr = padded[(2*i*25+fps)//(2*fps)]
                    t = i / fps
                    lost = drop and i in (42, 43)
                    pose = remote.detect_pose_8(bgr, session_id, ts=t, seq=i+1, simulate_loss=lost)
                    if lost:
                        assert not any(pose[1])
                    if drop and i in (47, 48):
                        assert pose[2][0][1] == -1
                    arms, _ = manager._pose_arm_states(pose, -10., epoch=manager._epoch, seq=i+1,
                                                       run_hands=True, metrics=None, timing=None)
                    manager.feed_step(t, arms, bgr)
                snap = manager.stop_session()
        assert not snap["last_error"], snap["last_error"]
        assert [g["raw"]["top1_label"] for g in snap["glosses"]] == ["Dài"], [
            e for e in events if e["type"].startswith("segment_")]
        gloss = snap["glosses"][0]
        assert gloss["timing"]["streaming_used"]
        assert gloss["timing"]["catchup_hands_frames"] == 0
        assert gloss["quality"]["frames"] == gloss["source_frames"]
        assert gloss["quality"]["resampled_frames"] == (gloss["source_frames"]-1)*25//fps + 1
        print("Dài", gloss["raw"]["confidence"], gloss["source_frames"], "frames")
        json.dumps(snap, allow_nan=False)


def test_pipelined_front_dtw_in_flight_two():
    app = create_app(
        inference_mode="pi-split",
        vision_backend_url="http://testserver",
        learned_segmentation=True,
        pose_transport="websocket",
        pose_max_in_flight=2,
        preload_model=False,
    )
    assert app.state.manager._pipelined_pose_client is not None
    client = RemotePoseClient("http://testserver", transport="websocket", learned_segmentation=True)
    fake_ws = __import__("unittest.mock").mock.MagicMock()
    replies = [
        json.dumps({"seq": 1, "pose": [[0.1, 0.2]] * 8, "visibility": [0.9] * 8, "front_dtw_v1": [[0.04, 0]]}),
        json.dumps({"seq": 2, "pose": [[0.2, 0.3]] * 8, "visibility": [0.8] * 8, "front_dtw_v1": [[0.08, 1]]}),
    ]
    fake_ws.recv.side_effect = replies
    with patch("deployment.m2.remote_clients.connect", return_value=fake_ws):
        bgr = np.zeros((16, 16, 3), np.uint8)
        d1 = client.send_pose_frame(bgr, "s1", ts=0.04, seq=1, run_hands=False, timing=None)
        d2 = client.send_pose_frame(bgr, "s1", ts=0.08, seq=2, run_hands=False, timing=None)
        r1 = client.receive_pose("s1", 1, d1, None, wait_seconds=0.1)
        r2 = client.receive_pose("s1", 2, d2, None, wait_seconds=0.1)
    assert r1[2] == [[0.04, 0]]
    assert r2[2] == [[0.08, 1]]
    client.close()
