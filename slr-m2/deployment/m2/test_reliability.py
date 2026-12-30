"""C1 safeguards and FIFO contract. No camera or model files required."""
import json

import numpy as np
import pytest

from deployment.m1.segmenter import Config, TrackingSegmenter
from deployment.m2.pipeline import LiveSessionManager
from deployment.m2.reliability import RejectionPolicy, inspect_landmarks, inspect_prediction


def trace(missing):
    s = TrackingSegmenter()
    states, events = [], []
    for i in range(81):
        arms = ["active", "rest"] if 10 <= i < 40 else ["rest", "rest"]
        events.extend(s.feed(i / 20, missing.get(i, arms)))
        states.append(s.state)
    return states, [e for e in events if e.get("type") != "utterance_end"]


@pytest.mark.parametrize("lost", [[None, None], [None, "rest"], ["active", None]])
def test_missing_onset_pauses_and_preserves_side(lost):
    states, events = trace({12: lost, 13: lost})
    assert states[19:21] == ["READY", "CAPTURING"]
    assert len(events) == 1 and events[0]["movement_start"] == .5


def test_active_and_pending_gaps_preserve_one_sign_without_crediting_missing_time():
    states, events = trace({25: [None, None], 42: [None, None]})
    assert states[25] == "CAPTURING"
    assert states[42:49] == ["END_PENDING"] * 7
    assert len(events) == 1
    event = events[0]
    assert event["finalized_at"] == 2.45 and event["movement_end"] == 2.
    assert event["end"] == 2.2


def test_prolonged_loss_never_commits_and_recovery_does_not_reopen():
    _, events = trace({i: [None, None] for i in range(21, 30)})
    assert [(e["status"], e["reason"]) for e in events] == [("incomplete", "tracking_loss")]


def test_rest_is_not_credited_after_partial_activity():
    states, events = trace({45: ["active", None]})
    assert states[45] == "CAPTURING"
    assert events[0]["movement_end"] == 2.3


def landmarks():
    xy = np.zeros((30, 50, 2), np.float32)
    xy[:, 2:4, 1] = .5
    xy[:, 4:8, 1] = 1.
    xy[5:25, 4, 1] = .4
    mask = np.ones(xy.shape[:2], bool)
    return dict(xy=xy, observed_mask=mask, usable_mask=mask.copy(), imputed_mask=~mask,
                timestamps=np.arange(30)/25, association_method=np.full((30, 2), "pose", dtype="U12"))


def quality(a):
    return inspect_landmarks(a, Config(), RejectionPolicy())


def test_only_visible_active_hand_counts_no_mutation():
    a = landmarks()
    a["observed_mask"][:, 29:] = False
    a["imputed_mask"][10:12, 8:29] = True
    original = {k:v.copy() for k,v in a.items()}
    reason, q = quality(a)
    assert reason is None and q["hand_coverage"] == .9 and not q["patchy_tracking"]
    for k, v in original.items():
        np.testing.assert_array_equal(a[k], v)
    a = landmarks()
    a["association_method"][:, 0] = "ambiguous"
    assert quality(a)[0] == "hand_tracking_loss"
    a = landmarks()
    a["observed_mask"][:, 8:29] = False
    assert quality(a)[0] == "hand_tracking_loss"


def test_no_motion_evidence_and_bad_clocks():
    a = landmarks()
    a["xy"][:, 4, 1] = 1.
    assert quality(a)[0] == "no_activity"
    a["timestamps"][5] = 0
    assert quality(a)[0] == "invalid_timestamps"


def test_gap_uses_elapsed_time_and_requires_stronger_prediction():
    a = landmarks()
    a["observed_mask"][7:20, 8:29] = False
    reason, q = quality(a)
    assert reason is None and q["patchy_tracking"]
    assert q["longest_gap_seconds"] == pytest.approx(.56)
    a["timestamps"] /= 2
    assert not quality(a)[1]["patchy_tracking"]


