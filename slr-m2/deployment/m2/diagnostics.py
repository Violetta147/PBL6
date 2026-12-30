"""Loopback-only, opt-in observer of the Vision host's front_dtw_v1 stream."""
from __future__ import annotations

import asyncio
from collections import deque
from contextlib import asynccontextmanager
from ipaddress import ip_address
import logging
from pathlib import Path
import time

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
import numpy as np

from deployment.m1.segmenter import Config, arm_states

WINDOW = 3.0
STALE = 1.0
CONFIG = Config()
HERE = Path(__file__).resolve().parent


class Monitor:
    """Event-loop only. Retain scalar history and one normalized skeleton, never images."""

    def __init__(self, replay=False):
        self.replay = replay
        self.viewers = 0
        self.reset()

    def reset(self):
        self.session = None
        self.frames = deque(maxlen=240)
        self.latest = None
        self.phase = None

    def observe(self, session, ts, arrays, ticks, pose_s):
        if not self.viewers:
            return
        try:
            self._record(session, ts, arrays, ticks, pose_s)
        except Exception:
            # A display problem must never turn a valid pose into a failed request.
            if self.latest != "error":
                logging.exception("Cannot display Vision landmarks")
            self.latest = "error"

    def _record(self, session, ts, arrays, ticks, pose_s):
        now = time.monotonic()
        if (session != self.session or
                (self.frames and (ts <= self.frames[-1][0] or now-self.frames[-1][1] > STALE))):
            self.reset()
            self.session = session
        xy = arrays["xy"][0]
        seen = (arrays["usable_mask"][0] & arrays["observed_mask"][0]
                & ~arrays["imputed_mask"][0] & np.isfinite(xy).all(axis=1))
        arms = arm_states(xy, seen, CONFIG)
        hands = seen[8:].reshape(2, 21)
        visible = hands[:, 0] & (hands.sum(axis=1) >= 11)
        active = [arm == "active" for arm in arms]
        observed = any(a and v for a, v in zip(active, visible))
        self.frames.append((ts, now, any(active), observed))
        while ts-self.frames[0][0] > WINDOW:
            self.frames.popleft()
        if ticks:
            self.phase = int(ticks[-1][1])
        self.latest = (xy, seen, arms, visible, pose_s)

    def snapshot(self):
        if self.latest == "error":
            return {"state": "error"}
        if not self.frames or time.monotonic()-self.frames[-1][1] > STALE:
            return {"state": "waiting"}
        xy, seen, arms, visible, pose_s = self.latest
        frames = list(self.frames)
        active = [t for t, _, moving, _ in frames if moving]
        good = [t for t, _, _, ok in frames if ok]
        times = [active[0], *good, active[-1]] if active else []
        elapsed = frames[-1][1]-frames[0][1]
        return dict(
            state="replay" if self.replay else "live",
            points=[p if ok else None for p, ok in zip(xy.round(4).tolist(), seen)],
            arms=arms, hands=visible.tolist(), phase=self.phase,
            fps=round((len(frames)-1)/elapsed, 1) if elapsed > 0 else None,
            pose_ms=round(1000*pose_s) if pose_s is not None else None,
            coverage=round(100*len(good)/len(active), 1) if active else None,
            active=len(active), observed=len(good),
            gap_ms=round(1000*max(b-a for a, b in zip(times, times[1:]))) if len(active)>1 else None,
            source_gap_ms=round(1000*max(b[0]-a[0] for a,b in zip(frames,frames[1:]))) if len(frames)>1 else None,
            trace=[[round(1000*(frames[-1][0]-t)), 2 if ok else int(moving)]
                   for t, _, moving, ok in frames],
        )


def local(conn):
    # The main Vision listener may also serve the LAN. Restrict both peer and Host.
    try:
        return (conn.client is not None and ip_address(conn.client.host).is_loopback
                and conn.url.hostname in {"127.0.0.1", "localhost", "::1"})
    except ValueError:
        return False


def attach(app, monitor):
    @app.get("/diagnostics", include_in_schema=False)
    async def page(request: Request):
        if not local(request):
            raise HTTPException(403)
        return FileResponse(HERE/"diagnostics.html", headers={
            "Cache-Control": "no-store", "X-Frame-Options": "DENY",
            "Content-Security-Policy": "default-src 'self'; img-src data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
        })

    @app.websocket("/diagnostics/stream")
    async def stream(ws: WebSocket):
        scheme = "https" if ws.url.scheme == "wss" else "http"
        if not local(ws) or ws.headers.get("origin") != f"{scheme}://{ws.headers['host']}":
            await ws.close(code=1008)
            return
        await ws.accept()
        monitor.viewers += 1
        try:
            # Pull only the newest frame. A slow tab cannot queue skeletons.
            while await ws.receive_text() == "next":
                await ws.send_json(monitor.snapshot())
                await asyncio.sleep(.08)
        except WebSocketDisconnect:
            pass
        finally:
            monitor.viewers -= 1
            if not monitor.viewers:
                monitor.reset()


def sample_app():
    """Standalone rehearsal without camera, model, or Pi. Loop the existing test fixture."""
    monitor = Monitor(replay=True)

    async def play():
        with np.load(HERE.parents[1]/"outputs/sample_014159_landmarks.npz") as archive:
            data = {k: archive[k] for k in ("xy", "observed_mask", "usable_mask", "imputed_mask", "timestamps")}
        while True:
            start = time.monotonic()
            for i, ts in enumerate(data["timestamps"]):
                await asyncio.sleep(max(0, start + float(ts) - time.monotonic()))
                monitor.observe("sample", float(ts), {k: arr[i:i+1] for k, arr in data.items()}, [], None)
            await asyncio.sleep(.04)

    @asynccontextmanager
    async def lifespan(app):
        task = asyncio.create_task(play())
        try:
            yield
        finally:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    app = FastAPI(lifespan=lifespan)
    attach(app, monitor)
    return app


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(sample_app(), host="127.0.0.1", port=8771)
