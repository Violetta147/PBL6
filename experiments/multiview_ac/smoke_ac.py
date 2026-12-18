"""Small deterministic CPU contract tests. No real dataset required."""
from pathlib import Path
import tempfile

import numpy as np
import torch

from data import STREAMS, BoneWindowDataset, augment, features
from run_ac import fuse_views, loss, statistics
from architecture_models import build_model
from slgcn_bone_07b import BoneSequenceDataset
from slgcn_ensemble_07c import StreamSequence


def smoke():
    torch.set_num_threads(2)
    torch.manual_seed(42)
    rng = np.random.default_rng(42)
    t = 35
    arrays = {"xy": rng.normal(0, .2, (t, 50, 2)).astype(np.float32),
              "usable_mask": np.ones((t, 50), bool), "observed_mask": np.ones((t, 50), bool),
              "imputed_mask": np.zeros((t, 50), bool),
              "normalization_fallback": np.zeros(t, bool),
              "association_method": np.full((t, 2), "pose"),
              "frame_indices": np.arange(t), "timestamps": np.arange(t) / 25}
    original = arrays["xy"].copy()
    for stream in STREAMS:
        source = object.__new__(StreamSequence)
        source.stream = stream
        expected = source.adapt_clip(arrays)
        actual = features(arrays, stream)
        assert torch.equal(expected["x"], actual["x"]), stream
        for preset in ("BASELINE", "LIGHT", "STRONG"):
            one = augment(arrays, preset, {}, np.random.default_rng(1))
            two = augment(arrays, preset, {}, np.random.default_rng(1))
            x = features(one, stream)["x"]
            assert torch.equal(x, features(two, stream)["x"])
            assert x.shape == (150, 28, 8) and x.isfinite().all()
    np.testing.assert_array_equal(arrays["xy"], original)
    rows = [{"view": v, "recording_group_id": "same", "label_id": 0, "signer_id": "S"}
            for v in ("front", "left", "right")]
    scores = np.arange(1200, dtype=np.float32).reshape(3, 400)
    fused, metadata = fuse_views(scores, rows)
    np.testing.assert_array_equal(fused[0], scores.mean(0))
    assert len(metadata) == 1 and statistics(scores, rows)["overall"]["n"] == 3

    batch = BoneWindowDataset([features(arrays, "bone")], True)[0]
    inputs = [batch[k].unsqueeze(0) for k in ("x", "real", "time")]
    model = build_model("sl_gcn", 400)
    optimizer = torch.optim.SGD(model.parameters(), lr=.001, momentum=.9)
    logits = model(*inputs)
    labels = torch.tensor([2])
    teacher = torch.randn_like(logits)
    mask = torch.tensor([True])
    torch.testing.assert_close(loss(logits, labels, teacher, mask, 2, 0),
                               torch.nn.functional.cross_entropy(logits, labels))
    loss(logits, labels, teacher, mask, 2, .5).backward()
    assert model.classifier.weight.grad.isfinite().all()
    optimizer.step()
    with tempfile.TemporaryDirectory() as folder:
        p = Path(folder) / "last.pt"
        torch.save({"model": model.state_dict(), "optimizer": optimizer.state_dict()}, p)
        clone = build_model("sl_gcn", 400)
        fresh = torch.optim.SGD(clone.parameters(), lr=.001, momentum=.9)
        state = torch.load(p, weights_only=True)
        clone.load_state_dict(state["model"])
        fresh.load_state_dict(state["optimizer"])
        clone.eval()
        model.eval()
        torch.testing.assert_close(clone(*inputs), model(*inputs))
        fresh.zero_grad()
        torch.nn.functional.cross_entropy(clone(*inputs), labels).backward()
        fresh.step()
    print("PASS: 4-stream parity, augmentation, fusion, scoring, KD, backward and checkpoint resume")


if __name__ == "__main__":
    smoke()
