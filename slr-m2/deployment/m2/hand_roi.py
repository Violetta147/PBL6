"""Experimental recovery of the active hand from a known wrist ROI."""
from types import SimpleNamespace

import cv2
import numpy as np


def open_hand_landmark_graph():
    from google.protobuf import text_format
    from mediapipe.framework import calculator_pb2
    from mediapipe.python import solution_base

    graph = text_format.Parse("""
        input_stream: "image"
        input_stream: "roi"
        input_side_packet: "complexity"
        output_stream: "landmarks"
        output_stream: "world"
        output_stream: "handedness"
        node {
          calculator: "HandLandmarkCpu"
          input_stream: "IMAGE:image"
          input_stream: "ROI:roi"
          input_side_packet: "MODEL_COMPLEXITY:complexity"
          output_stream: "LANDMARKS:landmarks"
          output_stream: "WORLD_LANDMARKS:world"
          output_stream: "HANDEDNESS:handedness"
        }
    """, calculator_pb2.CalculatorGraphConfig())
    return solution_base.SolutionBase(graph_config=graph, side_inputs={"complexity": 1})


class ActiveHandROI:
    def __init__(self):
        self.graph = None

    def close(self):
        if self.graph is not None:
            self.graph.close()
            self.graph = None

    def recover(self, entries, packed, full, assemble_frames, pack_candidates):
        height, width = entries[0].bgr.shape[:2]
        scale = np.array([width, height])
        pose = full["raw_pose_xyz"][:, :, :2]
        relative = pose[:, 4:6] - pose[:, :2]
        observed = full["associated_hand_observed"].all(-1)
        travel = []
        for side in (0, 1):
            path = relative[:, side]
            path = path[np.isfinite(path).all(axis=-1)]
            motion = np.diff(np.quantile(path, [.1, .9], axis=0), axis=0) if len(path) >= 3 else [0., 0.]
            travel.append(np.linalg.norm(motion))
        active = int(np.argmax(travel))
        other = 1 - active

        eligible = []
        detections = np.diff(full["hand_candidate_offsets"])
        wrist_visible = full["raw_pose_visibility"][:, 4 + active] >= .5
        for i, points in enumerate(pose * scale):
            if (detections[i] != 1 or observed[i, active] or not observed[i, other]
                    or not wrist_visible[i]):
                continue
            wrist, elbow = points[4 + active], points[2 + active]
            shoulder = np.linalg.norm(points[0] - points[1])
            if not np.isfinite(np.r_[wrist, elbow, shoulder]).all() or shoulder < 20:
                continue
            if np.any(wrist < 0) or np.any(wrist >= scale):
                continue
            eligible.append((i, wrist, wrist - elbow, shoulder))

        if not eligible:
            return full
        from mediapipe.framework.formats import rect_pb2

        if self.graph is None:
            self.graph = open_hand_landmark_graph()

        updated = list(packed)
        for index in np.linspace(0, len(eligible) - 1, min(16, len(eligible)), dtype=int):
            i, wrist, arm, shoulder = eligible[index]
            center = wrist + .25 * arm
            size = float(np.clip(max(.68 * shoulder, 1.15 * np.linalg.norm(arm)), 36, .65 * min(height, width)))
            roi = rect_pb2.NormalizedRect(x_center=center[0] / width, y_center=center[1] / height,
                                         width=size / width, height=size / height,
                                         rotation=np.arctan2(arm[0], -arm[1]))
            result = self.graph.process({"image": cv2.cvtColor(entries[i].bgr, cv2.COLOR_BGR2RGB), "roi": roi})
            if not (result.landmarks and result.world and result.handedness):
                continue
            hand = SimpleNamespace(multi_hand_landmarks=[result.landmarks],
                                   multi_hand_world_landmarks=[result.world],
                                   multi_handedness=[result.handedness])
            extra = pack_candidates(hand, (0, 0, width, height), width, height)
            xyz = extra["hand_candidate_xyz"][0]
            if not np.isfinite(xyz).all():
                continue
            point = xyz[0, :2] * scale
            distance = np.linalg.norm(point - wrist)
            other_wrist = full["associated_hand_xyz"][i, other, 0, :2] * scale
            if (distance <= min(.35 * size, .32 * shoulder)
                    and np.linalg.norm(point - other_wrist) > max(1.25 * distance, .15 * size)):
                updated[i] = {**packed[i], **{
                    key: np.concatenate((packed[i][key], value)) for key, value in extra.items()
                }}

        result = assemble_frames(updated, None, height / width)
        before, after = full["associated_hand_xyz"], result["associated_hand_xyz"]
        # A recovered candidate can influence later association. Keep the original if that moves a seen hand.
        if (np.array_equal(after[observed], before[observed], equal_nan=True)
                and np.array_equal(after[:, other], before[:, other], equal_nan=True)):
            return result
        return full
