#!/usr/bin/env python3
"""Локальный стенд «Навигатор по Бауманке».

Отдаёт ТОЛЬКО публичный каталог navigator/public/ на 127.0.0.1:8787.
Никаких обращений к внешним сервисам, никаких данных вне public/.

    python3 server.py [--host 127.0.0.1] [--port 8787] [--root PATH]
"""
from __future__ import annotations

import argparse
import mimetypes
import os
import posixpath
import sys
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DEFAULT_PUBLIC = ROOT / "public"

MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".woff2": "font/woff2",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
}


class Handler(BaseHTTPRequestHandler):
    server_version = "BaumanNavigator/1.0"
    public_root = DEFAULT_PUBLIC

    def log_message(self, fmt, *args):  # noqa: A003
        sys.stderr.write("[nav] %s - %s\n" % (self.address_string(), fmt % args))

    def _resolve(self):
        parsed = urllib.parse.urlsplit(self.path)
        raw_path = urllib.parse.unquote(parsed.path)
        if "\x00" in raw_path:
            return None
        # нормализуем и запрещаем выход за пределы public/
        norm = posixpath.normpath("/" + raw_path).lstrip("/")
        parts = [p for p in norm.split("/") if p]
        if any(p.startswith(".") for p in parts):
            return None
        root = Path(self.public_root).resolve()
        target = (root / norm).resolve() if norm else root
        try:
            target.relative_to(root)
        except ValueError:
            return None
        if target.is_dir():
            if not parsed.path.endswith("/"):
                return ("redirect", parsed.path + "/" + (("?" + parsed.query) if parsed.query else ""))
            target = target / "index.html"
            if not target.is_file():
                return None
        if not target.is_file():
            return None
        return ("file", target)

    def _send(self, head_only=False):
        res = self._resolve()
        if res is None:
            body = "404 — здесь ничего нет. Откройте / на этом стенде.".encode("utf-8")
            self.send_response(404)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            if not head_only:
                self.wfile.write(body)
            return
        if res[0] == "redirect":
            self.send_response(302)
            self.send_header("Location", res[1])
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        target = res[1]
        ctype = MIME.get(target.suffix.lower()) or mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        try:
            data = target.read_bytes()
        except OSError:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if not head_only:
            self.wfile.write(data)

    def do_GET(self):  # noqa: N802
        self._send(False)

    def do_HEAD(self):  # noqa: N802
        self._send(True)

    def do_OPTIONS(self):  # noqa: N802
        self.send_response(405)
        self.send_header("Allow", "GET, HEAD")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _deny(self):
        body = b"405 Method Not Allowed"
        self.send_response(405)
        self.send_header("Allow", "GET, HEAD")
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    do_POST = do_PUT = do_DELETE = do_PATCH = _deny


def main(argv=None):
    ap = argparse.ArgumentParser(description="Локальный стенд навигатора (только public/)")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8787)
    ap.add_argument("--root", default=str(DEFAULT_PUBLIC))
    args = ap.parse_args(argv)
    public = Path(args.root).resolve()
    if not (public / "index.html").exists():
        print(f"Внимание: {public / 'index.html'} ещё не создан", file=sys.stderr)
    Handler.public_root = public
    ThreadingHTTPServer.allow_reuse_address = True
    httpd = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f"Навигатор: http://{args.host}:{args.port}/  (public: {public})", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
