"""Integrity tests for the web studio modules.

These run ``scripts/check_web.py`` as a subprocess and require it to report no
problems: every static import resolves, every imported name is exported, and
``web/index.html`` references only files that exist. The frontend is written by
several agents in parallel, so the test skips itself, with a reason naming the
missing files, until the stage entry points it depends on are on disk.

See ``docs/WEB_CONTRACT.md`` sections 1 and 11.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
CHECKER = os.path.join(ROOT, "scripts", "check_web.py")

# Entry points that only exist once the compose and code stages are written.
REQUIRED_MODULES = (
    os.path.join("web", "js", "compose", "stage.js"),
    os.path.join("web", "js", "code", "registry.js"),
)


def _missing_modules() -> list[str]:
    return [rel for rel in REQUIRED_MODULES if not os.path.isfile(os.path.join(ROOT, rel))]


class WebModuleIntegrityTest(unittest.TestCase):
    """Runs the static checker and asserts the studio is internally consistent."""

    def setUp(self) -> None:
        missing = _missing_modules()
        if missing:
            raise unittest.SkipTest(
                "frontend still under construction; missing "
                + ", ".join(missing)
            )
        self.assertTrue(
            os.path.isfile(CHECKER),
            f"checker script not found at {CHECKER}",
        )

    def run_checker(self, *args: str) -> subprocess.CompletedProcess:
        return subprocess.run(
            [sys.executable, CHECKER, *args],
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=False,
        )

    def test_checker_reports_no_problems(self) -> None:
        proc = self.run_checker("--json")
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
            f"{p['file']}:{p['line']}: {p['message']}" for p in problems
        )
        self.assertEqual(problems, [], "web studio has integrity problems:\n" + detail)
        self.assertEqual(report["count"], 0)
        self.assertEqual(proc.returncode, 0, f"exit code should be 0 when clean:\n{proc.stdout}")
        self.assertGreater(report["modules"], 0, "no JavaScript modules were checked")

    def test_quiet_run_is_silent_when_clean(self) -> None:
        proc = self.run_checker("--quiet")
        self.assertEqual(
            proc.returncode, 0,
            f"checker reported problems:\n{proc.stdout}\n{proc.stderr}",
        )
        self.assertEqual(proc.stdout.strip(), "", "--quiet should print nothing when clean")

    def test_json_report_matches_exit_code(self) -> None:
        proc = self.run_checker("--json", "--no-node")
        self.assertIn(
            proc.returncode,
            (0, 1),
            f"checker crashed with exit {proc.returncode}:\n{proc.stderr}",
        )
        report = json.loads(proc.stdout)
        self.assertEqual(report["ok"], proc.returncode == 0)
        self.assertEqual(report["ok"], report["count"] == 0)


if __name__ == "__main__":
    unittest.main()
