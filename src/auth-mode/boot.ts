import type { NetworkInterfaceInfo } from 'node:os';
import { isLoopbackHost } from '../http/guards.ts';
import { consoleLogger, type Logger } from '../log/logger.ts';
import { hostnameOf } from '../settings.ts';
import { isPrivateListen } from './address.ts';
import { AuthMode } from './mode.ts';
import { AuthModeError } from './schema.ts';

/** What `checkAuthMode` checks at boot. */
export interface AuthModeBoot {
  /** The mode, from `parseAuthMode`. */
  mode: AuthMode;
  /** The variable it came from, such as `NOTES_AUTH_MODE`, named in messages. */
  variable: string;
  /** The host the app passes `listen`. Leave it out when it passes none, which listens on every interface. */
  listenHost?: string;
  /** The server's public URL, such as `SERVER_URL`. */
  serverUrl: string;
  /**
   * Told the mode, as an `info` in `secure` and a `warn` in `trusted` and `off`, and of plain http in `secure`, as a
   * `warn`. Each line has `authMode` in its fields.
   *
   * @defaultValue `consoleLogger`
   */
  log?: Logger;
  /** The machine's interfaces. For tests. */
  interfaces?: NodeJS.Dict<NetworkInterfaceInfo[]>;
}

/** What each mode's boot line says. */
const MODE_LINES: Readonly<Record<AuthMode, string>> = {
  [AuthMode.Secure]: '[auth] Auth mode: secure.',
  [AuthMode.Trusted]:
    '[auth] Auth mode is trusted. Credentials are still required, but plain http is allowed and server/discover is answered without one while the server announces on the LAN. Public client addresses are refused.',
  [AuthMode.Off]:
    '[auth] Auth mode is off. Any call without a credential acts as the owner. Only loopback and private client addresses are served.',
};

/**
 * Checks the auth mode against where the server listens, and logs it. Call it at boot, before `listen`.
 *
 * @param boot - The mode, the listen address, the public URL and the log.
 * @throws {@link AuthModeError} in `off` when the server would listen on a public address, or on every interface of a
 *   machine that has one.
 */
export function checkAuthMode({
  mode,
  variable,
  listenHost,
  serverUrl,
  log = consoleLogger,
  interfaces,
}: AuthModeBoot): void {
  if (mode === AuthMode.Off && isPrivateListen(listenHost, interfaces) === false) {
    const where = listenHost === undefined ? 'every interface, and one has a public address' : listenHost;
    throw new AuthModeError(
      `${variable} is off, but the server would listen on ${where}. Listen on loopback or a private address (10/8, 172.16/12, 192.168/16, fc00::/7), or set ${variable} to secure or trusted.`,
    );
  }
  const fields = { authMode: mode };
  if (mode === AuthMode.Secure) {
    log.info(MODE_LINES[mode], fields);
  } else {
    log.warn(MODE_LINES[mode], fields);
  }
  const host = hostnameOf(serverUrl);
  const isPlainHttp = serverUrl.startsWith('http://') && host !== null && isLoopbackHost(host) === false;
  if (mode === AuthMode.Secure && isPlainHttp) {
    log.warn(
      `[auth] ${serverUrl} is plain http, so keys and sessions cross the network in the clear. Serve it over https, or set ${variable} to trusted on a private network.`,
      fields,
    );
  }
}
