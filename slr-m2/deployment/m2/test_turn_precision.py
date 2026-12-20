"""Regression coverage for the frozen profile at the M2 turn boundary."""
from collections import deque
import time

from fastapi.testclient import TestClient
import pytest

from deployment.m2.server import create_app
from deployment.m2.turn_precision import CHECKPOINT


@pytest.mark.parametrize(("verb_checkpoint", "corrected", "status"), [
    (CHECKPOINT, "Uống", "applied"),
    ("different-checkpoint", "Ăn", "raw_fallback"),
])
def test_finish_publishes_projected_glosses_without_touching_raw(verb_checkpoint, corrected, status):
    predictions = deque()
    events = []
    app = create_app(classifier_fn=lambda *_: predictions.popleft(),
                     precision_profile=True, event_listener=events.append)
    manager = app.state.manager
    with TestClient(app) as client:
        sid = manager.start_manual_session()
        try:
            drink = {"label": "Uống", "label_id": 348, "score": .04}
            for index, (label, label_id) in enumerate((("Muốn", 169), ("Ăn", 378), ("Cà phê", 69))):
                top1 = {"label": label, "label_id": label_id, "score": .95}
                predictions.append({
                    "top1_label": label, "top1_id": label_id, "confidence": .95, "low_confidence": False,
                    "top5": [top1, drink] if index == 1 else [top1],
                    "precision_source": {"checkpoint": verb_checkpoint if index == 1 else CHECKPOINT},
                })
                manager._enqueue_work({
                    "kind": "segment", "segment": {
                        "segment_id": str(index), "utterance_id": "0",
                        "start": index, "movement_start": index, "movement_end": index + .5, "end": index + .5,
                    }, "frames": [], "timestamps": [], "enqueued_at": time.perf_counter(),
                })
            with manager._state_lock:
                manager._utterance_has_segments = True
            resp = client.post("/api/session/utterance/finish", json={"session_id": sid, "utterance_id": "0"})
            assert resp.is_success, resp.text
            snapshot = resp.json()["state"]
            turn, = snapshot["utterances"]
            assert turn["correction"]["status"] == status
            assert turn["raw_glosses"] == ["Muốn", "Ăn", "Cà phê"]
            assert turn["vietnamese_sentence"] is None
            verb = snapshot["glosses"][1]
            assert verb["raw"]["top5"][1] == drink
            assert verb.get("context_candidate", verb["raw"]["top5"][0])["label"] == corrected
            assert "precision_source" not in verb
            if status == "applied":
                assert turn["revised_glosses"] == ["Muốn", "Uống", "Cà phê"]
                assert turn["correction"]["decisions"][1] == "food_drink_context"
            else:
                assert turn["revised_glosses"] is None
            assert events[-1]["utterance"] == turn
        finally:
            manager.stop_session()
