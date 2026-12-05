"""Run opt-in real Android browser checks; never expose test routes in npm start."""
import argparse
import datetime
import json
import secrets
import subprocess
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from serve import ROOT, StudioHandler

TEST_FILES = {"/tests/browser.html", "/tests/browser.css", "/tests/browser-check.js", "/tests/production-browser-check.js"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--timeout", type=int, default=45)
    parser.add_argument("--output", default="reports/android-browser-check.json")
    parser.add_argument("--browser-package", help="Optional installed Android browser package")
    parser.add_argument("--no-open", action="store_true", help="Print the URL for manual opening instead of starting an Android activity")
    parser.add_argument("--profile", action="store_true", help="Collect optional browser rendering and DOM mutation diagnostics")
    parser.add_argument("--production", action="store_true", help="Also exercise Phase 3 planning controls after the original playback sample")
    args = parser.parse_args()
    if not 1 <= args.timeout <= 300:
        parser.error("timeout must be between 1 and 300 seconds")
    output = (ROOT / args.output).resolve()
    if not output.is_relative_to(ROOT / "reports") or output.suffix != ".json":
        parser.error("results must be written inside the studio reports directory")
    token = secrets.token_urlsafe(24)
    result = []
    requests = []

    class Handler(StudioHandler):
        def send_header(self, keyword, value):
            # Only this opt-in check server embeds the real app in a same-origin
            # test frame. The normal studio keeps frame-ancestors 'none'.
            if keyword.lower() == "content-security-policy":
                value = value.replace("frame-ancestors 'none'", "frame-ancestors 'self'")
            return super().send_header(keyword, value)

        def send_head(self):
            if urlsplit(self.path).path in TEST_FILES:
                return SimpleHTTPRequestHandler.send_head(self)
            return super().send_head()

        def do_POST(self):
            if self.path != f"/__browser-result/{token}":
                self.send_error(404)
                return
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 1024 * 1024:
                self.send_error(413)
                return
            try:
                data = json.loads(self.rfile.read(length))
                if data.get("phase") != (3 if args.production else 2) or not isinstance(data.get("tests"), list):
                    raise ValueError("Invalid result")
            except (ValueError, TypeError):
                self.send_error(400)
                return
            result.append(data)
            self.send_response(204)
            self.end_headers()

        def log_message(self, *unused):
            requests.append(urlsplit(self.path).path)

    with ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=str(ROOT))) as server:
        server.timeout = 1
        url = f"http://127.0.0.1:{server.server_port}/tests/browser.html?token={token}"
        if args.profile:
            url += "&profile=1"
        if args.production:
            url += "&production=1"
        print(f"Opening real Android browser check: {url}", flush=True)
        command = ["am", "start", "--user", "0", "-W", "-a", "android.intent.action.VIEW", "-d", url, "-p", args.browser_package] if args.browser_package else ["termux-open-url", url]
        opened = subprocess.CompletedProcess(command, 0, "Manual browser opening requested", "") if args.no_open else subprocess.run(command, capture_output=True, text=True, timeout=10)
        if opened.returncode:
            print(opened.stderr or opened.stdout, flush=True)
        deadline = time.monotonic() + args.timeout
        while not result and time.monotonic() < deadline:
            server.handle_request()
    if not result:
        blocked = {"phase": 3 if args.production else 2, "status": "blocked", "createdAt": datetime.datetime.now(datetime.timezone.utc).isoformat(), "browserPackage": args.browser_package or "default", "tests": [], "passed": 0, "failed": 0, "benchmark": None, "requestedPaths": sorted(set(requests)), "launcherStdout": opened.stdout.strip(), "launcherStderr": opened.stderr.strip(), "reason": "No browser result received; no real-browser checks or playback measurements confirmed."}
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(json.dumps(blocked, indent=2) + "\n")
        print(json.dumps(blocked, indent=2), flush=True)
        raise SystemExit("No browser result received. Real Android playback remains UNVERIFIED.")
    result[-1]["status"] = "passed" if not result[-1]["failed"] else "failed"
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(result[-1], indent=2) + "\n")
    print(json.dumps({"report": str(output.relative_to(ROOT)), "passed": result[-1]["passed"], "failed": result[-1]["failed"], "benchmark": result[-1].get("benchmark")}, indent=2), flush=True)
    if result[-1]["failed"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
