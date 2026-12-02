import {
  type AdvertisedEndpoint,
  airIdentifier,
  createServerCard,
  TRANSPORT_STREAMABLE_HTTP,
} from '@cubicecho/mcp-discovery';
import type { DiscoveryNames } from '../discovery/names.ts';

/** What a server's MCP card says besides its names. */
export interface McpEndpointOptions {
  /**
   * Where the door is served.
   *
   * @defaultValue `/mcp`
   */
  path?: string;
  /** The endpoint's stable name under the host, the last part of its card name and `urn:air` id, such as `agents`. */
  endpoint: string;
  /** The app's release, the card's version. */
  version: string;
  /** What the door offers, in at most 100 characters. Cards are public: name no data behind it. */
  description: string;
  /**
   * What a client puts in `Authorization`, never the value itself, such as `Bearer <workspace key>`. Leave it out for
   * a door anyone may call.
   */
  auth?: string;
}

/**
 * Builds the AI Catalog entry for a server's MCP door, with its Server Card.
 *
 * @param names - The server's names, from `discoveryNames` in `@cubicecho/server-kit/discovery`.
 * @param options - The path, the endpoint's name, the version and what the card says.
 * @returns The entry, for `discoveryMiddleware(() => [entry])`. Its card names the URL the request came in on.
 */
export function mcpEndpoint(names: DiscoveryNames, options: McpEndpointOptions): AdvertisedEndpoint {
  const { path = '/mcp', endpoint, version, description, auth } = options;
  const headers =
    auth === undefined ? undefined : [{ name: 'Authorization', description: auth, isRequired: true, isSecret: true }];
  return {
    path,
    identifier: airIdentifier(names.publisher, endpoint),
    card: ({ endpointUrl }) =>
      createServerCard({
        name: names.serviceName(endpoint),
        version,
        title: names.instance,
        description,
        repository: names.repository,
        remotes: [{ type: TRANSPORT_STREAMABLE_HTTP, url: endpointUrl, ...(headers === undefined ? {} : { headers }) }],
      }),
  };
}
