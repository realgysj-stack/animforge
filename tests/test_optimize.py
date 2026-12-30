"""Tests for animforge.optimize: render estimates and delivery optimisation."""
import json
import os
import tempfile
import unittest

from animforge.delivery import DELIVERY_TARGETS, get_target
from animforge.optimize import estimate_render, optimize_export
from animforge.scene import Scene, load_scene

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SCENES = os.path.join(ROOT, "examples", "scenes")


def make_scene(width=640, height=360, fps=30, duration=2.0, layers=1):
    return {
        "name": "opt_test",
        "width": width,
        "height": height,
        "fps": fps,
        "duration": duration,
        "background": "#000000",
        "layers": [
            {"type": "rect", "x": 10 + i, "y": 10, "w": 20, "h": 20, "color": "#ff0000"}
            for i in range(layers)
        ],
    }


class TestEstimateRender(unittest.TestCase):
    def test_returns_contract_keys(self):
        est = estimate_render(make_scene())
        self.assertEqual(
            sorted(est),
            ["estimated_bytes", "estimated_seconds", "frames", "height", "pixels",
             "width", "work_units"],
        )
        for key in est:
            self.assertGreater(est[key], 0, key)
        self.assertEqual(est["pixels"], est["width"] * est["height"])

    def test_accepts_dict_scene_object_and_path(self):
        data = make_scene()
        from_dict = estimate_render(data)
        from_scene = estimate_render(Scene(data))
        self.assertEqual(from_dict, from_scene)

        path = os.path.join(SCENES, sorted(os.listdir(SCENES))[0])
        sc = load_scene(path)
        self.assertEqual(estimate_render(path)["frames"], sc.frame_count)
        self.assertEqual(estimate_render(path), estimate_render(sc))

    def test_frames_match_scene_frame_count(self):
        for fps, duration in ((30, 2.0), (24, 1.5), (7, 0.55), (60, 3.3)):
            sc = Scene(make_scene(fps=fps, duration=duration))
            est = estimate_render(sc)
            self.assertEqual(est["frames"], sc.frame_count, (fps, duration))

    def test_fps_override_changes_frames(self):
        sc = Scene(make_scene(fps=30, duration=2.0))
        self.assertEqual(estimate_render(sc, fps=15)["frames"], 30)
        self.assertEqual(estimate_render(sc, fps=60)["frames"], 120)
        # frames must equal what a scene with that fps would report
        self.assertEqual(estimate_render(sc, fps=15)["frames"],
                         Scene(make_scene(fps=15, duration=2.0)).frame_count)

    def test_estimates_scale_with_pixels(self):
        small = estimate_render(make_scene(width=320, height=180))
        large = estimate_render(make_scene(width=640, height=360))
        self.assertAlmostEqual(large["pixels"] / small["pixels"], 4.0, places=6)
        self.assertAlmostEqual(large["work_units"] / small["work_units"], 4.0, places=4)
        self.assertAlmostEqual(large["estimated_seconds"] / small["estimated_seconds"],
                               4.0, places=4)
        self.assertAlmostEqual(large["estimated_bytes"] / small["estimated_bytes"],
                               4.0, places=2)

    def test_estimates_scale_with_motion_blur(self):
        sc = Scene(make_scene())
        one = estimate_render(sc, "standard", mb=1, shutter=1.0)
        four = estimate_render(sc, "standard", mb=4, shutter=1.0)
        self.assertAlmostEqual(four["work_units"] / one["work_units"], 4.0, places=4)
        self.assertAlmostEqual(four["estimated_seconds"] / one["estimated_seconds"],
                               4.0, places=4)
        # blur costs render time, not file size
        self.assertEqual(four["estimated_bytes"], one["estimated_bytes"])

    def test_motion_blur_is_monotonic_across_presets(self):
        sc = Scene(make_scene())
        draft = estimate_render(sc, "draft")["work_units"]
        preview = estimate_render(sc, "preview")["work_units"]
        standard = estimate_render(sc, "standard")["work_units"]
        ultra = estimate_render(sc, "ultra")["work_units"]
        self.assertLess(draft, preview)
        self.assertLess(preview, standard)
        self.assertLess(standard, ultra)

    def test_quality_scale_changes_raster_size(self):
        sc = Scene(make_scene(width=800, height=400))
        self.assertEqual(estimate_render(sc, "draft")["width"], 400)
        self.assertEqual(estimate_render(sc, "standard")["width"], 800)
        self.assertEqual(estimate_render(sc, "ultra")["width"], 1600)

    def test_estimated_bytes_differs_between_gif_and_mp4(self):
        sc = Scene(make_scene())
        gif = estimate_render(sc, format="gif")
        mp4 = estimate_render(sc, format="mp4")
        webm = estimate_render(sc, format="webm")
        self.assertNotEqual(gif["estimated_bytes"], mp4["estimated_bytes"])
        self.assertGreater(gif["estimated_bytes"], mp4["estimated_bytes"])
        self.assertNotEqual(mp4["estimated_bytes"], webm["estimated_bytes"])
        # container choice must not change render cost
        self.assertEqual(gif["work_units"], mp4["work_units"])

    def test_crf_raises_bytes_without_touching_time(self):
        sc = Scene(make_scene())
        low = estimate_render(sc, format="mp4", crf=23)
        high = estimate_render(sc, format="mp4", crf=35)
        self.assertLess(high["estimated_bytes"], low["estimated_bytes"])
        self.assertEqual(high["work_units"], low["work_units"])

    def test_rejects_bad_fps_and_quality(self):
        with self.assertRaises(ValueError):
            estimate_render(make_scene(), fps=0)
        with self.assertRaises(ValueError):
            estimate_render(make_scene(), fps=500)
        with self.assertRaises(ValueError):
            estimate_render(make_scene(), "nonsense")


