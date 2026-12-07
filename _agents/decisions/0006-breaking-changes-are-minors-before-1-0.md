# 0006 — Before 1.0, a breaking change is released as a minor

Status: Accepted · Date: 2026-11-30 · Decided by: the owner

This file lives at `_agents/decisions/0006-breaking-changes-are-minors-before-1-0.md`. Once accepted, only the status line changes. A change of mind is a new record that supersedes this one.

## Context

The kit's API was still settling while servers moved onto it, and semantic-release's default would take a `feat!:` or `fix!:` to 1.0.0 on the first one.

## Decision

While the version starts with `0.`, `release-rules.cjs` releases a breaking change as a minor. The commit's `BREAKING CHANGE:` footer says what each server changes. The skill's Versions table pins servers to the kit's minor (`^0.29`), and `scripts/set-kit-version.mjs` writes that row at each release; from 1.0 it names the major.

## Turned down

| Option | Why not |
|---|---|
| semantic-release's default rules | The first breaking change would declare 1.0 before the API is stable |
| Hold breaking changes until 1.0 | Servers need the fixes now, and they move with the kit anyway |

## Consequences

Servers take a new minor deliberately, reading its breaking notes. 1.0 is a choice the owner makes, after which `release-rules.cjs` falls back to the default rules.
