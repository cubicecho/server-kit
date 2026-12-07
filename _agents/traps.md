# Traps

Things in `@cubicecho/server-kit` that have already caught someone. This file lives at `_agents/traps.md`. Read the entries for the area you are about to change. When the code is fixed so a trap can no longer happen, remove its entry.

Traps a *server* falls into when wiring the kit are a different list, which ships: `_agents/docs/common-mistakes.md`.

## Spreading a defaults group

- **Symptom:** a setting the app left out comes out `undefined`, not its default: a limit of `undefined` lets everything through, a timeout never fires.
- **Cause:** `{ ...DEFAULTS, ...overrides }` copies an override passed as `undefined` (`{ waitMs: options.waitMs }`) over the default. It caught every group but one (`ae2ec20`), and destructuring defaults hid the same choice in the lock (`7198af1`).
- **Avoid it by:** merging every defaults group with `withDefaults(GROUP_DEFAULTS, overrides)` from `src/settings.ts`, never a spread or destructuring defaults.
- **Where:** each folder's `defaults.ts` and the function that reads it.

## Two copies of discovery-core

- **Symptom:** a server's announcements vanish from the LAN when one of them stops (or `close()` runs for one type), though the others were not stopped.
- **Cause:** each copy of `@cubicecho/discovery-core` has its own mDNS responder. Stopping one sends a goodbye that withdraws the host's address records, which the other copy's services need. Its errors are also checked with `instanceof` across the discovery libraries, which fails between copies.
- **Avoid it by:** moving the kit's `discovery-core` range with every discovery library's (`graphql-mdns-discovery`, `mcp-discovery`, `provider-discovery`), so they share one copy. Check `npm ls @cubicecho/discovery-core` shows one version, deduped, before a release.
- **Where:** `peerDependencies` in `package.json`, `src/discovery/advertiser.ts`.

## Two builds of graphql in the tests

- **Symptom:** tests fail where graphql checks `instanceof` across modules (a schema or error made by one build is not recognized by the other), though only one graphql is installed.
- **Cause:** graphql ships two builds, and Vite and Node can resolve different ones. A dependency Vitest leaves to Node takes Node's, the kit's own code took Vite's. A fixed path to `index.js` was the wrong build on graphql 17.
- **Avoid it by:** keeping the alias in `vitest.config.ts`, which points every `graphql` import at `import.meta.resolve('graphql')`. Don't replace it with a fixed file path.
- **Where:** `vitest.config.ts`.

## CI dies in V8 with exit 133

- **Symptom:** a CI test job fails with `# Check failed: jit_page` and exit code 133, with no test failing. On `main` it also skips the release.
- **Cause:** a crash in the Node runtime on the runner, not in the kit.
- **Avoid it by:** reading the failed log for "Check failed" before debugging. If it is this, re-run the job (`gh run rerun <id>`); on `main`, wait for Release to run after.
- **Where:** `.github/workflows/ci.yml`.
