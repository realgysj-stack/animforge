"""Tests for the static studio server module (contract section 10)."""
from __future__ import annotations

import os
import unittest

from animforge import webapp


class WebRootTests(unittest.TestCase):
    def test_web_root_exists_and_contains_index(self) -> None:
        self.assertTrue(os.path.isdir(webapp.WEB_ROOT))
        self.assertTrue(os.path.isabs(webapp.WEB_ROOT))
        self.assertTrue(os.path.isfile(os.path.join(webapp.WEB_ROOT, "index.html")))


class ServeIndexTests(unittest.TestCase):
    def test_index_served_at_root(self) -> None:
        status, headers, body = webapp.serve("/")
        self.assertEqual(status, 200)
        self.assertTrue(headers["Content-Type"].startswith("text/html"))
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertEqual(headers["Content-Length"], str(len(body)))
        self.assertIn(b"<!doctype html", body.lower())

    def test_empty_path_serves_index(self) -> None:
        self.assertEqual(webapp.serve(""), webapp.serve("/"))

    def test_resolve_root_maps_to_index_file(self) -> None:
        resolved = webapp.resolve("/")
        self.assertIsNotNone(resolved)
        self.assertEqual(os.path.basename(resolved or ""), "index.html")
        self.assertTrue(resolved.startswith(webapp.WEB_ROOT) if resolved else False)

    def test_asset_cache_is_not_no_store(self) -> None:
        status, headers, _ = webapp.serve("/favicon.svg")
        self.assertEqual(status, 200)
        self.assertNotEqual(headers["Cache-Control"], "no-store")


class AssetServingTests(unittest.TestCase):
    def test_nested_css(self) -> None:
        status, headers, body = webapp.serve("/styles/tokens.css")
        self.assertEqual(status, 200)
        self.assertTrue(headers["Content-Type"].startswith("text/css"))
        self.assertTrue(body)

    def test_nested_js(self) -> None:
        status, headers, body = webapp.serve("/js/core/bus.js")
        self.assertEqual(status, 200)
        self.assertTrue(headers["Content-Type"].startswith("text/javascript"))
        self.assertTrue(body)

    def test_svg(self) -> None:
        status, headers, body = webapp.serve("/favicon.svg")
        self.assertEqual(status, 200)
        self.assertTrue(headers["Content-Type"].startswith("image/svg+xml"))
        self.assertTrue(body)

    def test_path_without_leading_slash(self) -> None:
        self.assertEqual(webapp.serve("styles/tokens.css"), webapp.serve("/styles/tokens.css"))

    def test_content_length_matches_body(self) -> None:
        status, headers, body = webapp.serve("/js/app.js")
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Length"], str(len(body)))


class ContentTypeTests(unittest.TestCase):
    def test_mime_table(self) -> None:
        cases = {
            "index.html": "text/html",
            "base.css": "text/css",
            "app.js": "text/javascript",
            "logo.svg": "image/svg+xml",
            "data.json": "application/json",
            "picture.png": "image/png",
            "favicon.ico": "image/x-icon",
            "font.woff2": "font/woff2",
            "notes.txt": "text/plain",
            "readme.md": "text/markdown",
        }
        for name, expected in cases.items():
            with self.subTest(name=name):
                self.assertTrue(webapp.content_type(name).startswith(expected))

    def test_unknown_extension_falls_back(self) -> None:
        self.assertEqual(webapp.content_type("model.glb"), "application/octet-stream")
        self.assertEqual(webapp.content_type(""), "application/octet-stream")

    def test_case_insensitive_suffix(self) -> None:
        self.assertTrue(webapp.content_type("/STYLES/MAIN.CSS").startswith("text/css"))


class IsAssetTests(unittest.TestCase):
    def test_assets_have_suffix(self) -> None:
        for path in ("/js/app.js", "/styles/base.css", "/favicon.svg"):
            with self.subTest(path=path):
                self.assertTrue(webapp.is_asset(path))

    def test_routes_are_not_assets(self) -> None:
        for path in ("/", "/compose", "/code/stage", ""):
            with self.subTest(path=path):
                self.assertFalse(webapp.is_asset(path))


