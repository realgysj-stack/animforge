"""Test suite: runs with plain unittest, no extra dependencies."""
import json
import os
import tempfile
import unittest

from animforge import easing
from animforge.backends import get_backend
from animforge.exporters import get_encoder, encoder_report
from animforge.mcp_server import McpServer
from animforge.pipeline import run_render
from animforge.quality import QUALITY_PRESETS, resolve_quality
from animforge.renderer import Renderer, estimate_cost
from animforge.scene import Scene, SceneError, load_scene, sample_track
from animforge.tools import build_registry

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SCENES = os.path.join(ROOT, "examples", "scenes")

MINI = {
    "name": "mini", "width": 64, "height": 48, "fps": 10, "duration": 0.5,
    "background": "#000000",
    "layers": [
        {"type": "rect", "x": 32, "y": 24, "w": 20, "h": 20, "color": "#ff0000"},
        {"type": "ellipse", "x": 10, "y": 10, "rx": 5, "ry": 5, "color": [0, 255, 0, 255]},
    ],
}


class TestScene(unittest.TestCase):
    def test_loads_bundled_examples(self):
        names = sorted(f for f in os.listdir(SCENES) if f.endswith(".json"))
        self.assertGreaterEqual(len(names), 3)
        for name in names:
            scene = load_scene(os.path.join(SCENES, name))
            self.assertGreater(scene.frame_count, 0)
            self.assertGreater(len(scene.layers), 0)

    def test_rejects_missing_layers(self):
        with self.assertRaises(SceneError):
            Scene({"width": 10, "height": 10})

    def test_rejects_bad_shape(self):
        with self.assertRaises(SceneError):
            Scene({"layers": [{"type": "triangle"}]})

    def test_requires_geometry(self):
        with self.assertRaises(SceneError):
            Scene({"layers": [{"type": "rect", "x": 1, "y": 1}]})

    def test_polygon_needs_three_points(self):
        with self.assertRaises(SceneError):
            Scene({"layers": [{"type": "polygon", "points": [[0, 0], [1, 1]]}]})

    def test_keyframes_alias(self):
        scene = Scene({"layers": [{"type": "rect", "w": 1, "h": 1, "x": 0,
                                   "keyframes": {"x": [{"t": 0, "value": 0},
                                                       {"t": 1, "value": 10}]}}]})
        self.assertIn("x", scene.layers[0].tracks)

    def test_rejects_unknown_animatable(self):
        with self.assertRaises(SceneError):
            Scene({"layers": [{"type": "rect", "w": 1, "h": 1,
                               "tracks": {"points": [{"t": 0, "value": []}]}}]})

    def test_z_ordering(self):
        scene = Scene({"layers": [
            {"type": "rect", "w": 1, "h": 1, "z": 5, "name": "top"},
            {"type": "rect", "w": 1, "h": 1, "z": 1, "name": "bottom"}]})
        self.assertEqual(scene.layers[0].name, "bottom")

    def test_colour_formats(self):
        for value in ["#fff", "#ffffff", "#ffffffff", "#ffff", [1, 2, 3], [1, 2, 3, 128]]:
            scene = Scene({"layers": [{"type": "rect", "w": 1, "h": 1, "color": value}]})
            self.assertEqual(len(scene.layers[0].props["color"]), 4)

    def test_frame_count_rounding(self):
        scene = Scene({"fps": 30, "duration": 1.0,
                       "layers": [{"type": "rect", "w": 1, "h": 1}]})
        self.assertEqual(scene.frame_count, 30)


class TestTracks(unittest.TestCase):
    def test_clamps_outside_range(self):
        track = [{"t": 1, "value": 0}, {"t": 2, "value": 100}]
        self.assertEqual(sample_track(track, 0), 0)
        self.assertEqual(sample_track(track, 5), 100)

    def test_midpoint_linear(self):
        track = [{"t": 0, "value": 0}, {"t": 1, "value": 100}]
        self.assertAlmostEqual(sample_track(track, 0.5), 50.0)

    def test_easing_on_arriving_keyframe(self):
        track = [{"t": 0, "value": 0},
                 {"t": 1, "value": 100, "easing": "ease_in"}]
        self.assertAlmostEqual(sample_track(track, 0.5), 25.0)

    def test_vector_interpolation(self):
        track = [{"t": 0, "value": [0, 0]}, {"t": 1, "value": [10, 20]}]
        self.assertEqual(sample_track(track, 0.5), [5.0, 10.0])

    def test_easings_bounded(self):
        for name in easing.EASINGS:
            fn = easing.get(name)
            self.assertAlmostEqual(fn(0.0), 0.0, places=6, msg=name)
            self.assertAlmostEqual(fn(1.0), 1.0, places=6, msg=name)

    def test_unknown_easing(self):
        with self.assertRaises(ValueError):
            easing.get("wobble")


