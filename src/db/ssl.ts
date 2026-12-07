// Peer-free: node:net and node:os only, so /db takes on none of /auth-mode's peers.
import { isPrivateAddress } from '../auth-mode/address.ts';
import { type ConnectionString, isSocket, readConnectionString } from './driver.ts';

/**
 * Domain suffixes reserved for, or conventionally used on, private networks.
 * `.local` is mDNS, `.home.arpa` is the RFC 8375 name for a home network, and
 * the rest are what routers and Docker hosts are actually called.
 */
const PRIVATE_SUFFIXES = [
  '.lan',
  '.local',
  '.localdomain',
  '.home',
  '.home.arpa',
  '.internal',
  '.intranet',
  '.private',
];

/** The query parameters postgres-js takes a TLS choice from: `sslmode` is read as `ssl`. */
const SSL_PARAMETERS: readonly string[] = ['sslmode', 'ssl'];

/** The TLS settings with which postgres-js may connect in the clear: it tries TLS, and goes on without it. */
const OPPORTUNISTIC_SSL: ReadonlySet<unknown> = new Set(['prefer', 'allow', 'disable']);

/**
 * Whether a host is this machine or on a private network.
 *
 * "Private" is wider than loopback, because self-hosting is: a compose service
 * and a box on the LAN are both names nothing outside can reach.
 *
 * @param hostname - The host from a URL, lowercased and without IPv6 brackets.
 * @returns true for localhost, a dotless name, a private-use suffix or a private address, as `isPrivateAddress`
 *   reads it: an IPv4 address carried in IPv6 (`::ffff:127.0.0.1`, or `::ffff:7f00:1` as a URL writes it) counts as
 *   the address it carries.
 */
export function isPrivateHost(hostname: string): boolean {
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
    return true;
  }
  // A name with no dots is a container or LAN hostname, not a public address. Only a name: what is left of an address
  // the driver cut short, such as 3.4's `[` from `[::1]`, is not one.
  if (/^[a-z0-9_-]+$/.test(hostname)) {
    return true;
  }
  // Nor is a name under a private-use suffix: the router or mDNS resolves it,
  // and the dot in it says nothing about reach.
  if (PRIVATE_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) {
    return true;
  }
  // The ranges are the auth modes' own, so a host and a client address are judged alike. A name that is none of the
  // above is not an address, and is public.
  return isPrivateAddress(hostname);
}

/**
 * Reads a connection string for {@link requiresSsl}, which answers rather than throws.
 *
 * @param url - The connection string.
 * @returns What the driver makes of it, or null when it cannot read it.
 */
function readOrNull(url: string): ConnectionString | null {
  try {
    return readConnectionString(url);
  } catch {
    return null;
  }
}

/**
 * Whether to insist on TLS for a connection string.
 *
 * Read from what the installed postgres-js makes of it, never the raw string or a `URL`: a URL carrying credentials
 * puts the userinfo where a prefix match looks for the host, and the driver connects to hosts a `URL` cannot see, in
 * a list (`h1,h2`) or the query (`?host=`). A private host speaks no TLS by default, and demanding it breaks the
 * connection.
 *
 * @param url - The connection string.
 * @returns true when any host the driver tries is neither private nor a unix socket, and when the driver cannot read
 *   the string. false when every host is private, when the query sets its own non-empty `sslmode` or `ssl`, and when
 *   the driver already insists on TLS (`require`, `verify-full`, a certificate), from the URL or `PGSSLMODE`.
 */
export function requiresSsl(url: string): boolean {
  const connection = readOrNull(url);
  // Fails closed: the driver cannot connect with a string it cannot read, and forcing TLS changes nothing about that.
  if (connection === null) {
    return true;
  }
  const { options, query } = connection;
  // TLS the driver already insists on, from the query or PGSSLMODE, is left alone: `require` in its place turns off
  // certificate checks, a downgrade from `verify-full`.
  const isEncrypted = Boolean(options.ssl) && OPPORTUNISTIC_SSL.has(options.ssl) === false;
  if (isEncrypted) {
    return false;
  }
  // An explicit choice is the operator's. postgres-js reads both keys exactly as written, and ignores an empty one.
  const statesSsl = SSL_PARAMETERS.some((name) => (query.get(name) ?? '') !== '');
  if (statesSsl) {
    return false;
  }
  return options.host.some((host) => isSocket(host) === false && isPrivateHost(host.toLowerCase()) === false);
}
