// RFC 9728: a server says, keylessly, what it is as an OAuth protected resource, and its 401s point at that.

import type { Express, Response } from 'express';
import { consoleLogger, type Logger } from '../log/logger.ts';
import { serializeError } from '../log/serialize.ts';
import { HttpStatus } from './status.ts';

/** Where RFC 9728 puts a resource's metadata, before the resource's own path. */
export const PROTECTED_RESOURCE_WELL_KNOWN = '/.well-known/oauth-protected-resource';

/** The doors a cubicecho server has, each a resource of its own with its own document. */
const DOOR_PATHS: readonly string[] = ['/mcp', '/graphql'];

/** The one way a cubicecho server reads a bearer credential. */
const BEARER_METHODS = ['header'] as const;

/** What `protectedResourceMetadata` builds the document from. */
export interface ProtectedResourceOptions {
  /** The resource's canonical URL: the server's own, such as `https://notes.example`, or a door's, such as `…/mcp`. */
  resource: string | URL;
  /** The issuers of the authorization servers that mint tokens for it: the paired OIDC provider. None before pairing. */
  authorizationServers?: readonly string[];
  /** The scopes it understands. One per server for now, such as `['notes']`. */
  scopes?: readonly string[];
}

/** RFC 9728's metadata document, as a cubicecho server serves it. Nothing in it names tenant data. */
export interface ProtectedResourceMetadata {
  resource: string;
  /** Left out while there are none: RFC 9728 omits a member with no values. */
  authorization_servers?: string[];
  /** Left out while there are none. */
  scopes_supported?: string[];
  bearer_methods_supported: (typeof BEARER_METHODS)[number][];
}

/**
 * Builds a resource's metadata document.
 *
 * @param options - The resource, its authorization servers and its scopes.
 * @returns The document: `bearer_methods_supported` is `["header"]`, and an empty list is left out.
 * @throws TypeError when the resource or an authorization server is not an absolute http(s) URL, or the resource has
 *   a fragment.
 */
export function protectedResourceMetadata({
  resource,
  authorizationServers = [],
  scopes = [],
}: ProtectedResourceOptions): ProtectedResourceMetadata {
  const canonical = canonicalResource(resource);
  for (const issuer of authorizationServers) {
    httpUrl(issuer, 'An authorization server');
  }
  return {
    resource: canonical,
    ...(authorizationServers.length > 0 ? { authorization_servers: [...authorizationServers] } : {}),
    ...(scopes.length > 0 ? { scopes_supported: [...scopes] } : {}),
    bearer_methods_supported: [...BEARER_METHODS],
  };
}

/**
 * Names where a resource's metadata document is: the well-known path goes between the host and the resource's path.
 *
 * @param resource - The resource's canonical URL, such as `https://notes.example/mcp`.
 * @returns The document's URL, such as `https://notes.example/.well-known/oauth-protected-resource/mcp`.
 * @throws TypeError when the resource is not an absolute http(s) URL, or has a fragment.
 */
export function protectedResourceMetadataUrl(resource: string | URL): string {
  const url = new URL(canonicalResource(resource));
  const path = url.pathname === '/' ? '' : url.pathname.replace(/\/$/, '');
  return `${url.origin}${PROTECTED_RESOURCE_WELL_KNOWN}${path}${url.search}`;
}

/** What a 401 or 403 tells a client about where to get a credential. */
export interface BearerChallenge {
  /** The URL of the resource's metadata document, from `protectedResourceMetadataUrl`. */
  resourceMetadata: string;
  /** The scopes the request needs, sent as `scope`. */
  scopes?: readonly string[];
  /** RFC 6750's error code, such as `invalid_token` or `insufficient_scope`. Left out when no credential came. */
  error?: string;
}

/**
 * Writes a `WWW-Authenticate` value, for a refusal that does not go through Express (a Yoga error's
 * `extensions.http.headers`, say).
 *
 * @param challenge - The metadata URL, and the scopes and error if any.
 * @returns `Bearer resource_metadata="…"`, with `scope` and `error` after it when given.
 */
export function bearerChallenge({ resourceMetadata, scopes = [], error }: BearerChallenge): string {
  const params = [`resource_metadata="${quoted(resourceMetadata)}"`];
  if (scopes.length > 0) {
    params.push(`scope="${quoted(scopes.join(' '))}"`);
  }
  if (error !== undefined) {
    params.push(`error="${quoted(error)}"`);
  }
  return `Bearer ${params.join(', ')}`;
}

