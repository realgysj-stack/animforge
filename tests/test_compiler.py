"""Tests for the block-graph compiler (contract §7.4)."""
import unittest

from animforge.compiler import (
    CompilerError,
    collect_keyframes,
    compile_scene,
    resolve_tracks,
)
from animforge.scene import Scene


def params_node(node_id, node_type, **params):
    return {"id": node_id, "type": node_type, "params": params}


def link(source, target, to_port="keyframes"):
    return {"id": "e_%s_%s" % (source, target), "from": source,
            "fromPort": "out", "to": target, "toPort": to_port}


def graph(nodes, edges=(), **scene):
    meta = {"name": "test", "width": 640, "height": 360, "fps": 30,
            "duration": 2, "background": "#000000"}
    meta.update(scene)
    return {"version": 1, "scene": meta, "nodes": list(nodes), "edges": list(edges)}


def rect(node_id="s1", **params):
    base = {"x": 10, "y": 20, "w": 40, "h": 30, "color": "#ffffff"}
    base.update(params)
    return params_node(node_id, "shape.rect", **base)


def keyframe(node_id, t, value, easing=None, property=None):
    params = {"t": t, "value": value}
    if easing is not None:
        params["easing"] = easing
    if property is not None:
        params["property"] = property
    return params_node(node_id, "anim.keyframe", **params)


def track(node_id, property, easing=None):
    params = {"property": property}
    if easing is not None:
        params["easing"] = easing
    return params_node(node_id, "anim.track", **params)


class TestShapeCompilation(unittest.TestCase):
    def test_mesh3d_is_rejected_with_a_reason(self):
        node = params_node("m1", "shape.mesh3d", shape="cube", size=200)
        result = compile_scene(graph([node]))
        self.assertFalse(result["ok"])
        self.assertIsNone(result["scene"])
        messages = " ".join(error["message"] for error in result["errors"])
        self.assertIn("browser studio", messages)
        self.assertEqual(result["errors"][0]["node"], "m1")

    def test_image_is_rejected_with_a_reason(self):
        node = params_node("i1", "shape.image", src="data:image/png;base64,AAAA", w=640, h=360)
        result = compile_scene(graph([node]))
        self.assertFalse(result["ok"])
        self.assertIsNone(result["scene"])
        messages = " ".join(error["message"] for error in result["errors"])
        self.assertIn("browser studio", messages)
        self.assertIn("bitmap", messages)
        self.assertEqual(result["errors"][0]["node"], "i1")

    def test_rect(self):
        result = compile_scene(graph([rect(name="box", radius=6)]))
        self.assertTrue(result["ok"], result["errors"])
        layer = result["scene"]["layers"][0]
        self.assertEqual(layer["type"], "rect")
        self.assertEqual(layer["name"], "box")
        self.assertEqual((layer["x"], layer["y"]), (10, 20))
        self.assertEqual((layer["w"], layer["h"], layer["radius"]), (40, 30, 6))
        self.assertEqual(layer["color"], "#ffffff")
        self.assertEqual(layer["z"], 0)

    def test_ellipse(self):
        nodes = [params_node("s1", "shape.ellipse", x=5, y=6, rx=7, ry=8, color="#00ff00")]
        result = compile_scene(graph(nodes))
        self.assertTrue(result["ok"], result["errors"])
        layer = result["scene"]["layers"][0]
        self.assertEqual(layer["type"], "ellipse")
        self.assertEqual((layer["rx"], layer["ry"]), (7, 8))

    def test_polygon(self):
        points = [[0, -10], [10, 0], [0, 10]]
        nodes = [params_node("s1", "shape.polygon", x=1, y=2, points=points)]
        result = compile_scene(graph(nodes))
        self.assertTrue(result["ok"], result["errors"])
        layer = result["scene"]["layers"][0]
        self.assertEqual(layer["type"], "polygon")
        self.assertEqual(layer["points"], points)

    def test_line(self):
        nodes = [params_node("s1", "shape.line", x=0, y=0, x1=1, y1=2, x2=3, y2=4, width=5)]
        result = compile_scene(graph(nodes))
        self.assertTrue(result["ok"], result["errors"])
        layer = result["scene"]["layers"][0]
        self.assertEqual(layer["type"], "line")
        self.assertEqual((layer["x1"], layer["y1"], layer["x2"], layer["y2"]), (1, 2, 3, 4))
        self.assertEqual(layer["width"], 5)

    def test_one_layer_per_shape_with_node_index_z(self):
        nodes = [rect("s1"), params_node("s2", "shape.ellipse", x=0, y=0, rx=2, ry=2),
                 keyframe("k1", 0, 1)]
        result = compile_scene(graph(nodes))
        self.assertTrue(result["ok"], result["errors"])
        layers = result["scene"]["layers"]
        self.assertEqual(len(layers), 2)
        self.assertEqual(layers[1]["z"], 1)
        self.assertEqual(layers[1]["name"], "s2")

    def test_explicit_z_wins_and_null_params_dropped(self):
        nodes = [rect("s1", z=7, radius=None)]
        result = compile_scene(graph(nodes))
        self.assertTrue(result["ok"], result["errors"])
        layer = result["scene"]["layers"][0]
        self.assertEqual(layer["z"], 7)
        self.assertNotIn("radius", layer)


