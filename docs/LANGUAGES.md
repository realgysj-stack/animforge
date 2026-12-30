# Language support in the code stage

The code stage turns the current scene into a program you can run elsewhere. It supports
24 languages, each with two artefacts: a complete client and a short snippet. Both are
generated in the browser by `web/js/code/langs/<id>.js` and loaded lazily through
`web/js/code/registry.js`.

## What is generated, and what is not

The generated code is a **REST client, not an SDK**. It contains no rendering logic, no
scene model and no client-side drawing: it opens a socket, sends JSON, and prints what
came back. All rendering happens on the AnimForge server, which owns the scene parser,
the rasteriser and the encoders. Nothing in this directory can produce a frame on its
own, and no generated file is aware of any endpoint other than `GET /health` and
`POST /render`.

That is deliberate. A client per language stays small enough to read in one sitting and
can never drift from the server's behaviour, because the only thing it knows is the
HTTP contract in [WEB_CONTRACT.md](WEB_CONTRACT.md) §7.

## The generated client contract

Every one of the 24 clients follows the same shape, so a client is swappable for any
other without changing how it is deployed.

### Endpoint selection

- `ANIMFORGE_URL` is read from the environment and overrides the baked-in base URL. Every
  language module reads this variable; the trailing `/` is stripped where a language
  would otherwise build a double slash.
- The baked-in default is a loopback address on port 8770 — `http://127.0.0.1:8770` or
  `http://localhost:8770` depending on the file — which is the port the README's
  `animforge serve` example uses.
- Java also reads `ANIMFORGE_SCENE`, `ANIMFORGE_QUALITY`, `ANIMFORGE_FORMAT` and
  `ANIMFORGE_OUT` for its other arguments. No other module defines extra variables; they
  take the remaining values as command-line arguments instead.

### Request sequence

1. `GET /health`, to fail early with a readable message when the server is not running.
   The version string from the response is printed where the language makes that cheap.
