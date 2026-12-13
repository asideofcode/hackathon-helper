#!/usr/bin/env python3
"""Local demo UI for the AutoCua cloud computer.

Opens http://127.0.0.1:8765 — submit a task, watch the live browser stream,
and follow each agent step. Proxies the tunneled API so the browser never
sees the auth tokens.

  export AUTOCUA_HOST=...
  ./ac.sh tunnel          # if not already open
  python3 demo_server.py
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import urllib.error
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

DIR = Path(__file__).resolve().parent
# Default: API via SSH tunnel (./ac.sh tunnel). Override with AUTOCUA_API if needed.
API = os.environ.get("AUTOCUA_API", "http://127.0.0.1:18080")
PORT = int(os.environ.get("AUTOCUA_DEMO_PORT", "8765"))
TOKEN = Path.home().joinpath(".autocua-cloud-token").read_text().strip()
VIEW = Path.home().joinpath(".autocua-cloud-view-token").read_text().strip()


def upstream(method, path, body=None, headers=None, stream=False):
    req = urllib.request.Request(
        f"{API}{path}",
        data=body,
        method=method,
        headers={
            "Authorization": f"Bearer {TOKEN}",
            **(headers or {}),
        },
    )
    return urllib.request.urlopen(req, timeout=None if stream else 30)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        sys.stderr.write(f"[demo] {args[0]}\n")

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path in ("/", "/index.html"):
            html = (DIR / "demo.html").read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(html)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(html)
            return
        if path == "/live.mjpg":
            return self._proxy_stream(f"/live.mjpg?token={VIEW}")
        if path == "/screen.jpg":
            return self._proxy(f"/screen.jpg?token={VIEW}")
        if path.startswith("/api/"):
            return self._proxy(path[4:] + (("?" + self.path.split("?", 1)[1]) if "?" in self.path else ""))
        self.send_error(404)

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        if not path.startswith("/api/"):
            self.send_error(404)
            return
        length = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(length) if length else None
        return self._proxy(
            path[4:],
            method="POST",
            body=body,
            headers={"Content-Type": self.headers.get("Content-Type", "application/json")},
        )

    def _proxy(self, path, method="GET", body=None, headers=None):
        try:
            with upstream(method, path, body=body, headers=headers) as r:
                data = r.read()
                self.send_response(r.status)
                self._cors()
                ctype = r.headers.get("Content-Type", "application/octet-stream")
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "no-store")
                if page_url := r.headers.get("X-Page-Url"):
                    self.send_header("X-Page-Url", page_url)
                    self.send_header("Access-Control-Expose-Headers", "X-Page-Url")
                self.end_headers()
                self.wfile.write(data)
        except urllib.error.HTTPError as e:
            data = e.read()
            self.send_response(e.code)
            self._cors()
            self.send_header("Content-Type", e.headers.get("Content-Type", "text/plain"))
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except Exception as e:
            msg = str(e).encode()
            self.send_response(502)
            self._cors()
            self.send_header("Content-Type", "text/plain")
            self.send_header("Content-Length", str(len(msg)))
            self.end_headers()
            self.wfile.write(msg)

    def _proxy_stream(self, path):
        try:
            r = upstream("GET", path, stream=True)
        except Exception as e:
            msg = f"live stream unavailable: {e}".encode()
            self.send_response(502)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Content-Length", str(len(msg)))
            self.end_headers()
            self.wfile.write(msg)
            return
        self.send_response(200)
        self.send_header("Content-Type", r.headers.get("Content-Type", "multipart/x-mixed-replace; boundary=frame"))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        try:
            while True:
                chunk = r.read(16 * 1024)
                if not chunk:
                    break
                self.wfile.write(chunk)
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:
            r.close()


def ensure_tunnel():
    host = os.environ.get("AUTOCUA_HOST")
    if not host:
        print("Set AUTOCUA_HOST to the instance public IP first.", file=sys.stderr)
        sys.exit(1)
    try:
        urllib.request.urlopen(f"{API}/health", timeout=2)
        return
    except Exception:
        pass
    print(f"Opening tunnel to {host}…", flush=True)
    subprocess.run([str(DIR / "ac.sh"), "tunnel"], check=False, env={**os.environ, "AUTOCUA_HOST": host})


def main():
    if API.startswith("http://127.0.0.1:") or API.startswith("http://localhost:"):
        ensure_tunnel()
    try:
        urllib.request.urlopen(f"{API}/health", timeout=5)
    except Exception as e:
        print(f"API not reachable at {API}: {e}", file=sys.stderr)
        print("Is the EC2 instance running? Tunnel open? Or set AUTOCUA_API=...", file=sys.stderr)
        sys.exit(1)

    httpd = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    url = f"http://127.0.0.1:{PORT}/"
    print(f"Demo UI → {url}", flush=True)
    threading.Timer(0.4, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nbye")


if __name__ == "__main__":
    main()
