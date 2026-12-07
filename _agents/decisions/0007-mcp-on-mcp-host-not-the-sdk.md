# 0007 — `/mcp` builds on mcp-host and graphql-mcp, not the MCP SDK

Status: Accepted · Date: 2026-12-04 · Decided by: the owner

This file lives at `_agents/decisions/0007-mcp-on-mcp-host-not-the-sdk.md`. Once accepted, only the status line changes. A change of mind is a new record that supersedes this one.

## Context

`/mcp` imported `@modelcontextprotocol/sdk` as an optional peer for its spec types and guards, while servers built their doors on `@cubicecho/graphql-mcp` and `@cubicecho/mcp-host`, which wrap the SDK and track its versions and eras (2025 and 2026-07-28).

## Decision

No non-test file in `src/mcp/` imports `@modelcontextprotocol/*`. `McpQuestions` and `McpCalls` take their spec types and guards from `@cubicecho/mcp-host`, and `/mcp` re-exports mcp-host's door builders for a door written by hand. The SDK packages are dev dependencies, for the tests' real clients only.

## Turned down

| Option | Why not |
|---|---|
| Keep the SDK as a peer | A second place to track the SDK's version and era, beside mcp-host |

## Consequences

An SDK upgrade reaches the kit through mcp-host. A door with its own per-POST transport moved to SDK v2.