2. `POST /render` with a JSON body containing `scene_path` (a path on the server, not the
   caller's disk), `format`, `quality` and, when the user set one, `out`. The scene is
   never uploaded from the client; the server loads the file itself from its own working
   directory.
3. The response is printed — the clients read `path` and `bytes` from the JSON reply, and
   some also report `frames`.

Neither request sets a cookie, keeps a session, or follows a redirect policy beyond the
language default. There is no authentication because the server has none.

### Exit codes

- `0` — the render was requested and the server returned a successful response.
- non-zero — anything else: connection refused, a non-2xx status, or a malformed reply.
  The reason goes to standard error as a single line. TypeScript exits `2` for a usage
  error and `1` for a failed request; the rest use `1`.

The clients do not retry, do not resume and do not poll for progress. A render is one
long request, with timeouts between 30 seconds and 30 minutes depending on the language
and call.

### Generator signature

Each module default-exports the shape fixed in [WEB_CONTRACT.md](WEB_CONTRACT.md) §8.3:

```js
export default {
  id: 'python', label: 'Python', ext: 'py', family: 'scripting',
  client(opts) { return '...complete runnable source...'; },
  snippet(opts) { return '...5-20 line snippet...'; }
};
```

`opts` is `{baseUrl, scenePath, format, quality, out}`, all optional; the module
substitutes its own defaults for anything missing. `client()` must return a complete
file — imports, a `render()` call, a health check and error handling — with no
`YOUR_CODE_HERE`-style placeholders. `snippet()` returns a shorter excerpt in the same
language, for pasting into an existing program.

## The 24 languages

Ordered as the registry orders them, which is alphabetical by label compared as
lower-case strings and is what the stage's language selector shows.

| id | Label | Extension | Family | HTTP transport | Extra requirement |
|---|---|---|---|---|---|
| `bash` | Bash | `sh` | scripting | curl CLI, called directly | `curl` and `sed` on PATH |
| `c` | C | `c` | systems | libcurl, linked into the binary | libcurl headers, `cc client.c -lcurl` |
| `csharp` | C# | `cs` | dotnet | `System.Net.Http.HttpClient` (stdlib) | .NET 6+ |
| `cpp` | C++ | `cpp` | systems | libcurl, linked into the binary | libcurl headers, `g++ client.cpp -lcurl` |
| `dart` | Dart | `dart` | web | `dart:io` `HttpClient` (stdlib) | Dart SDK |
| `elixir` | Elixir | `ex` | functional | Erlang `:httpc` (OTP stdlib) | Elixir/OTP, run with `elixir` |
| `go` | Go | `go` | systems | `net/http` (stdlib) | Go toolchain |
| `haskell` | Haskell | `hs` | functional | curl CLI via `System.Process` | GHC, `curl` on PATH |
| `java` | Java | `java` | jvm | `java.net.http.HttpClient` (JDK) | JDK 11+ |
| `javascript` | JavaScript | `js` | web | global `fetch` (stdlib) | Node 18+ |
| `julia` | Julia | `jl` | data | `Downloads` (stdlib) | Julia, no packages |
| `kotlin` | Kotlin | `kt` | jvm | `java.net.http.HttpClient` (JDK) | JDK 11+, `kotlinc` |
| `lua` | Lua | `lua` | scripting | curl CLI via `io.popen` | Lua 5.3+, `curl` on PATH |
| `perl` | Perl | `pl` | scripting | `HTTP::Tiny` (core module) | Perl 5, core modules only |
| `php` | PHP | `php` | web | curl extension (`ext-curl`) | PHP with `ext-curl`, no Composer |
| `powershell` | PowerShell | `ps1` | scripting | `Invoke-RestMethod` (built in) | PowerShell 7 (`pwsh`) |
| `python` | Python | `py` | scripting | `urllib.request` (stdlib) | Python 3, no `requests` |
| `r` | R | `r` | data | curl CLI via `system2()` | base R plus `curl` on PATH |
| `ruby` | Ruby | `rb` | scripting | `Net::HTTP` (stdlib) | Ruby 3, no gems |
| `rust` | Rust | `rs` | systems | curl CLI via `std::process::Command` | Rust, `curl` on PATH, no crates |
| `scala` | Scala | `scala` | jvm | `java.net.http.HttpClient` (JDK) | JDK 11+, Scala 3 |
| `swift` | Swift | `swift` | systems | Foundation `URLSession` | Swift with Foundation |
| `typescript` | TypeScript | `ts` | web | global `fetch` (stdlib) | Node 18+ |
| `zig` | Zig | `zig` | systems | `std.http.Client` (stdlib) | Zig 0.12+ |

Four notes on reading the transport column, because "curl" means three different things
here:

- **Linked libcurl** (C, C++) compiles the HTTP stack into the program. It needs headers
  at build time and nothing at run time.
- **curl extension** (PHP) is the language's own wrapper around the same library; no
  binary is spawned.
- **curl CLI** (Bash, Haskell, Lua, R, Rust) spawns the `curl` executable and parses its
  output, because those languages have no HTTP client in their standard library. Those
  five are the only shell-outs, and each generated file says so in a comment and fails
  with a readable message if `curl` is missing.

Everything else uses a first-party standard-library client: no package manager, no
vendored dependency, no network access at install time.

## Worked example: the generated Python client

This is the exact output of `client()` for Python with default options, unedited.

```python
#!/usr/bin/env python3
"""Render an AnimForge scene over HTTP using only the standard library."""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request

BASE_URL = "http://127.0.0.1:8770"
DEFAULT_SCENE = "examples/scenes/spinner.json"

def fetch_json(url: str, timeout: float = 30.0) -> dict:
    with urllib.request.urlopen(url, timeout=timeout) as response:
        return json.load(response)

def post_json(url: str, payload: dict, timeout: float = 600.0) -> dict:
    body = json.dumps(payload).encode('utf-8')
    request = urllib.request.Request(
        url, data=body, headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.load(response)

def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description='Render an AnimForge scene.')
    parser.add_argument('--scene', default=DEFAULT_SCENE, help='server scene path')
    parser.add_argument('--format', default="mp4", help='output format')
    parser.add_argument('--quality', default="standard", help='quality preset')
    parser.add_argument('--out', default="", help='server output path')
    return parser.parse_args(argv)

def main(argv: list[str]) -> int:
    args = parse_args(argv)
    base = os.environ.get('ANIMFORGE_URL', BASE_URL).rstrip('/')
    try:
        version = fetch_json(base + '/health').get('version', 'unknown')
        print('server %s is online' % version)
        payload = {
            'scene_path': args.scene, 'format': args.format,
            'quality': args.quality}
        if args.out:
            payload['out'] = args.out
        result = post_json(base + '/render', payload)
    except urllib.error.HTTPError as exc:
        message = exc.read().decode('utf-8', 'replace')
        if message.startswith('{'):
            message = json.loads(message).get('error', message)
        print('error: %s' % message, file=sys.stderr)
        return 1
    except (urllib.error.URLError, OSError) as exc:
        print('error: cannot reach %s (%s)' % (base, exc), file=sys.stderr)
        return 1
    print('wrote %s (%s bytes)' % (result.get('path'), result.get('bytes', 0)))
    return 0

if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
```

Run it with `python3 client.py --scene examples/scenes/spinner.json --quality high`, or
point it somewhere else with `ANIMFORGE_URL=http://render-box:8770 python3 client.py`.
Note that it exits non-zero on a failed health check, so a CI step that pipes it into
`&&` stops at the first sign of trouble.

## Worked example: the snippet

`snippet()` returns the short form — no argument parsing, no health check, just the one
call, which is what you want when the surrounding program already talks to the server.
Python again, default options:

```python
import json
import os
import urllib.request

base = os.environ.get('ANIMFORGE_URL', "http://127.0.0.1:8770").rstrip('/')
body = {'scene_path': "examples/scenes/spinner.json", 'format': "mp4",
        'quality': "standard"}
request = urllib.request.Request(
    base + '/render', data=json.dumps(body).encode('utf-8'),
    headers={'Content-Type': 'application/json'})
with urllib.request.urlopen(request, timeout=600) as response:
    result = json.load(response)
print(result['path'], result['bytes'], 'bytes')
```

## Adding a new language

Five steps, in order. The registry and the contract test both fail loudly if one is
skipped.

1. **Write `web/js/code/langs/<id>.js`.** Default-export
   `{id, label, ext, family, client(opts), snippet(opts)}`. `client()` returns a complete
   runnable file that checks `/health`, posts `scene_path` to `/render`, reads
   `ANIMFORGE_URL`, and exits non-zero on failure; `snippet()` returns 5–20 lines of the
   same language. Prefer the standard library; if the language has no HTTP client, shell
   out to `curl` and document that in a comment, the way `lua.js`, `r.js`, `rust.js`,
   `haskell.js` and `bash.js` do.
2. **Add the registry entry in `web/js/code/registry.js`.** One line,
   `{id, label, ext, family}`, inserted at its alphabetical position by label — the
   array order is the visible order in the selector, so appending instead of inserting
   makes the UI look unsorted. Add nothing to the imports: the module is reached through
   the dynamic import in `loadLanguage()`, and a static import would pull the generator
   into page load.
3. **Syntax-check the module.** `node --input-type=module --check < web/js/code/langs/<id>.js`.
   This catches template-literal escaping mistakes, which are the usual failure mode
   when the generated language also uses backticks or braces.
4. **Update the test.** `tests/test_contract.py` compares the ids declared in
   `registry.js` against its own `LANGUAGE_IDS` list and asserts a module file exists for
   each, so the new id goes there too — and into the required-ids list in
   [WEB_CONTRACT.md](WEB_CONTRACT.md) §8.3, which is the list that test encodes.
5. **Add the row to the table above**, with the real transport and the real requirement,
   and run `python3 -m unittest tests.test_contract -v` plus the syntax check from step 3.

Two extras that are not part of those five steps but will otherwise leave rough edges:
add a keyword profile for the language to `web/js/code/highlight.js` (all 24 current
languages have one) or the editor shows unhighlighted text, and check that the label
sorts where you expect — `C`, `C#` and `C++` order as `C` < `C#` < `C++` under the
code-unit comparison the registry documents.

## How this differs from the polyglot plugin

`plugins/polyglot/` also generates clients, in many of the same languages, so it is worth
being precise about the differences. The plugin runs **server-side, in Python**, inside
the AnimForge plugin host; the language modules here run **in the browser**, in the
studio.

| | Code stage (`web/js/code/langs/`) | Polyglot plugin (`plugins/polyglot/`) |
|---|---|---|
| Where it runs | Browser, generating text for the user to copy | Python server, answering a tool call |
| Language set | 24, one module each, all with clients | 25 listed, 16 with runnable templates |
| How a language is chosen | The user picks from the selector | A model-name routing table in `languages.json` |
| Scene transport | `scene_path`, a path on the server | `scene`, the scene inlined into the body |
| Base URL | Read from `ANIMFORGE_URL` at run time | Baked in when the text is generated |
| Health check | Yes, `GET /health` first | No, it posts straight to `/render` |
| Arguments and exit codes | Parsed, and a non-zero exit on failure | None; the file is a template, not a CLI |

The two sets are not the same list, either. The plugin covers Clojure, Nim and Crystal,
which the studio does not, and its runnable set is the 16 templates with
`"snippet": true`; the other nine are listed so a caller knows to target the REST
contract by hand and get a `ValueError` naming the runnable alternatives rather than a
half-finished file. Its routing table is a heuristic default by its own description, not
a benchmark, and is meant to be edited.

Practically: use the code stage when a person wants code to paste into their project,
and the plugin when an agent needs a client generated without a browser in the loop. Both
produce programs that hit the same two endpoints, so output from either interoperates.

## Choosing a language

Pick the one already in the pipeline. The client is a few dozen lines of HTTP, so the cost
of a mismatch is entirely in the build and deployment story, not in the client itself.

- **CI and scheduled renders** — `bash` or `python`. Bash needs nothing but `curl` and
  `sed` on any Linux or macOS runner and is the shortest thing to audit; Python adds real
  argument parsing and structured error handling without a dependency. Both exit non-zero
  on failure, which is what a pipeline actually consumes.
- **Notebooks and data work** — `python`, `julia` or `r`, whichever the analysis already
  uses. Python and Julia call their standard libraries; R shells out to `curl`, so it
  needs that binary present in the kernel's environment, which is the one gotcha in a
  hosted notebook.
- **Game engines and real-time hosts** — `csharp` (Unity, Godot's C# side), `cpp` or `c`
  (Unreal, custom engines, console tools). These favour a client you compile in and ship;
  the C and C++ clients link libcurl, which is one build flag and no run-time
  dependency. `swift` covers the Apple side.
- **JVM shops** — `java`, `kotlin` or `scala`. All three use `java.net.http` on JDK 11+,
  so there is no HTTP dependency to add to an existing Maven or Gradle build, and none of
  them needs a JSON library for this payload.
- **Shell and ops automation** — `bash` for POSIX boxes, `powershell` for Windows fleets
  on PowerShell 7. PowerShell's client is `Invoke-RestMethod`, so it needs no download and
  no module install.
- **Web front ends and Node services** — `javascript` or `typescript`. Both use the global
  `fetch`, so Node 18+ needs no dependency; TypeScript adds types where the surrounding
  app is typed. Note that a browser page pointing at a different origin than the server
  is subject to CORS — the server sends `*`, so this works, but it is worth knowing.
- **Go services and CLI tools** — `go`, for a single static binary with `net/http` built
  in. `zig` reaches the same place with `std.http.Client` and also compiles to one binary.
  `rust` works but its generated client deliberately avoids crates, so it shells out to
  `curl` rather than pulling in `reqwest`.

Two languages are worth calling out as poor first choices for unattended automation even
though their clients are correct: `haskell` and `lua`, because both depend on a `curl`
binary at run time and neither ships a JSON parser in the standard library, which is why
their generated code does its own minimal parsing.