class TestKeyframeCompilation(unittest.TestCase):
    def test_direct_keyframes_become_implicit_track(self):
        nodes = [rect("s1"), keyframe("k1", 0, 10, property="x"),
                 keyframe("k2", 1, 50, property="x", easing="ease_out")]
        result = compile_scene(graph(nodes, [link("k1", "s1"), link("k2", "s1")]))
        self.assertTrue(result["ok"], result["errors"])
        track_keys = result["scene"]["layers"][0]["tracks"]["x"]
        self.assertEqual([k["value"] for k in track_keys], [10, 50])
        self.assertEqual(track_keys[1]["easing"], "ease_out")

    def test_keyframes_through_track(self):
        nodes = [rect("s1"), track("t1", "y"), keyframe("k1", 0, 0), keyframe("k2", 1, 90)]
        edges = [link("t1", "s1"), link("k1", "t1"), link("k2", "t1")]
        result = compile_scene(graph(nodes, edges))
        self.assertTrue(result["ok"], result["errors"])
        self.assertEqual(len(result["scene"]["layers"][0]["tracks"]["y"]), 2)

    def test_keyframe_inherits_track_property(self):
        nodes = [rect("s1"), track("t1", "opacity"),
                 keyframe("k1", 0, 0, property="opacity"), keyframe("k2", 1, 1)]
        edges = [link("t1", "s1"), link("k1", "t1"), link("k2", "t1")]
        result = compile_scene(graph(nodes, edges))
        self.assertTrue(result["ok"], result["errors"])
        self.assertEqual(len(result["scene"]["layers"][0]["tracks"]["opacity"]), 2)

    def test_track_easing_is_default_for_keyframes(self):
        nodes = [rect("s1"), track("t1", "x", easing="cubic_in"), keyframe("k1", 0, 0)]
        result = compile_scene(graph(nodes, [link("t1", "s1"), link("k1", "t1")]))
        self.assertTrue(result["ok"], result["errors"])
        self.assertEqual(result["scene"]["layers"][0]["tracks"]["x"][0]["easing"], "cubic_in")

    def test_property_mismatch_is_error(self):
        nodes = [rect("s1"), track("t1", "x"), keyframe("k1", 0, 0, property="y")]
        result = compile_scene(graph(nodes, [link("t1", "s1"), link("k1", "t1")]))
        self.assertFalse(result["ok"])
        self.assertEqual([e["node"] for e in result["errors"]], ["k1"])
        self.assertIn("does not match", result["errors"][0]["message"])
        self.assertIsNone(result["scene"])

    def test_duplicate_property_is_error(self):
        nodes = [rect("s1"), track("t1", "x"), track("t2", "x"),
                 keyframe("k1", 0, 0), keyframe("k2", 0, 5)]
        edges = [link("t1", "s1"), link("t2", "s1"), link("k1", "t1"), link("k2", "t2")]
        result = compile_scene(graph(nodes, edges))
        self.assertFalse(result["ok"])
        self.assertEqual([e["node"] for e in result["errors"]], ["t2"])
        self.assertIn("already", result["errors"][0]["message"])

    def test_direct_keyframe_collides_with_track(self):
        nodes = [rect("s1"), track("t1", "x"), keyframe("k1", 0, 0),
                 keyframe("k2", 0, 1, property="x")]
        edges = [link("t1", "s1"), link("k1", "t1"), link("k2", "s1")]
        result = compile_scene(graph(nodes, edges))
        self.assertFalse(result["ok"])
        self.assertIn("already", result["errors"][0]["message"])

    def test_empty_track_warns_and_is_dropped(self):
        nodes = [rect("s1"), track("t1", "y")]
        result = compile_scene(graph(nodes, [link("t1", "s1")]))
        self.assertTrue(result["ok"], result["errors"])
        self.assertNotIn("tracks", result["scene"]["layers"][0])
        self.assertEqual(len(result["warnings"]), 1)
        self.assertIn("no keyframes", result["warnings"][0])
        self.assertIn("t1", result["warnings"][0])

    def test_unknown_easing_is_error(self):
        nodes = [rect("s1"), keyframe("k1", 0, 1, property="x", easing="wobble")]
        result = compile_scene(graph(nodes, [link("k1", "s1")]))
        self.assertFalse(result["ok"])
        self.assertEqual(result["errors"][0]["node"], "k1")
        self.assertIn("unknown easing", result["errors"][0]["message"])

    def test_unknown_track_easing_is_error(self):
        nodes = [rect("s1"), track("t1", "x", easing="nope"), keyframe("k1", 0, 1)]
        result = compile_scene(graph(nodes, [link("t1", "s1"), link("k1", "t1")]))
        self.assertFalse(result["ok"])
        self.assertEqual(result["errors"][0]["node"], "t1")

    def test_unconnected_keyframe_warns(self):
        nodes = [rect("s1"), keyframe("k1", 0, 1, property="x")]
        result = compile_scene(graph(nodes))
        self.assertTrue(result["ok"], result["errors"])
        self.assertEqual(len(result["warnings"]), 1)
        self.assertIn("k1", result["warnings"][0])
        self.assertNotIn("tracks", result["scene"]["layers"][0])

    def test_unconnected_track_warns(self):
        nodes = [rect("s1"), track("t1", "x"), keyframe("k1", 0, 1)]
        result = compile_scene(graph(nodes, [link("k1", "t1")]))
        self.assertTrue(result["ok"], result["errors"])
        joined = " ".join(result["warnings"])
        self.assertIn("t1", joined)
        self.assertIn("k1", joined)
        self.assertNotIn("tracks", result["scene"]["layers"][0])

    def test_keyframes_sorted_by_time(self):
        nodes = [rect("s1"), keyframe("k1", 0.5, 5, property="x"),
                 keyframe("k2", 0, 0, property="x"),
                 keyframe("k3", 0.25, 2, property="x")]
        edges = [link("k1", "s1"), link("k2", "s1"), link("k3", "s1")]
        result = compile_scene(graph(nodes, edges))
        self.assertTrue(result["ok"], result["errors"])
        keys = result["scene"]["layers"][0]["tracks"]["x"]
        self.assertEqual([k["t"] for k in keys], [0.0, 0.25, 0.5])

    def test_non_numeric_time_is_error_naming_node(self):
        nodes = [rect("s1"), keyframe("k1", "soon", 1, property="x")]
        result = compile_scene(graph(nodes, [link("k1", "s1")]))
        self.assertFalse(result["ok"])
        self.assertEqual(result["errors"][0]["node"], "k1")
        self.assertIn("'t'", result["errors"][0]["message"])

    def test_missing_value_is_error(self):
        nodes = [rect("s1"), params_node("k1", "anim.keyframe", property="x", t=0)]
        result = compile_scene(graph(nodes, [link("k1", "s1")]))
        self.assertFalse(result["ok"])
        self.assertEqual(result["errors"][0]["node"], "k1")

    def test_direct_keyframe_needs_property(self):
        nodes = [rect("s1"), keyframe("k1", 0, 1)]
        result = compile_scene(graph(nodes, [link("k1", "s1")]))
        self.assertFalse(result["ok"])
        self.assertEqual(result["errors"][0]["node"], "k1")
        self.assertIn("property", result["errors"][0]["message"])

    def test_non_animatable_property_is_error(self):
        nodes = [rect("s1"), keyframe("k1", 0, 1, property="nope")]
        result = compile_scene(graph(nodes, [link("k1", "s1")]))
        self.assertFalse(result["ok"])
        self.assertEqual(result["errors"][0]["node"], "k1")
        self.assertIn("not animatable", result["errors"][0]["message"])


