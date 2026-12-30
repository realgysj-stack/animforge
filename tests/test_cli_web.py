"""Tests for the `animforge web` subcommand.

The server module is stubbed rather than imported so these tests never touch a
socket: `cmd_web` imports `serve` lazily, so a `sys.modules` entry for
`animforge.server` is enough to intercept it.
"""
from __future__ import annotations

import contextlib
import io
import sys
import types
import unittest
from unittest import mock

from animforge import __version__, cli


def _stub_server(return_value=0):
    module = types.ModuleType("animforge.server")
    module.serve = mock.MagicMock(return_value=return_value, name="serve")
    return module


@contextlib.contextmanager
def _patched(return_value=0, opener=None):
    """Patch `serve` (nothing binds) and `webbrowser.open`, yielding both mocks."""
    stub = _stub_server(return_value)
    if opener is None:
        opener = mock.MagicMock(return_value=True, name="open")
    with mock.patch.dict(sys.modules, {"animforge.server": stub}), \
            mock.patch("webbrowser.open", opener):
        yield stub.serve, opener


def _run(argv, return_value=0):
    """Run the CLI with the server stubbed out, returning (code, stdout, serve, opener)."""
    out = io.StringIO()
    with _patched(return_value) as (serve, opener), contextlib.redirect_stdout(out):
        code = cli.main(argv)
    return code, out.getvalue(), serve, opener


def _web_parser():
    parser = cli.build_parser()
    for action in parser._subparsers._group_actions:
        if action.dest == "command":
            return action.choices["web"]
    raise AssertionError("no subcommand registry found")


class WebSubcommandParsingTests(unittest.TestCase):
    def test_defaults_are_loopback_and_8770(self):
        args = _web_parser().parse_args([])
        self.assertEqual(args.host, "127.0.0.1")
        self.assertEqual(args.port, 8770)
        self.assertFalse(args.no_browser)
        self.assertIs(args.func, cli.cmd_web)

    def test_parses_host_port_and_no_browser(self):
        args = cli.build_parser().parse_args(
            ["web", "--host", "0.0.0.0", "--port", "9001", "--no-browser"])
        self.assertEqual(args.host, "0.0.0.0")
        self.assertEqual(args.port, 9001)
        self.assertTrue(args.no_browser)

    def test_port_is_an_int(self):
        args = cli.build_parser().parse_args(["web", "--port", "8080"])
        self.assertIsInstance(args.port, int)
        self.assertEqual(args.port, 8080)

    def test_help_text_mentions_studio(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), self.assertRaises(SystemExit):
            cli.build_parser().parse_args(["--help"])
        self.assertIn("studio", out.getvalue().lower())


class WebSubcommandRunTests(unittest.TestCase):
    def test_serve_called_with_defaults(self):
        code, out, serve, opener = _run(["web"])
        self.assertEqual(code, 0)
        serve.assert_called_once_with(host="127.0.0.1", port=8770)
        opener.assert_called_once_with("http://127.0.0.1:8770/")
        self.assertIn("http://127.0.0.1:8770/", out)

    def test_serve_called_with_given_host_and_port(self):
        code, out, serve, _ = _run(["web", "--host", "0.0.0.0", "--port", "9001"])
        self.assertEqual(code, 0)
        serve.assert_called_once_with(host="0.0.0.0", port=9001)
        self.assertIn("http://0.0.0.0:9001/", out)

    def test_prints_studio_and_api_urls(self):
        _, out, _, _ = _run(["web", "--port", "9002"])
        lines = [line.lower() for line in out.splitlines() if line.strip()]
        self.assertTrue(any("studio" in line for line in lines), out)
        self.assertTrue(any("api" in line for line in lines), out)
        self.assertIn("http://127.0.0.1:9002/", out)

    def test_no_browser_skips_opener(self):
        code, _, serve, opener = _run(["web", "--no-browser"])
        self.assertEqual(code, 0)
        serve.assert_called_once_with(host="127.0.0.1", port=8770)
        opener.assert_not_called()

    def test_browser_failure_does_not_break_start(self):
        out = io.StringIO()
        failing = mock.MagicMock(side_effect=RuntimeError("no display"), name="open")
        with _patched(opener=failing) as (serve, opener), \
                contextlib.redirect_stdout(out):
            code = cli.main(["web"])
        self.assertEqual(code, 0)
        opener.assert_called_once()
        serve.assert_called_once_with(host="127.0.0.1", port=8770)

    def test_missing_opener_does_not_break_start(self):
        out = io.StringIO()
        with _patched() as (serve, _), \
                mock.patch("webbrowser.open", new=None), \
                contextlib.redirect_stdout(out):
            code = cli.main(["web"])
        self.assertEqual(code, 0)
        serve.assert_called_once_with(host="127.0.0.1", port=8770)

    def test_serve_return_value_is_propagated(self):
        with contextlib.redirect_stdout(io.StringIO()):
            code, _, _, _ = _run(["web"], return_value=3)
        self.assertEqual(code, 3)


class ExistingCliBehaviourTests(unittest.TestCase):
    def test_version_path_unchanged(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), self.assertRaises(SystemExit) as ctx:
            cli.main(["--version"])
        self.assertEqual(ctx.exception.code, 0)
        self.assertEqual(out.getvalue().strip(), "animforge %s" % __version__)

    def test_existing_subcommands_still_registered(self):
        args = cli.build_parser().parse_args(["serve", "--port", "8123"])
        self.assertIs(args.func, cli.cmd_serve)
        self.assertEqual(args.port, 8123)
        self.assertEqual(cli.build_parser().parse_args(["presets"]).func, cli.cmd_presets)

    def test_no_command_prints_help(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = cli.main([])
        self.assertEqual(code, 0)
        self.assertIn("usage:", out.getvalue())


if __name__ == "__main__":
    unittest.main()
