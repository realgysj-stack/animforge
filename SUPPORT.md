# Support

Thanks for using AnimForge. Here is how to get help quickly, and what to include so a
maintainer can reproduce and fix a problem without a round trip.

## Read the docs first

Most questions are answered in the documentation:

- [README.md](README.md) covers install, quickstart, quality presets, backends, export
  formats, the scene format, the REST and MCP servers, plugins, skills and the swarm
  runner.
- [docs/WEB_UI.md](docs/WEB_UI.md) is the guide to the three-stage web studio.
- [docs/HTTP_API.md](docs/HTTP_API.md) documents every REST route and the JSON shapes it
  returns.
- [docs/AGENT_GUIDE.md](docs/AGENT_GUIDE.md) is the entry point for AI and browser
  agents driving AnimForge.

If you are extending the studio, `docs/STAGES.md`, `docs/BLOCK_GRAPH.md`,
`docs/LANGUAGES.md` and `docs/OPTIMIZATION.md` go deeper, and `docs/WEB_CONTRACT.md` is
the normative interface spec.

## Search existing issues

Before opening a new issue, search the [issue tracker](https://github.com/realgysj-stack/animforge/issues)
for the same error, route or scene. If a thread already covers it, add your details
there rather than starting a duplicate. For open-ended usage questions, ideas and scene
sharing, use [Discussions](https://github.com/realgysj-stack/animforge/discussions).

## Open an issue with the right template

Pick the template that matches your report:

- [Bug report](https://github.com/realgysj-stack/animforge/issues/new?template=bug_report.yml)
  for a render, CLI, REST, MCP or scene-parsing problem.
- [Feature request](https://github.com/realgysj-stack/animforge/issues/new?template=feature_request.yml)
  to suggest a capability, preset, format or workflow.

Please do not report security vulnerabilities in a public issue. Follow
[SECURITY.md](SECURITY.md) to report them privately.

## What to include

A report that includes all of the following can usually be acted on immediately:

- The AnimForge version from `animforge --version` (for example `animforge 0.3.0`).
- Your operating system and version.
- Your Python version from `python3 --version`. AnimForge needs 3.9 or newer.
- Whether `ffmpeg` is on your `PATH`. MP4, WebM and ProRes need it; GIF and APNG do not.
- A minimal scene JSON, graph or tool payload that reproduces the problem, not the whole
  production scene. Trim it down until removing anything makes the bug disappear.
- The exact command, HTTP request or tool call you ran, including the quality preset,
  format and backend.
- The full error: the complete traceback, stderr, or HTTP response body, not a summary.

If the problem is backend or encoder related, the output of `animforge backends` and
`animforge encoders` helps, because both report availability and the reason when a
capability is missing.

## What is out of scope

Support covers AnimForge itself: installing it, authoring scenes and block graphs,
rendering and exporting, the REST and MCP servers, the web studio, and the bundled
plugins, skills and swarm runner.

Support does not include general Python or JavaScript tutoring, or custom feature
development on request. If you need a capability AnimForge does not have, open a feature
request describing the problem you are trying to solve, and explain why the existing
scene fields, presets, formats or tools are not enough.

## Response expectations

AnimForge is maintained on a best-effort basis, so no response time or fix schedule is
promised. Reports with a clear reproduction and complete environment details are easiest
to prioritise. Security reports are handled privately and take precedence over public
issues. Thank you for taking the time to report problems clearly; it makes the project
better for everyone.
