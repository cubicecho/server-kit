import {
  type AdvertisedGraphqlApi,
  DEFAULT_GRAPHQL_PATH,
  type GraphqlServiceContext,
  type GraphqlServiceDraft,
} from '@cubicecho/graphql-mdns-discovery';
import { AuthMode } from '../auth-mode/mode.ts';
import { authHeaders } from './headers.ts';
import type { DiscoveryNames } from './names.ts';

/** What the entry says for a server in the `off` auth mode. The document's entries are open, so it may say more. */
const NO_AUTH = 'none';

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
 */
export function graphqlEndpoint(names: DiscoveryNames, options: GraphqlEndpointOptions = {}): AdvertisedGraphqlApi {
  const { path = DEFAULT_GRAPHQL_PATH, endpoint = 'graphql', version, description, auth, authMode, fields } = options;
  const isOpen = authMode === AuthMode.Off;
  const headers = isOpen ? undefined : authHeaders(auth);
  return {
    path,
    service: (context) => ({
      name: names.serviceName(endpoint),
      title: names.instance,
      ...(version === undefined ? {} : { version }),
      ...(description === undefined ? {} : { description }),
      ...(headers === undefined ? {} : { headers }),
      ...(isOpen ? { auth: NO_AUTH } : {}),
      ...fields?.(context),
    }),
  };
}
