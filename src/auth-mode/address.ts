import { BlockList, isIP } from 'node:net';
import { type NetworkInterfaceInfo, networkInterfaces } from 'node:os';

/** Where IPv6 writes an IPv4 address it carries: `::ffff:10.0.0.5`, as Node reports an IPv4 client on a dual stack. */
const MAPPED_IPV4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;

/** Addresses that answer to every interface: a server bound here listens on whatever the machine has. */
const WILDCARD_ADDRESSES: ReadonlySet<string> = new Set(['', '0.0.0.0', '::']);

/**
 * Loopback, the RFC 1918 ranges, IPv6 unique-local, and link-local in both families: addresses nothing outside the
 * machine or its network can reach.
 */
const PRIVATE_CIDRS: readonly string[] = [
  '127.0.0.0/8',
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '169.254.0.0/16',
  '::1/128',
  'fc00::/7',
  'fe80::/10',
];

/** What `isIP` answers for an IPv4 address. */
const IPV4 = 4;

/** {@link PRIVATE_CIDRS}, as a list Node checks an address against. */
const PRIVATE_RANGES = (() => {
  const list = new BlockList();
  for (const cidr of PRIVATE_CIDRS) {
    const [network = '', prefix = ''] = cidr.split('/');
    list.addSubnet(network, Number(prefix), isIP(network) === IPV4 ? 'ipv4' : 'ipv6');
  }
  return list;
})();

/**
 * Whether an address is loopback or on a private network.
 *
 * @param address - An IP literal, as `req.ip` or `server.address()` gives it. IPv6 brackets and an IPv4-mapped form
 *   are read as the address they hold.
 * @returns true for 127/8, 10/8, 172.16/12, 192.168/16, 169.254/16, ::1, fc00::/7 and fe80::/10. false for a public
 *   address, and for anything that is not an IP literal: a name says nothing about where it points.
 */
export function isPrivateAddress(address: string): boolean {
  const bare = address.replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const ip = MAPPED_IPV4.exec(bare)?.[1] ?? bare;
  const family = isIP(ip);
  if (family === 0) {
    return false;
  }
  return PRIVATE_RANGES.check(ip, family === IPV4 ? 'ipv4' : 'ipv6');
}

/**
 * Whether a server listening on an address can only be reached from this machine or its private network.
 *
 * @param host - What the app passes `listen`: an IP literal, `localhost`, or a wildcard (`0.0.0.0`, `::`, nothing).
 * @param [interfaces] - The machine's interfaces. `os.networkInterfaces()` without them.
 * @returns For a wildcard, whether every interface's address is private, as in a container on a bridge network. For
 *   `localhost` true, and for an IP literal whether it is private.
 */
export function isPrivateListen(
  host: string | undefined,
  interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces(),
): boolean {
  if (host === undefined || WILDCARD_ADDRESSES.has(host)) {
    const addresses = Object.values(interfaces).flatMap((list) => list ?? []);
    return addresses.every(({ address }) => isPrivateAddress(address));
  }
  return host === 'localhost' || isPrivateAddress(host);
}
