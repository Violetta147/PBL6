"""Loopback C1 shortlist correction. No sentence model or translation endpoint."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from c1_lexical import C1Lexical

corrector = C1Lexical()

class Handler(BaseHTTPRequestHandler):
    timeout = 5
    def log_message(self, *args):
        pass

    def reply(self, code, value):
        body = json.dumps(value).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            return self.reply(200, {"model": "c1-lexical-variant-b", "translation": False,
                                     "visual_corroboration": "either_stream_positive_margin"})
        self.reply(404, {})

    def do_POST(self):
        if self.path != "/correct":
            return self.reply(404, {})
        if self.headers.get_content_type() != "application/json":
            return self.reply(415, {})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 65536:
                raise ValueError
            data = json.loads(self.rfile.read(length))
            ids = data["ids"]
            if not isinstance(ids,list) or not 0 < len(ids) <= 100 or not all(type(i) is int and 0 <= i < 400 for i in ids):
                raise ValueError
            result = corrector.correct(ids,data.get("segments"))
        except (ValueError, TypeError, KeyError, OverflowError):
            return self.reply(400, {})
        self.reply(200, {"ids":result})

if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1",8770),Handler).serve_forever()
