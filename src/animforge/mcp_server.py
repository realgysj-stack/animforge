"""Minimal MCP server over stdio (JSON-RPC 2.0, newline delimited).

Implements enough of the Model Context Protocol for an MCP client to list and
call AnimForge tools: initialize, tools/list, tools/call, ping. No third party
MCP library is required, so it runs anywhere the package runs.
"""
from __future__ import annotations

import json
import sys
import traceback

from . import __version__
from .tools import build_registry

PROTOCOL_VERSION = "2024-11-05"


class McpServer:
    def __init__(self, registry=None):
        self.registry = registry or build_registry()

    def handle(self, msg):
        method = msg.get("method")
        mid = msg.get("id")
        params = msg.get("params") or {}

        if method == "initialize":
            return self._ok(mid, {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": "animforge", "version": __version__},
            })
        if method in ("notifications/initialized", "initialized"):
            return None
        if method == "ping":
            return self._ok(mid, {})
        if method == "tools/list":
            return self._ok(mid, {"tools": [
                {"name": t["name"], "description": t["description"],
                 "inputSchema": t["inputSchema"]} for t in self.registry.list()]})
        if method == "tools/call":
            name = params.get("name")
            args = params.get("arguments") or {}
            try:
                result = self.registry.call(name, args)
            except KeyError as exc:
                return self._err(mid, -32602, str(exc))
            except Exception as exc:
                return self._ok(mid, {
                    "content": [{"type": "text", "text": "error: %s" % exc}],
                    "isError": True})
            return self._ok(mid, {"content": [
                {"type": "text", "text": json.dumps(result, indent=2, default=str)}]})
        if method in ("resources/list", "prompts/list"):
            return self._ok(mid, {"resources": []} if "resources" in method else {"prompts": []})
        return self._err(mid, -32601, "method not found: %s" % method)

    @staticmethod
    def _ok(mid, result):
        return {"jsonrpc": "2.0", "id": mid, "result": result}

    @staticmethod
    def _err(mid, code, message):
        return {"jsonrpc": "2.0", "id": mid, "error": {"code": code, "message": message}}

    def serve(self, stdin=None, stdout=None):
        stdin = stdin or sys.stdin
        stdout = stdout or sys.stdout
        for line in stdin:
            line = line.strip()
            if not line:
                continue
            try:
                msg = json.loads(line)
            except json.JSONDecodeError as exc:
                stdout.write(json.dumps(self._err(None, -32700, "parse error: %s" % exc)) + "\n")
                stdout.flush()
                continue
            try:
                resp = self.handle(msg)
            except Exception as exc:
                resp = self._err(msg.get("id"), -32603,
                                 "%s: %s" % (exc, traceback.format_exc(limit=2).splitlines()[-1]))
            if resp is not None:
                stdout.write(json.dumps(resp) + "\n")
                stdout.flush()
        return 0


def serve_stdio():
    return McpServer().serve()
