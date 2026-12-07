# 0001 — The kit is functions a server calls, not a framework

Status: Accepted · Date: 2026-11-30 · Decided by: the owner

This file lives at `_agents/decisions/0001-functions-not-a-framework.md`. Once accepted, only the status line changes. A change of mind is a new record that supersedes this one.

## Context

Every cubicecho GraphQL server had its own copy of the same boot, database, auth and error code, and the copies drifted: a fix reached one repo and not the next. The servers differ in their schema, their auth setup and what they start at boot (an MCP door, SSE streams, a lock, upstream clients).

## Decision

The kit is a set of functions, one entry per job, that a server calls from its own `createApp` and `index.ts`. The server owns its `createApp`, schema, auth instance and boot order; the kit never does. A setting every server overrides stays in the server.

## Turned down

| Option | Why not |
|---|---|
| A framework that builds and boots the server | Every server would need hooks to differ from it, and the kit would grow each server's special cases |
| A template copied into each server | It is what drifted |

## Consequences

A server can take the kit one entry at a time, and wires each in a line or two, which the skill in `skill/` shows. The order of boot is the server's to get right, so the skill states it and the kit's errors say what was skipped. A feature only one server needs stays in that server.
