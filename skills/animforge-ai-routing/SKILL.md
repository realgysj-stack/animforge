---
name: animforge-ai-routing
description: Routes an AI agent to the programming language it is strongest at when writing client code against AnimForge, using the polyglot plugin tools and the REST/MCP boundary; use when an agent must generate code that calls AnimForge or coordinate several agents that each write code.
---

# Choosing the language an agent writes in

AnimForge exposes one contract, the REST API, and many ways to speak to it. Client code in any language is equally valid because everything interoperates through JSON over HTTP. The polyglot plugin turns that freedom into a rule: an agent writes code in the language it is best at, and no orchestration layer forces a shared language across a swarm.

## Establish that the plugin is present

```
animforge plugins
```

Lists discovered plugins. `polyglot` appears when the plugin is installed and importable. Then confirm the tools it contributes:

```
animforge tools
```

That list includes `polyglot_route`, `polyglot_snippet` and `polyglot_languages`. If the plugin is absent, the fallback is plain HTTP against the REST API in whatever language the agent prefers; the contract is unchanged.

## Route, then generate

1. List the matrix so you know what the plugin supports:

```
animforge tool polyglot_languages --args '{}'
```

2. Ask which language fits the agent:

```
animforge tool polyglot_route --args '{"model":"claude-sonnet-4-5"}'
```

`polyglot_route` maps a model or agent name to its best-fit language. Send the name the harness reports for the agent doing the work, not the orchestrator's name. If the call rejects the argument, its error states the accepted arguments; resend with those.

3. Generate runnable client code for that language:

```
animforge tool polyglot_snippet --args '{"language":"python"}'
```

`polyglot_snippet` returns runnable client code in the requested language that calls the REST API. The snippet targets a running server, so start one first:

```
animforge serve --host 127.0.0.1 --port 8770
```

The server answers `GET /health`, `GET /presets`, `GET /encoders`, and accepts `POST /render` with a JSON body such as `{"scene_path": "scenes/title.json", "quality": "high", "format": "mp4", "out": "out/title.mp4"}` or an inline `scene` object. A render request needs `quality`, `format` and `out` in that body, so check the generated snippet sends all three.

Use the routed language, not a language you find easier to reason about. The point of the route is that the generated code is the agent's strongest output.

## Decide which surface to use

| Situation | Action |
| --- | --- |
| The agent already has AnimForge MCP tools wired in | Call `render_animation`, `validate_scene`, `list_backends` and peers directly; no generated client code needed |
| Code must live in a program, script or repo | Route with `polyglot_route`, then generate with `polyglot_snippet` |
| Several agents work the same job | Each agent routes independently and writes in its own best language |
| The agent's model name is unknown to the router | Ask `polyglot_languages` for the matrix, pick the closest match, and say so in the report |
| The plugin is missing | Write plain HTTP calls to the REST endpoints in the agent's strongest language |

The MCP surface is the cheaper route when it is available: `animforge mcp` serves JSON-RPC 2.0 over stdio with `render_animation`, `list_quality_presets`, `list_encoders`, `list_backends`, `validate_scene`, `describe_scene_schema`, and plugin tools including `polyglot_route`, `polyglot_snippet` and `polyglot_languages`. Generated clients earn their keep when the calling code has to persist outside the agent session.

## The rule, and why it holds

1. An agent writes code in its own best language, as reported by `polyglot_route`.
2. No one standardises the swarm on a single language. A Python agent, a TypeScript agent and a Go agent can all work the same render job.
3. Interoperation happens only at the REST and MCP boundary: JSON bodies, documented endpoints, JSON-RPC methods. Nothing crosses that boundary as source code.

Forcing a shared language costs correctness twice. An agent writing outside its strongest language produces more broken code and spends its effort on syntax instead of the API contract. And a shared language tempts reviewers to comment on style in a language they also barely write, which crowds out the review that matters, namely whether the request body and endpoints are right.

## Reviewing multi-language output

Review against the contract, not the language:

1. The endpoint and method are correct, and the base URL is configurable rather than hard-coded to one host.
2. The `POST /render` body carries `scene` or `scene_path`, plus `quality`, `format` and `out`.
3. Errors surface with the server's message, and a non-2xx response is not treated as success.
4. The snippet runs as delivered against `animforge serve` on the port it names.

Done when every agent has a routed language recorded, the code it produced matches the contract on those four points, and no shared language was imposed on the group.
