# Security Policy

AnimForge is a headless animation renderer that runs on your machine and writes
files you ask it to write. It is designed as a local developer tool, not as a
network service. This document explains which versions are supported, how to
report a problem privately, and — most importantly — the threat model: what
AnimForge protects against and what it explicitly does not.

## Supported versions

Security fixes are made against the latest release in the current minor series.

| Version | Supported |
| ------- | --------- |
| 0.3.x   | Yes       |
| < 0.3   | No        |

If you are on an older release, upgrade to the newest 0.3.x before reporting:
the issue may already be fixed.

## Reporting a vulnerability

Please report security issues privately through GitHub Security Advisories:

<https://github.com/realgysj-stack/animforge/security/advisories/new>

Do not open a public issue, pull request, or discussion for a suspected
vulnerability, and do not disclose it publicly until a fix has shipped. There is
no personal email address for security reports; the advisory form is the only
supported channel and keeps the report private to the maintainers.

### What to include

A useful report lets us reproduce the problem without guesswork. Please include:

- The AnimForge version (`animforge --version` or `GET /health`) and your Python
  version and operating system.
- How you invoked AnimForge: CLI, REST server, MCP server, or plugin.
- The exact steps to reproduce, with the request body, scene JSON, or command
  line that triggers it.
- What you expected to happen and what actually happened, including any
  traceback or log output.
- Your assessment of impact and, if you have one, a suggested fix.

If the issue depends on a specific plugin, include the plugin manifest and the
relevant part of its entry module. Redact anything sensitive before attaching.

### What to expect

- We aim to acknowledge a report within a few business days.
- We will confirm whether we consider it a vulnerability and explain our
  reasoning, including when we judge it to be out of scope for the threat model
  described below.
- We will keep you informed of progress toward a fix and coordinate a disclosure
  date with you. Credit is given in the advisory unless you ask otherwise.

These are intentions, not contractual commitments. This is a small project, so
response times may vary.

## Threat model

Understanding what AnimForge is protects you from misusing it. AnimForge takes
untrusted *scene data* and turns it into images and video. It does not treat the
network, the filesystem, or installed plugins as hostile, because in its intended
deployment none of them are.

### Intended deployment

AnimForge is meant to run locally, driven by you, your scripts, your CI job, or
an AI agent acting on your behalf, on a machine and account you control. The REST
server is a convenience front door to the same render pipeline the CLI uses. Treat
every request to it as equivalent to running a command on that machine.

### What AnimForge does protect against

- **Path traversal in the studio static handler.** The web studio under `/` and
  `/app/*` is served by a dedicated handler that percent-decodes and normalises
  each request path, rejects encoded separators, backslashes, drive letters, null
  bytes and `..` segments, then checks that the *resolved* (symlink-followed)
  file really sits inside the web root before reading it. A request that fails
  any check gets a 404 and no file is read.
- **Unbounded scene geometry.** Scene parsing validates its inputs: width and
  height must be between 8 and 8192, fps between 1 and 240, and duration in
  `(0, 3600]` seconds. Layers are type-checked and geometry is validated (for
  example, a polygon needs at least three points). Malformed or out-of-range
  scenes are rejected with an error rather than being rendered.
- **Oversized request bodies.** The REST server refuses a body larger than 8 MiB,
  based on its `Content-Length`, before reading it.
- **Shell injection through the encoder.** ffmpeg is invoked as a subprocess with
  an argument array and no shell, both when probing available encoders and when
  encoding. Frame data is piped on stdin and the output path is a single argument,
  so a crafted path cannot be interpreted as a shell command.

### What AnimForge does not protect against

Be explicit with yourself about these before you expose AnimForge to anything.

- **No authentication and no authorization.** The REST server has no concept of
  users, tokens, or permissions. Anyone who can reach the port can render, compile
  scenes, call tools, and write output files. There is no API key to configure
  because there is no authentication layer at all.