class TestQuality(unittest.TestCase):
    def test_presets_exist(self):
        self.assertEqual(set(QUALITY_PRESETS), {"draft", "preview", "standard", "high", "ultra"})

    def test_overrides(self):
        q = resolve_quality("high", scale=0.25, mb=1)
        self.assertEqual(q["scale"], 0.25)
        self.assertEqual(q["mb"], 1)
        self.assertEqual(q["preset"], "high")

    def test_rejects_unknown(self):
        with self.assertRaises(ValueError):
            resolve_quality("insane")

    def test_motion_blur_floor(self):
        self.assertEqual(resolve_quality("draft", mb=0)["mb"], 1)

    def test_cost_rises_with_quality(self):
        scene = Scene(MINI)
        costs = [estimate_cost(scene, p) for p in ("draft", "standard", "ultra")]
        self.assertLess(costs[0], costs[1])
        self.assertLess(costs[1], costs[2])


class TestRender(unittest.TestCase):
    def test_cpu_backend(self):
        self.assertEqual(get_backend("cpu").name, "cpu")

    def test_auto_backend_resolves(self):
        self.assertIn(get_backend("auto").name, ("cpu", "gpu"))

    def test_gpu_reports_reason_when_missing(self):
        try:
            b = get_backend("gpu")
        except RuntimeError as exc:
            self.assertIn("gpu", str(exc).lower())
        else:
            self.assertEqual(b.kind, "gpu")

    def test_frame_dimensions_follow_scale(self):
        scene = Scene(MINI)
        r = Renderer("cpu")
        frame = r.render_frame(scene, 0.0, resolve_quality("draft"))
        self.assertEqual(frame.shape, (24, 32, 3))
        self.assertEqual(frame.dtype.name, "uint8")

    def test_full_scale_frame(self):
        scene = Scene(MINI)
        frame = Renderer("cpu").render_frame(scene, 0.0, resolve_quality("standard"))
        self.assertEqual(frame.shape, (48, 64, 3))

    def test_red_rect_is_drawn(self):
        scene = Scene(MINI)
        frame = Renderer("cpu").render_frame(scene, 0.0, resolve_quality("standard"))
        centre = frame[24, 32]
        self.assertGreater(int(centre[0]), 200)
        self.assertLess(int(centre[2]), 60)

    def test_background_outside_shapes(self):
        scene = Scene(MINI)
        frame = Renderer("cpu").render_frame(scene, 0.0, resolve_quality("standard"))
        self.assertLess(int(frame[0, 63].sum()), 30)

    def test_motion_blur_changes_fast_motion(self):
        scene = Scene({"width": 64, "height": 32, "fps": 10, "duration": 1,
                       "layers": [{"type": "rect", "y": 16, "w": 8, "h": 8,
                                   "color": "#ffffff",
                                   "x": 0,
                                   "tracks": {"x": [{"t": 0, "value": 0},
                                                    {"t": 1, "value": 56}]}}]})
        r = Renderer("cpu")
        sharp = r.render_frame(scene, 0.5, resolve_quality("preview", mb=1))
        blurred = r.render_frame(scene, 0.5, resolve_quality("preview", mb=8))
        self.assertGreater(int((blurred > 40).sum()), int((sharp > 40).sum()))

    def test_degenerate_shapes_skipped(self):
        scene = Scene({"width": 32, "height": 32,
                       "layers": [{"type": "rect", "x": 16, "y": 16, "w": 0, "h": 0,
                                   "color": "#ffffff"}]})
        frame = Renderer("cpu").render_frame(scene, 0.0, resolve_quality("preview"))
        self.assertEqual(int(frame.sum()), 0)

    def test_frame_count_matches_duration(self):
        scene = Scene(MINI)
        frames = list(Renderer("cpu").frames(scene, resolve_quality("draft")))
        self.assertEqual(len(frames), scene.frame_count)


