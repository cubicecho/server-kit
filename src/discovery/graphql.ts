import {
  type AdvertisedGraphqlApi,
  DEFAULT_GRAPHQL_PATH,
  type GraphqlServiceContext,
  type GraphqlServiceDraft,
} from '@cubicecho/graphql-mdns-discovery';
import type { DiscoveryNames } from './names.ts';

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
  const { path = DEFAULT_GRAPHQL_PATH, endpoint = 'graphql', version, description, auth, fields } = options;
  return {
    path,
    service: (context) => ({
      name: names.serviceName(endpoint),
      title: names.instance,
      ...(version === undefined ? {} : { version }),
      ...(description === undefined ? {} : { description }),
      ...(auth === undefined
        ? {}
        : { headers: [{ name: 'Authorization', description: auth, isRequired: true, isSecret: true }] }),
      ...fields?.(context),
    }),
  };
}