class TraversalTests(unittest.TestCase):
    ATTEMPTS = (
        "../secret",
        "/../secret",
        "/js/../../secret",
        "/js/../../../../etc/passwd",
        "%2e%2e/secret",
        "/%2e%2e/%2e%2e/etc/passwd",
        "/index.html%00.css",
        "/index.html\x00.css",
        "..\\secret",
        "/etc/passwd",
        "/C:/Windows/win.ini",
    )

    def test_traversal_attempts_are_refused(self) -> None:
        for path in self.ATTEMPTS:
            with self.subTest(path=path):
                self.assertIsNone(webapp.resolve(path))

    def test_structurally_unsafe_paths_are_404(self) -> None:
        for path in (
            "../secret",
            "/../secret",
            "/js/../../secret",
            "%2e%2e/secret",
            "/index.html\x00.css",
            "..\\secret",
        ):
            with self.subTest(path=path):
                self.assertEqual(webapp.serve(path)[0], 404)

    def test_absolute_host_paths_never_serve_host_files(self) -> None:
        # `/etc/passwd` is also an extension-less URL, so it is answered with the SPA
        # shell rather than a host file: what matters is that nothing outside WEB_ROOT
        # is ever read.
        status, _, body = webapp.serve("/etc/passwd")
        self.assertIn(status, (200, 404))
        if status == 200:
            self.assertEqual(body, webapp.serve("/")[2])

    def test_resolved_paths_stay_inside_web_root(self) -> None:
        for path in ("/", "/js/app.js", "/styles/tokens.css", "/favicon.svg", "/compose/x"):
            resolved = webapp.resolve(path)
            if resolved is None:
                continue
            with self.subTest(path=path):
                self.assertTrue(resolved.startswith(webapp.WEB_ROOT + os.sep))


class MissingAssetTests(unittest.TestCase):
    def test_missing_asset_is_404(self) -> None:
        status, headers, body = webapp.serve("/styles/missing.css")
        self.assertEqual(status, 404)
        self.assertTrue(headers["Content-Type"].startswith("text/plain"))
        self.assertTrue(body)

    def test_missing_js_is_404(self) -> None:
        self.assertEqual(webapp.serve("/js/nope.js")[0], 404)

    def test_404_carries_no_store(self) -> None:
        self.assertEqual(webapp.serve("/js/nope.js")[1]["Cache-Control"], "no-store")


class SpaFallbackTests(unittest.TestCase):
    def test_extensionless_deep_route_serves_index(self) -> None:
        status, headers, body = webapp.serve("/compose/stage/timeline/7")
        self.assertEqual(status, 200)
        self.assertTrue(headers["Content-Type"].startswith("text/html"))
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertEqual(body, webapp.serve("/")[2])

    def test_app_prefix_route_serves_index(self) -> None:
        self.assertEqual(webapp.serve("/app/render")[0], 200)

    def test_route_with_dot_segment_still_resolves_segments(self) -> None:
        self.assertEqual(webapp.serve("/./compose")[2], webapp.serve("/")[2])

    def test_trailing_slash_route_serves_index(self) -> None:
        self.assertEqual(webapp.serve("/compose/")[0], 200)

    def test_query_and_fragment_ignored(self) -> None:
        self.assertEqual(webapp.serve("/styles/tokens.css?v=3"), webapp.serve("/styles/tokens.css"))


class ResponseShapeTests(unittest.TestCase):
    def test_headers_are_strings_and_body_is_bytes(self) -> None:
        status, headers, body = webapp.serve("/js/app.js")
        self.assertIsInstance(status, int)
        self.assertIsInstance(body, bytes)
        self.assertIsInstance(headers, dict)
        for key, value in headers.items():
            self.assertIsInstance(key, str)
            self.assertIsInstance(value, str)

    def test_non_string_path_is_refused_not_raised(self) -> None:
        self.assertIsNone(webapp.resolve(None))
        self.assertEqual(webapp.serve(None)[0], 404)


if __name__ == "__main__":
    unittest.main()