class TestExport(unittest.TestCase):
    def test_encoders_registered(self):
        self.assertEqual({r["format"] for r in encoder_report()},
                         {"apng", "gif", "mov", "mp4", "png", "webm"})

    def test_aliases(self):
        self.assertEqual(get_encoder("h264").name, "mp4")
        self.assertEqual(get_encoder("prores").name, "mov")
        self.assertEqual(get_encoder("vp9").name, "webm")

    def test_unknown_format(self):
        with self.assertRaises(ValueError):
            get_encoder("avi")

    def test_gif_writes_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, "a.gif")
            result = run_render(Scene(MINI), out=out, fmt="gif", quality="draft")
            self.assertTrue(os.path.getsize(out) > 0)
            self.assertEqual(result["frames"], 5)

    def test_png_sequence_writes_frames(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, "frames")
            run_render(Scene(MINI), out=out, fmt="png", quality="draft")
            self.assertEqual(len([f for f in os.listdir(out) if f.endswith(".png")]), 5)

    def test_parallel_jobs_match_serial(self):
        with tempfile.TemporaryDirectory() as tmp:
            a = os.path.join(tmp, "a")
            b = os.path.join(tmp, "b")
            run_render(Scene(MINI), out=a, fmt="png", quality="draft", jobs=1)
            run_render(Scene(MINI), out=b, fmt="png", quality="draft", jobs=4)
            self.assertEqual(len(os.listdir(a)), len(os.listdir(b)))

    def test_fps_override_changes_frame_count(self):
        result = run_render(Scene(MINI), out=os.path.join(tempfile.mkdtemp(), "x.gif"),
                            fmt="gif", quality="draft", fps=20)
        self.assertEqual(result["fps"], 20)
        self.assertEqual(result["frames"], 10)


class TestTools(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.registry = build_registry()

    def test_builtin_tools_present(self):
        for name in ("render_animation", "list_quality_presets", "list_encoders",
                     "list_backends", "validate_scene", "describe_scene_schema"):
            self.assertIn(name, self.registry.tools)

    def test_plugin_tools_loaded(self):
        for name in ("polyglot_route", "polyglot_snippet", "polyglot_languages"):
            self.assertIn(name, self.registry.tools)

    def test_route_openai_is_csharp(self):
        result = self.registry.call("polyglot_route", {"model": "gpt-5"})
        self.assertEqual(result["language"], "csharp")

    def test_route_anthropic_is_python(self):
        self.assertEqual(self.registry.call("polyglot_route", {"model": "claude-opus"})["language"],
                         "python")

    def test_route_unknown_falls_back(self):
        self.assertEqual(self.registry.call("polyglot_route", {"model": "zzz"})["confidence"], "low")

    def test_snippet_is_runnable_python(self):
        result = self.registry.call("polyglot_snippet", {"language": "python"})
        self.assertIn("urllib.request", result["code"])
        compile(result["code"], "<snippet>", "exec")

    def test_snippet_for_every_run_client_language(self):
        langs = self.registry.call("polyglot_languages", {})["languages"]
        for lang in langs:
            if lang["runnable_snippet"]:
                result = self.registry.call("polyglot_snippet", {"language": lang["code"]})
                self.assertIn("code", result, lang["code"])
                self.assertGreater(len(result["code"]), 200, lang["code"])

    def test_unknown_tool_raises(self):
        with self.assertRaises(KeyError):
            self.registry.call("nope", {})

    def test_validate_scene_tool(self):
        self.assertTrue(self.registry.call("validate_scene", {"scene": MINI})["valid"])
        self.assertFalse(self.registry.call("validate_scene", {"scene": {}})["valid"])

    def test_tool_specs_have_schema(self):
        for spec in self.registry.list():
            self.assertIn("inputSchema", spec)
            self.assertEqual(spec["inputSchema"]["type"], "object")


class TestMcp(unittest.TestCase):
    def setUp(self):
        self.server = McpServer(build_registry())

    def test_initialize(self):
        resp = self.server.handle({"jsonrpc": "2.0", "id": 1, "method": "initialize",
                                   "params": {}})
        self.assertEqual(resp["result"]["serverInfo"]["name"], "animforge")

    def test_tools_list(self):
        resp = self.server.handle({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        names = [t["name"] for t in resp["result"]["tools"]]
        self.assertIn("render_animation", names)

    def test_tools_call(self):
        resp = self.server.handle({"jsonrpc": "2.0", "id": 3, "method": "tools/call",
                                   "params": {"name": "list_quality_presets",
                                              "arguments": {}}})
        text = resp["result"]["content"][0]["text"]
        self.assertIn("standard", text)

    def test_unknown_method(self):
        resp = self.server.handle({"jsonrpc": "2.0", "id": 4, "method": "nope"})
        self.assertEqual(resp["error"]["code"], -32601)

    def test_notification_has_no_response(self):
        self.assertIsNone(self.server.handle({"jsonrpc": "2.0",
                                              "method": "notifications/initialized"}))

    def test_stdio_round_trip(self):
        import io
        stdin = io.StringIO(json.dumps({"jsonrpc": "2.0", "id": 9, "method": "ping"}) + "\n")
        stdout = io.StringIO()
        self.server.serve(stdin, stdout)
        self.assertEqual(json.loads(stdout.getvalue())["result"], {})



    """Guard so `python -m unittest` reports a clear failure if imports break."""

