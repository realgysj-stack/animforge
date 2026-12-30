"""REST server so any language or agent can drive renders over HTTP.

Endpoints
  GET  /health              service + version + backend summary
  GET  /presets             quality presets
  GET  /encoders            export formats and availability
  GET  /backends            compute backends
  GET  /tools               tool catalogue (builtin + plugin)
  GET  /schema              scene JSON schema
  GET  /blocks              block graph node catalogue
  GET  /delivery            delivery targets
  GET  /  and  /app/*       the web studio (static assets, not JSON)
  POST /render              body: {scene|scene_path, quality, backend, format, out, ...}
  POST /compile             body: {graph} -> compiled scene
  POST /estimate            body: {scene|scene_path, quality, scale?, mb?, fps?, format?}
  POST /optimize_export     body: {scene|scene_path, target, max_mb?, ...}
  POST /tools/<name>        body: tool arguments

JSON responses are used everywhere except the studio assets. Errors return
{"error": "..."} with a 4xx/5xx status.
"""
from __future__ import annotations

import json
import os
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import __version__, webapp
from .backends import available_backends
from .blocks import catalog_json
from .compiler import compile_scene
from .delivery import targets_json
from .exporters import encoder_report
from .optimize import estimate_render, optimize_export
from .pipeline import run_render
from .quality import QUALITY_PRESETS
from .scene import SCENE_SCHEMA, load_scene
from .tools import build_registry

MAX_BODY = 8 * 1024 * 1024


def _json_default(obj):
    return str(obj)


def _load_scene_arg(body):
    """Resolve a request's scene payload, either inline or from a path."""
    scene = body.get("scene")
    if isinstance(scene, dict):
        return load_scene(scene)
    path = body.get("scene_path")
    return load_scene(path) if path else None


class Handler(BaseHTTPRequestHandler):
    registry = None
    server_version = "AnimForge/%s" % __version__

    def log_message(self, fmt, *args):
        pass

    def _send(self, payload, status=200):
        body = json.dumps(payload, default=_json_default).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def _send_asset(self, status, headers, body):
        """Send a studio asset as raw bytes, never JSON-encoded."""
        self.send_response(status)
        for key, value in headers.items():
            if key.lower() in ("content-type", "content-length",
                               "access-control-allow-origin"):
                continue
            self.send_header(key, value)
        self.send_header("Content-Type",
                         headers.get("Content-Type") or "application/octet-stream")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def _static(self, raw_path):
        status, headers, body = webapp.serve(raw_path)
        if status >= 400:
            return self._send({"error": "not found", "path": raw_path}, status)
        resolved = webapp.resolve(raw_path)
        target = resolved or os.path.join(webapp.WEB_ROOT, "index.html")
        ctype = webapp.content_type(target)
        headers = dict(headers)
        if ctype:
            headers["Content-Type"] = ctype
        return self._send_asset(status, headers, body)

    def _body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_BODY:
            raise ValueError("request body too large (limit %d bytes)" % MAX_BODY)
        raw = self.rfile.read(length) if length else b"{}"
        return json.loads(raw or b"{}")

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        raw_path = self.path.split("?")[0]
        path = raw_path.rstrip("/") or "/"
        try:
            if (path == "/" or path == "/app" or path.startswith("/app/")
                    or webapp.is_asset(raw_path)):
                return self._static(raw_path)
            if path == "/health":
                return self._send({"ok": True, "version": __version__,
                                   "backends": available_backends()})
            if path == "/presets":
                return self._send({"presets": [
                    {"name": k, **{kk: vv for kk, vv in v.items() if kk != "desc"},
                     "description": v["desc"]}
                    for k, v in sorted(QUALITY_PRESETS.items())]})
            if path == "/encoders":
                return self._send({"encoders": encoder_report()})
            if path == "/backends":
                return self._send({"backends": available_backends()})
            if path == "/tools":
                return self._send({"tools": self.registry.list()})
            if path == "/schema":
                return self._send({"schema": SCENE_SCHEMA})
            if path == "/blocks":
                return self._send(catalog_json())
            if path == "/delivery":
                return self._send(targets_json())
            return self._send({"error": "not found", "path": path}, 404)
        except Exception as exc:
            return self._send({"error": str(exc)}, 500)

    def do_POST(self):
        path = self.path.split("?")[0].rstrip("/")
        try:
            body = self._body()
        except Exception as exc:
            return self._send({"error": "bad request body: %s" % exc}, 400)
        try:
            if path == "/render":
                scene = body.pop("scene", None)
                scene_path = body.pop("scene_path", None)
                target = scene if isinstance(scene, dict) else scene_path
                if target is None:
                    return self._send({"error": "provide 'scene' or 'scene_path'"}, 400)
                result = run_render(
                    target, out=body.get("out"), quality=body.get("quality", "standard"),
                    backend=body.get("backend", "auto"), fmt=body.get("format", "mp4"),
                    fps=body.get("fps"), crf=body.get("crf"), scale=body.get("scale"),
                    mb=body.get("mb"), jobs=int(body.get("jobs") or 1))
                return self._send(result)
            if path == "/compile":
                graph = body.get("graph")
                if not isinstance(graph, dict):
                    return self._send({"error": "provide 'graph' object"}, 400)
                return self._send(compile_scene(graph))
            if path == "/estimate":
                try:
                    scene = _load_scene_arg(body)
                except ValueError as exc:
                    return self._send({"error": str(exc)}, 400)
                if scene is None:
                    return self._send({"error": "provide 'scene' or 'scene_path'"}, 400)
                overrides = {k: body[k] for k in ("scale", "mb", "fps", "format")
                             if body.get(k) is not None}
                return self._send(estimate_render(
                    scene, quality=body.get("quality") or "standard", **overrides))
            if path == "/optimize_export":
                try:
                    scene = _load_scene_arg(body)
                except ValueError as exc:
                    return self._send({"error": str(exc)}, 400)
                if scene is None:
                    return self._send({"error": "provide 'scene' or 'scene_path'"}, 400)
                constraints = {k: body[k] for k in
                               ("max_mb", "max_seconds", "max_width")
                               if body.get(k) is not None}
                return self._send(optimize_export(
                    scene, target=body.get("target") or "web", **constraints))
            if path.startswith("/tools/"):
                name = path[len("/tools/"):]
                return self._send(self.registry.call(name, body))
            return self._send({"error": "not found", "path": path}, 404)
        except KeyError as exc:
            return self._send({"error": str(exc)}, 404)
        except Exception as exc:
            return self._send({"error": str(exc),
                               "trace": traceback.format_exc(limit=3).splitlines()[-3:]}, 500)


def serve(host="127.0.0.1", port=8770):
    registry = build_registry()
    handler = type("BoundHandler", (Handler,), {"registry": registry})
    httpd = ThreadingHTTPServer((host, port), handler)
    print("animforge %s serving on http://%s:%d" % (__version__, host, port))
    print("  studio http://%s:%d/" % (host, port))
    print("  GET  /health /presets /encoders /backends /tools /schema /blocks /delivery")
    print("  POST /render /compile /estimate /optimize_export /tools/<name>")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nstopped")
    finally:
        httpd.server_close()
    return 0
