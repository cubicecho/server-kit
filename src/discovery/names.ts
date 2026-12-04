import { hostname } from 'node:os';
import { fitInstanceName } from '@cubicecho/discovery-core/mdns';
import { hostSlug } from '@cubicecho/graphql-mdns-discovery';

/** The reverse-DNS namespace every cubicecho service name starts with. */
const NAMESPACE = 'io.github.cubicecho';

/** Where a cubicecho app's source lives, shown on what it advertises. */
const GITHUB = 'https://github.com/cubicecho';

/** Where an app's source lives. */
export interface SourceRepository {
  /** Where the source can be browsed. */
  url: string;
  /** Who hosts it, such as `github`. */
  source: string;
}

/** What a server's names are built from. */
export interface DiscoveryNamesOptions {
  /** The app's package and repository name, such as `ai-router`. */
  app: string;
  /** What people call it, such as `AI Router`. The instance name is this "on" the host. */
  title: string;
  /**
   * The machine's hostname, which keeps two copies of the app on one network apart.
   *
   * @defaultValue `os.hostname()`
   */
  host?: string;
  /**
   * Where its source lives.
   *
   * @defaultValue `https://github.com/cubicecho/<app>` on GitHub
   */
  repository?: SourceRepository;
}

/** The names one server advertises under, the same for its GraphQL API and its MCP door. */
export interface DiscoveryNames {
  /** The app's package and repository name. */
  app: string;
  /** What people call it. */
  title: string;
  /** The machine's hostname, as given. */
  host: string;
  /** The host, as a DNS label. */
  slug: string;
  /**
   * The mDNS instance name, such as `AI Router on nas`: `<title> on <host>` through discovery-core's
   * `fitInstanceName`, so it is one DNS label (a dot becomes `-`, and a name over 63 bytes is cut and ends in `~` and
   * a hash). Both announcements go out under it, and a server that watches the network skips its own by it.
   */
  instance: string;
  /** Where its source lives. */
  repository: SourceRepository;
  /**
   * Names one endpoint, such as `io.github.cubicecho.ai-router.nas/agents`.
   *
   * @param endpoint - The endpoint's stable name under the host.
   * @returns The reverse-DNS name, with exactly one slash.
   */
  serviceName: (endpoint: string) => string;
}

/**
 * Builds the names a server advertises under, so every app names itself the same way.
 *
 * @param options - The app, its title, and optionally the hostname and repository.
 * @returns The names.
 */
export function discoveryNames(options: DiscoveryNamesOptions): DiscoveryNames {
  const { app, title, host = hostname() } = options;
  const slug = hostSlug(host);
  return {
    app,
    title,
    host,
    slug,
    instance: fitInstanceName(`${title} on ${host}`),
    repository: options.repository ?? { url: `${GITHUB}/${app}`, source: 'github' },
    serviceName: (endpoint) => `${NAMESPACE}.${app}.${slug}/${endpoint}`,
  };
}
