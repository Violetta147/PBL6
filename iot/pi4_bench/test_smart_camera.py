import unittest
from unittest.mock import Mock, patch
from contextlib import ExitStack
import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location("smart_camera", Path(__file__).with_name("smart_camera.py"))
camera = importlib.util.module_from_spec(spec)
spec.loader.exec_module(camera)


def pose(x=0.5, shoulders=0.34, hips=0.62):
    return {"pose": [[x, shoulders, 0]] * 6 + [[x, hips, 0]] * 2, "visibility": [1] * 8}


class TestFraming(unittest.TestCase):
    def test_invalid_landmarks(self):
        data = pose()
        data["visibility"][7] = 0
        self.assertEqual(camera.target(data), ("NO_POSE", None))
        self.assertEqual(camera.target(pose(float("nan")))[0], "NO_POSE")
        self.assertEqual(camera.target(pose(hips=0.8))[0], "STEP_BACK")
        self.assertEqual(camera.target(pose(shoulders=0.26, hips=0.647))[0], "TRACK")
        self.assertEqual(camera.target(pose(hips=0.4))[0], "MOVE_CLOSER")

    def test_center_and_outlier(self):
        status, error = camera.target(pose())
        self.assertEqual(status, "TRACK")
        self.assertIsNone(camera.correction([error] * 3 + [(0.4, 0)], [1, 1], [0, 0]))

    def test_direction_and_bounds(self):
        for axis in (0, 1):
            for sign in (1, -1):
                for side in (1, -1):
                    error = [0, 0]
                    error[axis] = side * 0.2
                    expected = -side * sign
                    self.assertEqual(camera.correction([error] * 4, [sign] * 2, [0, 0]),
                                     (axis, expected * 15))
                    with self.assertRaises(RuntimeError):
                        camera.correction([error] * 4, [sign] * 2, [expected * 70] * 2)

    def test_locked_until_session_end(self):
        states = [{"running": False}, {"running": True, "session_id": "demo"}, {"running": False}]
        with patch.object(camera, "api", side_effect=states), patch.object(camera.time, "sleep"), \
                patch.object(camera, "move") as move:
            camera.hold_for_signing()
            move.assert_not_called()

    def test_busy(self):
        with patch.object(camera, "api", return_value={"running": True}):
            with self.assertRaises(RuntimeError):
                camera.check_idle()

    def run_sequence(self, stack, frames):
        fake_camera = Mock()
        cv2 = Mock()
        cv2.imencode.return_value = (True, Mock())
        stack.enter_context(patch.dict("sys.modules", {"cv2": cv2}))
        stack.enter_context(patch.object(camera, "frame"))
        stack.enter_context(patch.object(camera, "api", side_effect=frames))
        stack.enter_context(patch.object(camera, "check_idle", return_value="vision"))
        stack.enter_context(patch.object(camera, "arm", return_value=["pan", "tilt"]))
        stack.enter_context(patch.object(camera.time, "sleep"))
        stack.enter_context(patch("builtins.print"))
        move = stack.enter_context(patch.object(camera, "move"))
        lock = stack.enter_context(patch.object(camera, "hold_for_signing"))
        return fake_camera, move, lock

    def test_end_to_end_alignment(self):
        frames = [pose(0.58)] * 8 + [pose()] * 4
        with ExitStack() as stack:
            cap, move, lock = self.run_sequence(stack, frames)
            camera.align(cap, "vision", [1, -1], stack, 10)
            move.assert_called_once_with(["pan", "tilt"], 0, -15)
            cap.release.assert_called_once()
            lock.assert_called_once()

    def test_lost_pose_or_reversed_direction(self):
        lost = pose()
        lost["visibility"] = [0] * 8
        for last in (lost, pose(0.7)):
            with self.subTest(last=last), ExitStack() as stack:
                cap, move, lock = self.run_sequence(stack, [pose(0.6)] * 8 + [last] * 4)
                with self.assertRaises(RuntimeError):
                    camera.align(cap, "vision", [1, -1], stack, 10)
                move.assert_called_once()
                lock.assert_not_called()


if __name__ == "__main__":
    unittest.main()
