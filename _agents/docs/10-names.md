# Names

`@cubicecho/server-kit/names` is the one rule for a name a person or an agent gives a row and others type: a workspace's slug, a provider's, a server's or an agent's. It needs no peer: the caller hands it a zod string schema, and gets its own type back.

```ts
import { nameSchema } from '@cubicecho/server-kit/names';
import { z } from 'zod';

const workspaceInput = z.object({ slug: nameSchema(z.string(), 'Slug') });
const workerName = nameSchema(z.string(), 'Name').refine((name) => name !== 'local', { message: '"local" is taken.' });
```

- A name is trimmed, then holds lowercase letters, digits, dots, dashes and underscores, and starts with a letter or a digit: `NAME_PATTERN`.
- It is at most `NAME_DEFAULTS.maxLength` (64) characters. `nameSchema(z.string(), label, { maxLength })` changes that.
- `label` starts every message (`Slug cannot be empty.`), so a client can show it as it is.
- The result is the caller's `ZodString`, so it refines, nests in `z.object` and goes to `parseOrThrow` (05-graphql.md) as any other.
