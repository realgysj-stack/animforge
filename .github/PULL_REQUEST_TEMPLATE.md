## What changed

<!-- One or two sentences. What does this PR add, change or remove? -->

## Why

<!-- The problem or use case. Link the issue if there is one: Fixes #123 -->

## How it was tested

- [ ] Unit tests: `PYTHONPATH=src python3 -m unittest discover -s tests -v`
- [ ] Web checker: `python3 scripts/check_web.py`
- [ ] Manual UI check (only if `web/` changed)

<!-- Paste the relevant test output or describe the manual check. -->

## Screenshots

<!-- Before/after images or a short clip for any change to the web studio or rendered output. Delete this section if not applicable. -->

## Contract impact

- [ ] No public contract change
- [ ] `docs/WEB_CONTRACT.md` needs an update (link it below)

<!-- Tool names, JSON schemas, REST/MCP routes and the web module rules are contracts. Mention anything an existing client could notice. -->

## Checklist

- [ ] Docs updated where behaviour changed (README, `docs/`)
- [ ] Changelog or release notes entry added, if user visible
- [ ] No secrets, generated render output or build artefacts committed
