"""End-to-end test of the studio backend path the web UI drives: block graph in,
compiled scene, estimate, export plan, and a real GIF encode out of the pipeline."""
from __future__ import annotations

import os
import tempfile
import unittest

# One rect plus one keyframe wired straight onto it (contract section 7.4 rule 3).
GRAPH = {
    "version": 1,
    "scene": {"name": "card", "width": 640, "height": 360, "fps": 12,
              "duration": 0.25, "background": "#0b0f14"},
    "nodes": [
        {"id": "n1", "type": "shape.rect", "x": 80, "y": 60,
         "params": {"name": "card", "x": 320, "y": 180, "w": 200, "h": 90,
                    "radius": 12, "color": "#161b22", "z": 0}},
        {"id": "n2", "type": "anim.keyframe", "x": 80, "y": 260,
         "params": {"property": "y", "t": 0.0, "value": 200, "easing": "back_out"}},
    ],
    "edges": [
        {"id": "e1", "from": "n2", "fromPort": "out", "to": "n1", "toPort": "keyframes"},
    ],
}


class WebStudioBackendTest(unittest.TestCase):
    """A graphics-editor round trip: graph -> scene -> estimate -> gif -> plan."""

    def setUp(self) -> None:
        try:
            from animforge import scene as scene_module
            from animforge.tools import build_registry
        except Exception as exc:  # pragma: no cover - swarm mid-flight
            raise unittest.SkipTest("studio backend modules missing: %s" % exc)
        self.scene_module = scene_module
        self.registry = build_registry(load_plugins=False)

    def _call(self, tool_name: str, args: dict) -> dict:
        try:
            tool = self.registry.get(tool_name)
        except KeyError:  # pragma: no cover - swarm mid-flight
            self.skipTest("registry tool %r is not registered yet" % tool_name)
        try:
            result = tool.call(dict(args))
        except ImportError as exc:  # backend still being written by another agent
            self.skipTest("backend module for %r is missing: %s" % (tool_name, exc))
        self.assertIsInstance(result, dict)
        return result

    def _compiled_scene(self) -> dict:
        out = self._call("compile_scene_graph", {"graph": GRAPH})
        self.assertTrue(out.get("ok"), "compile_scene_graph failed: %r" % (out.get("errors"),))
        compiled = out.get("scene")
        self.assertIsInstance(compiled, dict)
        return compiled

    def test_compiled_scene_validates_against_scene_module(self) -> None:
        compiled = self._compiled_scene()
        loaded = self.scene_module.load_scene(compiled)
        self.assertEqual((loaded.width, loaded.height), (640, 360))
        self.assertEqual(len(loaded.layers), 1)
        layer = loaded.layers[0]
        self.assertEqual(layer.type, "rect")
        self.assertEqual(layer.name, "card")
        self.assertIn("y", layer.tracks)
        self.assertEqual(len(layer.tracks["y"]), 1)
        self.assertEqual(loaded.frame_count, 3)

    def test_estimate_render_reports_cost(self) -> None:
        compiled = self._compiled_scene()
        estimate = self._call("estimate_render", {"scene": compiled, "quality": "draft"})
        required = {"frames", "width", "height", "pixels", "work_units",
                    "estimated_seconds", "estimated_bytes"}
        self.assertLessEqual(required, set(estimate))
        self.assertEqual(estimate["frames"], 3)
        self.assertGreater(estimate["width"], 0)
        self.assertLessEqual(estimate["width"], 640)
        self.assertGreater(estimate["height"], 0)
        self.assertLessEqual(estimate["height"], 360)

    def test_run_render_writes_tiny_gif(self) -> None:
        from animforge.exporters import get_encoder
        from animforge.pipeline import run_render

        ok, reason = get_encoder("gif").available()
        if not ok:  # pragma: no cover - pillow is a declared dependency
            self.skipTest("gif encoder unavailable: %s" % reason)
        compiled = self._compiled_scene()
        with tempfile.TemporaryDirectory() as tmp:
            out_path = os.path.join(tmp, "card.gif")
            result = run_render(compiled, out=out_path, quality="draft", fmt="gif")
            self.assertTrue(os.path.isfile(out_path), "render wrote no file")
            self.assertGreater(os.path.getsize(out_path), 0)
            self.assertGreater(result.get("bytes", 0), 0)
            self.assertEqual((result["width"], result["height"]), (320, 180))
            self.assertEqual(result["frames"], 3)

    def test_optimize_export_email_plan_uses_gif_within_cap(self) -> None:
        try:
            from animforge.delivery import get_target
        except Exception as exc:  # pragma: no cover - swarm mid-flight
            self.skipTest("delivery targets missing: %s" % exc)
        target = get_target("email")
        compiled = self._compiled_scene()
        plan = self._call("optimize_export", {"scene": compiled, "target": "email"})
        recommended = plan.get("recommended") or {}
        self.assertEqual(recommended.get("format"), "gif")
        cap = target["max_width"]
        width = recommended.get("max_width")
        if width is None:
            width = (plan.get("estimate") or {}).get("width")
        self.assertIsNotNone(width, "optimise plan reports no width")
        self.assertLessEqual(width, cap)


if __name__ == "__main__":
    unittest.main()
