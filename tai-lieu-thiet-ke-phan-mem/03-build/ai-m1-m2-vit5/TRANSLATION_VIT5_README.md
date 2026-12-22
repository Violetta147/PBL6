# Automatic signing messages with ViT5

The Pi runs SL-GCN 07b with ONNX Runtime once per completed sign. Each `gloss_result` displays the raw top prediction immediately. The recognition worker never requests translation, computes alternate windows or waits for a correction. Low confidence changes highlighting only.

At rest, manual finish or session stop, the kiosk moves the turn into the conversation and clears the live signing area. It saves the ordered glosses and their top candidates once per session and utterance. One or two glosses stay literal. Longer messages show **Đang dịch…** until the laptop returns a result. Translation updates the same message ID. Only final messages are queued in order for Web Admin when the conversation owner has enabled sharing.

```mermaid
sequenceDiagram
    participant Pi as Pi recognizer
    participant UI as Kiosk
    participant Store as Local conversation
    participant Mac as Laptop ViT5
    Pi->>UI: gloss_result after one ONNX pass per sign
    Pi->>UI: utterance_ready
    UI->>UI: Display message and clear live glosses
    UI->>Store: Save turn once
    par Continue recognition
        Pi->>UI: Next gloss_result
    and Translate messages of at least three signs
        UI->>Store: Request translation by message ID
        Store->>Mac: Ordered 07b IDs
        Mac-->>Store: Vietnamese or ABSTAIN
        Store-->>UI: Update saved message and companion
    end
```

The laptop uses ViT5-base from notebook 11, run `07b-vit5-base-v7-20261220T092353574070Z`.

The [checkpoint run](https://drive.google.com/drive/folders/1GDlfYOONViSAWW0L4EGq511BmGamVazE) is in PBL6_Cloud. Copy the complete `selected_checkpoint/` directory to the **translation host** outside the checkout. The 904 MB weights and tokenizer are deployed together. Git contains the serving code and the [frozen manifest](vit5_v7.json) with the expected hashes. The worker verifies the files and 07b label map before opening its port.

## Start the worker on the Vision host

From the deployment repository root, use Python 3.11 on the laptop. Export once to a new directory outside Git. The exporter checks the frozen checkpoint and prints SHA-256 digests. The worker checks both graphs against the committed manifest before it starts. Different exporter versions may produce different bytes. Use the pinned stack and investigate any mismatch before serving.

```sh
dir=slr-m2/deployment/translation
run="$HOME/.local/share/pbl6/translation/07b-vit5-base-v7-20261220T092353574070Z"
python3 -m venv "$HOME/.venvs/pbl6-translation"
py="$HOME/.venvs/pbl6-translation/bin/python"
"$py" -m pip install -r "$dir/requirements.txt"
"$py" "$dir/export_fp32.py" --checkpoint "$run/selected_checkpoint" --output "$run/onnx-fp32"
"$py" "$dir/serve.py" --checkpoint "$run/selected_checkpoint" --onnx-dir "$run/onnx-fp32" --port 8770
```

The ONNX CPU worker uses four intra-op threads, one inter-op thread, greedy cached decoding and up to 96 new tokens. It requires the verified checkpoint directory but loads only the tokenizer and FP32 graphs for inference. A serving-only installation can use `requirements-onnx.txt`. Omit `--onnx-dir` and any thread override to restore the two-thread PyTorch worker with the full dependencies.

Check `curl --fail http://127.0.0.1:8770/health` for `onnx-fp32`, four threads and a 96-token limit. The kiosk still uses `PBL6_TRANSLATION_PORT=8770`. For a side-by-side check keep the original PyTorch service on 8770 and start the ONNX command on 8771. Run `"$py" "$dir/verify_workers.py" /path/to/latency/base.csv --output /tmp/worker_parity.csv`. This uses the validation and diagnostic benchmark CSV with group, id, ids and output columns. The comparison alternates request order and checks the full draft responses. Run `python -m unittest test_worker` from the translation directory for tests without model files.

## Connect the Pi kiosk in split mode

Deploy the rebuilt STT app and updated Pi start script using the normal kiosk deployment. Keep translation on the Vision host alongside the split pipeline. The Pi needs the code and an SSH tunnel to the Vision host. Its capture and recognition services continue to use their existing connections.

On the Pi, open a tunnel to the Vision host over the LAN or a configured VPN. Keep the tunnel running while the kiosk uses translation.

```sh
ssh -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 \
  -N -L 127.0.0.1:8770:127.0.0.1:8770 user@vision-host
```

On the Pi in another shell, check the tunnel and start the existing split pipeline from the `slr-m2` directory with the actual Vision host address:

```sh
curl --fail http://127.0.0.1:8770/health
PBL6_TRANSLATION_PORT=8770 bash deployment/m2/pi_start.sh <VISION_HOST_IP> --mode pi-split
```

When updating a systemd installation, remove the old `--precision-profile` switch from the recognition service before restarting. The Pi needs ONNX Runtime and the existing 07b ONNX file. The service fails to start if either is missing.

If ViT5 abstains or is unavailable, the kiosk uses the offline rules and labels the fallback. An omitted translation port also selects this fallback. Time and negation warnings appear below the translated text. Automatic speech follows the kiosk speaker setting after finalization. No signer confirmation is recorded.

## C1 lexical correction

For C1 INT8 split recognition, use the updated C1 release and kiosk app with the laptop worker above. Before a closed turn is saved, the kiosk sends the fused top three plus the entropy and two candidate margins from each existing C1 stream to the laptop's separate `/correct` endpoint. The frozen Variant B NumPy/SciPy bundle reranks only those three candidates. The translation and rule-based draft stages consume the resulting gloss IDs through their existing paths.

Set `PBL6_C1_LEXICAL=0` when starting the laptop worker to bypass Variant B. Single-sign turns, turns without complete C1 summaries, and turns whose correction request fails retain the original glosses.