@pytest.mark.parametrize("p,second,patchy,conflict,expected", [
    (.41, .19, False, False, "low_confidence"),
    (.55, .44, False, False, "narrow_margin"),
    (.70, .20, True, False, "hand_tracking_loss"),
    (.71, .17, False, True, "stream_conflict"),
    (.90, .04, True, True, None),
    (.70, .15, False, False, None),
])
def test_decisions(p, second, patchy, conflict, expected):
    scores = np.array([4., 0.])
    streams = {"joint": scores, "joint_motion": scores[::-1] if conflict else scores}
    reason, q = inspect_prediction([{"score": p}, {"score": second}], streams, RejectionPolicy(),
                                   patchy_tracking=patchy)
    assert reason == expected
    assert q["stream_conflict"] is conflict


def test_fifo_rejection_never_publishes_or_translates_a_guess():
    events = []
    rejected = {"rejection_reason": "narrow_margin", "quality": {"margin": .02}}
    accepted = dict(top1_label="Dài", top1_id=95, confidence=.95, low_confidence=False, top5=[])
    answers = iter([rejected, accepted, rejected])
    manager = LiveSessionManager(lambda frames, ts: next(answers), on_event=events.append,
                                 recover_tracking=True)
    manager.start_manual_session()
    frame = np.zeros((2, 2, 3), np.uint8)
    try:
        for i in range(90):
            manager.feed_step(i / 20, ["active" if 10 <= i % 30 < 21 else "rest", "rest"], frame)
            if i == 29:
                manager._work_queue.join()
                assert manager.snapshot()["rest_remaining_seconds"] is None
    finally:
        snapshot = manager.stop_session()
    assert snapshot["last_error"] is None
    assert len(snapshot["glosses"]) == 1 and snapshot["queue_depth"] == 0
    assert [u["raw_glosses"] for u in snapshot["utterances"]] == [["Dài"]]
    assert [e["type"] for e in events if e["type"] in {"segment_rejected", "gloss_result"}] == [
        "segment_rejected", "gloss_result", "segment_rejected"]
    json.dumps(events, allow_nan=False)


def test_trial_export_preserves_rejections_and_pose_timings(tmp_path):
    import csv
    from deployment.m2.trial_log import save_trial

    snapshot = dict(session_id="test", capture_fps=25, pose_fps=15, pose_fps_limit=15,
                    glosses=[dict(start=2, raw=dict(top1_label="Dài", top1_id=95))],
                    incomplete_events=[dict(start=1, reason="low_confidence",
                                            quality=dict(top1_id=11, hand_coverage=.8))])
    pose = dict(counts=dict(captured=25), successful_frame_timings_ms=dict(rtt=dict(p50=40, p95=60)))
    save_trial(tmp_path / "sample.mkv", snapshot, pose)
    with (tmp_path / "sample.segments.csv").open(encoding="utf-8-sig") as f:
        rejected, accepted = csv.DictReader(f)
    assert rejected["reason"] == "low_confidence" and rejected["label_id"] == "11"
    assert float(rejected["hand_coverage_pct"]) == 80
    assert accepted["label"] == "Dài"
    with (tmp_path / "sample.attempt.csv").open(encoding="utf-8-sig") as f:
        attempt, = csv.DictReader(f)
    assert attempt["accepted"] == attempt["incomplete"] == "1"
    assert attempt["rtt_p95"] == "60"


def test_drained_session_releases_frames_before_trim(monkeypatch):
    from deployment.m2 import pipeline

    manager = LiveSessionManager(lambda *_: None)
    calls = []
    monkeypatch.setattr(pipeline, "_release_memory",
                        lambda sid: calls.append((sid, len(manager._ring._items))))
    sid = manager.start_manual_session()
    manager._ring.append(0., np.zeros((8, 8, 3), np.uint8))
    manager.stop_session()
    assert calls == [(sid, 0)]


@pytest.mark.parametrize("failed", [True, False])
def test_export_cleanup_even_on_error(monkeypatch, failed):
    from deployment.m2 import pipeline

    class Recorder:
        def finish(self):
            if failed:
                raise OSError("export failed")
            return {"frames": 1}

    manager = LiveSessionManager(lambda *_: None)
    manager._recording_pending = True
    calls = []
    monkeypatch.setattr(pipeline, "_release_memory", calls.append)
    manager._export_recording(Recorder(), manager._epoch, {"session_id": "test"}, None)
    assert calls == ["test"] and not manager._recording_pending
    assert ("error" in manager._trial_recording) == failed
