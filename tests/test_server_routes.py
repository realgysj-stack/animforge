"""Route tests for the REST server, including the static web studio.

The server binds port 0 so the suite never collides with a real instance, and
runs in a daemon thread for the duration of the class.
"""
from __future__ import annotations

import json
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

from animforge.server import Handler
from animforge.tools import build_registry

NODE_TYPES = {
    "scene.output", "shape.rect", "shape.ellipse", "shape.polygon",
    "shape.line", "anim.track", "anim.keyframe",
}
DELIVERY_IDS = {"web", "social", "broadcast", "archive", "mobile", "email"}

SCENE = {"name": "t", "width": 320, "height": 180, "fps": 30, "duration": 1.0,
         "background": "#000000",
         "layers": [{"type": "rect", "name": "box", "x": 160, "y": 90,
                     "w": 100, "h": 60, "color": "#ffffff"}]}

GRAPH = {
    "version": 1,
    "scene": {"name": "card", "width": 640, "height": 360, "fps": 30,
              "duration": 1.0, "background": "#0b0f14"},
    "nodes": [
        {"id": "n1", "type": "shape.rect", "x": 80, "y": 60,
         "params": {"name": "card", "x": 320, "y": 180, "w": 200, "h": 90,
                    "radius": 8, "color": "#161b22", "z": 0}},
        {"id": "n2", "type": "anim.keyframe", "x": 80, "y": 260,
         "params": {"property": "opacity", "t": 0, "value": 1,
                    "easing": "linear"}},
    ],
    "edges": [{"id": "e1", "from": "n2", "fromPort": "out",
               "to": "n1", "toPort": "keyframes"}],
}


class ServerRouteTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        handler = type("TestHandler", (Handler,), {"registry": build_registry()})
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.thread.join(timeout=5)

    # -- helpers -----------------------------------------------------------
    def _request(self, path, body=None):
        url = "http://127.0.0.1:%d%s" % (self.port, path)
        data = None
        headers = {}
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(
            url, data=data, headers=headers,
            method="POST" if body is not None else "GET")
        try:
            with urllib.request.urlopen(req, timeout=10) as res:
                return res.status, res.headers, res.read()
        except urllib.error.HTTPError as exc:
            with exc:
                return exc.code, exc.headers, exc.read()

    def _json(self, path, body=None):
        status, headers, raw = self._request(path, body)
        self.assertIn("application/json", headers.get("Content-Type", ""))
        return status, json.loads(raw.decode("utf-8"))

    # -- existing routes ---------------------------------------------------
    def test_health(self):
        status, payload = self._json("/health")
        self.assertEqual(status, 200)
        self.assertTrue(payload["ok"])
        self.assertTrue(payload["version"])

    def test_metadata_routes_unchanged(self):
        for path, key in (("/presets", "presets"), ("/encoders", "encoders"),
                          ("/backends", "backends"), ("/tools", "tools"),
                          ("/schema", "schema")):
            with self.subTest(path=path):
                status, payload = self._json(path)
                self.assertEqual(status, 200)
                self.assertIn(key, payload)
                self.assertTrue(payload[key])

    # -- studio ------------------------------------------------------------
    def test_root_serves_studio_html(self):
        status, headers, raw = self._request("/")
        self.assertEqual(status, 200)
        self.assertIn("text/html", headers.get("Content-Type", ""))
        self.assertEqual(int(headers["Content-Length"]), len(raw))
        self.assertIn(b"AnimForge Studio", raw)

    def test_css_asset_is_not_json(self):
        status, headers, raw = self._request("/styles/tokens.css")
        self.assertEqual(status, 200)
        self.assertIn("text/css", headers.get("Content-Type", ""))
        self.assertEqual(int(headers["Content-Length"]), len(raw))
        self.assertIn(b"--af-", raw)

    def test_spa_route_returns_index(self):
        _, _, root = self._request("/")
        status, headers, raw = self._request("/app/compose")
        self.assertEqual(status, 200)
        self.assertIn("text/html", headers.get("Content-Type", ""))
        self.assertEqual(raw, root)

    # -- new JSON routes ---------------------------------------------------
    def test_blocks_lists_seven_node_types(self):
        status, payload = self._json("/blocks")
        self.assertEqual(status, 200)
        types = {node["type"] for node in payload["nodes"]}
        self.assertEqual(types, NODE_TYPES)

    def test_delivery_lists_six_targets(self):
        status, payload = self._json("/delivery")
        self.assertEqual(status, 200)
        self.assertEqual({t["id"] for t in payload["targets"]}, DELIVERY_IDS)

    def test_compile_two_node_graph(self):
        status, payload = self._json("/compile", {"graph": GRAPH})
        self.assertEqual(status, 200)
        self.assertTrue(payload["ok"], payload.get("errors"))
        self.assertEqual(len(payload["scene"]["layers"]), 1)
        self.assertIn("opacity", payload["scene"]["layers"][0]["tracks"])

    def test_estimate_returns_frames(self):
        status, payload = self._json(
            "/estimate", {"scene": SCENE, "quality": "standard"})
        self.assertEqual(status, 200)
        self.assertGreater(payload["frames"], 0)
        for key in ("width", "height", "pixels", "work_units",
                    "estimated_seconds", "estimated_bytes"):
            self.assertIn(key, payload)

    def test_optimize_export_recommends_plan(self):
        status, payload = self._json(
            "/optimize_export", {"scene": SCENE, "target": "web"})
        self.assertEqual(status, 200)
        self.assertEqual(payload["target"], "web")
        for key in ("quality", "format", "scale", "fps", "crf", "mb"):
            self.assertIn(key, payload["recommended"])
        self.assertIn("alternatives", payload)
        self.assertIn("estimate", payload)

    # -- errors ------------------------------------------------------------
    def test_unknown_route_is_json_404(self):
        status, payload = self._json("/nope")
        self.assertEqual(status, 404)
        self.assertIn("error", payload)

    def test_compile_requires_graph(self):
        status, payload = self._json("/compile", {})
        self.assertEqual(status, 400)
        self.assertIn("error", payload)


if __name__ == "__main__":
    unittest.main()
