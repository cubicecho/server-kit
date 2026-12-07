// Types only: a server that announces no GraphQL API loads the entry without graphql-mdns-discovery.
import type {
  AdvertisedGraphqlApi,
  GraphqlServiceContext,
  GraphqlServiceDraft,
} from '@cubicecho/graphql-mdns-discovery';
import { AuthMode } from '../auth-mode/mode.ts';
import { authHeaders } from './headers.ts';
import type { DiscoveryNames } from './names.ts';
import { DEFAULT_GRAPHQL_PATH } from './paths.ts';

/** What the entry says for a server in the `off` auth mode. The document's entries are open, so it may say more. */
const NO_AUTH = 'none';

/** An origin no path is resolved against for real, to see where a path would lead. */
const PROBE_ORIGIN = 'http://origin.invalid';

/**
 * Whether a path stays on the origin it is resolved against: resolved against one, it keeps that origin and reads
 * back as written. That refuses what a URL parser rewrites on the way, such as `\\` read as `/`, and a tab, CR or LF,
 * which it drops, so `/\t/evil.example` would be `//evil.example`.
 *
 * @param path - The path.
 * @returns true for `/pair`, false for `pair`, `//evil.example`, `/\t/evil.example` or a URL.
 */
function isOwnPath(path: string): boolean {
  if (URL.canParse(path, PROBE_ORIGIN) === false) {
    return false;
  }
  const { origin, pathname, search, hash } = new URL(path, PROBE_ORIGIN);
  return origin === PROBE_ORIGIN && `${pathname}${search}${hash}` === path;
}

/** What a server's GraphQL entry says besides its names. */
export interface GraphqlEndpointOptions {
  /**
   * Where the API is served.
   *
   * @defaultValue `/graphql`
   */
  path?: string;
  /**
   * The endpoint's stable name under the host, the last part of its service name.
   *
   * @defaultValue `graphql`
   */
  endpoint?: string;
  /** The app's release. */
  version?: string;
  /** One line on what the API is. */
  description?: string;
  /**
   * What a client puts in `Authorization`, never the value itself, such as `Bearer <session token or API key>`.
   * Leave it out for an API anyone may call.
   */
  auth?: string;
  /**
   * The server's auth mode. In `off` the entry lists no headers, whatever `auth` says, and carries `auth: "none"`, so a
   * client knows to connect with the bare URL.
   *
   * @defaultValue `secure`
   */
  authMode?: AuthMode;
  /**
   * Where the app's OIDC pairing page is, such as `/pair`, when it can be paired to a provider. The entry then carries
   * `pairing: { url }` on the origin the client reached, so a provider such as Heautou can open it. Left out in `off`,
   * which has nothing to pair.
   */
  pairPath?: string;
  /**
   * Anything else the entry says, read per request, such as its subscriptions or `schemaUrl`. It wins over the rest.
   *
   * @param context - The request's origin and the API's URL on it.
   */
  fields?: (context: GraphqlServiceContext) => Partial<GraphqlServiceDraft>;
}

/**
 * Builds the entry for a server's GraphQL API in its services document.
 *
 * @param names - The server's names, from `discoveryNames`.
 * @param [options] - The path, the endpoint's name, and what the entry says.
 * @returns The entry, for `graphqlDiscoveryMiddleware(() => [entry])`.
 * @throws TypeError when `pairPath` is not a path on the server's own origin.
 */
export function graphqlEndpoint(names: DiscoveryNames, options: GraphqlEndpointOptions = {}): AdvertisedGraphqlApi {
  const {
    path = DEFAULT_GRAPHQL_PATH,
    endpoint = 'graphql',
    version,
    description,
    auth,
    authMode,
    pairPath,
    fields,
  } = options;
  const isOpen = authMode === AuthMode.Off;
  const headers = isOpen ? undefined : authHeaders(auth);
  if (pairPath !== undefined && isOwnPath(pairPath) === false) {
    throw new TypeError(`pairPath must be a path on the server, such as /pair, not ${JSON.stringify(pairPath)}.`);
  }
  const pairs = pairPath !== undefined && isOpen === false;
  return {
    path,
    service: (context) => ({
      name: names.serviceName(endpoint),
      title: names.instance,
      ...(version === undefined ? {} : { version }),
      ...(description === undefined ? {} : { description }),
      ...(headers === undefined ? {} : { headers }),
      ...(isOpen ? { auth: NO_AUTH } : {}),
      ...(pairs ? { pairing: { url: new URL(pairPath, context.origin).href } } : {}),
      ...fields?.(context),
    }),
  };
}
