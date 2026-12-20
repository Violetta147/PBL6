# ViT5 Vietnamese drafts

The translation worker uses the ViT5-base checkpoint selected by validation loss in notebook 11, run `07b-vit5-base-v7-20261220T092353574070Z`. It consumes the ordered, finalized 07b IDs after context correction. The kiosk shows the Vietnamese draft for review and records its model when the user confirms it.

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
PBL6_TRANSLATION_PORT=8770 bash deployment/m2/pi_start.sh <VISION_HOST_IP> --mode pi-split --precision-profile
```

When the worker is unavailable or returns `ABSTAIN`, the kiosk shows the rule-based draft with a notice. Omit `PBL6_TRANSLATION_PORT` to use rule-based translation by default. A translated sentence can show a review warning for a time-word mismatch or possible missing negation. Review the complete draft, especially clause scope and participants, before confirming it.
