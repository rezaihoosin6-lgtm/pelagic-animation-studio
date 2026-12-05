"""Serve only the animation editor assets on the local device; no dependencies."""

import argparse
import io
import json
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit
from local_capabilities import local_capabilities


ROOT = Path(__file__).resolve().parents[1]
PUBLIC_FILES = frozenset({
    "index.html", "styles.css", "js/app.js", "js/editor.js",
    "js/engine.js", "js/renderer.js", "js/rigs.js",
    "js/production-schema.js", "js/production.js", "js/production-panel.js",
    "js/providers.js",
    "js/audio.js",
    "js/export.js",
    "js/auto-documentary.js", "js/auto-documentary-panel.js",
})


class StudioHandler(SimpleHTTPRequestHandler):
    def send_head(self):
        path = unquote(urlsplit(self.path).path)
        if path == "/api/local-capabilities":
            data = json.dumps(local_capabilities()).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            return io.BytesIO(data)
        relative = "index.html" if path == "/" else path.removeprefix("/")
        candidate = ROOT / relative
        if relative not in PUBLIC_FILES or not candidate.is_file() or not candidate.resolve().is_relative_to(ROOT):
            self.send_error(404, "Not found")
            return None
        # The allowlist excludes directory listings, backups, .git, and credentials.
        return super().send_head()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
        super().end_headers()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8080, help="Local port (default: 8080)")
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error("port must be between 0 and 65535")
    handler = partial(StudioHandler, directory=str(ROOT))
    with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
        print(f"Pelagic Studio: http://127.0.0.1:{server.server_port}", flush=True)
        print("Local SVG production and editor. Press Ctrl+C to stop.", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