class TestSceneValidation(unittest.TestCase):
    def test_size_range_errors(self):
        for bad in (4, 9000, "wide"):
            result = compile_scene(graph([rect("s1")], width=bad))
            self.assertFalse(result["ok"])
            self.assertIsNone(result["scene"])
            self.assertIn("width", result["errors"][0]["message"])

    def test_fps_and_duration_ranges(self):
        for meta in ({"fps": 0}, {"fps": 500}, {"duration": 0},
                     {"duration": 4000}, {"duration": -1}):
            result = compile_scene(graph([rect("s1")], **meta))
            self.assertFalse(result["ok"], meta)
            self.assertIsNone(result["scene"])
            self.assertTrue(result["errors"])

    def test_invalid_background_surfaces_from_scene(self):
        result = compile_scene(graph([rect("s1")], background="not a colour"))
        self.assertFalse(result["ok"])
        self.assertIn("scene is invalid", result["errors"][0]["message"])

    def test_missing_geometry_surfaces_from_scene(self):
        nodes = [params_node("s1", "shape.rect", x=0, y=0)]
        result = compile_scene(graph(nodes))
        self.assertFalse(result["ok"])
        self.assertIn("'w'", result["errors"][0]["message"])

    def test_no_shapes_is_error(self):
        result = compile_scene(graph([keyframe("k1", 0, 1)]))
        self.assertFalse(result["ok"])

    def test_scene_metadata_defaults(self):
        result = compile_scene({"nodes": [rect("s1")], "edges": []})
        self.assertTrue(result["ok"], result["errors"])
        self.assertEqual(result["scene"]["name"], "scene")
        self.assertNotIn("width", result["scene"])
        self.assertEqual(Scene(result["scene"]).width, 1920)


