import { type NetworkInterfaceInfo, networkInterfaces } from 'node:os';
import type { RequestHandler, Response } from 'express';
import { hostnameOf } from '../settings.ts';
import { HttpStatus } from './status.ts';

/** The names of this machine's loopback interface, as `URL` reports them without IPv6 brackets. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '::1']);

/** The code a refusal carries: `ErrorCode.Forbidden` in `/graphql`, which this entry may not import. */
const FORBIDDEN_CODE = 'FORBIDDEN';

/** What a `Host` header holds besides a host and a port: user info, a path, a query, a fragment, or nothing at all. */
const NOT_IN_HOST = /^$|[\s/\\?#@]/;

/**
 * Writes a guard's 403 in the envelope the path's callers expect.
 *
 * @param res - The response, not yet started.
 * @param message - Why the request was refused, such as `Origin "https://evil.example" is not allowed`.
 */
export type GuardRefusal = (res: Response, message: string) => void;

/**
 * The refusal a guard sends without one of the app's: a 403 with `{ error, code: 'FORBIDDEN' }`, the body a cubicecho
 * server answers a REST door's failure with.
 *
 * @param res - The response.
 * @param message - Why the request was refused.
 */
export function sendForbidden(res: Response, message: string): void {
  res.status(HttpStatus.Forbidden).json({ error: message, code: FORBIDDEN_CODE });
}

/**
 * Tells whether a host name is this machine's loopback, which a remote page cannot point a name of its own at.
 *
 * @param host - A host name, lowercased and without IPv6 brackets or a port, as `hostOf` returns it.
 * @returns True for `localhost`, `127.0.0.1` and `::1`.
 */
export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(host);
}

/**
 * Tells whether an origin is a loopback one, which a remote attacker cannot forge.
 *
 * @param origin - An `Origin` header value.
 * @returns True for localhost, 127.0.0.1 or ::1 on any port; false for anything else, an unparsable value included.
 */
export function isLoopbackOrigin(origin: string): boolean {
  const host = hostnameOf(origin);
  return host !== null && isLoopbackHost(host);
}

/**
 * Builds the DNS-rebinding guard on `Origin`, which refuses a disallowed one with 403.
 *
 * @param getAllowedOrigins - The operator's origins, such as `https://router.example.com`, read on every request.
 * @param [reject] - Writes the refusal. {@link sendForbidden} without one.
 * @returns Middleware that passes a request with no `Origin`, a loopback one or an allowed one.
 *
 * @remarks
 * Browsers attach an `Origin` header a page cannot spoof, so a rebound request from a malicious site carries that
 * site's origin. Native clients (OpenAI and MCP SDKs, curl) send no `Origin` at all.
 */
export function createOriginMiddleware(
  getAllowedOrigins: () => readonly string[],
  reject: GuardRefusal = sendForbidden,
): RequestHandler {
  return (req, res, next) => {
    const origin = firstOf(req.headers.origin);
    const isAllowed =
      origin === undefined || origin === '' || isLoopbackOrigin(origin) || getAllowedOrigins().includes(origin);
    if (isAllowed) {
      next();
      return;
    }
    reject(res, `Origin "${origin}" is not allowed`);
  };
}

/**
 * The host name in a `Host` header: the port dropped, IPv6 brackets and a trailing dot taken off, lowercased.
 *
 * @param header - A `Host` header value, such as `[::1]:8080` or `NAS.lan.`.
 * @returns The host name, or null when the value is not a host and an optional port.
 */
export function hostOf(header: string): string | null {
  const candidate = `http://${header}`;
  if (NOT_IN_HOST.test(header) || URL.canParse(candidate) === false) {
    return null;
  }
  return new URL(candidate).hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
}

/**
 * Tells whether a host is an address of one of this machine's interfaces.
 *
 * @param host - A host name as `hostOf` returns it.
 * @param [interfaces] - The interfaces. `os.networkInterfaces()` without them.
 * @returns True for an IP literal one of the interfaces holds.
 */
export function isLocalAddress(
  host: string,
  interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces(),
): boolean {
  return Object.values(interfaces).some((addresses) =>
    (addresses ?? []).some(({ address }) => address.toLowerCase() === host),
  );
}

/**
 * Builds the DNS-rebinding guard on `Host`, which refuses a request addressed to a name that is not the server's with
 * 403.
 *
 * @param getAllowedHosts - The server's own names, read on every request: host names such as `nas` and `nas.local`,
 *   or URLs such as its server URL and allowed origins, whose host names count.
 * @param [reject] - Writes the refusal. {@link sendForbidden} without one.
 * @returns Middleware that passes a request with no `Host`, or one whose host is loopback, an address of this machine,
 *   or one of the allowed names. The port is never compared.
 *
 * @remarks
 * A rebinding page points a name of its own at this machine, so the browser sends that name as `Host` and treats the
 * answer as same-origin, `Origin` included. Only the `Host` header tells it apart. An IP literal cannot be rebound,
 * but only this machine's own addresses pass, so a request meant for another host is refused too.
 */
export function createHostMiddleware(
  getAllowedHosts: () => readonly string[],
  reject: GuardRefusal = sendForbidden,
): RequestHandler {
  return (req, res, next) => {
    const header = req.headers.host;
    if (header === undefined || header === '') {
      next();
      return;
    }
    const host = hostOf(header);
    if (host !== null && (isLoopbackHost(host) || isLocalAddress(host) || allowedHosts(getAllowedHosts()).has(host))) {
      next();
      return;
    }
    reject(res, `Host "${header}" is not allowed`);
  };
}

/**
 * The host names a list of names and URLs allows.
 *
 * @param entries - Host names, or URLs whose host names count.
 * @returns The names, each as `hostOf` returns it.
 */
function allowedHosts(entries: readonly string[]): Set<string> {
  const hosts = entries.map((entry) => (entry.includes('://') ? hostnameOf(entry) : hostOf(entry)));
  return new Set(hosts.filter((host) => host !== null).map((host) => host.replace(/\.$/, '')));
}

/**
 * The first value of a header Node may have parsed as a list.
 *
 * @param header - The header.
 * @returns Its first value.
 */
function firstOf(header: string | string[] | undefined): string | undefined {
  return Array.isArray(header) ? header[0] : header;
}