class TestOptimizeExport(unittest.TestCase):
    def test_payload_shape(self):
        result = optimize_export(make_scene(), "web")
        self.assertEqual(
            sorted(result), ["alternatives", "estimate", "notes", "recommended", "target"]
        )
        self.assertEqual(result["target"], "web")
        self.assertEqual(sorted(result["recommended"]),
                         ["crf", "format", "fps", "mb", "quality", "scale"])
        self.assertGreaterEqual(len(result["alternatives"]), 2)
        self.assertLessEqual(len(result["alternatives"]), 3)
        self.assertTrue(result["notes"])
        self.assertTrue(all(isinstance(n, str) and n for n in result["notes"]))
        self.assertEqual(sorted(result["estimate"]),
                         ["estimated_bytes", "estimated_seconds", "frames", "height",
                          "pixels", "width", "work_units"])

    def test_every_delivery_target_stays_within_max_width(self):
        sc = Scene(make_scene(width=1920, height=1080, duration=3.0))
        for target_id in DELIVERY_TARGETS:
            spec = get_target(target_id)
            result = optimize_export(sc, target_id)
            est = result["estimate"]
            self.assertLessEqual(est["width"], spec["max_width"], target_id)
            self.assertLessEqual(result["recommended"]["fps"], spec["max_fps"], target_id)
            self.assertGreater(result["recommended"]["scale"], 0)
            self.assertEqual(result["recommended"]["format"], spec["format"])
            # the reported estimate must be for the recommended plan
            again = estimate_render(sc, result["recommended"]["quality"],
                                    scale=result["recommended"]["scale"],
                                    fps=result["recommended"]["fps"],
                                    format=result["recommended"]["format"],
                                    crf=result["recommended"]["crf"])
            self.assertEqual(again, est)

    def test_max_width_constraint_is_honoured(self):
        sc = Scene(make_scene(width=1920, height=1080))
        result = optimize_export(sc, "archive", max_width=640)
        self.assertLessEqual(result["estimate"]["width"], 640)

    def test_max_mb_is_respected_when_satisfiable(self):
        sc = Scene(make_scene(width=1920, height=1080, duration=4.0))
        for target_id in ("web", "social", "mobile", "email"):
            # 2 MB is reachable for every container here, including GIF for email;
            # tighter budgets are checked for the video targets below.
            budget = 2.0
            result = optimize_export(sc, target_id, max_mb=budget)
            est = result["estimate"]
            self.assertLessEqual(est["estimated_bytes"], budget * 1000 * 1000,
                                 target_id)
            self.assertLessEqual(result["recommended"]["mb"], budget)
            self.assertTrue(any("within the limits" in n for n in result["notes"]),
                            result["notes"])
        # A tight budget still has to be honoured where the container allows it.
        tight = optimize_export(sc, "web", max_mb=0.3)
        self.assertLessEqual(tight["estimate"]["estimated_bytes"], 0.3 * 1000 * 1000)

    def test_max_seconds_is_respected_when_satisfiable(self):
        sc = Scene(make_scene(width=1280, height=720, duration=3.0))
        result = optimize_export(sc, "broadcast", max_seconds=5.0)
        self.assertLessEqual(result["estimate"]["estimated_seconds"], 5.0)

    def test_loosening_the_budget_keeps_more_quality(self):
        sc = Scene(make_scene(width=1280, height=720, duration=3.0))
        tight = optimize_export(sc, "web", max_mb=0.2)["estimate"]
        loose = optimize_export(sc, "web", max_mb=8.0)["estimate"]
        self.assertGreater(loose["estimated_bytes"], tight["estimated_bytes"])
        self.assertGreaterEqual(loose["width"], tight["width"])

    def test_alternatives_are_explained_and_distinct(self):
        result = optimize_export(make_scene(width=1280, height=720, duration=3.0),
                                 "social", max_mb=2.0)
        shapes = set()
        for alt in result["alternatives"]:
            self.assertIn("label", alt)
            self.assertTrue(alt["note"])
            shape = (alt["quality"], alt["scale"], alt["fps"], alt["crf"])
            self.assertNotIn(shape, shapes)
            shapes.add(shape)
        # every alternative is also described in the notes
        self.assertGreaterEqual(len(result["notes"]), 1 + len(result["alternatives"]))
        rec = result["recommended"]
        self.assertNotIn((rec["quality"], rec["scale"], rec["fps"], rec["crf"]), shapes)

    def test_unknown_target_raises(self):
        with self.assertRaises(ValueError):
            optimize_export(make_scene(), "cinema")
        with self.assertRaises(ValueError):
            optimize_export(make_scene(), "")

    def test_rejects_bad_constraints(self):
        for bad in ({"max_mb": 0}, {"max_mb": -2}, {"max_seconds": 0},
                    {"max_width": -1}, {"max_mb": "lots"}):
            with self.assertRaises(ValueError):
                optimize_export(make_scene(), "web", **bad)
        with self.assertRaises(TypeError):
            optimize_export(make_scene(), "web", max_bitrate=5)

    def test_unsatisfiable_limits_still_return_a_plan(self):
        sc = Scene(make_scene(width=1920, height=1080, duration=10.0))
        result = optimize_export(sc, "archive", max_mb=0.001)
        self.assertGreater(result["estimate"]["estimated_bytes"], 0)
        self.assertTrue(any("No plan meets every limit" in n for n in result["notes"]))

    def test_accepts_scene_path(self):
        path = os.path.join(SCENES, sorted(f for f in os.listdir(SCENES)
                                          if f.endswith(".json"))[0])
        from_path = optimize_export(path, "web")
        from_scene = optimize_export(load_scene(path), "web")
        self.assertEqual(from_path, from_scene)

    def test_handles_tiny_and_large_scenes(self):
        tiny = optimize_export(make_scene(width=8, height=8, fps=1, duration=0.1), "email")
        self.assertGreaterEqual(tiny["estimate"]["width"], 1)
        big = optimize_export(make_scene(width=8192, height=8192, duration=1.0), "mobile")
        self.assertLessEqual(big["estimate"]["width"], get_target("mobile")["max_width"])


if __name__ == "__main__":
    unittest.main()
