# Frozen 07b turn correction

Enable the profile on the M2 server with `--precision-profile`. From `slr-m2/`, add SciPy to the existing Python 3.11 environment and start the server.

```sh
python -m pip install 'scipy>=1.11,<2'
python -m deployment.m2.server --precision-profile
```

For Pi split mode, append `--precision-profile` to the existing `pi_start.sh` options. If the Pi uses remote inference or can fall back to remote inference, also start the LAN Vision Backend with `--precision-windows`. This makes both inference executors attach evidence from the pinned checkpoint. The inference executor with precision enabled uses the Torch 07b checkpoint so it can access the classifier input embedding. The stock ONNX graph exposes logits only. Measure Pi latency separately before enabling the profile on the kiosk.

`precision_runtime/outputs/` contains the frozen policy, lexical weights, 738-entry continuous reference gallery and training-only isolated gallery. Keep the directory structure when copying `slr-m2` and keep the usual verified 07b bundle. These assets are sufficient to enable the profile. A labeled continuous PBL6 gallery is optional.

## Turn contract

- Segment inference records the original 07b probabilities and generates alternate windows from the same normalized landmark segment. The available windows use the frozen trimmed-clip recipe, including one-sided trims. The extended slot is unavailable because the input ends at the segment boundaries.
- The FIFO worker runs correction after all queued segment recognitions in a turn, before publishing `utterance_ready`. It publishes `segments[].context_candidate` only for substitutions and retains the untouched `segments[].raw.top5` for provenance. The turn includes `revised_glosses` and `correction` with the profile, status, per-position decisions, and number of witness-bearing segments when applied. The same projected segments appear in the HTTP finish response and state snapshots.
- A missing alternate-window result still allows the explicit semantic rule when the recognition result has the pinned checkpoint identity. An incompatible checkpoint or malformed evidence retains the raw turn. A turn with an incomplete segment or a manual selection also keeps the existing choices. Raw low-confidence results that the policy keeps still use the existing manual review flow.
- The web app resolves the manual selection first, then the context candidate, then the raw first choice. Its existing Vietnamese draft step reads those finalized gloss labels. M2 leaves `vietnamese_sentence` empty.

## Archived smoke replay

From `slr-m2/`, pass the previous workspace's `work/sequence_corrector/pbl6_with_paths.jsonl` and `work/sequence_corrector/precision_entrypoint_check.jsonl` to the replay. The manifest points to the original local archive folders.

```sh
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 python -m deployment.m2.smoke_precision \
  /path/to/pbl6_with_paths.jsonl /path/to/precision_entrypoint_check.jsonl
python -m pytest -q deployment/m2/test_turn_precision.py
```

The smoke replay uses the saved segment boundaries and checksummed original 07b model inputs. It recomputes alternate-window evidence from archived normalized landmarks, closes each turn through the M2 HTTP endpoint, and checks raw score parity, event order and the frozen decisions. All 12 segments across four videos and five attempts matched the standalone result. The replay covers the classifier and turn integration from archived artifacts. Live capture, fresh segmentation and Pi performance require a live run.
