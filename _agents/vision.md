# Vision

What `@cubicecho/server-kit` is for. This file lives at `_agents/vision.md`. It states the owner's purpose for the kit: change a goal or a non-goal only with their agreement. What the kit is made of is in [domain-model.md](domain-model.md); where its code is, in [map.md](map.md).

## Purpose

The server code every cubicecho GraphQL backend shares, so that a fix or a safer default is made once and reaches every server. Before the kit, each server kept its own copy, and the copies drifted.

## Who uses it

| Who | Uses it to |
|---|---|
| A cubicecho GraphQL server (agent-router, ai-router, llm-router, symphony, ravocal, s3-artifacts-mcp) | Boot against Postgres, sign people in, bound and code its GraphQL errors, open an MCP door, be found on the LAN, shut down cleanly, and test that it keeps to the conventions |
| An agent building or changing one of those servers | Learn how a server wires each entry, from the `cubicecho-server-kit` skill in `skill/` and the API pages in `_agents/docs/`, both shipped in the package |
| The person running a server | Read a boot failure as a sentence that says what to fix, and choose how much the server trusts its network (the auth mode) |

## Goals

- **Code two servers need lives here, once.** A server never copies it; when a server needs the kit to do more, the kit changes.
- **Safe by default.** Every query is bounded, every client-facing failure is coded, introspection is gated, a server is `secure` unless told otherwise, and nothing is announced on the LAN unless the server turns it on.
- **A failure an operator can fix says how.** A boot error is a sentence with the fix, and never holds a credential.
- **Nothing is changed before it is checked.** A database too old or missing an extension is refused before a migration starts.
- **One set of versions.** The kit's peer ranges are the versions every server runs, and the skill's Versions table states them.
- **A server takes only what it uses.** Each entry needs only its own optional peers.

## Non-goals

- **Not a framework.** The kit never owns an app's `createApp`, schema, auth instance or boot order. It is functions the app calls.
- **No setting every app overrides.** That belongs in the app.
- **Reads no environment and never exits** (except `stopOnSignals`, whose job is exiting). Where a value comes from, and where log lines go, is the app's choice.
- **Not how a whole server is built.** Archetypes, the drizzle-graphql schema, Docker, CI and the test harness are the `cubicecho-backend` skill's.
- **No code only one server needs.** That stays in that server.
- **Does not watch the network for others.** A server that looks for GraphQL APIs, MCP doors or providers on the LAN uses the discovery libraries' watchers itself.

## Stage

In use, before 1.0. Seven servers depend on it, so a change is released as soon as it merges (semantic-release on `main`). Before 1.0 a breaking change is released as a minor (`fix!:` and `feat!:` bump `0.x`), and the skill's Versions table pins servers to the minor. A breaking change says, in its commit body, what each server changes. A higher `MIN_POSTGRES_MAJOR` is a breaking change.
