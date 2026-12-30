"""Tests for the block node catalog (web studio contract §7.3, §10)."""
import copy
import unittest

from animforge import blocks, easing, scene

EXPECTED_TYPES = [
    "scene.output", "shape.rect", "shape.ellipse", "shape.polygon",
    "shape.line", "anim.track", "anim.keyframe",
]

REQUIRED_GEOMETRY = {
    "shape.rect": ("w", "h"),
    "shape.ellipse": ("rx", "ry"),
    "shape.polygon": ("points",),
    "shape.line": ("x1", "y1", "x2", "y2"),
}


class TestCatalogShape(unittest.TestCase):
    def test_all_node_types_present(self):
        self.assertEqual(sorted(blocks.node_types()), sorted(EXPECTED_TYPES))
        self.assertEqual(sorted(blocks.NODE_CATALOG), sorted(EXPECTED_TYPES))

    def test_entries_carry_required_keys(self):
        for node_type, entry in blocks.NODE_CATALOG.items():
            with self.subTest(type=node_type):
                self.assertEqual(entry["type"], node_type)
                for key in ("label", "category", "stage", "description",
                            "params", "inputs", "outputs"):
                    self.assertIn(key, entry)
                self.assertTrue(entry["label"])
                self.assertIsInstance(entry["params"], dict)
                self.assertIsInstance(entry["inputs"], list)
                self.assertIsInstance(entry["outputs"], list)

    def test_ports_match_contract(self):
        for node_type in REQUIRED_GEOMETRY:
            entry = blocks.NODE_CATALOG[node_type]
            self.assertEqual([p["id"] for p in entry["inputs"]], ["keyframes"])
            self.assertTrue(entry["inputs"][0]["multiple"])
            self.assertEqual([p["id"] for p in entry["outputs"]], ["out"])

        track = blocks.NODE_CATALOG["anim.track"]
        self.assertEqual([p["id"] for p in track["inputs"]], ["keyframes"])
        self.assertTrue(track["inputs"][0]["multiple"])
        self.assertEqual([p["id"] for p in track["outputs"]], ["out"])

        key = blocks.NODE_CATALOG["anim.keyframe"]
        self.assertEqual(key["inputs"], [])
        self.assertEqual([p["id"] for p in key["outputs"]], ["out"])

        out = blocks.NODE_CATALOG["scene.output"]
        self.assertEqual([p["id"] for p in out["inputs"]], ["layers"])
        self.assertTrue(out["inputs"][0]["multiple"])
        self.assertEqual(out["outputs"], [])

    def test_animation_node_params(self):
        self.assertIn("property", blocks.NODE_CATALOG["anim.track"]["params"])
        self.assertIn("easing", blocks.NODE_CATALOG["anim.track"]["params"])
        for name in ("property", "t", "value", "easing"):
            self.assertIn(name, blocks.NODE_CATALOG["anim.keyframe"]["params"])

    def test_shape_nodes_expose_required_geometry(self):
        for node_type, fields in REQUIRED_GEOMETRY.items():
            with self.subTest(type=node_type):
                params = blocks.NODE_CATALOG[node_type]["params"]
                for field in fields:
                    self.assertIn(field, params)
                    self.assertIn("type", params[field])

    def test_centred_geometry_defaults(self):
        for node_type in REQUIRED_GEOMETRY:
            params = blocks.NODE_CATALOG[node_type]["params"]
            self.assertEqual(params["x"]["default"], 640)
            self.assertEqual(params["y"]["default"], 360)

    def test_param_specs_are_well_formed(self):
        valid_types = {"number", "int", "string", "text", "color", "enum",
                       "points", "bool"}
        for node_type, entry in blocks.NODE_CATALOG.items():
            for name, spec in entry["params"].items():
                with self.subTest(type=node_type, param=name):
                    self.assertIn(spec["type"], valid_types)
                    self.assertTrue(spec.get("label"))
                    if spec["type"] == "enum":
                        self.assertTrue(spec["options"])
                        self.assertIn(spec["default"], spec["options"])
                    if "min" in spec and "default" in spec:
                        self.assertGreaterEqual(spec["default"], spec["min"])
                    if "max" in spec and "default" in spec:
                        self.assertLessEqual(spec["default"], spec["max"])

    def test_catalog_json_matches_catalog(self):
        payload = blocks.catalog_json()
        self.assertEqual(payload["version"], 1)
        self.assertEqual(sorted(n["type"] for n in payload["nodes"]),
                         sorted(blocks.node_types()))
        payload["nodes"][0]["label"] = "mutated"
        self.assertNotEqual(blocks.NODE_CATALOG[payload["nodes"][0]["type"]]["label"],
                            "mutated")


class TestConstants(unittest.TestCase):
    def test_animatable_properties_match_scene(self):
        self.assertEqual(blocks.ANIMATABLE_PROPERTIES, scene.ANIMATABLE)

    def test_easing_names_match_easing_module(self):
        self.assertEqual(blocks.EASING_NAMES, easing.EASINGS)

    def test_enum_options_cover_constants(self):
        track = blocks.NODE_CATALOG["anim.track"]["params"]
        self.assertEqual(sorted(track["property"]["options"]),
                         sorted(scene.ANIMATABLE))
        self.assertEqual(sorted(track["easing"]["options"]),
                         sorted(easing.EASINGS))
        key = blocks.NODE_CATALOG["anim.keyframe"]["params"]
        self.assertEqual(sorted(key["easing"]["options"]), sorted(easing.EASINGS))


class TestDefaultParams(unittest.TestCase):
    def test_returns_defaults_for_every_type(self):
        for node_type in blocks.node_types():
            with self.subTest(type=node_type):
                params = blocks.default_params(node_type)
                self.assertIsInstance(params, dict)
                for name, spec in blocks.NODE_CATALOG[node_type]["params"].items():
                    if "default" in spec:
                        self.assertIn(name, params)
                    else:
                        self.assertNotIn(name, params)

    def test_shape_defaults_are_engine_valid(self):
        for node_type in REQUIRED_GEOMETRY:
            params = blocks.default_params(node_type)
            layer = dict(params, type=node_type.split(".", 1)[1])
            with self.subTest(type=node_type):
                scene.Scene({"width": 1280, "height": 720, "layers": [layer]})

    def test_returns_fresh_copies(self):
        first = blocks.default_params("shape.rect")
        second = blocks.default_params("shape.rect")
        self.assertEqual(first, second)
        self.assertIsNot(first, second)
        first["x"] = -1
        first["color"] = "#000000"
        self.assertEqual(second["x"], 640)
        self.assertNotEqual(second["x"], -1)

    def test_mutable_defaults_are_copied(self):
        for node_type in blocks.node_types():
            spec = blocks.NODE_CATALOG[node_type]["params"]
            before = copy.deepcopy(spec)
            params = blocks.default_params(node_type)
            for value in params.values():
                if isinstance(value, (list, dict)):
                    value.clear()
            self.assertEqual(spec, before)

    def test_unknown_type_raises(self):
        with self.assertRaises(blocks.BlocksError):
            blocks.default_params("shape.nope")
        with self.assertRaises(ValueError):
            blocks.default_params("")


if __name__ == "__main__":
    unittest.main()
