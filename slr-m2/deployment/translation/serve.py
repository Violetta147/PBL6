"""Serve the frozen ViT5 07b translator over loopback."""
import argparse
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from threading import Lock

HERE = Path(__file__).resolve().parent
PROFILE = json.loads((HERE / "vit5_v7.json").read_text())
LABEL_MAP = HERE.parents[1] / "models/checkpoints/sl_gcn_bone_07b/07b_bone_seed42/label_map.json"
MAX_IDS = 100


def sha256(path):
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def validate_ids(value):
    return (isinstance(value, list) and 0 < len(value) <= MAX_IDS
            and all(type(index) is int and 0 <= index < 400 for index in value))


class Translator:
    def __init__(self, checkpoint, threads):
        for name, digest in PROFILE["files_sha256"].items():
            if sha256(checkpoint / name) != digest:
                raise ValueError(f"Checkpoint file differs from the frozen ViT5 profile: {name}")
        if sha256(LABEL_MAP) != PROFILE["class_map_sha256"]:
            raise ValueError("07b label map differs from the frozen ViT5 profile.")
        self.labels = {index: label for label, index in json.loads(LABEL_MAP.read_text()).items()}

        import torch
        from transformers import AutoModelForSeq2SeqLM, AutoTokenizer

        torch.set_num_threads(threads)
        self.torch = torch
        self.tokenizer = AutoTokenizer.from_pretrained(
            checkpoint, local_files_only=True, trust_remote_code=False
        )
        self.model = AutoModelForSeq2SeqLM.from_pretrained(
            checkpoint, local_files_only=True, use_safetensors=True, trust_remote_code=False
        ).eval()

    def draft(self, ids):
        source = PROFILE["prefix"] + " | ".join(self.labels[index] for index in ids)
        tokens = self.tokenizer(source, return_tensors="pt", truncation=False)
        if tokens.input_ids.shape[-1] > PROFILE["max_input_tokens"]:
            return {"status": "unavailable", "model": PROFILE["id"]}
        with self.torch.inference_mode():
            output = self.model.generate(
                **tokens, max_new_tokens=PROFILE["max_new_tokens"], num_beams=1,
                do_sample=False, use_cache=True,
            )
        text = self.tokenizer.decode(output[0], skip_special_tokens=True).strip()
        if " ".join(text.casefold().split()) == "abstain":
            return {"status": "abstain", "model": PROFILE["id"]}
        if not text or len(text) > 2000:
            return {"status": "unavailable", "model": PROFILE["id"]}
        return {"status": "translated", "model": PROFILE["id"], "text": text}


class TranslationServer(ThreadingHTTPServer):
    def __init__(self, port, translator):
        self.translator = translator
        self.inference = Lock()
        super().__init__(("127.0.0.1", port), Handler)


class Handler(BaseHTTPRequestHandler):
    timeout = 5

    def log_message(self, _format, *args):
        # Glosses and drafts are transient. Keep HTTP request details out of logs.
        pass

    def reply(self, code, value):
        data = json.dumps(value, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self):
        if self.path == "/health":
            self.reply(200, {"model": PROFILE["id"]})
        else:
            self.reply(404, {"error": "not_found"})

    def do_POST(self):
        if self.path != "/draft":
            return self.reply(404, {"error": "not_found"})
        if self.headers.get_content_type() != "application/json":
            return self.reply(415, {"error": "expected_json"})
        length = self.headers.get("Content-Length", "")
        if not length.isascii() or not length.isdecimal() or len(length) > 4 or not 0 < int(length) <= 2048:
            return self.reply(400, {"error": "invalid_body_length"})
        try:
            payload = json.loads(self.rfile.read(int(length)))
        except (ValueError, OSError):
            return self.reply(400, {"error": "invalid_body"})
        ids = payload.get("ids") if isinstance(payload, dict) else None
        if not validate_ids(ids):
            return self.reply(400, {"error": "invalid_gloss_ids"})
        if not self.server.inference.acquire(blocking=False):
            return self.reply(503, {"error": "translator_busy"})
        try:
            result = self.server.translator.draft(ids)
        except Exception:
            self.log_error("ViT5 inference failed")
            return self.reply(503, {"error": "translation_unavailable"})
        finally:
            self.server.inference.release()
        self.reply(200, result)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checkpoint", required=True, type=Path)
    parser.add_argument("--port", type=int, default=8770)
    parser.add_argument("--threads", type=int, default=2)
    args = parser.parse_args()
    if not 1 <= args.port <= 65535 or args.threads < 1:
        parser.error("port and thread count must be positive and the port must be at most 65535")
    translator = Translator(args.checkpoint, args.threads)
    with TranslationServer(args.port, translator) as server:
        print(f"{PROFILE['id']} listening on 127.0.0.1:{args.port}", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
