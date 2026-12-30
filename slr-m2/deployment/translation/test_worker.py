"""Contract checks without model files. Run from the translation directory."""
import os
import unittest
from unittest.mock import Mock, patch

import numpy as np

import serve


class WorkerTests(unittest.TestCase):
    def setUp(self):
        self.worker = object.__new__(serve.OnnxTranslator)
        self.worker.labels = {0: "Anh"}
        self.worker.tokenizer = Mock()
        self.worker.tokenizer.encode.return_value.ids = [7, 1]
        self.worker.encoder = Mock()
        self.worker.decoder = Mock()
        self.worker.cross = ["cross0"]
        self.worker.past = ["past0"]
        self.worker.encoder.run.return_value = [np.zeros(1)]

    def test_greedy_limit_and_fresh_cache(self):
        lengths = []

        def step(_, state):
            n = int(state["pos"][0])
            lengths.append(state["past0"].shape[2])
            return np.array([[7]]), np.zeros((1, 12, n+1, 64))

        self.worker.decoder.run.side_effect = step
        self.worker.tokenizer.decode.return_value = "Anh"
        for _ in range(2):
            self.assertEqual(self.worker.draft([0])["text"], "Anh")
        self.assertEqual(lengths, list(range(96)) * 2)

    def test_eos_and_abstain(self):
        self.worker.decoder.run.return_value = [np.array([[1]])]
        self.worker.tokenizer.decode.return_value = " ABSTAIN "
        self.assertEqual(self.worker.draft([0])["status"], "abstain")
        self.worker.decoder.run.assert_called_once()

    def test_overlength(self):
        self.worker.tokenizer.encode.return_value.ids = [2] * 129
        self.assertEqual(self.worker.draft([0])["status"], "unavailable")
        self.worker.encoder.run.assert_not_called()

    def test_c1_frozen_correction_and_fail_open(self):
        from c1_lexical import C1Lexical

        # Compact summaries from one archived C1 replay turn.
        raw = [293, 391, 350]
        segments = [
            {"ids": [293, 309, 277], "scores": [0.45571071, 0.2522777, 0.17952336],
             "c1_lexical_v1": {'joint': [0.95276529, -2.99776649, -2.45271683], 'joint_motion': [0.49400905, 4.22154808, 2.11077404]}},
            {"ids": [391, 59, 114], "scores": [0.99993777, 3.217e-05, 1.02e-05],
             "c1_lexical_v1": {'joint': [0.00074876, -11.4460125, -12.26358509], 'joint_motion': [0.00483641, -8.14155769, -9.95079231]}},
            {"ids": [350, 180, 253], "scores": [0.34436318, 0.24983834, 0.20833169],
             "c1_lexical_v1": {'joint': [1.89440799, 0.27252579, 0.0], 'joint_motion': [1.32941163, -1.50769615, -1.50769615]}},
        ]
        engine = C1Lexical()
        self.assertEqual(engine.correct(raw, segments), [309, 391, 350])
        # A tie on the proposed replacement cannot borrow support from rank three.
        segments[0]["c1_lexical_v1"]["joint_motion"][1] = 0.
        self.assertEqual(engine.correct(raw, segments), raw)
        self.assertEqual(engine.correct(raw[:1], segments[:1]), raw[:1])
        self.assertEqual(engine.correct(raw, [None, *segments[1:]]), raw)
        with patch.dict(os.environ, {"PBL6_C1_LEXICAL": "0"}), \
                patch.object(serve.TranslationServer, "server_bind"), \
                patch.object(serve.TranslationServer, "server_activate"):
            with serve.TranslationServer(0, self.worker) as server:
                self.assertIsNone(server.corrector)

    def test_graph_integrity(self):
        with patch.object(serve.BaseTranslator, "__init__", return_value=None), \
                patch.object(serve, "sha256", return_value="wrong"):
            with self.assertRaisesRegex(ValueError, "FP32 graph"):
                serve.OnnxTranslator(None, 4, serve.HERE)


if __name__ == "__main__":
    unittest.main()
