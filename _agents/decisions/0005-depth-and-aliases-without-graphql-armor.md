# 0005 — Depth and alias limits are measured by the kit, not graphql-armor

Status: Accepted · Date: 2026-12-06 · Decided by: the owner

This file lives at `_agents/decisions/0005-depth-and-aliases-without-graphql-armor.md`. Once accepted, only the status line changes. A change of mind is a new record that supersedes this one.

## Context

The kit took graphql 17 (peer range `^16.0.0 || ^17.0.0`). `@escape.tech/graphql-armor-max-depth` and `-max-aliases` list `graphql: ^16.10.0` as a dependency, not a peer, so on 17 they install a second graphql, and their rule types stop matching and `tsc` fails.

## Decision

`assertWithinLimits` in `src/graphql/operation-limits.ts` measures depth and aliases itself, as the kit configured armor: fragments add no level (`flattenFragments`), `__schema` counts nothing, `__typename` aliases are free, every operation in the document is held, and a fragment's aliases count each time it is spread. The `assertWithinLimits` › `depth and aliases` tests in `src/graphql/graphql.test.ts` pin that behaviour for either implementation.

## Turned down

| Option | Why not |
|---|---|
| Keep armor and stay on graphql 16 | Holds every server back from 17 |
| Keep armor with an npm override for its graphql | An override in the kit doesn't reach the servers; each would need its own |

## Consequences

The kit carries its own walk over the document (`measuring`, `depthOf`, `aliasesOf`), which armor would otherwise own. Worth revisiting once armor makes graphql a peer or widens its range to `^17`: issue #66 has the steps back.