/**
 * Answers 401 with the challenge an MCP client starts OAuth discovery from.
 *
 * @param response - The answer.
 * @param challenge - The metadata URL, and the scopes and error if any.
 * @param body - The JSON body, in the door's own envelope: `refuseJsonRpc` passes JSON-RPC's, `/graphql` its errors.
 */
export function refuseUnauthorized(response: Response, challenge: BearerChallenge, body: unknown): void {
  response.set('WWW-Authenticate', bearerChallenge(challenge)).status(HttpStatus.Unauthorized).json(body);
}

/** What `mountProtectedResourceMetadata` serves. */
export interface ProtectedResourceMountOptions {
  /** Where a client reaches this server, as for `mountAuthRedirects`: the root document's `resource`. */
  serverUrl: string;
  /**
   * The issuers that mint tokens for this server, read at each request so pairing shows at once. The app reads its
   * paired provider; return `[]` before pairing.
   */
  authorizationServers: () => readonly string[] | Promise<readonly string[]>;
  /** The server's scopes. One for now. */
  scopes?: readonly string[];
  /**
   * The doors that each get a document of their own, under the root one.
   *
   * @defaultValue `['/mcp', '/graphql']`
   */
  paths?: readonly string[];
  /**
   * Told why the authorization servers could not be read, as an `error`.
   *
   * @defaultValue `consoleLogger`
   */
  log?: Logger;
}

/**
 * Serves the metadata documents: the server's at `/.well-known/oauth-protected-resource`, and each door's at that path
 * followed by the door's, such as `/.well-known/oauth-protected-resource/mcp`. Anyone may read them, from any origin.
 *
 * @param app - The Express app. Mount before the static handler, whose fallback would answer them.
 * @param options - Where the server is, its scopes, its doors, and how to read its authorization servers.
 * @throws TypeError when `serverUrl` or a door does not make an absolute http(s) URL.
 */
export function mountProtectedResourceMetadata(app: Express, options: ProtectedResourceMountOptions): void {
  const { serverUrl, paths = DOOR_PATHS, log = consoleLogger } = options;
  const resources = [serverUrl, ...paths.map((path) => doorUrl(serverUrl, path))];
  for (const resource of resources) {
    const route = new URL(protectedResourceMetadataUrl(resource)).pathname;
    app.get(route, async (_req, res) => {
      res.set('Access-Control-Allow-Origin', '*');
      try {
        const authorizationServers = await options.authorizationServers();
        res.json(protectedResourceMetadata({ resource, authorizationServers, scopes: options.scopes }));
      } catch (error) {
        log.error('[protected-resource] could not read the authorization servers', { error: serializeError(error) });
        res.status(HttpStatus.ServiceUnavailable).json({ error: 'temporarily_unavailable' });
      }
    });
  }
}

/**
 * Names a door under the server.
 *
 * @param serverUrl - Where a client reaches the server.
 * @param path - The door's path, such as `/mcp`.
 * @returns The door's canonical URL, under the server's own path if it has one.
 */
export function doorUrl(serverUrl: string, path: string): string {
  const base = canonicalResource(serverUrl);
  return `${base}/${path.replace(/^\/+/, '')}`;
}

/**
 * Checks a resource URL and writes it as RFC 9728 and MCP want it: no fragment, and no trailing slash.
 *
 * @param resource - The URL.
 * @returns The canonical form.
 * @throws TypeError when it is not an absolute http(s) URL, or has a fragment.
 */
function canonicalResource(resource: string | URL): string {
  const url = httpUrl(resource, 'A protected resource');
  if (url.hash !== '') {
    throw new TypeError(`A protected resource has no fragment, but "${url.href}" has one.`);
  }
  const path = url.pathname.replace(/\/+$/, '');
  return `${url.origin}${path}${url.search}`;
}

/**
 * Parses an absolute http(s) URL.
 *
 * @param value - The URL.
 * @param what - What it names, for the error.
 * @returns The parsed URL.
 * @throws TypeError when it is not one.
 */
function httpUrl(value: string | URL, what: string): URL {
  const url = URL.parse(value);
  if (url === null || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
    throw new TypeError(`${what} has to be an absolute http(s) URL, but got "${String(value)}".`);
  }
  return url;
}

/**
 * Escapes a value for a quoted-string.
 *
 * @param value - The value.
 * @returns It with `\` and `"` escaped.
 */
function quoted(value: string): string {
  return value.replace(/["\\]/g, '\\$&');
}
