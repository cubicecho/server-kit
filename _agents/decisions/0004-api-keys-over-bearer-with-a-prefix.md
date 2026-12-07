# 0004 — API keys arrive as `Authorization: Bearer`, with a prefix per server

Status: Accepted · Date: 2026-12-05 · Decided by: the owner

This file lives at `_agents/decisions/0004-api-keys-over-bearer-with-a-prefix.md`. Once accepted, only the status line changes. A change of mind is a new record that supersedes this one.

## Context

API keys arrived in `x-api-key` and session tokens in `Authorization: Bearer`, so MCP clients and other callers had to know which header each server wanted. Without a prefix a server couldn't tell its own keys from session tokens, or from another server's keys (#53, phase 1 of the auth design).

## Decision

API keys are read only from `Authorization: Bearer <prefix>…`, where the prefix is the server's own (its name and an underscore, such as `notes_`). `apiKeyOptions({ prefix })` sets `@better-auth/api-key`'s `defaultPrefix` and a getter that takes the Bearer value only when it carries the prefix, so session tokens still reach the bearer plugin. `bearerApiKey` reads a key the same way for a context or an MCP door, and `bearerRefusal` tells a caller with an unknown value to mint a new key.

## Turned down

| Option | Why not |
|---|---|
| Keep `x-api-key` beside Bearer | Two headers to document and check; dropped with no deprecation window |
| Accept unprefixed keys | A server can't tell them from session tokens or another server's keys |

## Consequences

One header for every caller. Keys minted before the prefix stopped working and had to be minted again. A server picks its prefix once; changing it later invalidates every key.
