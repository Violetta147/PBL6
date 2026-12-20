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

From the deployment repository root, with Python 3.11 or later:

```sh
python3 -m venv "$HOME/.venvs/pbl6-translation"
"$HOME/.venvs/pbl6-translation/bin/pip" install -r slr-m2/deployment/translation/requirements.txt
"$HOME/.venvs/pbl6-translation/bin/python" slr-m2/deployment/translation/serve.py \
  --checkpoint "$HOME/pbl6-models/selected_checkpoint" --port 8770
```

The worker listens on `127.0.0.1:8770` and loads the checkpoint once. For a local kiosk on the same host, launch the STT app with `PBL6_TRANSLATION_PORT=8770`. Check readiness with `curl --fail http://127.0.0.1:8770/health`.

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
