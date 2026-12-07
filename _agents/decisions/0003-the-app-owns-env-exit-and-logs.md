# 0003 — The app owns the environment, exiting and where lines go

Status: Accepted · Date: 2026-12-05 · Decided by: the owner

This file lives at `_agents/decisions/0003-the-app-owns-env-exit-and-logs.md`. Once accepted, only the status line changes. A change of mind is a new record that supersedes this one.

## Context

Servers keep settings in different places (environment variables, a settings row, constants) and log through different loggers (the console, pino). Kit functions that logged through bare functions or `console`, each in its own shape, gave every server a mix of line formats, and an error logged whole could carry a value it held, such as a query parameter (#31).

## Decision

The kit reads no `process.env` and never calls `process.exit`, except `stopOnSignals`, whose job is exiting. Every function that logs takes `log?: Logger` (`{ info, warn, error }`, each `(message, fields?)`), defaulting to `consoleLogger`; `fromPino` wraps pino by shape, with no dependency. Each line picks its level, and an error goes in `fields.error` through `serializeError`, which strips every value it held.

## Turned down

| Option | Why not |
|---|---|
| A `log` callback per function | That was the old shape (`log(message, error)`): no levels, no fields, and errors went out whole |
| Depending on pino | Servers that log to the console would install it for nothing |
| Reading settings from the environment in the kit | Where a setting lives is the server's choice, and a settings row can change without a restart |

## Consequences

A server passes its `Logger` and its settings to each call. A setting such as the announcement switch is a function the kit calls (`isWanted`), so the server decides where it lives. A new kit function that logs must take `log` and go through `serializeError`.
