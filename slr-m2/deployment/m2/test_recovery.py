import time
from unittest.mock import Mock, patch
import httpx
import pytest
from deployment.m2.remote_clients import SplitClassifierClient, ExtractionUnavailable
from deployment.m2.pipeline import LiveSessionManager


def test_closed_connection_replays_only_extraction():
    first = Mock()
    client = SplitClassifierClient("http://localhost", Mock(), http_client=first)
    first.post.side_effect = httpx.RemoteProtocolError("Server disconnected")
    with patch("httpx.Client") as pool, patch.object(client, "_finish_pi_local") as finish:
        fresh = pool.return_value.__enter__.return_value
        fresh.post.return_value = httpx.Response(200, request=httpx.Request("POST","http://localhost"))
        client.classify_segment([], [], session_id="live", start=1, end=2, target_seq=44)
        first.post.assert_called_once()
        fresh.post.assert_called_once_with(*first.post.call_args.args, **first.post.call_args.kwargs)
        finish.assert_called_once()


def test_bounded_retry():
    first = Mock()
    client = SplitClassifierClient("http://localhost", Mock(), http_client=first)
    first.post.return_value = httpx.Response(503)
    with patch("httpx.Client") as pool:
        fresh = pool.return_value.__enter__.return_value
        fresh.post.side_effect = httpx.ReadTimeout("timeout")
        with pytest.raises(ExtractionUnavailable):
            client._extract("extract-landmarks", content=b"data")
        fresh.post.assert_called_once()
        first.post.assert_called_once()


def test_no_replay_for_bad_request_or_classification():
    first = Mock()
    client = SplitClassifierClient("http://localhost", mode="remote-fallback", http_client=first)
    first.post.return_value = httpx.Response(400)
    with patch("httpx.Client") as pool:
        assert client._extract("extract-segment").status_code == 400
        first.post.side_effect = httpx.RemoteProtocolError("disconnect")
        with pytest.raises(httpx.RemoteProtocolError):
            client.classify_segment([], [], session_id="live", start=1, end=2)
        pool.assert_not_called()


def test_session_recovers_without_hiding_camera_failure():
    events = []
    rejected = dict(rejection_reason="low_confidence", quality={})
    manager = LiveSessionManager(Mock(side_effect=[
        ExtractionUnavailable("timeout"), RuntimeError("bad result"), rejected, rejected
    ]), on_event=events.append)
    manager.start_manual_session()
    def submit(i):
        manager._utterance_segment_count = 1
        manager._enqueue_work(dict(kind="segment", segment=dict(segment_id=str(i),
            utterance_id="0", start=0., end=1.), frames=[], timestamps=[], enqueued_at=time.perf_counter()))
        manager._work_queue.join()
        return manager.snapshot()
    try:
        state = submit(1)
        assert state["last_error"] is None and not state["glosses"]
        assert state["incomplete_events"][-1]["reason"] == "vision_request_failed"
        assert manager._utterance_segment_count == 0
        assert submit(2)["last_error"].startswith("Classifier error:")
        assert submit(3)["last_error"] is None
        manager._last_error = "camera failure"
        assert submit(4)["last_error"] == "camera failure"
        assert sum(e["type"] == "error_cleared" for e in events) == 1
    finally:
        manager.stop_session()
