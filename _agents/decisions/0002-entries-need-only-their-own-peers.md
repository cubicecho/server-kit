# 0002 — Each entry needs only its own optional peers

Status: Accepted · Date: 2026-11-30 · Decided by: the owner

This file lives at `_agents/decisions/0002-entries-need-only-their-own-peers.md`. Once accepted, only the status line changes. A change of mind is a new record that supersedes this one.

## Context

The kit serves servers that use different parts of it: one has no MCP door, another has no sign-in of its own, another never announces itself. A dependency of the kit is installed in every server, whether it uses that part or not (better-auth was, until `426ac34`).

## Decision

A package that only one entry needs is an optional peer, which the server installs itself when it uses that entry. An entry imports only its own peers. A peer that only one feature of an entry needs is imported on first use, and a missing one fails with a message that says how to install it: `@cubicecho/mcp-discovery` for an MCP door and `@cubicecho/provider-discovery` for a provider (`src/discovery/advertiser.ts`), `@electric-sql/pglite` for `checkPostgresVersion` (`src/testing/index.ts`). `/mcp` imports only types from `@cubicecho/graphql-mcp`. `src/auth-mode/mode.ts` names the auth modes without zod, so `/mcp`, `/http` and `/discovery` can use them.

## Turned down

| Option | Why not |
|---|---|
| Regular dependencies | Every server installs all of them; a singleton such as better-auth or graphql could be installed twice |
| One package per entry | Seven servers would track a dozen versions instead of one |

## Consequences

A server installs a little more by hand, and the skill's Versions table and install lines say what. Tests hold that an entry loads without another's peers (`src/mcp/without-graphql-mcp.test.ts`, `src/testing/optional-peers.test.ts`, the "without mcp-discovery" and "without provider-discovery" tests in `src/discovery/discovery.test.ts`). A new peer, or a change to a peer range, is asked of the owner first (AGENTS.md).
