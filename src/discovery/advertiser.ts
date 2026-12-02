import type { AdvertiseGraphqlOptions, Advertisement, Advertiser } from '@cubicecho/graphql-mdns-discovery/mdns';
import { advertiseGraphql, createGraphqlAdvertiser } from '@cubicecho/graphql-mdns-discovery/mdns';

/** What one announcement is started with. */
export interface Announcement {
  name: string;
  port: number;
  path: string;
  tls?: boolean;
  onError?: (error: Error) => void;
}

/** Starts one announcement. */
export type Announce = (announcement: Announcement) => Promise<Advertisement>;

/** What is announced, read each time an announcement starts. */
export interface LanAdvertisement {
  /** The instance name, from `discoveryNames(...).instance`. */
  name: string;
  port: number;
  /**
   * Where the GraphQL API is served.
   *
   * @defaultValue `/graphql`
   */
  graphqlPath?: string;
  /** Where the MCP door is served. Leave it out, and `_mcp._tcp` is not announced and mcp-discovery never loaded. */
  mcpPath?: string;
  /** Whether the host speaks HTTPS itself. */
  tls?: boolean;
}

/** What the advertiser needs from the server. */
export interface LanAdvertiserDeps {
  /**
   * Whether the server is announced, read on every `sync`. The server decides where the switch lives (an env var, a
   * settings row) and calls `sync` again when it changes.
   */
  isWanted: () => boolean;
  /** What to announce. */
  options: () => LanAdvertisement;
  /** Told when an announcement starts or stops, and why one could not start. */
  log: (message: string) => void;
  /** Replaces how each service type is announced. For tests. */
  announce?: { graphql?: Announce; mcp?: Announce };
}

/** What an app installs to announce its MCP door. */
const MCP_DISCOVERY = '@cubicecho/mcp-discovery';

/**
 * Announces an MCP door through mcp-discovery, loaded on first use so a server without one never needs it.
 *
 * @param announcement - What to announce.
 * @returns The announcement.
 * @throws When mcp-discovery is not installed, saying how to install it.
 */
const announceMcp: Announce = async (announcement) => {
  let mdns: typeof import('@cubicecho/mcp-discovery/mdns');
  try {
    mdns = await import('@cubicecho/mcp-discovery/mdns');
  } catch (cause) {
    throw new Error(`Announcing an MCP door needs ${MCP_DISCOVERY}: npm install ${MCP_DISCOVERY}`, { cause });
  }
  return mdns.advertise(announcement);
};

/**
 * Builds one service type's advertiser. Both use graphql-mdns-discovery's, which takes any start function, so an MCP
 * door is kept in step the same way without loading mcp-discovery until it starts.
 *
 * @param deps - The server's switch and log.
 * @param label - Put before each log line, so the two types' lines can be told apart.
 * @param options - What to announce, or null when this type isn't.
 * @param start - Starts this type's announcement.
 * @returns The advertiser.
 */
function typeAdvertiser(
  deps: LanAdvertiserDeps,
  label: string,
  options: () => Announcement | null,
  start: Announce,
): Advertiser {
  return createGraphqlAdvertiser({
    isWanted: () => deps.isWanted() && options() !== null,
    // Read only when isWanted is true, so options() is not null here.
    options: () => options() as AdvertiseGraphqlOptions & Announcement,
    log: (message) => deps.log(`${label}: ${message}`),
    start: (announcement) => start(announcement as Announcement),
  });
}

/**
 * Keeps a server's `_graphql._tcp` announcement, and its `_mcp._tcp` one when it has an MCP door, in step with the
 * server's own switch.
 *
 * @param deps - The switch, what to announce, and the log.
 * @returns `sync()`, called after `listen` and whenever the switch changes, and `close()`, called in `stopOnSignals`'s
 * `before`.
 *
 * @remarks
 * Both announcements go out under one instance name and port, through the one mDNS responder the discovery packages
 * share. One that fails is logged and the server carries on; the next `sync` tries again.
 */
export function createLanAdvertiser(deps: LanAdvertiserDeps): Advertiser {
  const graphql = typeAdvertiser(
    deps,
    'GraphQL',
    () => {
      const { name, port, graphqlPath = '/graphql', tls } = deps.options();
      return { name, port, path: graphqlPath, tls };
    },
    deps.announce?.graphql ?? advertiseGraphql,
  );
  const mcp = typeAdvertiser(
    deps,
    'MCP',
    () => {
      const { name, port, mcpPath, tls } = deps.options();
      return mcpPath === undefined ? null : { name, port, path: mcpPath, tls };
    },
    deps.announce?.mcp ?? announceMcp,
  );
  return {
    sync: async () => {
      await Promise.all([graphql.sync(), mcp.sync()]);
    },
    close: async () => {
      await Promise.all([graphql.close(), mcp.close()]);
    },
  };
}
