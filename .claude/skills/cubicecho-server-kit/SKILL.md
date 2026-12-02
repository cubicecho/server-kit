---
name: cubicecho-server-kit
description: Router to the cubicecho-server-kit skill, whose text lives in skill/. Read before building, changing or reviewing a cubicecho GraphQL server's boot, database, auth, SSO, errors, limits, MCP door or tests — or the server kit itself.
---

# cubicecho-server-kit

**The skill is [skill/SKILL.md](../../../skill/SKILL.md). Read that, and the topic files its table
routes to.** This file is a pointer, so that the text a consuming server reads and the text an agent
reads in this repo are the same files rather than two copies that drift.

- [skill/SKILL.md](../../../skill/SKILL.md): which kit entry does which job, the versions, and the
  rules the kit holds a server to
- [skill/boot.md](../../../skill/boot.md): `index.ts`, the db client, `createApp`, the Yoga handler,
  shutdown and health
- [skill/database.md](../../../skill/database.md): the columns, ids, the better-auth tables, Postgres 18
- [skill/auth.md](../../../skill/auth.md) and [skill/sso.md](../../../skill/sso.md): sign-in, setup,
  device links, the throttle, API keys, OIDC and pairing
- [skill/graphql.md](../../../skill/graphql.md): coded errors, the logger, zod, page size, cost and depth
- [skill/mcp.md](../../../skill/mcp.md): the `/mcp` door and its budgets
- [skill/discovery.md](../../../skill/discovery.md): the GraphQL services document, the MCP card, and
  announcing on the LAN
- [skill/defaults.md](../../../skill/defaults.md): the kit's defaults groups and a server's own
- [skill/testing.md](../../../skill/testing.md): the checks the kit registers, and what a server tests
- [skill/adopting.md](../../../skill/adopting.md): moving a server onto the kit, and changing the kit

What a server is built of beyond the kit (archetypes, the drizzle-graphql schema, Docker, CI, the
test harness) is the separate `cubicecho-backend` skill.

Working *on* the kit rather than with it? [AGENTS.md](../../../AGENTS.md) governs that.
