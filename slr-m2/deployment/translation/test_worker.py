"""Contract checks without model files. Run from the translation directory."""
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

    def test_graph_integrity(self):
        with patch.object(serve.BaseTranslator, "__init__", return_value=None), \
                patch.object(serve, "sha256", return_value="wrong"):
            with self.assertRaisesRegex(ValueError, "FP32 graph"):
                serve.OnnxTranslator(None, 4, serve.HERE)


if __name__ == "__main__":
    unittest.main()
