# GraphQL

`@cubicecho/server-kit/graphql` has what every Yoga 6 server shares: operation limits, coded errors, input validation and a logger that never prints a request's variables.

```ts
import { graphqlLogger, REQUEST_ID, useIntrospectionGate, useOperationLimits } from '@cubicecho/server-kit/graphql';
import { createYoga } from 'graphql-yoga';

const yoga = createYoga({
  schema,
  graphqlEndpoint: '/graphql',
  logging: graphqlLogger(log),
  requestId: REQUEST_ID,
  plugins: [useOperationLimits(), useIntrospectionGate({ allow: (request) => isPerson(request) })],
});
```

- `useOperationLimits({ maxCost: 15_000 })` replaces a bound of `OPERATION_LIMIT_DEFAULTS`. It holds subscriptions to them too.
- `useIntrospectionGate({ allow })` refuses `__schema` and `__type` to every request `allow(request, serverContext)` does not let in, and takes graphql-js's "Did you mean" hints off their errors, from validation and from coercing variables in execution and subscriptions (`suggestions: true` keeps them). `allow` may be async and is asked only for a document that could introspect. Without it, nobody introspects. Add it in production only. `__typename` is everyone's.
- `useOperationLimits` refuses a document of more than `maxTokens` (1000) tokens before it is parsed, since validation grows with the square of its length, and the other bounds once it is validated. Every refusal is `QUERY_TOO_COMPLEX` and a 400, whatever the client accepts. The token limit is held again at the parse, so a door that parses through `yoga.getEnveloped()` (graphql-ws, an MCP door) is refused with the same error, thrown from `parse`.
- `parseWithinLimits(source, overrides?, options?)` is graphql-js's `parse` with the token limit first, for a door that doesn't go through Yoga.
- `assertWithinLimits({ schema, document, operationName?, variables? }, overrides?)` is the check the plugin runs, for a door that doesn't go through Yoga, or a test that prices one operation. It throws `QUERY_TOO_COMPLEX`. An `operationName` no operation in the document has, or variables that do not fit, price at 0 and are left for execution to report. `Operation` is its argument's type.
- Give `buildSchema` the same page sizes: `limits: { defaultLimit: OPERATION_LIMIT_DEFAULTS.defaultPageSize, maxLimit: OPERATION_LIMIT_DEFAULTS.maxPageSize }`.
- `OPERATION_LIMIT_DEFAULTS` (`OperationLimitSettings`) holds the bounds: `maxTokens` 1000, `maxDepth` 8, `maxAliases` 15, `maxCost` 10,000 with `defaultFieldCost` 1 for a field nothing prices, and the page sizes, `defaultPageSize` 50 and `maxPageSize` 500.
- `badInput`, `notFound`, `forbidden`, `conflict`, `unauthenticated`, `rateLimited`, `upstreamFailed`, `upstreamTimeout` and `unavailable` build the errors a client reads, by `ErrorCode`. Each takes an optional last `detail`, put in `extensions.detail` for a person to read; an empty one is left out. Anything else thrown is masked and logged. `tooComplex(message)` is the limits' own: the `QUERY_TOO_COMPLEX` refusal, a 400, that they throw. It takes no `detail`.
- `ErrorCode.Internal` is `INTERNAL_SERVER_ERROR`, the code Yoga masks with. It has no factory: a server never throws it in GraphQL, but an HTTP envelope or a client names it from here.
- `codedError(code, message, extensions?)` builds an error with more in `extensions` (`ErrorExtensions`: `detail` and anything else), or with a code of the app's own: `const AppErrorCode = { ...ErrorCode, Paused: 'PAUSED' } as const`. The code wins over a `code` in `extensions`.
- `refuseField` is graphql-casl's `fallbackError`: a denied field is `FORBIDDEN` with `Not allowed to call Type.field.`. The kit doesn't import graphql-casl, so it needs no peer.
- `parseOrThrow(schema, value, label?)` takes a zod 4 schema and throws `BAD_USER_INPUT` naming the first issue's field (`transport.url: Invalid URL`), or `Install is invalid (transport.url: Invalid URL).` with a label. `extensions.detail` lists every issue, `path: message` each, joined with `; `, for a form that marks each field. `Parser` and `Issue` are the types it takes.
- `requireAuth(context)` returns `context.userId`, or throws `UNAUTHENTICATED`.
- `errorMessage(error)` reads any caught value for a log line or a wrapped error: each message in its `cause` chain, outermost first, joined with `: `, each said once. An `AggregateError` with no message gives its errors' messages; an `Error` with none, its `code` or name. It reads messages only, never a driver's `detail` or a query's parameters. Not for a client: one reads a coded error with a message you wrote.
- `graphqlLogger(log?)` builds Yoga's logger on a `Logger` (11-log.md), `consoleLogger` unless given. It passes warnings and errors only, whatever `LOG_LEVEL` and `DEBUG` say, at the same level, tagged `[graphql]`, with `requestId`. A masked error is one `error` line, with its `path` and its cause, through `serializeError` (11-log.md), in `error`. No other attribute is passed on, so operation variables never are. A failed query is described without its parameters or the driver's `detail`, whether it is a cause, a `GraphQLError`'s `originalError`, or repeated in a wrapper's message. A driver's own Postgres error, with no drizzle around it, is printed the same way: its message and code, never its `detail` or parameters.
- `REQUEST_ID` gives each request an id of the server's own. It is the `requestId` of a masked error's line and in the `x-request-id` response header.
- In tests, alias `graphql` to the build Node resolves, `fileURLToPath(import.meta.resolve('graphql'))`: Vitest otherwise loads both of its builds, and on graphql 17 a fixed `index.js` is the wrong one.
