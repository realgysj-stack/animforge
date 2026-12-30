"""Conformance tests for docs/WEB_CONTRACT.md: unwritten files skip with a reason,
content that exists but drifts from the contract fails."""
from __future__ import annotations

import re
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
CONTRACT = REPO / "docs" / "WEB_CONTRACT.md"
WEB = REPO / "web"

DELIVERY_IDS = ["web", "social", "broadcast", "archive", "mobile", "email"]
LANGUAGE_IDS = ("csharp cpp c python javascript typescript rust go java kotlin swift "
                "ruby php lua perl r julia haskell scala elixir dart zig bash powershell").split()
NODE_TYPES = ["scene.output", "shape.rect", "shape.ellipse", "shape.polygon",
              "shape.line", "anim.track", "anim.keyframe"]
GIVEN = ["web/index.html", "web/favicon.svg", "web/styles/tokens.css", "web/js/app.js"] + [
    "web/js/core/%s.js" % name for name in "bus store api dom format".split()]


def section(number: str) -> str:
    """Body of contract ``## <number>.`` up to the next level-2 heading."""
    text = CONTRACT.read_text(encoding="utf-8")
    match = re.search(r"^## %s\..*?$(.*?)(?=^## )" % re.escape(number), text, re.S | re.M)
    if not match:
        raise AssertionError("contract section %s not found in %s" % (number, CONTRACT))
    return match.group(1)


def file_map() -> list[str]:
    """Repo-relative paths from the fenced tree block in contract section 2."""
    block = re.search(r"```\n(.*?)```", section("2"), re.S)
    if not block:
        raise AssertionError("no fenced tree block in contract section 2")
    paths: list[str] = []
    stack: dict[int, str] = {}
    for line in block.group(1).splitlines():
        if not line.strip():
            continue
        indent = len(line) - len(line.lstrip())
        name = line.strip().split()[0]
        stack = {depth: part for depth, part in stack.items() if depth < indent}
        stack[indent] = name
        if "<" in name or name.endswith("/"):
            continue  # placeholder such as langs/<lang>.js, or a directory entry
        paths.append("/".join(part.rstrip("/") for part in stack.values()))
    return paths


def require_paths(test: unittest.TestCase, paths: list[str], area: str) -> None:
    """Skip, naming every path, while the referenced area is still unwritten."""
    missing = [path for path in paths if not (REPO / path).exists()]
    if missing:
        test.skipTest("%s: %d of %d not written yet: %s"
                      % (area, len(missing), len(paths), ", ".join(missing)))


def registry_source() -> str:
    path = WEB / "js" / "code" / "registry.js"
    return path.read_text(encoding="utf-8") if path.exists() else ""


def declared_language_ids(source: str, test: unittest.TestCase) -> list[str]:
    match = re.search(r"\bLANGUAGES\s*=\s*\[", source)
    test.assertIsNotNone(match, "registry.js declares no `LANGUAGES = [` array")
    start, depth, end = match.end() - 1, 0, len(source) - 1
    for index in range(start, len(source)):
        if source[index] == "[":
            depth += 1
        elif source[index] == "]":
            depth -= 1
            if depth == 0:
                end = index
                break
    return re.findall(r"""["']?id["']?\s*:\s*["']([\w+#.-]+)["']""", source[start:end + 1])


class FileMapContract(unittest.TestCase):
    def test_given_files_exist(self):
        missing = [path for path in GIVEN if not (REPO / path).exists()]
        self.assertEqual(missing, [], "frozen '(given)' files from contract section 2 are missing")

    def test_all_contract_paths_exist(self):
        paths = file_map()
        self.assertGreaterEqual(len(paths), 50, "contract section 2 tree parsed too few paths")
        require_paths(self, paths, "contract section 2 file map")

    def test_index_links_contract_stylesheets(self):
        styles = [p for p in file_map() if p.startswith("web/styles/") and p.endswith(".css")]
        self.assertEqual(len(styles), 13, "contract section 2 must name thirteen stylesheets")
        self.assertTrue((WEB / "index.html").exists(), "web/index.html is missing")
        html = (WEB / "index.html").read_text(encoding="utf-8")
        links = [tag for tag in re.findall(r"<link\b[^>]*>", html) if 'rel="stylesheet"' in tag]
        hrefs = [re.search(r'href="([^"]+)"', tag).group(1) for tag in links]
        self.assertEqual(len(hrefs), 13, "index.html must link exactly thirteen stylesheets")
        self.assertEqual(len(set(hrefs)), 13, "index.html links the same stylesheet twice")
        self.assertEqual(sorted("web/" + href.lstrip("./") for href in hrefs), sorted(styles))


class DeliveryContract(unittest.TestCase):
    def test_delivery_target_ids(self):
        try:
            from animforge import delivery
        except ImportError as exc:
            self.skipTest("animforge.delivery not importable: %s" % exc)
        self.assertEqual(sorted(delivery.DELIVERY_TARGETS), sorted(DELIVERY_IDS))
        payload = delivery.targets_json()["targets"]
        self.assertEqual(sorted(target["id"] for target in payload), sorted(DELIVERY_IDS))
        for target in payload:
            for key in ("label", "description", "format", "quality",
                        "max_width", "max_fps", "crf", "notes"):
                self.assertIn(key, target, "target %r missing %r" % (target["id"], key))


class LanguageContract(unittest.TestCase):
    def test_registry_ids_and_language_modules(self):
        source = registry_source()
        if not source:
            self.skipTest("web/js/code/registry.js not written yet")
        ids = declared_language_ids(source, self)
        self.assertEqual(len(ids), len(set(ids)), "registry.js declares a language id twice")
        self.assertEqual(sorted(ids), sorted(LANGUAGE_IDS), "registry.js ids must match contract 8.3")
        require_paths(self, ["web/js/code/langs/%s.js" % lang for lang in LANGUAGE_IDS],
                      "language modules (contract 8.3)")


class NodeCatalogContract(unittest.TestCase):
    def setUp(self) -> None:
        try:
            from animforge import blocks
        except ImportError as exc:
            self.skipTest("animforge.blocks not importable yet: %s" % exc)
        self.catalog = blocks.NODE_CATALOG
        self.assertIsInstance(self.catalog, dict)

    def test_catalog_covers_documented_types(self):
        self.assertEqual(sorted(self.catalog), sorted(NODE_TYPES),
                         "NODE_CATALOG types must match contract 7.3")

    def test_catalog_ports(self):
        for node_type in NODE_TYPES:
            with self.subTest(node=node_type):
                self.assertIn(node_type, self.catalog, "NODE_CATALOG lacks %r" % node_type)
                entry = self.catalog[node_type]
                inputs = {port.get("id"): port for port in entry.get("inputs") or []}
                outputs = {port.get("id"): port for port in entry.get("outputs") or []}
                if node_type == "scene.output":
                    self.assertEqual(sorted(inputs), ["layers"], "scene.output input port")
                    self.assertIs(inputs["layers"].get("multiple"), True, "layers must be multiple")
                    self.assertEqual(outputs, {}, "scene.output has no output port")
                elif node_type == "anim.keyframe":
                    self.assertEqual(sorted(outputs), ["out"], "anim.keyframe output port")
                else:
                    self.assertEqual(sorted(inputs), ["keyframes"], "%s input port" % node_type)
                    self.assertIs(inputs["keyframes"].get("multiple"), True,
                                  "%s keyframes must be multiple" % node_type)
                    self.assertEqual(sorted(outputs), ["out"], "%s output port" % node_type)
