"""LAN Vision Backend (MediaPipe Pose + Extract + Fallback SL-GCN) for M2.2."""
from __future__ import annotations

import argparse
import asyncio
from contextlib import asynccontextmanager
import json
import math
import os
from pathlib import Path
import tempfile
import threading
import time
from typing import Any

import cv2
from fastapi import FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
import numpy as np
from pydantic import BaseModel

from deployment.m1.common import DEFAULT_BUNDLE
from deployment.m2.classifier import (
    BoneClassifier,
    SessionStreamBuffer,
    StreamFrameEntry,
    VisionExtractor,
    decode_bundle_bytes_to_frames,
    extract_pose_8,
    serialize_landmark_arrays,
)

from deployment.m2.pose_wire import (
    MAX_POSE_FRAME_BYTES, POSE_FRAME_HEADER, POSE_MEASURE, POSE_RUN_HANDS, POSE_SIMULATE_LOSS, POSE_WS_PATH,
)
MAX_CLIP_BYTES = 64 * 1024 * 1024
ALLOWED_CLIP_EXTENSIONS = {".avi", ".mp4", ".pbl6"}


class SegmentSliceRequest(BaseModel):
    session_id: str
    start: float
    end: float
    target_seq: int | None = None


class LivePoseRunner:
    """Thread-safe MediaPipe Pose holder with clean session resets for LAN frame streaming."""

    def __init__(self, pose_detector: Any = None) -> None:
        self._custom_detector = pose_detector
        self._mp_pose_instance: Any = None
        self._last_session_id: str | None = None
        self._lock = threading.Lock()

    def _close_unlocked(self) -> None:
        if self._mp_pose_instance is not None:
            close_fn = getattr(self._mp_pose_instance, "close", None)
            if callable(close_fn):
                try:
                    close_fn()
                except Exception:
                    pass
            self._mp_pose_instance = None

    def _ensure_pose_unlocked(self, session_id: str | None) -> Any:
        if self._custom_detector is not None:
            return self._custom_detector
        if session_id and self._last_session_id and session_id != self._last_session_id:
            self._close_unlocked()
        if self._mp_pose_instance is None:
            import mediapipe as mp

            self._mp_pose_instance = mp.solutions.pose.Pose(
                model_complexity=1,
                smooth_landmarks=False,
            )
        if session_id:
            self._last_session_id = session_id
        return self._mp_pose_instance

    def reset(self, session_id: str | None = None) -> None:
        with self._lock:
            self._close_unlocked()
            self._last_session_id = session_id

    def process_bgr(
        self,
        bgr: np.ndarray,
        session_id: str | None = None,
    ) -> tuple[list[list[float]], list[float], float]:
        started = time.perf_counter()
        with self._lock:
            detector = self._ensure_pose_unlocked(session_id)
            if self._custom_detector is not None and callable(detector):
                pose_8, vis_8 = detector(bgr, session_id or "")
            else:
                rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
                rgb.flags.writeable = False
                pose_res = detector.process(rgb)
                pose_8, vis_8 = extract_pose_8(pose_res)
        return pose_8, vis_8, time.perf_counter() - started

    def close(self) -> None:
        with self._lock:
            self._close_unlocked()


async def _read_bounded_body(request: Request, max_bytes: int) -> bytes:
    content_length = request.headers.get("content-length")
    if content_length is not None:
        try:
            declared = int(content_length)
        except ValueError as error:
            raise HTTPException(status_code=400, detail="Invalid Content-Length header") from error
        if declared > max_bytes:
            raise HTTPException(status_code=413, detail=f"Payload exceeds {max_bytes} byte limit")
    body = await request.body()
    if len(body) > max_bytes:
        raise HTTPException(status_code=413, detail=f"Payload exceeds {max_bytes} byte limit")
    if not body:
        raise HTTPException(status_code=400, detail="Request body is empty")
    return body


def _write_temp_bytes(body: bytes, ext: str) -> Path:
    fd, raw_path = tempfile.mkstemp(prefix="m2_vis_", suffix=ext)
    try:
        os.write(fd, body)
    finally:
        os.close(fd)
    return Path(raw_path)


