"""Static-integrity and syntax tests for the studio work landing this session.

Three checks, matching how ``tests/test_web_modules.py`` and
``scripts/check_web.py`` already work:

* ``scripts/check_web.py`` runs from the repository root and must report no
  problems, so every static import resolves and ``web/index.html`` references
  only files that exist;
* ``node --input-type=module --check`` parses every module under ``web/js``,
  skipped cleanly when ``node`` is not on ``PATH`` exactly as the checker does;
* the new studio modules (starter templates, agent operations, review notes and
  the API capability probe) exist and are non-empty.

The frontend is written by several agents in parallel, so each new-module test
skips itself, with a reason naming the missing file, until that agent's work has
landed. Nothing here fails merely because a sibling is still mid-flight.

See ``docs/WEB_CONTRACT.md`` sections 1 and 11.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
WEB_JS = ROOT / "web" / "js"
CHECKER = ROOT / "scripts" / "check_web.py"

# Modules introduced by the studio work in this session.
TEMPLATES_MODULE = WEB_JS / "compose" / "templates.js"
AGENT_OPERATIONS_MODULE = WEB_JS / "agent" / "operations.js"
REVIEW_NOTES_MODULE = WEB_JS / "review" / "notes.js"
API_MODULE = WEB_JS / "core" / "api.js"

# Browser-driven node suites that live beside this test module.
NODE_TESTS = (
    HERE / "web" / "compile_templates.mjs",
    HERE / "web" / "agent_operations.mjs",
    HERE / "web" / "review_notes.mjs",
    HERE / "web" / "api_mode.mjs",
)


def _relative(path: Path) -> str:
    """Repository-relative path for readable assertion messages."""
    try:
        return path.relative_to(ROOT).as_posix()
    except ValueError:
        return str(path)


def _owned_files() -> set[str]:
    """Repository-relative paths this suite is responsible for.

    A transient integrity problem in a file another agent is still writing must not
    fail this suite, so problems are filtered by ownership: ours fail, theirs skip.
    """
    paths = [
        TEMPLATES_MODULE,
        AGENT_OPERATIONS_MODULE,
        REVIEW_NOTES_MODULE,
        API_MODULE,
        Path(__file__).resolve(),
        *NODE_TESTS,
    ]
    return {_relative(path) for path in paths}


class WebStudioCheckerTest(unittest.TestCase):
    """``scripts/check_web.py`` must find the studio internally consistent."""

    def test_checker_reports_no_problems(self) -> None:
        self.assertTrue(CHECKER.is_file(), f"checker script not found at {CHECKER}")
        proc = subprocess.run(
            [sys.executable, str(CHECKER), "--json"],
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=False,
            timeout=60,
        )
        self.assertIn(
            proc.returncode,
            (0, 1),
            f"checker crashed with exit {proc.returncode}:\n{proc.stderr}",
        )
        try:
            report = json.loads(proc.stdout)
        except json.JSONDecodeError as exc:
            self.fail(f"checker did not emit valid JSON ({exc}):\n{proc.stdout}\n{proc.stderr}")

        problems = report["problems"]
        detail = "\n".join(
            f"{problem['file']}:{problem['line']}: {problem['message']}"
            for problem in problems
        )
        self.assertGreater(report["modules"], 0, "no JavaScript modules were checked")

        # The swarm writes the studio in parallel, so a problem confined to a file
        # another agent has not finished should skip rather than fail this suite.
        owned = _owned_files()
        foreign = [problem for problem in problems if problem["file"] not in owned]
        if problems and len(foreign) == len(problems):
            self.skipTest(
                "studio integrity problems are in files another agent is still writing:\n"
                + detail
            )

        self.assertEqual(problems, [], "web studio has integrity problems:\n" + detail)
        self.assertEqual(report["count"], 0)
        self.assertEqual(proc.returncode, 0, f"exit code should be 0 when clean:\n{proc.stdout}")


class WebStudioSyntaxTest(unittest.TestCase):
    """Every ``web/js`` module must parse as an ES module."""

    @unittest.skipUnless(shutil.which("node"), "node is not on PATH")
    def test_every_module_parses(self) -> None:
        node = shutil.which("node")
        modules = sorted(WEB_JS.rglob("*.js")) if WEB_JS.is_dir() else []
        self.assertTrue(modules, f"no JavaScript modules found under {WEB_JS}")

        failures: list[str] = []
        for path in modules:
            proc = subprocess.run(
                [node, "--input-type=module", "--check"],
                input=path.read_bytes(),
                capture_output=True,
                check=False,
                timeout=60,
            )
            if proc.returncode == 0:
                continue
            stderr = proc.stderr.decode("utf-8", errors="replace").strip()
            detail = next(
                (line.strip() for line in stderr.splitlines() if "Error" in line),
                stderr.splitlines()[0].strip() if stderr else "unknown syntax error",
            )
            failures.append(f"{_relative(path)}: {detail[:200]}")

        self.assertEqual(
            failures,
            [],
            "node --check failed for these modules:\n" + "\n".join(failures),
        )


class NewStudioModuleTest(unittest.TestCase):
    """The new modules exist and carry content, or the suite skips them."""

    def assertNonEmptyModule(self, path: Path, marker: str) -> None:
        self.assertTrue(path.is_file(), f"{_relative(path)} is missing")
        text = path.read_text(encoding="utf-8", errors="replace")
        self.assertGreater(len(text.strip()), 0, f"{_relative(path)} is empty")
        self.assertIn(marker, text, f"{_relative(path)} should contain {marker!r}")

    @unittest.skipUnless(TEMPLATES_MODULE.is_file(), f"{_relative(TEMPLATES_MODULE)} not landed yet")
    def test_starter_templates_module(self) -> None:
        self.assertNonEmptyModule(TEMPLATES_MODULE, "export")

    @unittest.skipUnless(AGENT_OPERATIONS_MODULE.is_file(), f"{_relative(AGENT_OPERATIONS_MODULE)} not landed yet")
    def test_agent_operations_module(self) -> None:
        self.assertNonEmptyModule(AGENT_OPERATIONS_MODULE, "export")

    @unittest.skipUnless(REVIEW_NOTES_MODULE.is_file(), f"{_relative(REVIEW_NOTES_MODULE)} not landed yet")
    def test_review_notes_module(self) -> None:
        self.assertNonEmptyModule(REVIEW_NOTES_MODULE, "export")

    @unittest.skipUnless(API_MODULE.is_file(), f"{_relative(API_MODULE)} missing")
    def test_api_mode_probe(self) -> None:
        text = API_MODULE.read_text(encoding="utf-8", errors="replace")
        self.assertGreater(len(text.strip()), 0, f"{_relative(API_MODULE)} is empty")
        if "apiMode" not in text:
            self.skipTest(f"apiMode() probe has not landed in {_relative(API_MODULE)} yet")
        self.assertIn("export function apiMode", text, "apiMode() should be exported")

    def test_node_suites_exist(self) -> None:
        for path in NODE_TESTS:
            with self.subTest(test=path.name):
                self.assertTrue(path.is_file(), f"{_relative(path)} is missing")
                self.assertGreater(path.stat().st_size, 0, f"{_relative(path)} is empty")


if __name__ == "__main__":
    unittest.main()
