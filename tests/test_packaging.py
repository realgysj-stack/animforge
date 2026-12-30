"""Packaging checks: metadata, sdist manifest, gitignore and web asset wiring.

Runs with plain unittest. tomllib only exists on Python 3.11+, so the tests that
read pyproject.toml are skipped rather than failed on older interpreters.
"""
from __future__ import annotations

import os
import re
import unittest
from pathlib import Path
from typing import Any, Dict, List, Set

try:  # importorskip-style guard: absence is environmental, not a failure
    import tomllib
except ModuleNotFoundError:  # pragma: no cover - exercised on Python < 3.11
    tomllib = None  # type: ignore[assignment]

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent

requires_tomllib = unittest.skipUnless(
    tomllib is not None, "tomllib requires Python 3.11+"
)

# Link targets in index.html look like href="styles/x.css" or src="js/app.js".
LINK_RE = re.compile(r'(?:href|src)="([^"#?:]+)"')


def load_pyproject() -> Dict[str, Any]:
    """Parse pyproject.toml into a plain dict (requires Python 3.11+)."""
    with open(ROOT / "pyproject.toml", "rb") as handle:
        return tomllib.load(handle)


def referenced_extensions() -> Set[str]:
    """Return the lowercased file extensions that web/index.html points at."""
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    found: Set[str] = set()
    for target in LINK_RE.findall(html):
        suffix = os.path.splitext(target)[1].lower()
        if suffix:
            found.add(suffix)
    return found


def extensions_under_web() -> Set[str]:
    """Return every file extension present anywhere under web/."""
    web = ROOT / "web"
    return {
        path.suffix.lower()
        for path in web.rglob("*")
        if path.is_file() and path.suffix
    }


@requires_tomllib
class TestPyprojectMetadata(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.data = load_pyproject()
        cls.project = cls.data["project"]

    def test_name_and_version(self) -> None:
        self.assertEqual(self.project["name"], "animforge")
        self.assertRegex(self.project["version"], r"^\d+\.\d+\.\d+")

    def test_license_is_mit(self) -> None:
        license_field = self.project["license"]
        if isinstance(license_field, dict):
            self.assertEqual(license_field.get("text", "").upper(), "MIT")
        else:
            self.assertEqual(str(license_field).upper(), "MIT")

    def test_requires_python_allows_python_39(self) -> None:
        spec = self.project["requires-python"]
        self.assertIn("3.9", spec)
        self.assertGreaterEqual(spec.lstrip(">="), "3.9")
        self.assertTrue(spec.startswith(">="), spec)

    def test_runtime_dependencies_unchanged(self) -> None:
        deps = [dep.lower() for dep in self.project["dependencies"]]
        self.assertEqual(len(deps), 2, deps)
        self.assertTrue(any(dep.startswith("numpy") for dep in deps), deps)
        self.assertTrue(any(dep.startswith("pillow") for dep in deps), deps)

    def test_classifiers_keywords_and_urls(self) -> None:
        self.assertGreaterEqual(len(self.project["classifiers"]), 5)
        self.assertTrue(any("MIT" in item for item in self.project["classifiers"]))
        self.assertGreaterEqual(len(self.project["keywords"]), 3)
        urls = self.project["urls"]
        repo = "https://github.com/realgysj-stack/animforge"
        self.assertEqual(urls["Repository"], repo)
        for key in ("Issues", "Changelog"):
            self.assertIn(key, urls)
            self.assertTrue(urls[key].startswith(repo), urls[key])

    def test_console_script_kept(self) -> None:
        self.assertIn("animforge", self.project["scripts"])


class TestManifest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.text = (ROOT / "MANIFEST.in").read_text(encoding="utf-8")

    def test_mentions_web_and_docs(self) -> None:
        self.assertIn("web", self.text)
        self.assertIn("docs", self.text)

    def test_ships_web_asset_types(self) -> None:
        for extension in (".html", ".css", ".js", ".svg"):
            self.assertIn("*" + extension, self.text, extension)

    def test_ships_support_directories(self) -> None:
        for name in ("examples", "skills", "plugins"):
            self.assertIn(name, self.text, name)


class TestGitignore(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.lines = [
            line.strip()
            for line in (ROOT / ".gitignore").read_text(encoding="utf-8").splitlines()
            if line.strip() and not line.strip().startswith("#")
        ]

    def test_ignores_render_output(self) -> None:
        render_patterns = [line for line in self.lines if line.rstrip("/") in
                           {"renders", "out", "output", "render", "frames"}]
        self.assertGreaterEqual(len(render_patterns), 2, self.lines)

    def test_ignores_build_and_object_files(self) -> None:
        self.assertIn("build/", self.lines)
        self.assertIn("dist/", self.lines)
        self.assertIn("__pycache__/", self.lines)

    def test_ignores_editor_and_node_noise(self) -> None:
        self.assertIn("node_modules/", self.lines)
        self.assertIn(".DS_Store", self.lines)

    def test_keeps_web_and_examples_tracked(self) -> None:
        for directory in ("web", "examples"):
            self.assertFalse(
                any(line.rstrip("/") == directory and not line.startswith("!")
                    for line in self.lines),
                "%s must not be ignored" % directory,
            )


class TestWebAssets(unittest.TestCase):
    def test_index_html_exists(self) -> None:
        self.assertTrue((ROOT / "web" / "index.html").is_file())

    def test_referenced_links_stay_inside_web(self) -> None:
        html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
        for target in LINK_RE.findall(html):
            self.assertFalse(target.startswith("/"), target)
            self.assertNotIn("..", target)
            self.assertFalse("://" in target, "no CDN or absolute URLs allowed")

    def test_every_referenced_extension_exists_under_web(self) -> None:
        referenced = referenced_extensions()
        self.assertTrue(referenced, "index.html references no assets")
        available = extensions_under_web()
        missing: List[str] = sorted(referenced - available)
        self.assertEqual(missing, [], "no web/ file with extension(s) %s" % missing)


if __name__ == "__main__":
    unittest.main()