- **It binds to loopback by default only.** `serve()` defaults to
  `127.0.0.1:8770`. That default is the entire access control story. If you pass a
  different host, or put a proxy in front of it, you are responsible for who can
  reach it.
- **Permissive CORS.** Every response, including the JSON API and the static
  assets, carries `Access-Control-Allow-Origin: *`, and `OPTIONS` advertises
  `GET, POST, OPTIONS`. Any web page in a browser that can reach the server can
  read its responses. Combined with the absence of authentication, do not expose
  the server to a browser you do not trust.
- **It writes files wherever the caller says.** A request's `out` value is passed
  straight to the encoder, which creates parent directories and writes (or
  overwrites) the output there. There is no output-directory jail. Likewise,
  `scene_path` is opened and read as-is, so a request can read any file the
  process can read and parse it as scene JSON. This is by design for a local tool
  and is the single most important reason to keep the server off untrusted
  networks.
- **Plugins run arbitrary Python.** A plugin is a directory with a `plugin.json`
  whose entry module is imported and executed at startup, with the full privileges
  of the AnimForge process. There is no sandbox, no signing, and no capability
  restriction. Discovery looks at `ANIMFORGE_PLUGINS`, then `./plugins` relative
  to the current working directory, then `~/.animforge/plugins`, then the bundled
  plugins directory. Only install and run plugins you trust, and be aware that
  simply starting AnimForge from an untrusted working directory can load a
  `./plugins` folder that happens to be there.
- **Renders are not sandboxed.** Rendering runs in-process with full filesystem
  and network access. There is no resource quota on a single render. Dimensions,
  fps, and duration are each bounded individually, but nothing caps their product,
  so a valid scene can still ask for an enormous number of frames and occupy CPU
  and disk for a long time. The thread pool size comes from the request, and the
  threading server will accept concurrent connections. Treat this as a
  denial-of-service surface if you ever let untrusted parties send requests.
- **Errors can reveal internals.** Server-side failures return the exception
  message, and unhandled errors in some paths include a short traceback excerpt, to
  the client. This aids debugging but can disclose local paths and library
  internals to whoever can reach the server.

## Hardening guidance

If you run the REST server beyond a quick local session, do the following.

1. **Keep it on loopback.** Leave the default `127.0.0.1` binding alone unless you
   have a specific reason to change it. Never bind to `0.0.0.0` on a machine with
   an untrusted network.
2. **Put authentication in front of it.** If remote access is required, place the
   server behind a reverse proxy that terminates TLS and enforces authentication,
   and restrict which clients can reach it. Do not rely on AnimForge for access
   control, because it has none.
3. **Restrict where plugins come from.** Set `ANIMFORGE_PLUGINS` to an explicit,
   trusted directory and run AnimForge from a working directory you control, so a
   stray `./plugins` folder cannot be picked up. Audit any plugin before installing
   it; it is arbitrary code.
4. **Confine output and input paths.** Run the process in a dedicated working
   directory or container with only the paths it needs mounted, so that caller
   supplied `out` and `scene_path` values cannot reach sensitive files.
5. **Cap request sizes at the proxy too.** The built-in 8 MiB body limit applies to
   the request body; enforce your own limits, timeouts, and concurrency caps at the
   proxy so a single client cannot exhaust the machine through long renders.
6. **Run containers read-only.** If you containerise AnimForge, use a read-only
   root filesystem, mount a writable volume only where renders should land, drop
   unnecessary capabilities, and run as a non-root user.

## Scope

In scope: vulnerabilities that let an attacker do something the threat model above
says AnimForge prevents — for example, escaping the studio's web root through the
static handler, or getting shell metacharacters in an output path interpreted by a
shell.

Out of scope by design: the absence of authentication, permissive CORS, arbitrary
file writes through `out` or reads through `scene_path`, code execution through
plugins, and resource exhaustion from large but valid renders. These are documented
characteristics of a local tool, not defects. Reports about them are welcome as
hardening suggestions, but they will be treated as documentation and design
discussions rather than security vulnerabilities.
