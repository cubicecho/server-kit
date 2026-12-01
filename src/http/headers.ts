import type { IncomingHttpHeaders } from 'node:http';

/**
 * Copies Node's headers into fetch `Headers`, which better-auth reads the caller from.
 *
 * @param raw - A request's headers as Node parsed them.
 * @returns The same headers, repeated ones appended.
 */
export function toHeaders(raw: IncomingHttpHeaders): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(raw)) {
    for (const one of [value ?? []].flat()) {
      headers.append(name, one);
    }
  }
  return headers;
}
