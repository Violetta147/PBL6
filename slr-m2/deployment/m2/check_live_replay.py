"""Exercise the camera reader at video cadence, without opening a webcam."""
import argparse
import json
import time
from pathlib import Path
from unittest.mock import patch

import cv2
from fastapi.testclient import TestClient
from deployment.m2.server import create_app


class ClipCamera:
    def __init__(self, paced=False):
        self.cap = cv2.VideoCapture(str(Path("outputs/demo_sequence_vsl400.mp4").resolve()))
        if not self.cap.isOpened():
            raise FileNotFoundError("Run from slr-m2 with the sample MP4 available")
        self.fps = self.cap.get(cv2.CAP_PROP_FPS)
        self.duration = self.cap.get(cv2.CAP_PROP_FRAME_COUNT) / self.fps
        self.start = time.monotonic()
        self.last = None
        self.extra = round(self.fps) if paced else 0

    def set(self, prop, value):
        return False

    def read(self):
        # Test variant only. Frame 90 is between movements at 3.0 and 4.0 s.
        if self.extra and self.cap.get(cv2.CAP_PROP_POS_FRAMES) == 90:
            self.extra -= 1
            return True, self.last.copy()
        ok, frame = self.cap.read()
        if ok:
            self.last = frame
        elif self.last is None:
            raise RuntimeError("Could not decode the clip")
        # Keep the final neutral pose while M2 waits for a natural sentence break.
        return True, self.last.copy()

    def release(self):
        self.cap.release()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--vision", default="http://127.0.0.1:8767")
    parser.add_argument("--paced", action="store_true", help="Add one second of rest between signs in the test clip")
    args = parser.parse_args()
    app = create_app(inference_mode="pi-split", vision_backend_url=args.vision,
                     fallback_threshold_seconds=0, measure_pose=True)
    with TestClient(app) as client:
        camera = ClipCamera(args.paced)
        with patch.object(app.state.manager, "_open_capture", return_value=camera):
            client.post("/api/session/start", json={"camera_index": 0}).raise_for_status()
            try:
                while time.monotonic() - camera.start < camera.duration + 20:
                    state = client.get("/api/state").json()
                    if state["utterances"] or state["last_error"]:
                        break
                    time.sleep(0.1)
                elapsed = time.monotonic() - camera.start
                turns = state["utterances"]
                print(json.dumps(dict(paced=args.paced, seconds=round(elapsed, 2), capture_fps=state["capture_fps"],
                                      error=state["last_error"], turns=[u["raw_glosses"] for u in turns],
                                      timings=[g["timing"] for g in state["glosses"]]), ensure_ascii=False))
                if not turns or turns[0]["raw_glosses"] != ["Dài", "Khăn quàng cổ"] or turns[0]["reason"] != "utterance_rest" or any(g["raw"]["low_confidence"] for g in state["glosses"]):
                    raise SystemExit("Unexpected live recognition or missing rest boundary")
            finally:
                client.post("/api/session/stop").raise_for_status()


if __name__ == "__main__":
    main()
