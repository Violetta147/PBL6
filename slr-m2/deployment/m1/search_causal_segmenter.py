"""Search compact, causal phase students with a fixed teacher and source split."""
import argparse
import json
from pathlib import Path
import statistics
import time

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F
from torch.nn.utils.rnn import pad_sequence


class CausalPhaseNet(nn.Module):
    def __init__(self, width, depth, kernel):
        super().__init__()
        self.stem = nn.Conv1d(56, width, 1)
        self.blocks = nn.ModuleList()
        self.pads = []
        for level in range(depth):
            dilation = 2 ** level
            self.pads.append((kernel - 1) * dilation)
            self.blocks.append(nn.Sequential(
                nn.Conv1d(width, width, kernel, dilation=dilation, groups=width),
                nn.Conv1d(width, width, 1), nn.ReLU(),
            ))
        self.head = nn.Conv1d(width, 5, 1)

    def forward(self, features):
        x = self.stem(features.transpose(1, 2))
        for pad, block in zip(self.pads, self.blocks, strict=True):
            x = x + block(F.pad(x, (pad, 0)))
        return self.head(x).transpose(1, 2)


def load(directory):
    rows = []
    for file in sorted(directory.glob("*.npz")):
        with np.load(file, allow_pickle=False) as z:
            x, logits, mask = (z[key] for key in ("features", "logits", "valid"))
            if (x.ndim != 2 or x.shape[1] != 56 or logits.shape != (len(x), 5)
                    or mask.shape != (len(x),) or not mask.any()
                    or not np.isfinite(x).all() or not np.isfinite(logits).all()):
                raise ValueError(f"Invalid cached example: {file}")
            rows.append((str(z["source_sha256"]), torch.from_numpy(x).float(),
                         torch.from_numpy(logits).float(), torch.from_numpy(mask).bool()))
    if not rows or len({r[0] for r in rows}) != len(rows):
        raise ValueError(f"Empty subset or repeated original in {directory}")
    return rows


def endpoints(phases, mask):
    signs, valid = phases == 2, mask
    return (np.flatnonzero(signs[:-1] & ~signs[1:] & valid[:-1] & valid[1:]) + 1).tolist()


@torch.inference_mode()
def measure(model, items, device):
    confusion = np.zeros((4, 4), dtype=np.int64)
    hits, expected_count, predicted_count = 0, 0, 0
    offsets = []
    for _, x, logits, mask in items:
        pred = model(x[None].to(device))[0, :, :4].argmax(-1).cpu().numpy()
        truth = logits[:, :4].argmax(-1).numpy()
        mask = mask.numpy()
        np.add.at(confusion, (truth[mask], pred[mask]), 1)
        expected, predicted = endpoints(truth, mask), endpoints(pred, mask)
        expected_count += len(expected)
        predicted_count += len(predicted)
        available = set(predicted)
        for ref in expected:
            if not available:
                break
            match = min(available, key=lambda p: (abs(p-ref), p))
            if abs(match-ref) <= 2:
                hits += 1
                offsets.append((match-ref)*40)
                available.remove(match)
    support = confusion.sum(axis=0) + confusion.sum(axis=1)
    scores = 2 * np.diag(confusion)[support > 0] / support[support > 0]
    return {
        "phase_macro_f1": float(scores.mean()),
        "teacher_sign_exit_f1_at_80ms": 2*hits/max(1, expected_count+predicted_count),
        "teacher_sign_exits": expected_count, "student_sign_exits": predicted_count,
        "matched_exit_delta_median_ms": statistics.median(offsets) if offsets else None,
    }


def check_causality(model, sequence, device):
    with torch.inference_mode():
        x = sequence[None].to(device)
        half = x.shape[1] // 2
        torch.testing.assert_close(model(x)[:, :half], model(x[:, :half]), atol=1e-5, rtol=1e-5)


