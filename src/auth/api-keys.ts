// API keys travel as `Authorization: Bearer <prefix>…`, the header session tokens use. The prefix tells them apart.

/** What a server's key prefix looks like: a lowercase name and an underscore, such as `notes_`. */
export const API_KEY_PREFIX_PATTERN = /^[a-z][a-z0-9]*_$/;

/** An `Authorization` header carrying a bearer credential. */
const BEARER = /^Bearer\s+(\S+)\s*$/i;

/** What an app gives `apiKeyOptions`. */
export interface ApiKeyPrefixOptions {
  /** This server's own prefix, such as `notes_`. Every key it mints starts with it, and no other key is read. */
  prefix: string;
}

/** What better-auth hands `customAPIKeyGetter`: only its headers are read. */
export interface ApiKeyGetterContext {
  headers?: Headers | undefined;
}

/**
 * The options every server spreads into `@better-auth/api-key`'s `apiKey`, so a key is read from
 * `Authorization: Bearer` and only when it carries the server's prefix. `x-api-key` is never read.
 *
 * @param options - The server's prefix.
 * @returns `defaultPrefix` and `customAPIKeyGetter`.
 * @throws TypeError when the prefix is not a lowercase name and an underscore.
 */
export function apiKeyOptions({ prefix }: ApiKeyPrefixOptions) {
  if (API_KEY_PREFIX_PATTERN.test(prefix) === false) {
    throw new TypeError(
      `API key prefix "${prefix}" has to be a lowercase name and an underscore, such as "notes_", matching ${API_KEY_PREFIX_PATTERN}.`,
    );
  }
  return {
    defaultPrefix: prefix,
    customAPIKeyGetter: (ctx: ApiKeyGetterContext): string | null => bearerApiKey(ctx.headers, prefix),
  };
}

/**
 * Reads this server's API key from a request.
 *
 * @param headers - The request's headers.
 * @param prefix - The server's prefix.
 * @returns The Bearer value when it starts with the prefix, or null: a session token, another server's key,
 *   a key minted before the prefix, or no credential. `x-api-key` is never read.
 */
export function bearerApiKey(headers: Headers | undefined, prefix: string): string | null {
  const value = bearerValue(headers);
  return value?.startsWith(prefix) ? value : null;
}

/**
 * Says why a Bearer credential signed nobody in, when it could be a key from before the prefix or another server's.
 * Ask only once neither a session nor a key came of it.
 *
 * @param headers - The request's headers.
 * @param prefix - The server's prefix.
 * @returns The message for the refusal, or undefined when the request has no Bearer value or carries this
 *   server's prefix: a key of its own that failed is refused as better-auth says.
 */
export function bearerRefusal(headers: Headers | undefined, prefix: string): string | undefined {
  const value = bearerValue(headers);
  if (value === null || value.startsWith(prefix)) {
    return undefined;
  }
  return (
    `The bearer token is neither a live session nor one of this server's API keys, which start with "${prefix}". ` +
    `A key minted before keys had that prefix, or by another server, no longer works here: mint a new key and send it as "Authorization: Bearer ${prefix}…".`
  );
}

/**
 * Reads the Bearer value.
 *
 * @param headers - The request's headers.
 * @returns The value, or null without one.
 */
function bearerValue(headers: Headers | undefined): string | null {
  return headers?.get('authorization')?.match(BEARER)?.[1] ?? null;
}