def create_vision_app(
    bundle: Path = DEFAULT_BUNDLE,
    enable_fallback_classifier: bool = True,
    vision_extractor: VisionExtractor | None = None,
    bone_classifier: BoneClassifier | None = None,
    pose_detector: Any = None,
    *,
    crop_rescue_enabled: bool = False,
    causal_phase_graph: Path | None = None,
    causal_phase_lookahead: int = 0,
    experimental_active_hand_roi: bool = False,
) -> FastAPI:
    extractor = vision_extractor or VisionExtractor(crop_rescue_enabled=crop_rescue_enabled,
                                                       active_hand_roi=experimental_active_hand_roi)
    fallback_bone = bone_classifier
    causal_phase_model = None
    if causal_phase_graph is not None:
        from deployment.m1.live_tcn import experimental_causal_session
        causal_phase_model = experimental_causal_session(causal_phase_graph, lookahead=causal_phase_lookahead)
    elif causal_phase_lookahead:
        raise ValueError("Select an experimental phase graph with the lookahead")
    if fallback_bone is None and enable_fallback_classifier:
        fallback_bone = BoneClassifier(bundle=bundle)
    pose_runner = LivePoseRunner(pose_detector=pose_detector)
    stream_buffer = SessionStreamBuffer(max_seconds=20.0)
    extract_lock = threading.Lock()
    pose_sockets: dict[str, WebSocket] = {}
    pose_socket_worker = asyncio.Lock()

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        try:
            yield
        finally:
            pose_runner.close()
            close_ext = getattr(extractor, "close", None)
            if callable(close_ext):
                close_ext()

    app = FastAPI(title="PBL6 SLR M2.2 Vision Backend", version="0.1.0", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.state.pose_runner = pose_runner
    app.state.extractor = extractor
    app.state.bone_classifier = fallback_bone
    app.state.stream_buffer = stream_buffer

    def _run_extract_locked(clip_path: Path) -> tuple[dict[str, np.ndarray], dict[str, Any], bool, float]:
        with extract_lock:
            return extractor.extract_landmarks(clip_path)

    def _run_extract_bundle_locked(payload: bytes) -> tuple[dict[str, np.ndarray], dict[str, Any], bool, float]:
        frames, timestamps = decode_bundle_bytes_to_frames(payload)
        fn = getattr(extractor, "extract_from_frames", None)
        with extract_lock:
            if callable(fn):
                return fn(frames, timestamps)
            return extractor.extract_landmarks(Path("in_memory_bundle.pbl6"))

    def _extract_stream_slice(
        req: SegmentSliceRequest,
    ) -> tuple[dict[str, np.ndarray], dict[str, Any], bool, float, int]:
        entries = stream_buffer.wait_and_slice(
            req.session_id,
            req.start,
            req.end,
            target_seq=req.target_seq,
        )
        if not entries:
            raise LookupError("No streamed frames available for segment slice")
        stream_fn = getattr(extractor, "extract_from_stream_entries", None)
        if callable(stream_fn):
            return stream_fn(entries)
        with extract_lock:
            arrays, qc, crop_rescue, pre_s = extractor.extract_from_frames(
                [e.bgr for e in entries],
                [e.ts for e in entries],
            )
        return arrays, qc, crop_rescue, pre_s, 0

    async def _extract_from_request(
        request: Request,
        ext: str,
    ) -> tuple[dict[str, np.ndarray], dict[str, Any], bool, float]:
        clean_ext = ext.lower()
        if clean_ext not in ALLOWED_CLIP_EXTENSIONS:
            raise HTTPException(
                status_code=400,
                detail="Unsupported clip extension; use .avi, .mp4, or .pbl6",
            )
        body = await _read_bounded_body(request, MAX_CLIP_BYTES)
        if clean_ext == ".pbl6":
            try:
                return await asyncio.to_thread(_run_extract_bundle_locked, body)
            except ValueError as error:
                raise HTTPException(status_code=400, detail=str(error)) from error
        tmp_path = _write_temp_bytes(body, clean_ext)
        try:
            return await asyncio.to_thread(_run_extract_locked, tmp_path)
        finally:
            tmp_path.unlink(missing_ok=True)

    @app.get("/api/vision/health")
    def vision_health():
        return {
            "status": "ok",
            "schema_version": "m2.v1",
            "role": "vision_backend",
            **({"phase_runtime": "experimental_causal", "phase_lookahead": causal_phase_lookahead}
               if causal_phase_model is not None else {}),
            "fallback_classifier_loaded": fallback_bone is not None,
            "model": dict(fallback_bone.identity) if fallback_bone is not None else None,
        }

    @app.post("/api/vision/pose-reset")
    def vision_pose_reset(session_id: str | None = None):
        pose_runner.reset(session_id=session_id)
        stream_buffer.reset(session_id or "default")
        reset_stream = getattr(extractor, "reset_stream_models", None)
        if pose_detector is None and callable(reset_stream):
            reset_stream()
        return {"ok": True, "session_id": session_id}

    @app.post("/api/vision/pose-frame")
    async def vision_pose_frame(
        request: Request,
        session_id: str | None = None,
        ts: float | None = None,
        seq: int | None = None,
        run_hands: int = 0,
        measure: bool = False,
    ):
        started = time.perf_counter() if measure else None
        body = await _read_bounded_body(request, MAX_POSE_FRAME_BYTES)
        body_read_ms = (time.perf_counter() - started) * 1000 if started is not None else None
        return await process_pose_frame(body, session_id, ts, seq, bool(run_hands), started, body_read_ms)

    @app.websocket(POSE_WS_PATH)
    async def vision_pose_socket(websocket: WebSocket, session_id: str, segmenter: str = ""):
        await websocket.accept()
        tcn = None
        if segmenter:
            if segmenter != "front_dtw_v1":
                await websocket.close(code=1008, reason="Unsupported segmenter")
                return
            from deployment.m1.live_tcn import LiveTCN
            tcn = await asyncio.to_thread(LiveTCN, causal_model=causal_phase_model,
                                          causal_lookahead=causal_phase_lookahead)
        pose_sockets[session_id] = websocket
        try:
            while True:
                event = await websocket.receive()
                if event["type"] == "websocket.disconnect":
                    return
                message = event.get("bytes")
                if message is None:
                    await websocket.close(code=1003)
                    return
                if not POSE_FRAME_HEADER.size < len(message) <= POSE_FRAME_HEADER.size + MAX_POSE_FRAME_BYTES:
                    await websocket.close(code=1009)
                    return
                seq, ts, flags = POSE_FRAME_HEADER.unpack_from(message)
                allowed = POSE_RUN_HANDS | POSE_MEASURE | (POSE_SIMULATE_LOSS if tcn else 0)
                if not math.isfinite(ts) or flags & ~allowed:
                    await websocket.close(code=1003)
                    return
                started = time.perf_counter() if flags & POSE_MEASURE else None
                # ASGI can buffer the next binary message while this one runs.
                # After reconnect, ignore any buffered messages from the old socket.
                async with pose_socket_worker:
                    if pose_sockets.get(session_id) is not websocket:
                        await websocket.close(code=1000)
                        return
                    try:
                        result = await process_pose_frame(
                            message[POSE_FRAME_HEADER.size:], session_id,
                            ts if seq else None, seq or None, bool(flags & POSE_RUN_HANDS) or tcn is not None,
                            started, tcn=tcn, simulate_loss=bool(flags & POSE_SIMULATE_LOSS),
                        )
                    except HTTPException as exc:
                        result = {"seq": seq, "error": exc.detail}
                await websocket.send_json(result)
        except WebSocketDisconnect:
            return
        finally:
            if pose_sockets.get(session_id) is websocket:
                pose_sockets.pop(session_id)

    async def process_pose_frame(
        body: bytes,
        session_id: str | None,
        ts: float | None,
        seq: int | None,
        run_hands: bool,
        started: float | None,
        body_read_ms: float | None = None,
        tcn=None,
        simulate_loss=False,
    ):
        decode_started = time.perf_counter() if started is not None else None
        buf = np.frombuffer(body, dtype=np.uint8)
        bgr = cv2.imdecode(buf, cv2.IMREAD_COLOR)
        timing_ms: dict[str, float] | None = None
        if started is not None and decode_started is not None:
            timing_ms = {
                "decode": (time.perf_counter() - decode_started) * 1000,
            }
            if body_read_ms is not None:
                timing_ms["body_read"] = body_read_ms

        async def run_pose(fn, *args, **kwargs):
            if timing_ms is None:
                return await asyncio.to_thread(fn, *args, **kwargs)
            queued_at = time.perf_counter()

            def measured():
                timing_ms["worker_wait"] = (time.perf_counter() - queued_at) * 1000
                return fn(*args, **kwargs)

            return await asyncio.to_thread(measured)
        if bgr is None:
            raise HTTPException(status_code=400, detail="Invalid encoded image frame")
        if ts is not None and seq is not None:
            sid = session_id or "default"
            stream_frame_fn = getattr(extractor, "process_stream_frame", None)
            if pose_detector is None and callable(stream_frame_fn):
                timing_kwargs = (
                    {"timing_ms": timing_ms}
                    if timing_ms is not None and isinstance(extractor, VisionExtractor)
                    else {}
                )
                pose_8, vis_8, pose_res, hand_res, packed, pose_s = await run_pose(
                    stream_frame_fn, bgr, bool(run_hands), **timing_kwargs,
                )
                if simulate_loss:
                    # Hide results before BOTH TCN normalization and buffered C1 extraction.
                    pose_8, vis_8, pose_res, hand_res, packed = extractor.missing_detection()
            else:
                pose_8, vis_8, pose_s = await run_pose(pose_runner.process_bgr, bgr, session_id)
                pose_res = None
                hand_res = None
                packed = None
            stream_buffer.append(
                sid,
                StreamFrameEntry(
                    seq=int(seq),
                    ts=float(ts),
                    bgr=bgr,
                    pose_res=pose_res,
                    hand_res=hand_res,
                    packed=packed,
                ),
            )
            metadata = {"hands_ran": bool(run_hands), "seq": int(seq)}
            if tcn is not None:
                if packed is None:
                    raise HTTPException(503, "front_dtw_v1 requires streaming pose and hands")
                try:
                    landmarks = extractor.phase_landmarks(packed, bgr.shape[0] / bgr.shape[1])
                    metadata["front_dtw_v1"] = tcn.push(ts, landmarks)
                except ValueError as exc:
                    raise HTTPException(400, str(exc)) from exc
        else:
            pose_8, vis_8, pose_s = await run_pose(pose_runner.process_bgr, bgr, session_id)
            metadata = {}
        if timing_ms is not None and started is not None:
            timing_ms["handler"] = (time.perf_counter() - started) * 1000
            metadata["timing_ms"] = timing_ms
        return {"pose": pose_8, "visibility": vis_8, "pose_seconds": pose_s, **metadata}

    @app.post("/api/vision/extract-segment")
    async def vision_extract_segment(req: SegmentSliceRequest):
        try:
            arrays, qc, crop_rescue, pre_s, catchup = await asyncio.to_thread(_extract_stream_slice, req)
        except LookupError as error:
            raise HTTPException(status_code=404, detail=str(error)) from error
        except ValueError as error:
            raise HTTPException(status_code=400, detail=str(error)) from error
        npz_bytes = serialize_landmark_arrays(arrays)
        meta = {
            "preprocessing_seconds": pre_s,
            "crop_rescue": crop_rescue,
            "source_frames": int(len(arrays["xy"])),
            "landmark_payload_bytes": len(npz_bytes),
            "catchup_hands_frames": catchup,
            "streaming_used": True,
            "qc": qc,
        }
        return Response(
            content=npz_bytes,
            media_type="application/octet-stream",
            headers={"X-Vision-Meta": json.dumps(meta, ensure_ascii=True)},
        )

    @app.post("/api/vision/classify-segment")
    async def vision_classify_segment(req: SegmentSliceRequest):
        if fallback_bone is None:
            raise HTTPException(status_code=503, detail="Fallback classifier is disabled on this backend")
        try:
            arrays, qc, crop_rescue, pre_s, catchup = await asyncio.to_thread(_extract_stream_slice, req)
        except LookupError as error:
            raise HTTPException(status_code=404, detail=str(error)) from error
        except ValueError as error:
            raise HTTPException(status_code=400, detail=str(error)) from error
        result = await asyncio.to_thread(
            fallback_bone.infer_from_arrays,
            arrays,
            "backend_fallback",
        )
        result.update(
            schema_version="m2.v1",
            model=dict(fallback_bone.identity),
            preprocessing_seconds=pre_s,
            crop_rescue=crop_rescue,
            streaming_used=True,
            catchup_hands_frames=catchup,
            qc=qc,
        )
        return result

    @app.post("/api/vision/extract-landmarks")
    async def vision_extract_landmarks(request: Request, ext: str = ".avi"):
        arrays, qc, crop_rescue, pre_s = await _extract_from_request(request, ext)
        npz_bytes = serialize_landmark_arrays(arrays)
        meta = {
            "preprocessing_seconds": pre_s,
            "crop_rescue": crop_rescue,
            "source_frames": int(len(arrays["xy"])),
            "landmark_payload_bytes": len(npz_bytes),
            "qc": qc,
        }
        return Response(
            content=npz_bytes,
            media_type="application/octet-stream",
            headers={"X-Vision-Meta": json.dumps(meta, ensure_ascii=True)},
        )

    @app.post("/api/vision/classify-clip")
    async def vision_classify_clip(request: Request, ext: str = ".avi"):
        if fallback_bone is None:
            raise HTTPException(status_code=503, detail="Fallback classifier is disabled on this backend")
        arrays, qc, crop_rescue, pre_s = await _extract_from_request(request, ext)
        result = await asyncio.to_thread(
            fallback_bone.infer_from_arrays,
            arrays,
            "backend_fallback",
        )
        result.update(
            schema_version="m2.v1",
            model=dict(fallback_bone.identity),
            preprocessing_seconds=pre_s,
            crop_rescue=crop_rescue,
            qc=qc,
        )
        return result

    return app


def main() -> None:
    parser = argparse.ArgumentParser(description="Run PBL6 SLR M2.2 LAN Vision Backend")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8767)
    parser.add_argument("--bundle", type=Path, default=DEFAULT_BUNDLE)
    parser.add_argument("--experimental-active-hand-roi", action="store_true",
                        help="Enable experimental per-segment active-hand ROI recovery")
    parser.add_argument("--causal-phase-graph", type=Path,
                        help="Experimental phase ONNX for isolated replay")
    parser.add_argument("--causal-phase-lookahead", type=int, choices=(0, 1), default=0,
                        help="Lookahead ticks for the experimental graph")
    parser.add_argument(
        "--crop-rescue", action=argparse.BooleanOptionalAction, default=False,
        help="Enable the extra hand-landmark crop pass for eligible segments",
    )
    parser.add_argument(
        "--no-fallback-classifier",
        action="store_true",
        help="Disable SL-GCN fallback classification endpoint (/api/vision/classify-clip)",
    )
    args = parser.parse_args()

    import uvicorn

    app = create_vision_app(
        bundle=args.bundle,
        enable_fallback_classifier=not args.no_fallback_classifier,
        crop_rescue_enabled=args.crop_rescue,
        causal_phase_graph=args.causal_phase_graph,
        causal_phase_lookahead=args.causal_phase_lookahead,
        experimental_active_hand_roi=args.experimental_active_hand_roi,
    )
    uvicorn.run(app, host=args.host, port=args.port)


if __name__ == "__main__":
    main()
