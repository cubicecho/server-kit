# Errors, validation and limits

How a server uses `/graphql`: the coded errors a client reads, the logger for the ones it doesn't, zod through `parseOrThrow`, and the bounds on every operation.

**Contents:** [The contract](#the-contract) · [The helpers](#the-helpers) ·
[Masked errors are logged, variables never are](#masked-errors-are-logged-variables-never-are) ·
[Validation with zod 4](#validation-with-zod-4) · [Ownership in hand-written code](#ownership-in-hand-written-code) ·
[Mapping library errors](#mapping-library-errors) · [Limits: page size, cost, depth and length](#limits-page-size-cost-depth-and-length) ·
[Introspection](#introspection) · [Testing errors and limits](#testing-errors-and-limits)

## The contract

Clients branch on `extensions.code`, never on the message. Yoga masks every non-`GraphQLError` as `Unexpected error.` / `INTERNAL_SERVER_ERROR`, on purpose: an unexpected failure is the server's problem, and its details are not the client's business.

- **Errors a caller should read are `GraphQLError`s built by the kit's helpers.** Everything else is a plain `throw new Error(...)` and stays masked. Keep Yoga's default `maskedErrors`.
- **Codes everywhere.** Expected failures (bad input, not found, a rule refusing the write) are thrown as coded errors too. No result payloads (`{ ok, error }`, `FooResult = Foo | FooError` unions): a mutation returns its row type or throws. This may be revisited org-wide; until then, don't introduce payload types or mix the two styles.

| Code | `ErrorCode` member | When |
|---|---|---|
| `UNAUTHENTICATED` | `Unauthenticated` | No session, or an expired one. Clients drop their token on it, so a bad sign-in link or one-time token is `BAD_USER_INPUT`, never this |
| `NOT_FOUND` | `NotFound` | The row doesn't exist **or belongs to someone else**. One code for both, so callers can't probe for ids |
| `BAD_USER_INPUT` | `BadUserInput` | Authenticated, but the arguments are wrong in a way the caller can fix |
| `TOO_MANY_REQUESTS` | `TooManyRequests` | Rate limited. `extensions.retryAfter` says how many seconds to wait |
| `CONFLICT` | `Conflict` | The request is fine, but the instance is in a state that refuses it, such as pairing a provider twice |
| `FORBIDDEN` | `Forbidden` | The *kind* of caller may never do this (a permission rule, a role). **Never for ownership** |
| `QUERY_TOO_COMPLEX` | `QueryTooComplex` | Too deep, too aliased, too costly or too long. A client bug: fix the query |
| `UPSTREAM_FAILED` | `UpstreamFailed` | Something the server called for the caller answered with a failure, or couldn't be reached |
| `UPSTREAM_TIMEOUT` | `UpstreamTimeout` | Something the server called for the caller didn't answer in time |
| `UNAVAILABLE` | `Unavailable` | What the request needs can't be used right now, such as an upstream backed off after crashing. Retry later |
| `DRIZZLE_LIMIT_EXCEEDED` | none | A `limit` above the maximum page size. drizzle-graphql's own, passed through. Page instead |
| `INTERNAL_SERVER_ERROR` | `Internal` | Anything masked. Yoga sets it; never throw it yourself in GraphQL. The member is for HTTP envelopes and clients |

## The helpers

`ErrorCode`, `codedError`, `badInput`, `notFound`, `forbidden`, `conflict`, `unauthenticated`, `rateLimited`, `upstreamFailed`, `upstreamTimeout`, `unavailable`, `tooComplex`, `requireAuth`, `parseOrThrow` and `errorMessage`, all from `@cubicecho/server-kit/graphql`. No server writes its own.

- **`ErrorCode` is a vocabulary** (`cubicecho_typescript`, "Vocabularies"): server code and tests use the member, never the word. An error only one server has, with its own `extensions.reason`, is built with `codedError(code, message, { reason })`. A code only one server has goes in that server's own vocabulary, `{ ...ErrorCode, Paused: 'PAUSED' } as const`, built with `codedError` too. A code every server needs is added to the kit.
- **`detail` is for a person, the code for a client.** Every factory takes an optional last `detail` (`upstreamFailed('Server "x" crashed.', stderrTail)`), put in `extensions.detail`. A client never branches on it, and it never holds a credential or a row.
- **`parseOrThrow(schema, value, label?)`** names the field (`Install is invalid (transport.url: Invalid URL).`) and lists every issue in `extensions.detail`. Pass a label wherever a caller could send more than one kind of value.
- **`requireAuth(ctx)`** returns `ctx.userId` or throws `unauthenticated()`.
- **`errorMessage(error)`** reads a caught `unknown` for logs and wrapped errors. It follows the `cause` chain (`Failed query: select 1: connect ECONNREFUSED …`), so a wrapper never hides why. Never `(error as Error).message`, never the `instanceof` ternary inline. It is not for client messages: a caught library error reaches the client only through a coded helper, with a message you wrote.
- `tooComplex` is thrown by `useOperationLimits` alone.
- **`refuseField` is graphql-casl's `fallbackError`**: `applyPermissions(schema, permissions, { fallbackError: refuseField })`. A denied field is `FORBIDDEN`, `Not allowed to call Type.field.`, so a client can tell which call to stop making, and what the rule threw is never shown. A denial that names its own error keeps it. The permission map itself is the server's (the `cubicecho-backend` skill's permissions.md).

## Masked errors are logged, variables never are

Yoga logs each error it masks, with its original cause, through its `logging` option. That line is the only record of what actually broke.

- **Every Yoga passes `logging: graphqlLogger(log)` and `requestId: REQUEST_ID`** (boot.md), `log` being the server's `Logger`, or nothing for the console (boot.md, "Logging"). The logger tags lines `[graphql]`, hands on the masked error as one `error` line with `requestId`, `path` and the cause, through `serializeError` (boot.md, "Logging"), in `error`, and passes warnings and errors only, whatever `LOG_LEVEL` and `DEBUG` say. No other attribute Yoga has is passed on, so operation variables never reach the sink. A failed query is logged without its parameters or Postgres's `detail`, which carry what people typed, however it was wrapped: in a `cause`, in a `GraphQLError`'s `originalError`, or in a wrapper's message that repeats it. A driver's Postgres error thrown with no drizzle around it is printed as its message and code alone.
- **Never `logging: false`.** It silences masked errors too, and a production failure leaves no trace.
- **Never log operation variables or resolver arguments**, in a plugin, a resolver or a hook. Sign-in variables carry tokens, and other inputs carry whatever users typed. Log ids and counts.
- Coded errors aren't logged: they are expected outcomes, and a flood of `NOT_FOUND` lines would bury real failures.
- Every log line has a `[subsystem]` tag (`[server]`, `[db]`, `[setup]`, `[graphql]`, `[mcp]`), no emoji, and never a secret.

## Validation with zod 4

GraphQL types check shape; zod checks meaning (lengths, trimmed non-empty, ranges, email, string enums). How long a column may be is a setting, so it is a group in defaults.ts, one per table:

```ts
// core/defaults.ts
/** Limits on what a todo may hold. */
export interface TodoSettings {
  /** Longest title, in characters. */
  maxTitleLength: number;
  /** Longest notes, in characters. */
  maxNotesLength: number;
}

export const TODO_DEFAULTS: Readonly<TodoSettings> = Object.freeze({ maxTitleLength: 500, maxNotesLength: 10_000 });
```

```ts
// todos/input.ts
export const titleSchema = z.string().trim().min(1, 'Title cannot be empty.').max(TODO_DEFAULTS.maxTitleLength, 'Title is too long.');
const notesSchema = z.string().max(TODO_DEFAULTS.maxNotesLength).nullable();
/** Partial, since an update's `set` carries only the changed columns. */
export const todoInput = z.object({ title: titleSchema, notes: notesSchema }).partial();
```

`parseOrThrow(schema, value, label?)` throws `BAD_USER_INPUT` naming the first issue's field, with every issue in `extensions.detail`. Where it runs:

- **Hand-written resolvers:** `const title = parseOrThrow(titleSchema, args.title);`, first thing.
- **Generated writes:** in the table's `onWrite.before`, over `writtenRows(args)` (the `cubicecho-backend` skill's schema.md).

**A name others type** (a workspace's slug, a provider's, a server's or an agent's) is `nameSchema('Slug')` from `/names`, never a regex of the server's own. It is a `ZodString`, so it refines and nests as above.

Messages are full sentences a user could read, and name the right tool in a refusal (`'Use setDoneLane to choose which lane marks a todo done.'`). Every string column gets a `.max()` from its table's group; the body cap bounds a request, not a column. `.min(1)` is not a setting: no other number would be right.

## Ownership in hand-written code

```ts
/**
 * Loads a todo the caller owns.
 *
 * @throws NOT_FOUND when it is missing or someone else's.
 */
async function loadOwnedTodo(ctx: Context, id: string): Promise<Todo> {
  const userId = requireAuth(ctx);
  const isOwnedTodo = and(eq(todos.id, id), eq(todos.userId, userId));
  const [row] = await ctx.db.select().from(todos).where(isOwnedTodo).limit(1);
  if (row === undefined) {
    throw notFound('Todo not found');
  }
  return row;
}
```

Updates and deletes put `userId` in the `WHERE` too, so "someone else's id" and "no such id" are the same non-event.

## Mapping library errors

- better-auth's `APIError`, served through `@cubicecho/graphql-better-auth`, maps by HTTP status, with better-auth's code in `extensions.authCode`. Override where the default is wrong for the client, as the token-spending operations do (auth.md). A direct `ctx.auth.api.*` call in a hand-written resolver maps its own: validation becomes `badInput`, never a raw throw.
- A Postgres unique violation (SQLSTATE `23505`, held in a constant such as `PG_UNIQUE_VIOLATION`) becomes `badInput('That name is already taken.')` where the constraint is user-facing. Named constraints (`uq_...`) let the mapping check which one.
- drizzle-graphql's `onError` hook can do this mapping centrally for generated mutations.

## Limits: page size, cost, depth and length

A generated schema is a query language over every table, unbounded by default. `todos(limit: 1000000)` pulls a table, and `projects { todos { project { todos { ... } } } }` multiplies it. Every server has all four bounds, and every number is a member of `OPERATION_LIMIT_DEFAULTS`:

1. **Page size**, in buildSchema: `limits: { defaultLimit: defaultPageSize, maxLimit: maxPageSize }` (50 and 500). A larger `limit` is refused with `DRIZZLE_LIMIT_EXCEEDED`. Per table with `limits.tables`; to-many relations their own smaller page with `limits.relations`, so `projects { todos }` is priced at a relation's page per project. Leave `clampToMax` off: a silently short page looks like the end of the data.
2. **Cost**: `complexity: true` in buildSchema (on by default, and stated so nobody turns it off) puts each field's cost on `extensions.complexity`. A list costs its page size times one row. `useOperationLimits` prices each operation with its own variables and refuses it over `maxCost` (10,000). One with more selections than the pricer walks (10,000, which fragments spread many times reach in a short document) is refused too, never let through unpriced.
3. **Depth and aliases**: `maxDepth` (8) fields deep, a fragment adding no level, and `maxAliases` (15), an alias of the `__typename` field free (another field aliased `__typename` still counts), held on every operation in the document, so an absurd one is refused before it is priced.
4. **Length**: `maxTokens` (1000), counted before the document is parsed, since graphql-js's validation (the overlapping-fields check above all) grows with the square of its length. The largest real operation across the servers is about 220 tokens, and GraphiQL's introspection query under 200. The plugin counts again when Yoga's `parse` runs, so graphql-ws and any other door that parses through `yoga.getEnveloped()` is held too; a door that parses without Yoga calls `parseWithinLimits` in place of `parse`.

```ts
createYoga({ /* … */ plugins: [useOperationLimits()] });
```

- `useOperationLimits` holds queries, mutations and subscriptions to all four before any resolver runs, prices `__typename` at nothing (Apollo adds one everywhere), and answers a 400. Introspection is exempt from depth, so GraphiQL and codegen work.
- **Start with the kit's numbers.** Raise one only for a real screen that needs it, as an override (`useOperationLimits({ maxCost: 15_000 })`) whose value is a member of the server's own group in defaults.ts, and name the screen in the commit message. A page-size override goes to buildSchema's `limits` too.
- **A hand-written list field** caps its own `limit` (`Math.min(args.limit ?? defaultPageSize, maxPageSize)`) and carries a cost hint: `extensions: { complexity: ({ args, childComplexity }) => (args.limit ?? OPERATION_LIMIT_DEFAULTS.defaultPageSize) * childComplexity }`. Without one it is priced at `defaultFieldCost`.
- `/mcp` doesn't go through Yoga, so the plugin never sees it; mcp.md says what bounds that door.

## Introspection

A generated schema is every table and column the server has. In production it is not handed to whoever asks: `useIntrospectionGate` refuses `__schema` and `__type` to every request its `allow` does not let in. `__typename` stays everyone's.

```ts
plugins: [
  useOperationLimits(),
  // Development keeps GraphiQL and codegen open, as graphiql does.
  ...(isProduction() ? [useIntrospectionGate<ServerContext>({ allow: isPerson })] : []),
],
```

- **`allow(request, serverContext)` is the server's own.** Let in who builds clients against the schema: a person, by session or their own API key. Never an app's or a worker's key: those call the operations they were written for and have no use for the schema. It may be async, and is asked once per request, only for a document that names `__schema` or `__type`, so reading a caller costs nothing on ordinary traffic.
- **A server with no people** (a service such as agent-router) leaves `allow` out, so nobody introspects in production, or lets in the one key its operators hold. Its clients are built from the schema file in the repo, not from a live server.
- **`allow` returns false to refuse.** What it throws fails the request as the server's error, so a caller a server reads as nobody (two different keys, say) is caught there and answered `false`.
- **It fails closed.** Every request not let in gets graphql-js's `NoSchemaIntrospectionCustomRule`: one with no query text (a persisted operation), and one over a WebSocket, which never has its parameters read. Add the rule in `onValidate` as the gate does, never with `setValidationFn`: Yoga's validation cache keys on the rules, which is what keeps a person's cached answer from a refused caller.
- **No hints to a request not let in.** graphql-js answers `{ todoz }` with `Did you mean "todos"?`, which names fields one guess at a time, and a variable that doesn't coerce (`{ "s": "ACTIVEX" }`) with the enum values or input fields it was near. The gate takes the hint off both: validation's errors, and the errors execution returns for variables, subscriptions included. Only a document that could introspect is let in, so in production nobody gets hints; `suggestions: true` keeps them.
- `/mcp` doesn't go through Yoga. Its tools are the operations it lists, and it has no introspection to gate.

## Testing errors and limits

`expectError` (the `cubicecho-backend` skill's testing.md) returns `{ message, code }`. Assert on `code`, by its `ErrorCode` member; the message is incidental:

```ts
const { code } = await bob.expectError(COMPLETE_TODO, { id: aliceTodo });
expect(code).toBe(ErrorCode.NotFound);
```

In-process `graphql()` skips Yoga's masking and plugins. Masking, the operation limits, the introspection gate and the body cap are tested over HTTP in `__tests__/http/app.test.ts` (testing.md), with queries built from `OPERATION_LIMIT_DEFAULTS` so a changed limit doesn't leave a test checking the old number.
