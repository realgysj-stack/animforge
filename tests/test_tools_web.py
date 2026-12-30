"""Registry tests for the web-studio tools added in contract section 10."""
import json
import os
import unittest

from animforge.tools import build_registry

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SCENES = os.path.join(ROOT, "examples", "scenes")

MINI = {
    "name": "mini", "width": 320, "height": 180, "fps": 10, "duration": 1.0,
    "background": "#000000",
    "layers": [{"type": "rect", "x": 160, "y": 90, "w": 80, "h": 40, "color": "#ff0000"}],
}

GOOD_GRAPH = {
    "version": 1,
    "scene": {"name": "card", "width": 320, "height": 180, "fps": 10,
              "duration": 1.0, "background": "#0b0f14"},
    "nodes": [
        {"id": "n1", "type": "shape.rect", "x": 80, "y": 60,
         "params": {"name": "card", "x": 160, "y": 90, "w": 120, "h": 60,
                    "radius": 8, "color": "#161b22", "z": 0}},
        {"id": "n2", "type": "anim.keyframe", "x": 80, "y": 260,
         "params": {"property": "opacity", "t": 0, "value": 1, "easing": "linear"}},
    ],
    "edges": [{"id": "e1", "from": "n2", "fromPort": "out",
               "to": "n1", "toPort": "keyframes"}],
}

BAD_GRAPH = json.loads(json.dumps(GOOD_GRAPH))
BAD_GRAPH["nodes"][1]["params"]["easing"] = "wobble"

NEW_TOOLS = ["compile_scene_graph", "estimate_render", "list_delivery_targets",
             "optimize_export"]

EXISTING_TOOLS = ["describe_scene_schema", "list_backends", "list_encoders",
                  "list_quality_presets", "render_animation", "validate_scene"]

TARGET_IDS = {"web", "social", "broadcast", "archive", "mobile", "email"}


class TestRegistrySurface(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.registry = build_registry(load_plugins=False)

    def test_new_tools_registered_as_builtin(self):
        specs = {spec["name"]: spec for spec in self.registry.list()}
        for name in NEW_TOOLS:
            self.assertIn(name, specs)
            self.assertEqual(specs[name]["source"], "builtin")
            self.assertEqual(specs[name]["inputSchema"]["type"], "object")

    def test_existing_tools_untouched(self):
        names = [spec["name"] for spec in self.registry.list()]
        self.assertEqual(len(names), len(EXISTING_TOOLS) + len(NEW_TOOLS))
        for name in EXISTING_TOOLS:
            self.assertIn(name, names)
            self.assertEqual(self.registry.get(name).source, "builtin")


class TestCompileSceneGraph(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.registry = build_registry(load_plugins=False)

    def test_compiles_valid_graph(self):
        result = self.registry.call("compile_scene_graph", {"graph": GOOD_GRAPH})
        self.assertTrue(result["ok"], result.get("errors"))
        self.assertEqual(result["errors"], [])
        scene = result["scene"]
        self.assertEqual(len(scene["layers"]), 1)
        self.assertIn("opacity", scene["layers"][0].get("tracks", {}))

    def test_reports_errors_for_bad_graph(self):
        result = self.registry.call("compile_scene_graph", {"graph": BAD_GRAPH})
        self.assertFalse(result["ok"])
        self.assertTrue(result["errors"])
        for error in result["errors"]:
            self.assertIn("message", error)

    def test_accepts_json_string_graph(self):
        result = self.registry.call("compile_scene_graph",
                                    {"graph": json.dumps(GOOD_GRAPH)})
        self.assertTrue(result["ok"], result.get("errors"))

    def test_requires_graph(self):
        with self.assertRaises(ValueError):
            self.registry.call("compile_scene_graph", {})


class TestEstimateRender(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.registry = build_registry(load_plugins=False)

    def test_accepts_inline_scene(self):
        result = self.registry.call("estimate_render", {"scene": MINI, "quality": "draft"})
        self.assertEqual(result["frames"], 10)
        for key in ("width", "height", "pixels", "work_units",
                    "estimated_seconds", "estimated_bytes"):
            self.assertIn(key, result)
            self.assertGreaterEqual(result[key], 0)

    def test_accepts_scene_path_and_string_numbers(self):
        path = os.path.join(SCENES, "title_card.json")
        result = self.registry.call("estimate_render",
                                    {"scene_path": path, "scale": "0.5", "mb": "4"})
        self.assertIn("estimated_bytes", result)

    def test_rejects_bad_quality(self):
        with self.assertRaises(ValueError):
            self.registry.call("estimate_render", {"scene": MINI, "quality": "nope"})

    def test_requires_scene(self):
        with self.assertRaises(ValueError):
            self.registry.call("estimate_render", {})


class TestOptimizeExport(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.registry = build_registry(load_plugins=False)

    def test_recommends_for_known_target(self):
        result = self.registry.call("optimize_export", {"scene": MINI, "target": "web"})
        self.assertEqual(result["target"], "web")
        self.assertIn("recommended", result)
        self.assertIn("estimate", result)

    def test_rejects_unknown_target(self):
        with self.assertRaises(ValueError) as ctx:
            self.registry.call("optimize_export", {"scene": MINI, "target": "billboard"})
        message = str(ctx.exception)
        self.assertIn("billboard", message)
        self.assertIn("web", message)


class TestListDeliveryTargets(unittest.TestCase):
    def test_returns_six_targets(self):
        registry = build_registry(load_plugins=False)
        result = registry.call("list_delivery_targets", {})
        targets = result["targets"]
        self.assertEqual(len(targets), 6)
        self.assertEqual({t["id"] for t in targets}, TARGET_IDS)
        for target in targets:
            self.assertEqual(set(target) - {"id"},
                             {"label", "description", "format", "quality",
                              "max_width", "max_fps", "crf", "notes"})


if __name__ == "__main__":
    unittest.main()
