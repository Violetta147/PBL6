# C1 Joint + Joint Motion INT8 on Pi 4

The C1 launcher injects the two-stream ONNX classifier into the existing M2 split controller. It runs Joint and Joint Motion on the Pi in sequence, combines their logits with weights 1.0 and 0.5, and preserves the 07b gloss IDs and kiosk prediction response. The launcher uses four CPU threads. The 07b-only alternate-window and lexical correction profile is disabled when this launcher starts the kiosk.

## Stage and verify

Use the [pinned AUTO20 source ZIP](https://drive.google.com/file/d/1LlaZuZbWnW2DRMqXdKzqtmu4_fHXrdFG/view). The activation ranges in these graphs were calibrated on 48 AUTO20 Train landmark clips. Static INT8 QDQ targets Conv, Gemm and MatMul. Graph and source hashes are checked by the staging script.

From the `slr-m2` directory, use the kiosk Python environment with PyTorch, NumPy, and ONNX Runtime.

```bash
PY="$HOME/pbl6-venv/bin/python"
RELEASE="$HOME/PBL6/slr-releases/c1-pair-int8-v1"
"$PY" deployment/m2/c1_pair/stage_release.py --auto20-source /path/to/multiview_ac_auto20_v1.zip --out "$RELEASE"
(cd "$RELEASE" && sha256sum -c SHA256SUMS)
"$PY" "$RELEASE/serve_c1_pair.py" --check outputs/sample_014159_landmarks.npz
```

The reference output is gloss ID 95, “Dài”. The launcher's settings match the Pi kiosk service with local recognition on port 8765, Vision on port 8767, WebSocket pose transport, one pose request in flight, four seconds utterance rest and automatic classifier fallback disabled.

## Activate or roll back

While the kiosk is idle, add a user systemd drop-in at `~/.config/systemd/user/pbl6-split-slr.service.d/90-c1-pair-int8.conf`. For the Pi account `pi`, use the following contents.

```ini
[Service]
ExecStart=
ExecStart=/home/pi/pbl6-venv/bin/python -B -u /home/pi/PBL6/slr-releases/c1-pair-int8-v1/serve_c1_pair.py
```

Reload and restart, then check live model identity.

```bash
systemctl --user daemon-reload
systemctl --user restart pbl6-split-slr.service
curl -fsS http://127.0.0.1:8765/api/health
```

Expect `status=ok`, `model_id=c1-joint-joint-motion-int8`, and `active_executor=pi_local`. To restore 07b, move the C1 drop-in out of the service directory, run the same reload and restart, and confirm the 07b checkpoint prefix `7934805b`. The original service unit retains the 07b launch command.

## Pi verification

The live kiosk health endpoint reported the expected C1 graph hashes after activation. The recognizer returned “Dài” on clip `014159` with confidence 0.9950, and the gloss audio endpoint returned HTTP 200. On an earlier run of 30 fixed clips, the INT8 pair reached 1.379 s model p95 at four CPU threads and matched its FP32 counterpart on all 30 predictions. The Pi reported a thermal-limit flag at the end of that benchmark. Camera-to-display latency remains unmeasured.
