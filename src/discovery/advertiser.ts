import { DEFAULT_GRAPHQL_PATH } from '@cubicecho/graphql-mdns-discovery';
import type { Advertisement, Advertiser } from '@cubicecho/graphql-mdns-discovery/mdns';
import { advertiseGraphql, createGraphqlAdvertiser } from '@cubicecho/graphql-mdns-discovery/mdns';
import { AuthMode } from '../auth-mode/mode.ts';
import { consoleLogger, type Logger } from '../log/logger.ts';
import { serializeError } from '../log/serialize.ts';

/** What one announcement is started with. */
export interface Announcement {
  /** The mDNS instance name. */
  name: string;
  /** The port the server listens on. */
  port: number;
  /** Where the service is served. Each package has its own default when it is missing. */
  path?: string;
  /** Whether the host speaks HTTPS itself. */
  tls?: boolean;
  /** Names of headers a client must send, never their values: the announcement is public. Only `_mcp._tcp` has them. */
  requiredHeaders?: string[];
  /** Told when the responder fails after the announcement started. */
  onError?: (error: Error) => void;
}

/** Starts one announcement. */
export type Announce = (announcement: Announcement) => Promise<Advertisement>;

/** What is announced, read each time an announcement starts. */
export interface LanAdvertisement {
  /** The instance name, from `discoveryNames(...).instance`. */
  name: string;
  /** The port the server listens on. */
  port: number;
  /**
   * Where the GraphQL API is served.
   *
   * @defaultValue `/graphql`
   */
  graphqlPath?: string;
  /** Where the MCP door is served. Leave it out, and `_mcp._tcp` is not announced and mcp-discovery never loaded. */
  mcpPath?: string;
  /**
   * Names of the headers the MCP door needs before it serves a call, such as `['Authorization']`. Never their values.
   * In `trusted`, while announcing, `server/discover` needs none of them (`createDiscoverGate` in `/mcp`).
   */
  mcpRequiredHeaders?: string[];
  /**
   * The server's auth mode. In `off` the `_mcp._tcp` record lists no required headers, whatever `mcpRequiredHeaders`
   * says. Neither TXT layout has a key for the mode itself.
   *
   * @defaultValue `secure`
   */
  authMode?: AuthMode;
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
  /**
   * Told when an announcement starts or stops (`info`), and why one could not start or failed later (`warn`, with the
   * error in `error`). Each line carries `service`, `GraphQL` or `MCP`.
   *
   * @defaultValue `consoleLogger`
   */
  log?: Logger;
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
 * @param isClosed - Whether the server's advertiser has been closed, after which nothing is announced.
 * @param type - This type: its label for the log, whether the server has it, what to announce and how.
 * @param type.label - Put before each log line, so the two types' lines can be told apart.
 * @param type.isServed - Whether the server serves this type at all.
 * @param type.options - What to announce.
 * @param type.start - Starts this type's announcement.
 * @returns The advertiser.
 */
function typeAdvertiser(
  deps: LanAdvertiserDeps,
  isClosed: () => boolean,
  type: { label: string; isServed: () => boolean; options: () => Announcement; start: Announce },
): Advertiser {
  const { log = consoleLogger } = deps;
  const fields = { service: type.label };
  // The advertiser reports a failed start as a bare line, so the start below keeps the error for that line.
  let failure: { error: unknown } | null = null;
  return createGraphqlAdvertiser({
    isWanted: () => isClosed() === false && deps.isWanted() && type.isServed(),
    options: () => ({
      ...type.options(),
      onError: (error) =>
        log.warn(`${type.label}: LAN discovery: the responder failed`, { ...fields, error: serializeError(error) }),
    }),
    log: (message) => {
      if (failure === null) {
        log.info(`${type.label}: ${message}`, fields);
        return;
      }
      // Its line quotes the error's message; the error goes in the fields instead, through serializeError.
      log.warn(`${type.label}: LAN discovery: could not advertise`, {
        ...fields,
        error: serializeError(failure.error),
      });
      failure = null;
    },
    start: async (announcement) => {
      try {
        return await type.start(announcement);
      } catch (error) {
        failure = { error };
        throw error;
      }
    },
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
 * share. One that fails is logged and the server carries on; the next `sync` tries again. Once closed it announces
 * nothing again: a `sync` after `close` stops what is left and starts nothing.
 */
export function createLanAdvertiser(deps: LanAdvertiserDeps): Advertiser {
  let hasClosed = false;
  const isClosed = (): boolean => hasClosed;
  const graphql = typeAdvertiser(deps, isClosed, {
    label: 'GraphQL',
    isServed: () => true,
    options: () => {
      const { name, port, graphqlPath = DEFAULT_GRAPHQL_PATH, tls } = deps.options();
      return { name, port, path: graphqlPath, tls };
    },
    start: deps.announce?.graphql ?? advertiseGraphql,
  });
  const mcp = typeAdvertiser(deps, isClosed, {
    label: 'MCP',
    isServed: () => deps.options().mcpPath !== undefined,
    options: () => {
      const { name, port, mcpPath, mcpRequiredHeaders, authMode, tls } = deps.options();
      const requiredHeaders = authMode === AuthMode.Off ? undefined : mcpRequiredHeaders;
      return { name, port, path: mcpPath, tls, requiredHeaders };
    },
    start: deps.announce?.mcp ?? announceMcp,
  });
  return {
    sync: async () => {
      await Promise.all([graphql.sync(), mcp.sync()]);
    },
    close: async () => {
      hasClosed = true;
      await Promise.all([graphql.close(), mcp.close()]);
    },
  };
}
