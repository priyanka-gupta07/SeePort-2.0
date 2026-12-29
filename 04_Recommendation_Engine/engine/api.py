"""Small standard-library HTTP API; no third-party dependencies required."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from .recommender import recommend

class Handler(BaseHTTPRequestHandler):
    def _send(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "http://localhost:5500")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self._send(204, {})

    def do_GET(self):
        if self.path == "/health":
            self._send(200, {"status": "online", "service": "SeePort Recommendation Engine"})
        else:
            self._send(404, {"error": "Not found"})

    def do_POST(self):
        if self.path != "/recommend":
            return self._send(404, {"error": "Not found"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length > 2_000_000:
                return self._send(413, {"error": "Request too large"})
            payload = json.loads(self.rfile.read(length) or b"{}")
            history = payload.get("history", [])
            candidates = payload.get("candidates", [])
            if not isinstance(history, list) or not isinstance(candidates, list):
                return self._send(400, {"error": "history and candidates must be arrays"})
            results = recommend(history, candidates, payload.get("limit", 12))
            self._send(200, {"results": results, "profile_evidence": len(history)})
        except (ValueError, TypeError, json.JSONDecodeError) as exc:
            self._send(400, {"error": str(exc)})

    def log_message(self, fmt, *args):
        print("[recommendation-api]", fmt % args)

if __name__ == "__main__":
    print("SeePort Recommendation Engine: http://127.0.0.1:8100")
    ThreadingHTTPServer(("127.0.0.1", 8100), Handler).serve_forever()
