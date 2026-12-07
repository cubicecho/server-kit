import { type ConnectionString, readConnectionString } from './driver.ts';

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

/**
 * IPv4 blocks that never route off a private network, by first octet and the
 * span of second octets: loopback, the three RFC 1918 ranges, then link-local.
 */
const PRIVATE_IPV4: readonly { first: number; low: number; high: number }[] = [
  { first: 127, low: 0, high: 255 },
  { first: 10, low: 0, high: 255 },
  { first: 172, low: 16, high: 31 },
  { first: 192, low: 168, high: 168 },
  { first: 169, low: 254, high: 254 },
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
 * @returns true for localhost, a dotless name, a private-use suffix or a private address.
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

  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (ipv4) {
    const [firstOctet, secondOctet] = ipv4.slice(1).map(Number);
    return PRIVATE_IPV4.some(
      (range) => range.first === firstOctet && secondOctet >= range.low && secondOctet <= range.high,
    );
  }

  // Loopback, unique-local fc00::/7, then link-local fe80::/10. Only an address has a colon: fd.example.com is a name.
  return hostname.includes(':') && /^(::1$|f[cd]|fe[89ab])/.test(hostname);
}

/**
 * Whether a host the driver connects to is a unix socket: postgres-js reads a host with a slash as its directory.
 *
 * @param host - One of the driver's hosts.
 * @returns true for a socket directory.
 */
function isSocket(host: string): boolean {
  return host.includes('/');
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
