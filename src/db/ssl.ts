import { hostnameOf } from '../settings.ts';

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
  // A name with no dots is a container or LAN hostname, not a public address.
  if (hostname.includes('.') === false && hostname.includes(':') === false) {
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
 * Whether to insist on TLS for a connection string.
 *
 * Read from the parsed hostname, never the raw string: a URL carrying
 * credentials puts the userinfo where a prefix match looks for the host. A
 * private host speaks no TLS by default, and demanding it breaks the connection.
 *
 * @param url - The connection string.
 * @returns false for a private host, and when the URL's query sets its own `sslmode` or `ssl`.
 */
export function requiresSsl(url: string): boolean {
  const hostname = hostnameOf(url);
  if (hostname === null) {
    return false;
  }
  // An explicit choice is the operator's; postgres-js reads both keys, exactly as written, from the query. The parsed
  // query, never the raw string, whose password may hold `&sslmode=`.
  const { searchParams } = new URL(url);
  const statesSsl = SSL_PARAMETERS.some((name) => searchParams.has(name));
  if (statesSsl) {
    return false;
  }
  return isPrivateHost(hostname) === false;
}