def fit(model, training, epochs, deadline, device):
    optimizer = torch.optim.AdamW(model.parameters(), lr=.002)
    counts = torch.bincount(torch.cat([y[m,:4].argmax(-1) for _, _, y, m in training]), minlength=4)
    weights = counts.clamp_min(1).float().rsqrt()
    weights = (weights / weights.mean()).to(device)
    for _ in range(epochs):
        for batch in torch.randperm(len(training)).split(8):
            if time.monotonic() >= deadline:
                raise TimeoutError("Training time budget reached")
            xs, ys, masks = zip(*[(training[i][1], training[i][2], training[i][3]) for i in batch])
            x, y, mask = (pad_sequence(z, batch_first=True).to(device) for z in (xs, ys, masks))
            pred = model(x)[mask]
            y = y[mask]
            phase = y[:, :4].argmax(-1)
            hard = F.cross_entropy(pred[:, :4], phase, weight=weights)
            soft = F.kl_div(F.log_softmax(pred[:, :4]/2, -1),
                            F.softmax(y[:, :4]/2, -1), reduction="batchmean") * 4
            onset = F.binary_cross_entropy_with_logits(pred[:, 4], y[:, 4].sigmoid())
            loss = .6 * hard + .4 * soft + .15 * onset
            optimizer.zero_grad(set_to_none=True)
            loss.backward()
            optimizer.step()


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--data", required=True, type=Path)
    p.add_argument("--out", required=True, type=Path)
    p.add_argument("--seconds", type=int, default=420)
    p.add_argument("--epochs", type=int, default=12)
    p.add_argument("--device", default="cpu", choices=("cpu", "cuda"))
    args = p.parse_args()
    if args.out.exists() or not 1 <= args.seconds <= 1650 or args.epochs < 1:
        p.error("Use a fresh output directory, 1–1650 seconds and a positive epoch count")
    if args.device == "cuda" and not torch.cuda.is_available():
        p.error("CUDA runtime unavailable")
    torch.set_num_threads(2)
    torch.manual_seed(1234)
    train, val, test = [load(args.data / name) for name in ("train", "validation", "test")]
    source_sets = [{r[0] for r in rows} for rows in (train,val,test)]
    if sum(map(len,source_sets)) != len(set.union(*source_sets)):
        p.error("Source overlap across subsets")
    args.out.mkdir()
    deadline = time.monotonic() + args.seconds
    results = []
    best = None
    for width, depth, kernel in ((16, 2, 3), (24, 3, 3), (32, 4, 3), (24, 3, 5)):
        torch.manual_seed(1234)
        model = CausalPhaseNet(width, depth, kernel).to(args.device)
        try:
            fit(model, train, args.epochs, deadline, args.device)
        except TimeoutError:
            break
        model.eval()
        check_causality(model, val[0][1], args.device)
        scores = measure(model, val, args.device)
        npar = sum(p.numel() for p in model.parameters())
        score = .6*scores["phase_macro_f1"] + .4*scores["teacher_sign_exit_f1_at_80ms"]
        candidate = dict(architecture=[width,depth,kernel],parameters=npar,score=score,validation=scores)
        print(json.dumps(candidate), flush=True)
        results.append(candidate)
        if best is None or (score,-npar) > (best[0],-best[1]):
            best = (score,npar,candidate,model)
    if best is None:
        p.error("No architecture trained to the common epoch budget")
    _, _, winner, model = best
    test_scores = measure(model, test, args.device)
    cpu = model.cpu()
    example = val[0][1][None]
    checkpoint = args.out / "causal-phase.pt"
    torch.save({"architecture": winner["architecture"],"state_dict":cpu.state_dict()},checkpoint)
    graph = args.out / "causal-phase.onnx"
    torch.onnx.export(cpu, example, graph, input_names=["features"], output_names=["logits"],
                      dynamic_axes={"features":{0:"batch",1:"frames"},"logits":{0:"batch",1:"frames"}},
                      opset_version=17, dynamo=False)
    import onnxruntime as ort
    export = ort.InferenceSession(str(graph), providers=["CPUExecutionProvider"])
    with torch.inference_mode():
        for x in (example, example[:, :example.shape[1]//2]):
            y=export.run(["logits"], {"features":x.numpy()})[0]
            np.testing.assert_allclose(y, cpu(x).numpy(), rtol=1e-4, atol=1e-4)
    report = dict(scope="teacher agreement, source-video split; no human-phase or live evaluation",
                  split_clips=[len(train),len(val),len(test)],winner=winner,test=test_scores,candidates=results)
    (args.out/"scores.json").write_text(json.dumps(report,indent=2)+"\n", encoding="utf-8")
    print(json.dumps(report),flush=True)


if __name__ == "__main__":
    main()
