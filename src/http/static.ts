import { createReadStream, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { consoleLogger, type Logger } from '../log/logger.ts';
import { serializeError } from '../log/serialize.ts';
import { HTTP_DEFAULTS, type HttpSettings } from './defaults.ts';
import { HttpStatus } from './status.ts';

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.map': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};
const UNKNOWN_TYPE = 'application/octet-stream';
/** Where Vite and Expo put files named by their contents. */
const HASHED_PREFIXES: readonly string[] = ['/assets/', '/_expo/'];

/** A request handler, for Express or plain `node:http`. */
export type StaticHandler = (request: IncomingMessage, response: ServerResponse) => void;

/**
 * Decodes a request's path.
 *
 * @param url - The request's URL.
 * @returns The path, or null when its escapes are malformed.
 */
function decodedPathname(url: string | undefined): string | null {
  try {
    return decodeURIComponent(new URL(url ?? '/', 'http://host').pathname);
  } catch {
    return null;
  }
}

/**
 * Whether a path names a file. `throwIfNoEntry` covers only a missing entry: a name too long, a loop of links or a
 * directory it may not search still throw, and a request can name any of them.
 *
 * @param path - The path.
 * @returns false for a directory, for nothing, and for a path the file system cannot look up.
 */
function isFileAt(path: string): boolean {
  try {
    return statSync(path, { throwIfNoEntry: false })?.isFile() === true;
  } catch {
    return false;
  }
}

/** Where the static handler's one line goes. */
export interface StaticLog {
  /**
   * Told that a file could not be read, as an `error`.
   *
   * @defaultValue `consoleLogger`
   */
  log?: Logger;
}

/**
 * Serves a built single-page app, whose `index.html` answers every path that is not a file.
 *
 * @param root - The directory holding the built app.
 * @param [overrides] - How long a browser keeps a hashed file, when not `HTTP_DEFAULTS.immutableCacheSeconds`, and
 *   where a file that could not be read is logged (`consoleLogger` by default).
 * @returns The handler.
 *
 * @remarks
 * A hashed file that is missing is a 404, never the index: a browser would keep that page under the bundle's name.
 */
export function createStaticHandler(
  root: string,
  overrides: Partial<Pick<HttpSettings, 'immutableCacheSeconds'>> & StaticLog = {},
): StaticHandler {
  const { log = consoleLogger } = overrides;
  const rootDir = resolve(root);
  const immutableCacheSeconds = overrides.immutableCacheSeconds ?? HTTP_DEFAULTS.immutableCacheSeconds;
  return (request, response) => {
    const isRead = request.method === 'GET' || request.method === 'HEAD';
    if (isRead === false) {
      response.writeHead(HttpStatus.MethodNotAllowed, { allow: 'GET, HEAD' }).end();
      return;
    }
    const pathname = decodedPathname(request.url);
    // A NUL names no file, and `stat` throws on one.
    if (pathname === null || pathname.includes('\0')) {
      response.writeHead(HttpStatus.BadRequest).end();
      return;
    }
    const requested = resolve(join(rootDir, normalize(pathname)));
    // `normalize` does not stop a decoded `..` walking out of the root, so the resolved path is compared.
    const isOutside = requested !== rootDir && requested.startsWith(rootDir + sep) === false;
    if (isOutside) {
      response.writeHead(HttpStatus.Forbidden).end();
      return;
    }
    const isHashed = HASHED_PREFIXES.some((prefix) => pathname.startsWith(prefix));
    const isFile = isFileAt(requested);
    const filePath = isFile ? requested : join(rootDir, 'index.html');
    const isMissing = isFile === false && (isHashed || isFileAt(filePath) === false);
    if (isMissing) {
      response.writeHead(HttpStatus.NotFound).end();
      return;
    }
    const headers = {
      'content-type': CONTENT_TYPES[extname(filePath)] ?? UNKNOWN_TYPE,
      'cache-control': isHashed ? `public, max-age=${immutableCacheSeconds}, immutable` : 'no-cache',
      'x-content-type-options': 'nosniff',
    };
    if (request.method === 'HEAD') {
      response.writeHead(HttpStatus.Ok, headers).end();
      return;
    }
    const file = createReadStream(filePath);
    // Headers wait for the file to open, so one that cannot be read is a 500 and not half an answer.
    file.once('open', () => {
      response.writeHead(HttpStatus.Ok, headers);
      file.pipe(response);
    });
    file.once('error', (error) => {
      log.error('[static] could not read a file', { error: serializeError(error) });
      if (response.headersSent) {
        response.destroy();
        return;
      }
      response.writeHead(HttpStatus.InternalServerError).end();
    });
    response.once('close', () => file.destroy());
  };
}
