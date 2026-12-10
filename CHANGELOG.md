# [0.33.0](https://github.com/cubicecho/server-kit/compare/v0.32.0...v0.33.0) (2026-12-10)


### Features

* **mcp:** let the gate resolve the caller, not only judge it ([e87fe94](https://github.com/cubicecho/server-kit/commit/e87fe94dd08849c2615eb8e50af95f3cf9cc7eb5)), closes [#89](https://github.com/cubicecho/server-kit/issues/89)
* **mcp:** re-export the host's types from /mcp ([d4ac97c](https://github.com/cubicecho/server-kit/commit/d4ac97cb7b8157246850208c020faef2becbb432)), closes [#91](https://github.com/cubicecho/server-kit/issues/91)
* **testing:** re-export the MCP era helpers from /testing ([b8b43cb](https://github.com/cubicecho/server-kit/commit/b8b43cb9051b7d631155dea3cf7c3e8d7770cec9)), closes [#90](https://github.com/cubicecho/server-kit/issues/90)

# [0.32.0](https://github.com/cubicecho/server-kit/compare/v0.31.0...v0.32.0) (2026-12-08)


### Features

* **rate-limit:** export the limiter from an entry that loads no auth package ([7e2e994](https://github.com/cubicecho/server-kit/commit/7e2e9947fde4a295c4f8b1039efd1a06c16b524f)), closes [#86](https://github.com/cubicecho/server-kit/issues/86)

# [0.31.0](https://github.com/cubicecho/server-kit/compare/v0.30.0...v0.31.0) (2026-12-07)


### Features

* **discovery:** announce a provider without _graphql._tcp ([986eb41](https://github.com/cubicecho/server-kit/commit/986eb41b85a4f8f666a997b11d6cbfc00f48fb1e)), closes [#85](https://github.com/cubicecho/server-kit/issues/85)

# [0.30.0](https://github.com/cubicecho/server-kit/compare/v0.29.0...v0.30.0) (2026-12-07)


### Features

* **discovery:** announce an OpenAI-compatible /v1 as _llm._tcp ([1bcd3be](https://github.com/cubicecho/server-kit/commit/1bcd3be87546f81bf5de11605f4285a3aef91396)), closes [#81](https://github.com/cubicecho/server-kit/issues/81)

# [0.29.0](https://github.com/cubicecho/server-kit/compare/v0.28.3...v0.29.0) (2026-12-07)


### Features

* **mcp:** require a key for every MCP request, as createMcpGate ([96aae7a](https://github.com/cubicecho/server-kit/commit/96aae7af71fdc42e8fbd6c64a0c4b8c58d9e22dc))

## [0.28.3](https://github.com/cubicecho/server-kit/compare/v0.28.2...v0.28.3) (2026-12-07)


### Bug Fixes

* **auth-mode:** count a session cookie only with a value, and read an empty prefix as the default ([5f9d157](https://github.com/cubicecho/server-kit/commit/5f9d1578a0edf36e178a96c6aa7c71a29468c022))
* **auth-mode:** refuse a pairing caller once its run has settled ([c58006b](https://github.com/cubicecho/server-kit/commit/c58006bbf0bd1ff4a900d39cc0c2dd7aaddfd204))
* **auth-mode:** warn about plain http whatever the scheme's case ([fa7b3fc](https://github.com/cubicecho/server-kit/commit/fa7b3fcb0fdf4255afa5ea94c5bec654ce9d7095))
* **discovery:** announce nothing after close, and keep errors out of log messages ([f42201e](https://github.com/cubicecho/server-kit/commit/f42201ef11177aa9694153fa589d6ba9f3f4e551))
* **http:** end a drain when its requests do, and never hang on a step ([c6c38f0](https://github.com/cubicecho/server-kit/commit/c6c38f0b57e402852eabff9c51f59f1f1a5246be))
* **mcp:** answer a discover refusal with its id, and a failed check in JSON-RPC ([7d0cda8](https://github.com/cubicecho/server-kit/commit/7d0cda8dbd531480d863759a781b28ec88df76ec))
* **mcp:** reach every call that shares a scope and an id ([e620e00](https://github.com/cubicecho/server-kit/commit/e620e00a062361e32d659dff0286ac6688c77f7e))
* **mcp:** stop waiting on a question that could not be sent ([5268c65](https://github.com/cubicecho/server-kit/commit/5268c659883c4fb3edeb8c53f7f7d8c5f20cd658))

## [0.28.2](https://github.com/cubicecho/server-kit/compare/v0.28.1...v0.28.2) (2026-12-07)


### Bug Fixes

* **db:** decide TLS from the hosts postgres-js connects to ([955a783](https://github.com/cubicecho/server-kit/commit/955a783e09301676d0d7d4d652ddeeef9c017e1c))
* **db:** judge an IP host by the auth modes' address ranges ([782aba5](https://github.com/cubicecho/server-kit/commit/782aba528f1ed85d320f6412841eb5b8b5be77cc))
* **db:** keep the TLS verification postgres-js already settled on ([ef93491](https://github.com/cubicecho/server-kit/commit/ef93491ac55346067e3a2d91cd011da3e6452a3b))
* **db:** read boot messages and the maintenance target from the driver ([baa8397](https://github.com/cubicecho/server-kit/commit/baa839785769c5c71f2f019a9b45fe26ffa851e3))

## [0.28.1](https://github.com/cubicecho/server-kit/compare/v0.28.0...v0.28.1) (2026-12-07)


### Bug Fixes

* **graphql:** hold the token limit at the parse too ([e953d72](https://github.com/cubicecho/server-kit/commit/e953d72322cd9cd67ffabe459c6f8d7650793abb))
* **graphql:** price an unknown operation name at nothing ([e8bf61e](https://github.com/cubicecho/server-kit/commit/e8bf61ef3b3721098e5b327f2ccf9e2f96a50e1e))
* **http:** serve the app for a path stat cannot look up ([cc860a7](https://github.com/cubicecho/server-kit/commit/cc860a7a35f55e5836744787f38cc99550b2c426))
* **log:** make serializeError total ([5fcfd00](https://github.com/cubicecho/server-kit/commit/5fcfd006128d05421df036b0eb31b8e32631d20a))
* **testing:** find every image and file postgresProblems should read ([f2ce83b](https://github.com/cubicecho/server-kit/commit/f2ce83b24e0c08fd8a398a12b083a7c6cfa20381))
* **testing:** key schemaProblems by schema and table name ([7d5a3cc](https://github.com/cubicecho/server-kit/commit/7d5a3cc1a15df8cb6408229e2f0e656123724f23))
* **testing:** load PGlite only when checkPostgresVersion runs ([2a355a1](https://github.com/cubicecho/server-kit/commit/2a355a1d45e4b436e7b46bb91443b6d17f21d3f1))

# [0.28.0](https://github.com/cubicecho/server-kit/compare/v0.27.1...v0.28.0) (2026-12-07)


### Bug Fixes

* **auth-mode:** count only the app's own session cookie as a credential ([52224f8](https://github.com/cubicecho/server-kit/commit/52224f808ef0bc82533c2f026d1ca768a59e14ff))
* **auth-mode:** refuse off when the server URL is public ([92e83d3](https://github.com/cubicecho/server-kit/commit/92e83d35fbb8ccc8f2b90ec80793a4e3f34afc7a))
* **db:** create the database the driver connects to ([538f679](https://github.com/cubicecho/server-kit/commit/538f6790465292c74845d1e6c32ba6e84f2dd99a))
* **db:** read sslmode from the parsed query, and honour ssl too ([ea31544](https://github.com/cubicecho/server-kit/commit/ea315444f20ac3ab2c33d465baa48175263bd8d7))
* **discovery:** refuse a pairPath a URL parser would rewrite ([9653a51](https://github.com/cubicecho/server-kit/commit/9653a5192568d36b3c7c4f8bb4a243dc22090135))
* **http:** run every shutdown step when one fails ([fc3a60b](https://github.com/cubicecho/server-kit/commit/fc3a60b6d6ed5af462d6e85090cd42bad714f597))
* **lock:** log an onLost that throws instead of crashing the process ([99e9f12](https://github.com/cubicecho/server-kit/commit/99e9f12230003e43240f5c290facf66bb2c2454d))
* **testing:** report a missing compose file instead of throwing ([c551dea](https://github.com/cubicecho/server-kit/commit/c551dea02954fbcf95d6949e55d33c3f561ac238))


### Features

* **testing:** let a service with no development compose file opt out ([6ae3842](https://github.com/cubicecho/server-kit/commit/6ae384284b3b25057e0db4eb336d7368b8ad9b6f))

## [0.27.1](https://github.com/cubicecho/server-kit/compare/v0.27.0...v0.27.1) (2026-12-07)


### Bug Fixes

* **skill:** keep the kit's Versions row on the released version ([2c374dc](https://github.com/cubicecho/server-kit/commit/2c374dcc50ff48ea1c233216be495ff258167819))

# [0.27.0](https://github.com/cubicecho/server-kit/compare/v0.26.0...v0.27.0) (2026-12-07)


### Bug Fixes

* **auth-mode:** admit one caller at a time to the pairing window ([573fbdd](https://github.com/cubicecho/server-kit/commit/573fbddf238d0c8e3956177f555a2b1d185c0f0b))
* **auth-mode:** shut the pairing window once there is an account ([1af8205](https://github.com/cubicecho/server-kit/commit/1af82054e2d93794ee79c6534fde32adcc859a22))
* **graphql:** count a field aliased __typename against maxAliases ([f14f91e](https://github.com/cubicecho/server-kit/commit/f14f91ef9331dc3491b6e13dc964c9ae916095dc))
* **graphql:** take hints off variable errors for a caller not let in ([05ff0ab](https://github.com/cubicecho/server-kit/commit/05ff0ab5c7bd39d9c7a80992e7da434599bf6600))


### BREAKING CHANGES

* **auth-mode:** createPairingWindow requires a hasAccounts option, such
as `hasAccounts: () => hasUsers(db)`.

# [0.26.0](https://github.com/cubicecho/server-kit/compare/v0.25.0...v0.26.0) (2026-12-07)


### Features

* **deps:** take graphql 17, and hold depth and aliases without graphql-armor ([a889549](https://github.com/cubicecho/server-kit/commit/a889549b60ca44218513da67e2b789833ca5a2e9))

# [0.25.0](https://github.com/cubicecho/server-kit/compare/v0.24.1...v0.25.0) (2026-12-06)


### Features

* pairing page in the services document, and the trusted mode's pairing window ([2d6a386](https://github.com/cubicecho/server-kit/commit/2d6a3862abed28a3cd9a6812af8f2b62f333dcd6)), closes [cubicecho/heautou#47](https://github.com/cubicecho/heautou/issues/47) [cubicecho/graphql-mdns-discovery#9](https://github.com/cubicecho/graphql-mdns-discovery/issues/9) [#51](https://github.com/cubicecho/server-kit/issues/51)

## [0.24.1](https://github.com/cubicecho/server-kit/compare/v0.24.0...v0.24.1) (2026-12-06)


### Bug Fixes

* **deps:** take graphql-mcp 4.1, mcp-discovery 0.10 and discovery-core 1.5 ([5737a25](https://github.com/cubicecho/server-kit/commit/5737a257cf65516a03c7ad9c1d89a055d1179880)), closes [graphql-mcp#37](https://github.com/graphql-mcp/issues/37)

# [0.24.0](https://github.com/cubicecho/server-kit/compare/v0.23.0...v0.24.0) (2026-12-06)


### Features

* **auth-mode:** secure, trusted and off auth modes, and the server/discover gate ([b56b812](https://github.com/cubicecho/server-kit/commit/b56b812dd49f1ea311925bad40adddf74883d7b1)), closes [#52](https://github.com/cubicecho/server-kit/issues/52) [#50](https://github.com/cubicecho/server-kit/issues/50)
* **log:** mountProtectedResourceMetadata logs through the Logger ([64ce4ac](https://github.com/cubicecho/server-kit/commit/64ce4ac74972025bf7b5aa2aae508f866f318f2b))
* **log:** serializeError strips values from every logged error ([a1a0116](https://github.com/cubicecho/server-kit/commit/a1a01161840b37eacbbaa9c8fcef6a24f6044b83)), closes [#31](https://github.com/cubicecho/server-kit/issues/31)
* one pluggable Logger for every kit entry that logs ([4809259](https://github.com/cubicecho/server-kit/commit/4809259b623b62f9c5b3e09f50bd280947b371a5)), closes [#31](https://github.com/cubicecho/server-kit/issues/31)


### BREAKING CHANGES

* **log:** mountProtectedResourceMetadata's log option is a Logger
instead of a (message, error) function.
* `log` is a `Logger` everywhere, not a function, and
`graphqlLogger` is a function. What an app changes:
- `logging: graphqlLogger` becomes `logging: graphqlLogger()`, or
  `graphqlLogger(log)` to send Yoga's lines to the app's logger.
- An app that passed no `log` changes nothing else; its lines still go
  to the console, now at info, warn or error by line.
- An app that passed a function, such as
  `log: (message) => console.log(...)` to createLanAdvertiser, passes a
  `Logger` instead: `{ info, warn, error }`, or `fromPino(logger)`.
  A failure arrives as `log.error(message, { error })` rather than
  `log(message, error)`.
- checkPostgresVersion's second argument is a Logger too.

# [0.23.0](https://github.com/cubicecho/server-kit/compare/v0.22.0...v0.23.0) (2026-12-05)


### Features

* serve RFC 9728 protected-resource metadata and point 401s at it ([2cf9352](https://github.com/cubicecho/server-kit/commit/2cf9352a53ebe5de2a18c0ab25e936c0e19dbfee)), closes [#54](https://github.com/cubicecho/server-kit/issues/54)

# [0.22.0](https://github.com/cubicecho/server-kit/compare/v0.21.0...v0.22.0) (2026-12-05)


### Features

* read API keys from Authorization: Bearer with a prefix per server ([a860a46](https://github.com/cubicecho/server-kit/commit/a860a468feefd11fc779c4cb55857df887e0a7e6)), closes [#53](https://github.com/cubicecho/server-kit/issues/53)


### BREAKING CHANGES

* API keys are read only from `Authorization: Bearer
<prefix>…`. `x-api-key` is no longer read anywhere, with no deprecation
window, and a key without the server's prefix (minted before it, or by
another server) is refused. Pick a prefix (the server's name and an
underscore, e.g. `notes_`), spread `apiKeyOptions({ prefix })` into
`apiKey()`, read keys with `bearerApiKey`, and tell key holders to mint
a new key and send it as `Authorization: Bearer notes_…`.

# [0.21.0](https://github.com/cubicecho/server-kit/compare/v0.20.1...v0.21.0) (2026-12-05)


### Features

* **http:** DNS-rebinding guards on Origin and Host ([3e32b4b](https://github.com/cubicecho/server-kit/commit/3e32b4b3a7738899afceb1a53a5cd2a171790f05)), closes [#52](https://github.com/cubicecho/server-kit/issues/52) [#24](https://github.com/cubicecho/server-kit/issues/24)

## [0.20.1](https://github.com/cubicecho/server-kit/compare/v0.20.0...v0.20.1) (2026-12-05)


### Bug Fixes

* **mcp:** load the entry without @cubicecho/graphql-mcp ([aff75cb](https://github.com/cubicecho/server-kit/commit/aff75cbe709197ff48eafd29d99d0e9de0a4e003)), closes [#55](https://github.com/cubicecho/server-kit/issues/55)
* **skill:** match the Versions table to the peer ranges, and check it ([1cccc65](https://github.com/cubicecho/server-kit/commit/1cccc6518dbdefe76ee27ba924bd6b58e71f0302)), closes [#56](https://github.com/cubicecho/server-kit/issues/56)

# [0.20.0](https://github.com/cubicecho/server-kit/compare/v0.19.0...v0.20.0) (2026-12-04)


### Bug Fixes

* **discovery:** keep the instance name to one DNS label ([7256b4f](https://github.com/cubicecho/server-kit/commit/7256b4fd3cc79680404fcf7b257e3babcadff469))


### Features

* **discovery:** announce MCP doors for server/discover, on mcp-discovery 1 ([5dbdc17](https://github.com/cubicecho/server-kit/commit/5dbdc173561535a77548223433c55954cb842bb1))


### BREAKING CHANGES

* **discovery:** the optional peer @cubicecho/mcp-discovery is ^1.0.0,
and 0.7 and 0.8 are no longer accepted. mcpEndpoint and
McpEndpointOptions are gone from /mcp, with the card and catalog they
built: serve no discovery document for the MCP door, and pass
mcpRequiredHeaders to createLanAdvertiser instead of auth.
discoveryNames no longer returns publisher, the urn:air id's part.

# [0.19.0](https://github.com/cubicecho/server-kit/compare/v0.18.0...v0.19.0) (2026-12-04)


### Features

* **mcp:** build on @cubicecho/mcp-host and graphql-mcp 4, drop the MCP SDK peer ([1223a7f](https://github.com/cubicecho/server-kit/commit/1223a7f57c326b89709e2fd412204ff0caaed05d))


### BREAKING CHANGES

* **mcp:** the optional peer @modelcontextprotocol/sdk is gone. /mcp
now needs @cubicecho/graphql-mcp ^4 and @cubicecho/mcp-host ^1 (both
optional peers). A door on its own per-POST transport moves to SDK v2
(@modelcontextprotocol/node's NodeStreamableHTTPServerTransport,
ctx.mcpReq.id/signal instead of extra.requestId/signal).

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>

# [0.18.0](https://github.com/cubicecho/server-kit/compare/v0.17.0...v0.18.0) (2026-12-04)


### Features

* **graphql:** upstream error codes, codedError, detail, and a parseOrThrow that names the field ([e965b12](https://github.com/cubicecho/server-kit/commit/e965b1271a11ba8e81c8b39fdae69386a81a9a38)), closes [#22](https://github.com/cubicecho/server-kit/issues/22) [#23](https://github.com/cubicecho/server-kit/issues/23)

# [0.17.0](https://github.com/cubicecho/server-kit/compare/v0.16.0...v0.17.0) (2026-12-04)


### Bug Fixes

* **graphql:** keep a failed query's values out of the log however it is wrapped ([29d2470](https://github.com/cubicecho/server-kit/commit/29d2470ac04b46a620acc54cb85d87b2254a5bd1)), closes [#15](https://github.com/cubicecho/server-kit/issues/15)
* **graphql:** log a driver's Postgres error without its detail or parameters ([44c467a](https://github.com/cubicecho/server-kit/commit/44c467ab688c11bbfe59d95cb6d7cc596d565a0b))
* **graphql:** refuse an operation too big to price ([7a2e590](https://github.com/cubicecho/server-kit/commit/7a2e590aac430b51cdfee71e4f713dec93d4cda4))


### Features

* **graphql:** refuse a document over maxTokens before it is parsed ([6e4711f](https://github.com/cubicecho/server-kit/commit/6e4711f96c99110df429001b72d99a6dd00acfc6)), closes [#36](https://github.com/cubicecho/server-kit/issues/36)

# [0.16.0](https://github.com/cubicecho/server-kit/compare/v0.15.0...v0.16.0) (2026-12-04)


### Features

* **graphql:** errorMessage follows the cause chain ([6d4edb8](https://github.com/cubicecho/server-kit/commit/6d4edb8f8e486678220c1f079854686e4134d223)), closes [#37](https://github.com/cubicecho/server-kit/issues/37)

# [0.15.0](https://github.com/cubicecho/server-kit/compare/v0.14.2...v0.15.0) (2026-12-04)


### Features

* complete HttpStatus and add the shared name rule ([8c66f69](https://github.com/cubicecho/server-kit/commit/8c66f69e7ded851b57e699eadd83c6d996e05dd5)), closes [#41](https://github.com/cubicecho/server-kit/issues/41)
* **http:** share OpenAI's error envelope ([8e8b2c1](https://github.com/cubicecho/server-kit/commit/8e8b2c1d7f329327f3a2f1e6ee0604a01d239867)), closes [#42](https://github.com/cubicecho/server-kit/issues/42)
* **mcp:** broker questions and cancels on a stateless door ([d362fce](https://github.com/cubicecho/server-kit/commit/d362fcedee8dacda636e4de84cc1e02b28777390)), closes [#40](https://github.com/cubicecho/server-kit/issues/40)
* **mcp:** read questions with the MCP SDK ([5aff2eb](https://github.com/cubicecho/server-kit/commit/5aff2ebafe777eff098d1c955c89cfb1c43ad1ca))
* **names:** build the name schema with zod ([b588796](https://github.com/cubicecho/server-kit/commit/b58879685b64109a717c6f9ddc67c69cca3dc165))

## [0.14.2](https://github.com/cubicecho/server-kit/compare/v0.14.1...v0.14.2) (2026-12-02)


### Bug Fixes

* **testing:** give checkPostgresVersion's test 30 s ([5eb9010](https://github.com/cubicecho/server-kit/commit/5eb901037c6b3c63437ad2b77747dbe28de4240c)), closes [#34](https://github.com/cubicecho/server-kit/issues/34)

## [0.14.1](https://github.com/cubicecho/server-kit/compare/v0.14.0...v0.14.1) (2026-12-02)


### Bug Fixes

* merge every defaults group with withDefaults, and name constants once ([ae2ec20](https://github.com/cubicecho/server-kit/commit/ae2ec203cbc0203dfa0a30e05398b6f5252f13df))

# [0.14.0](https://github.com/cubicecho/server-kit/compare/v0.13.1...v0.14.0) (2026-12-02)


### Features

* **lock:** a default hint on a refusal, and document the rest of the API ([b512b6a](https://github.com/cubicecho/server-kit/commit/b512b6aa4542b6f0c11cf797866f3f0dfd35c8dc))

## [0.13.1](https://github.com/cubicecho/server-kit/compare/v0.13.0...v0.13.1) (2026-12-02)


### Bug Fixes

* **http:** log through an optional log, console by default ([0a671d1](https://github.com/cubicecho/server-kit/commit/0a671d15e29c7aebc7c8cfa6a7e207c679d30d5a))

# [0.13.0](https://github.com/cubicecho/server-kit/compare/v0.12.0...v0.13.0) (2026-12-02)


### Features

* **graphql:** refuseField, graphql-casl's fallbackError ([2cc1357](https://github.com/cubicecho/server-kit/commit/2cc1357a8db874c8a4fa01a009ce6f7054f0af70))

# [0.12.0](https://github.com/cubicecho/server-kit/compare/v0.11.1...v0.12.0) (2026-12-02)


### Code Refactoring

* **db:** stop exporting errorCode, requirePostgres and waitForDatabase ([e13a241](https://github.com/cubicecho/server-kit/commit/e13a241ceff2ff5e7b7800cf6887d6343e57e594))


### BREAKING CHANGES

* **db:** @cubicecho/server-kit/db no longer exports errorCode,
requirePostgres or waitForDatabase. Call prepareDatabase, which runs
both checks.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>

## [0.11.1](https://github.com/cubicecho/server-kit/compare/v0.11.0...v0.11.1) (2026-12-02)


### Bug Fixes

* the bugs the standards review found ([c440a40](https://github.com/cubicecho/server-kit/commit/c440a402a3b6b80ae5e7be77f87e41d2b8097dcd))

# [0.11.0](https://github.com/cubicecho/server-kit/compare/v0.10.0...v0.11.0) (2026-12-02)


### Bug Fixes

* **discovery:** accept mcp-discovery 0.8 as a peer ([88c575b](https://github.com/cubicecho/server-kit/commit/88c575ba97eda97d43d1a2f3d5ef2e3d744f3722))


### Features

* **discovery:** name, list and announce a server on the LAN ([fcf9ad1](https://github.com/cubicecho/server-kit/commit/fcf9ad1bfec3793ff975a6fa6f026e20f983e0bc))

# [0.10.0](https://github.com/cubicecho/server-kit/compare/v0.9.0...v0.10.0) (2026-12-02)


### Features

* **graphql:** gate introspection with useIntrospectionGate ([f9a2013](https://github.com/cubicecho/server-kit/commit/f9a20138dbd262d954c4539069f0120e618d76a8))

# [0.9.0](https://github.com/cubicecho/server-kit/compare/v0.8.1...v0.9.0) (2026-12-02)


### Features

* hold a database lock that tells when it is lost ([215bf78](https://github.com/cubicecho/server-kit/commit/215bf784f3ff66a56676926d18e699ce902e3de3))
* **http:** end streams cleanly at the drain deadline with a cutOff step ([ceaeaf8](https://github.com/cubicecho/server-kit/commit/ceaeaf80788c5e06f767055cb953d33abbc234ae))

## [0.8.1](https://github.com/cubicecho/server-kit/compare/v0.8.0...v0.8.1) (2026-12-02)


### Bug Fixes

* allow postgres 4, which survives a connection dropped mid-transaction ([595fe11](https://github.com/cubicecho/server-kit/commit/595fe11d5938e2578b8ec24646a686b2faea7ed3))

# [0.8.0](https://github.com/cubicecho/server-kit/compare/v0.7.0...v0.8.0) (2026-12-01)


### Features

* **auth:** set up a new instance from the app ([914f638](https://github.com/cubicecho/server-kit/commit/914f638900e4b9f61c7f4e6c093dcc79b6c76dcb))

# [0.7.0](https://github.com/cubicecho/server-kit/compare/v0.6.2...v0.7.0) (2026-12-01)


### Features

* let a server install better-auth itself ([426ac34](https://github.com/cubicecho/server-kit/commit/426ac34344ba224b000cc640cf1ff053fbe3c760))
* let a server install OIDC pairing itself ([4d62b57](https://github.com/cubicecho/server-kit/commit/4d62b573e069160034dd7ea0bfa285d2a7a36549))


### BREAKING CHANGES

* a server that uses /auth depends on better-auth itself.
* a server that uses /auth depends on
@cubicecho/better-auth-oidc-pairing itself.

## [0.6.2](https://github.com/cubicecho/server-kit/compare/v0.6.1...v0.6.2) (2026-12-01)


### Bug Fixes

* install postgres only where /db is used ([bdc72e1](https://github.com/cubicecho/server-kit/commit/bdc72e191c5c7f68c1cc184b6ea55b552fcc5fd2))

## [0.6.1](https://github.com/cubicecho/server-kit/compare/v0.6.0...v0.6.1) (2026-12-01)


### Bug Fixes

* **db:** tell a public name from a private IPv6 address ([471046e](https://github.com/cubicecho/server-kit/commit/471046e835a17757407578d6b31ae49da91c1d08))

# [0.6.0](https://github.com/cubicecho/server-kit/compare/v0.5.1...v0.6.0) (2026-12-01)


### Features

* the MCP door's caller, tool options and size budget ([93b7562](https://github.com/cubicecho/server-kit/commit/93b7562014410c1ebbaf7975109e1ac757e69f61))

## [0.5.1](https://github.com/cubicecho/server-kit/compare/v0.5.0...v0.5.1) (2026-12-01)


### Bug Fixes

* **graphql:** log a masked error's cause, without a query's values ([340b927](https://github.com/cubicecho/server-kit/commit/340b92724416c525a87af4e366a7426d1f7e1e0a)), closes [#7](https://github.com/cubicecho/server-kit/issues/7)

# [0.5.0](https://github.com/cubicecho/server-kit/compare/v0.4.0...v0.5.0) (2026-12-01)


### Features

* shutdown, health, static files and the OIDC redirects ([b9daca7](https://github.com/cubicecho/server-kit/commit/b9daca75bd32c4d9be04bef7c6b3bc0660bf8312))

# [0.4.0](https://github.com/cubicecho/server-kit/compare/v0.3.0...v0.4.0) (2026-12-01)


### Features

* let a server say it has no OIDC ([5e2680f](https://github.com/cubicecho/server-kit/commit/5e2680f04d4875e8013890c5662c9004c83f3175))

# [0.3.0](https://github.com/cubicecho/server-kit/compare/v0.2.0...v0.3.0) (2026-11-30)


### Features

* GraphQL limits, errors, validation and logging, and the sign-in throttle ([d76f0df](https://github.com/cubicecho/server-kit/commit/d76f0df4e451c7de895a30b4157bb24ecb7cdbfc))

# [0.2.0](https://github.com/cubicecho/server-kit/compare/v0.1.0...v0.2.0) (2026-11-30)


### Features

* a better-auth preset and the sign-in plugins servers share ([87f6417](https://github.com/cubicecho/server-kit/commit/87f6417dbb6a7b75d5ca74bd51a0b2f119c8ce25))