class TestRoundTrip(unittest.TestCase):
    ORIGINAL = {
        "name": "round", "width": 320, "height": 180, "fps": 24, "duration": 2,
        "background": "#101010",
        "layers": [{
            "type": "rect", "name": "box", "z": 0, "x": 10, "y": 20, "w": 40, "h": 30,
            "color": "#ff8800",
            "tracks": {
                "x": [{"t": 0, "value": 10, "easing": "linear"},
                      {"t": 1, "value": 90, "easing": "ease_out"}],
                "opacity": [{"t": 0, "value": 0, "easing": "linear"},
                            {"t": 0.5, "value": 1, "easing": "smoothstep"}],
            },
        }],
    }

    def build_graph(self):
        nodes = [
            params_node("shape1", "shape.rect", name="box", z=0, x=10, y=20,
                        w=40, h=30, color="#ff8800"),
            track("trackX", "x"),
            keyframe("kx0", 0, 10, easing="linear"),
            keyframe("kx1", 1, 90, easing="ease_out"),
            keyframe("ko0", 0, 0, property="opacity", easing="linear"),
            keyframe("ko1", 0.5, 1, property="opacity", easing="smoothstep"),
        ]
        edges = [link("trackX", "shape1"), link("kx0", "trackX"), link("kx1", "trackX"),
                 link("ko0", "shape1"), link("ko1", "shape1")]
        return graph(nodes, edges, name="round", width=320, height=180, fps=24,
                     duration=2, background="#101010")

    def test_round_trip_two_animated_properties(self):
        result = compile_scene(self.build_graph())
        self.assertTrue(result["ok"], result["errors"])
        compiled = result["scene"]["layers"][0]
        original = self.ORIGINAL["layers"][0]
        self.assertEqual(compiled["tracks"], original["tracks"])
        for key in ("type", "name", "x", "y", "w", "h", "color", "z"):
            self.assertEqual(compiled[key], original[key])

        compiled_scene = Scene(result["scene"])
        original_scene = Scene(dict(self.ORIGINAL))
        for t in (0, 0.25, 0.5, 1.0, 1.5):
            self.assertEqual(compiled_scene.layers[0].sample(t),
                             original_scene.layers[0].sample(t))


class TestHelpers(unittest.TestCase):
    def test_collect_keyframes_sorts_and_reports(self):
        nodes = [keyframe("k1", 1, 5, easing="ease_in"),
                 keyframe("k2", 0, 1),
                 params_node("k3", "anim.keyframe", t=2),
                 keyframe("k4", 3, 4, easing="nope")]
        keys, issues = collect_keyframes(nodes, "cubic_out")
        self.assertEqual([k["t"] for k in keys], [0.0, 1.0])
        self.assertEqual(keys[0]["easing"], "cubic_out")
        self.assertEqual(keys[1]["easing"], "ease_in")
        self.assertEqual([node for node, _ in issues], ["k3", "k4"])

    def test_resolve_tracks_reports_orphans(self):
        nodes = [rect("s1"), track("t1", "x"), keyframe("k1", 0, 1),
                 keyframe("k2", 0, 2, property="y"), track("t2", "z")]
        edges = [link("t1", "s1"), link("k1", "t1"), link("k2", "s1")]
        resolved = resolve_tracks(graph(nodes, edges))
        self.assertEqual([a["shape"] for a in resolved["attachments"]], ["s1", "s1"])
        self.assertEqual(resolved["attachments"][0]["node"], "t1")
        self.assertIsNone(resolved["attachments"][1]["node"])
        self.assertEqual(resolved["attachments"][1]["property"], "y")
        self.assertEqual(resolved["orphan_tracks"], ["t2"])
        self.assertEqual(resolved["orphan_keyframes"], [])

    def test_compiler_error_carries_node(self):
        error = CompilerError("bad", "n9")
        self.assertEqual(str(error), "bad")
        self.assertEqual(error.node, "n9")


if __name__ == "__main__":
    unittest.main()
