import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { Agent, createServer, type IncomingHttpHeaders, type RequestListener, request, type Server } from 'node:http';
import { networkInterfaces, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import express from 'express';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { type Logger, serializeError } from '../log/index.ts';
import { recordingLogger } from '../log/recorder.fixture.ts';
import {
  checkHealth,
  createHostMiddleware,
  createOriginMiddleware,
  createStaticHandler,
  drain,
  HttpStatus,
  hostOf,
  isLocalAddress,
  isLoopbackOrigin,
  ModelFailure,
  mountAuthRedirects,
  OpenAiErrorType,
  oidcRedirectUri,
  openAiErrorBody,
} from './index.ts';

const servers: Server[] = [];

/**
 * Serves a handler on a free port, closed after each test.
 *
 * @param handler - What answers each request.
 * @returns The server and its port.
 */
async function listen(handler: RequestListener): Promise<{ server: Server; port: number }> {
  const server = createServer(handler);
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await new Promise<void>((done) => server.once('listening', done));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('not listening');
  }
  return { server, port: address.port };
}

/**
 * Sends a path as written: `fetch` would resolve a `..` away before it left.
 *
 * @param port - The server's port.
 * @param path - The path, sent as it is.
 * @param [init] - The method and headers.
 * @param [init.method] - The method.
 * @param [init.headers] - The headers.
 * @returns The status, the headers and the body.
 */
function call(port: number, path: string, { method = 'GET', headers = {} as Record<string, string> } = {}) {
  return new Promise<{ status: number; headers: IncomingHttpHeaders; body: string }>((settle, fail) => {
    const outgoing = request({ host: '127.0.0.1', port, path, method, headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () =>
        settle({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks).toString() }),
      );
    });
    outgoing.on('error', fail);
    outgoing.end();
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(() => {
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

describe('createStaticHandler', () => {
  /** The longest file name most file systems take: one more is ENAMETOOLONG. */
  const NAME_MAX = 255;
  const INDEX = '<!doctype html><title>App</title>';
  const SECRET = 'SECRET=hunter2';
  let outside: string;
  let root: string;
  let port: number;

  beforeAll(async () => {
    outside = mkdtempSync(join(tmpdir(), 'server-kit-static-'));
    root = join(outside, 'web');
    mkdirSync(join(root, 'assets'), { recursive: true });
    mkdirSync(join(outside, 'web-secrets'));
    writeFileSync(join(root, 'index.html'), INDEX);
    writeFileSync(join(root, 'app.css'), 'body{}');
    writeFileSync(join(root, 'locked.txt'), 'x');
    writeFileSync(join(root, 'assets', 'a-1.js'), 'run()');
    writeFileSync(join(outside, 'secret.env'), SECRET);
    writeFileSync(join(outside, 'web-secrets', 'x.txt'), SECRET);
    ({ port } = await listen(createStaticHandler(root)));
  });

  afterAll(() => rmSync(outside, { recursive: true, force: true }));

  it.each([
    '/../secret.env',
    '/web/../../secret.env',
    '/..%2fsecret.env',
    '/%2e%2e%2fsecret.env',
    '/x/..%2f..%2fsecret.env',
    '/../web-secrets/x.txt',
    '/..%2fweb-secrets/x.txt',
    '/%252e%252e%252fsecret.env',
  ])('serves nothing above the root for %s', async (path) => {
    expect((await call(port, path)).body).not.toContain(SECRET);
  });

  it.each(['/%E0%A4%A', '/a%00b'])('answers 400 for %s rather than throwing', async (path) => {
    expect((await call(port, path)).status).toBe(400);
  });

  it('answers a path the file system cannot look up as one with no file there, rather than throwing', async () => {
    const tooLong = 'a'.repeat(NAME_MAX + 1);
    symlinkSync('loop', join(root, 'loop'));
    const app = await call(port, `/${tooLong}`);
    expect([app.status, app.body]).toEqual([200, INDEX]);
    expect((await call(port, `/assets/${tooLong}`)).status).toBe(404);
    expect((await call(port, '/loop')).body).toBe(INDEX);
    expect((await call(port, '/app.css')).status).toBe(200);
  });

  it('serves a file with its type, and the app for any other path', async () => {
    const css = await call(port, '/app.css');
    expect([css.status, css.headers['content-type'], css.body]).toEqual([200, 'text/css; charset=utf-8', 'body{}']);
    expect((await call(port, '/auth/verify?token=abc')).body).toBe(INDEX);
    expect((await call(port, '/')).body).toBe(INDEX);
    expect((await call(port, '/assets')).body).toBe(INDEX);
  });

  it('caches a hashed file for good, and nothing else', async () => {
    expect((await call(port, '/assets/a-1.js')).headers['cache-control']).toContain('immutable');
    expect((await call(port, '/app.css')).headers['cache-control']).toBe('no-cache');
    expect((await call(port, '/todos/1')).headers['cache-control']).toBe('no-cache');
  });

  it('caches a hashed file for as long as the app says', async () => {
    const { port: shortPort } = await listen(createStaticHandler(root, { immutableCacheSeconds: 3600 }));
    const cached = await call(shortPort, '/assets/a-1.js');
    expect(cached.headers['cache-control']).toBe('public, max-age=3600, immutable');
  });

  it('answers 404 for a hashed file that is gone, never the app', async () => {
    const gone = await call(port, '/assets/a-0.js');
    expect([gone.status, gone.body]).toEqual([404, '']);
    expect(gone.headers['cache-control']).toBeUndefined();
  });

  it('answers a HEAD with no body, and refuses any other method', async () => {
    const head = await call(port, '/app.css', { method: 'HEAD' });
    expect([head.status, head.body]).toEqual([200, '']);
    const post = await call(port, '/app.css', { method: 'POST' });
    expect([post.status, post.headers.allow]).toEqual([405, 'GET, HEAD']);
  });

  // Root reads any file, so there is nothing to refuse.
  it.skipIf(process.getuid?.() === 0)('answers 500 for a file it cannot read, and goes on serving', async () => {
    const log = recordingLogger();
    const { port: logged } = await listen(createStaticHandler(root, { log }));
    chmodSync(join(root, 'locked.txt'), 0);
    expect((await call(logged, '/locked.txt')).status).toBe(500);
    expect(log.lines).toEqual([
      {
        level: 'error',
        message: '[static] could not read a file',
        fields: { error: expect.objectContaining({ code: 'EACCES' }) },
      },
    ]);
    expect((await call(logged, '/app.css')).status).toBe(200);
  });
});

describe('checkHealth', () => {
  it('reports the version, and never why it is not ok', async () => {
    expect(await checkHealth({ execute: async () => [] }, '1.2.3')).toEqual({ ok: true, version: '1.2.3' });
    const log = recordingLogger();
    const refused = new Error('connect ECONNREFUSED 10.0.0.5:5432');
    const down = { execute: () => Promise.reject(refused) };
    expect(await checkHealth(down, '1.2.3', log)).toEqual({ ok: false, version: '1.2.3' });
    expect(log.lines).toEqual([
      { level: 'error', message: '[health] Postgres did not answer', fields: { error: serializeError(refused) } },
    ]);
  });

  it('logs to the console when given no log', async () => {
    const print = vi.spyOn(console, 'error').mockImplementation(() => {});
    const refused = new Error('connect ECONNREFUSED 10.0.0.5:5432');
    await checkHealth({ execute: () => Promise.reject(refused) }, '1.2.3');
    expect(print).toHaveBeenCalledWith(
      '[health] Postgres did not answer',
      expect.stringMatching(/^Error: connect ECONNREFUSED/),
    );
    print.mockRestore();
  });

  it('reports the auth mode when given one', async () => {
    const health = await checkHealth({ execute: async () => [] }, '1.2.3', recordingLogger(), 'off');
    expect(health).toEqual({ ok: true, version: '1.2.3', authMode: 'off' });
  });
});

describe('drain', () => {
  it('lets a request in flight finish', async () => {
    const { server, port } = await listen((_request, response) => {
      setTimeout(() => response.end('done'), 50);
    });
    const pending = call(port, '/');
    await new Promise<void>((done) => server.once('request', () => done()));
    await drain(server, 5);
    expect((await pending).body).toBe('done');
  });

  it('cuts a request that outlasts it', async () => {
    const { server, port } = await listen(() => {});
    const pending = call(port, '/');
    await new Promise<void>((done) => server.once('request', () => done()));
    const isRefused = expect(pending).rejects.toThrow();
    await drain(server, 0.05);
    await isRefused;
  });

  it('lets cutOff end a stream before its connection is cut', async () => {
    const streams = new Set<import('node:http').ServerResponse>();
    const { server, port } = await listen((_request, response) => {
      response.write('event: open\n\n');
      streams.add(response);
    });
    const pending = call(port, '/');
    await new Promise<void>((done) => server.once('request', () => done()));
    await drain(server, 0.05, () => {
      for (const stream of streams) {
        stream.end('event: bye\n\n');
      }
    });
    expect((await pending).body).toBe('event: open\n\nevent: bye\n\n');
  });

  it('ends as soon as a keep-alive request has finished, not at its deadline', async () => {
    const { server, port } = await listen((_request, response) => {
      setTimeout(() => response.end('done'), 100);
    });
    const agent = new Agent({ keepAlive: true });
    const pending = new Promise<string>((settle, fail) => {
      request({ host: '127.0.0.1', port, agent }, (response) => {
        let body = '';
        response.on('data', (chunk: Buffer) => {
          body += chunk;
        });
        response.on('end', () => settle(body));
      })
        .on('error', fail)
        .end();
    });
    await new Promise<void>((done) => server.once('request', () => done()));
    const startedAt = Date.now();
    await drain(server, 2);
    expect(Date.now() - startedAt).toBeLessThan(1000);
    expect(await pending).toBe('done');
    agent.destroy();
  });

  it('makes a request that arrives on a kept-alive connection while it runs the last one', async () => {
    const { server, port } = await listen((_request, response) => {
      response.end('done');
    });
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    const get = () =>
      new Promise<string | undefined>((settle, fail) => {
        request({ host: '127.0.0.1', port, agent }, (response) => {
          response.resume();
          response.on('end', () => settle(response.headers.connection));
        })
          .on('error', fail)
          .end();
      });
    await get();
    const idle = server.closeIdleConnections.bind(server);
    vi.spyOn(server, 'closeIdleConnections').mockImplementation(() => {});
    const drained = drain(server, 2);
    expect(await get()).toBe('close');
    idle();
    await drained;
    agent.destroy();
  });

  it('still cuts the connections, and says why, when cutOff never settles', async () => {
    const { server, port } = await listen(() => {});
    const pending = call(port, '/').catch(() => 'cut');
    await new Promise<void>((done) => server.once('request', () => done()));
    await expect(drain(server, 0.05, () => new Promise(() => {}), 0.05)).rejects.toThrow('cutOff did not finish');
    expect(await pending).toBe('cut');
    expect(server.listening).toBe(false);
  });

  it('closes the server even when cutOff fails, then says why', async () => {
    const { server, port } = await listen(() => {});
    const pending = call(port, '/').catch(() => 'cut');
    await new Promise<void>((done) => server.once('request', () => done()));
    await expect(
      drain(server, 0.05, () => {
        throw new Error('stream stuck');
      }),
    ).rejects.toThrow('stream stuck');
    expect(await pending).toBe('cut');
    expect(server.listening).toBe(false);
  });
});

describe('stopOnSignals, in a real process', () => {
  /** A logger, as source, that prints each line's level, message and fields, with an error as its message. */
  const LEVELLED = `Object.fromEntries(['info', 'warn', 'error'].map((level) => [level, (message, fields) =>
    console.log(level, message, fields === undefined ? '' : JSON.stringify({ ...fields, ...(fields.error && { error: fields.error.message }) }))]))`;

  /** What a test run varies besides `after`. */
  interface RunOptions {
    /**
     * The source of its `log`. Its lines go to stdout with the markers, each after its level, since stdout and stderr
     * arrive in no fixed order.
     */
    log?: string;
    /** The source of its `before` step. */
    before?: string;
    /** The source of its `cutOff` step. */
    cutOff?: string;
    /** Whether a request the server never answers is in flight, so the drain runs to its deadline and `cutOff` runs. */
    isHeld?: boolean;
  }

  /**
   * Runs a server that stops on signals, in a process of its own.
   *
   * @param after - The source of its `after` step.
   * @param signals - What it is sent, 100 ms apart.
   * @param [options] - Its log, its other steps, and whether a request is held open.
   * @returns Its exit code, and stdout and stderr together.
   */
  async function run(
    after: string,
    signals: NodeJS.Signals[],
    { log = LEVELLED, before = "() => console.log('before')", cutOff = 'undefined', isHeld = false }: RunOptions = {},
  ) {
    const source = `
      import { createServer, get } from 'node:http';
      import { stopOnSignals } from ${JSON.stringify(resolve(import.meta.dirname, 'shutdown.ts'))};
      const server = createServer(() => {
        if (${isHeld}) {
          console.log('ready');
        }
      }).listen(0, () => {
        if (${isHeld}) {
          get({ port: server.address().port }).on('error', () => {});
        } else {
          console.log('ready');
        }
      });
      stopOnSignals(server, { before: ${before}, cutOff: ${cutOff}, after: ${after}, log: ${log} }, { drainSeconds: 0.2, cutOffSeconds: 0.2, shutdownDeadlineSeconds: 1 });
    `;
    const child = spawn(process.execPath, ['--input-type=module', '--experimental-strip-types', '-e', source]);
    let output = '';
    const isReady = new Promise<void>((done) => {
      child.stdout.on('data', (chunk) => {
        output += chunk;
        if (output.includes('ready')) {
          done();
        }
      });
    });
    child.stderr.on('data', (chunk) => {
      output += chunk;
    });
    await isReady;
    const ended = new Promise<number | null>((done) => child.once('exit', done));
    for (const signal of signals) {
      child.kill(signal);
      await new Promise((later) => setTimeout(later, 100));
    }
    return { code: await ended, output };
  }

  it('drains, closes in order, and exits 0', async () => {
    const { code, output } = await run("() => console.log('after')", ['SIGTERM']);
    expect(code).toBe(0);
    expect(output.replace(/\s+/g, ' ')).toContain(
      'info [server] SIGTERM: draining {"signal":"SIGTERM"} before after info [server] stopped',
    );
  });

  it('logs to the console when given no log', async () => {
    const { output } = await run('() => undefined', ['SIGTERM'], { log: 'undefined' });
    expect(output).toContain('[server] stopped');
  });

  it('still drains and closes when before throws, then exits 1', async () => {
    const { code, output } = await run("() => console.log('after')", ['SIGTERM'], {
      before: "() => { throw new Error('no') }",
    });
    expect(code).toBe(1);
    expect(output.replace(/\s+/g, ' ')).toContain(
      'error [server] shutdown failed {"step":"before","error":"no"} after',
    );
  });

  it('still closes when cutOff throws, then exits 1', async () => {
    const { code, output } = await run("() => console.log('after')", ['SIGTERM'], {
      cutOff: "() => { console.log('cutOff'); throw new Error('no') }",
      isHeld: true,
    });
    expect(code).toBe(1);
    expect(output.replace(/\s+/g, ' ')).toContain(
      'cutOff error [server] shutdown failed {"step":"drain","error":"no"} after',
    );
  });

  it('stops accepting and still closes when before never settles, then exits 1', async () => {
    const { code, output } = await run("() => console.log('after')", ['SIGTERM'], {
      before: "() => new Promise(() => setTimeout(() => console.log('listening', server.listening), 50))",
    });
    expect(code).toBe(1);
    expect(output.replace(/\s+/g, ' ')).toContain(
      'listening false error [server] shutdown failed {"step":"before","error":"before did not finish in 0.2 s"} after',
    );
  });

  it('still closes when cutOff never settles, then exits 1', async () => {
    const { code, output } = await run("() => console.log('after')", ['SIGTERM'], {
      cutOff: '() => new Promise(() => {})',
      isHeld: true,
    });
    expect(code).toBe(1);
    expect(output.replace(/\s+/g, ' ')).toContain(
      'error [server] shutdown failed {"step":"drain","error":"cutOff did not finish in 0.2 s"} after',
    );
  });

  it('exits 1 when closing fails, hangs, or a second signal comes', async () => {
    const failed = await run("() => { throw new Error('no') }", ['SIGTERM']);
    expect(failed.code).toBe(1);
    expect(failed.output).toContain('error [server] shutdown failed {"step":"after","error":"no"}');
    const hung = await run('() => new Promise(() => setInterval(() => {}, 1000))', ['SIGINT']);
    expect(hung.code).toBe(1);
    expect(hung.output).toContain('warn [server] shutdown took too long, exiting {"deadlineSeconds":1}');
    expect((await run('() => new Promise(() => setInterval(() => {}, 1000))', ['SIGTERM', 'SIGTERM'])).code).toBe(1);
  });
});

describe('mountAuthRedirects', () => {
  const SERVER = 'https://api.example.com';
  const APP = 'https://app.example.com';

  /**
   * Serves the redirects in front of an app that answers everything else.
   *
   * @param handler - better-auth's handler.
   * @param [log] - Told why a sign-in failed.
   * @returns The port.
   */
  async function mount(handler: (request: Request) => Promise<Response>, log?: Logger) {
    const app = express();
    mountAuthRedirects(app, { auth: { handler }, serverUrl: SERVER, appUrl: APP, paths: { login: '/sign-in' }, log });
    app.use((_req, res) => {
      res.send('the app');
    });
    return (await listen(app)).port;
  }

  it('hands both legs to better-auth on its own origin, and carries the redirect and every cookie back', async () => {
    const seen: string[] = [];
    const port = await mount(async (incoming) => {
      seen.push(`${incoming.method} ${incoming.url} ${incoming.headers.get('cookie')}`);
      const headers = new Headers({ location: 'https://id.example.com/authorize?x=1' });
      headers.append('set-cookie', 'state=1; Path=/');
      headers.append('set-cookie', 'other=2; Path=/');
      return new Response(null, { status: 302, headers });
    });
    const answer = await call(port, '/api/auth/oidc-pairing/sign-in/oidc?a=b', { headers: { cookie: 's=1' } });
    expect([answer.status, answer.headers.location]).toEqual([302, 'https://id.example.com/authorize?x=1']);
    expect(answer.headers['set-cookie']).toEqual(['state=1; Path=/', 'other=2; Path=/']);
    await call(port, '/api/auth/sso/callback/oidc?code=c');
    await call(port, 'http://evil.example.com/api/auth/sso/callback/oidc');
    expect(seen).toEqual([
      `GET ${SERVER}/api/auth/oidc-pairing/sign-in/oidc?a=b s=1`,
      `GET ${oidcRedirectUri(SERVER, 'oidc')}?code=c null`,
      `GET ${oidcRedirectUri(SERVER, 'oidc')} null`,
    ]);
  });

  it('sends a failure to the login page, and mounts nothing else of better-auth', async () => {
    const log = recordingLogger();
    const port = await mount(async () => new Response('no', { status: 500 }), log);
    const answer = await call(port, '/api/auth/sso/callback/oidc');
    expect(answer.headers.location).toBe(`${APP}/sign-in?error=sign_in_failed`);
    expect(log.lines).toEqual([
      { level: 'error', message: '[auth] OIDC sign_in_failed', fields: { error: expect.anything() } },
    ]);
    expect((await call(port, '/api/auth/get-session')).body).toBe('the app');
  });
});

describe('openAiErrorBody', () => {
  it("writes OpenAI's envelope, and leaves the status to the caller", () => {
    expect(openAiErrorBody(ModelFailure.ModelNotFound, 'No model "x".', 'model')).toEqual({
      error: { message: 'No model "x".', type: 'invalid_request_error', param: 'model', code: 'model_not_found' },
    });
    expect(ModelFailure.UpstreamTimeout.status).toBe(HttpStatus.GatewayTimeout);
  });

  it("takes a server's own failure beside the kit's", () => {
    const RunFailure = {
      ...ModelFailure,
      RunCancelled: { status: HttpStatus.Conflict, type: OpenAiErrorType.InvalidRequest, code: 'run_cancelled' },
    } as const;
    expect(openAiErrorBody(RunFailure.RunCancelled, 'Cancelled.').error).toMatchObject({
      type: 'invalid_request_error',
      param: null,
      code: 'run_cancelled',
    });
  });
});

/**
 * Serves one route behind a guard, which answers `ok`.
 *
 * @param guard - The guard.
 * @returns The port.
 */
async function guarded(guard: express.RequestHandler): Promise<number> {
  const app = express();
  app.get('/', guard, (_req, res) => {
    res.json({ ok: true });
  });
  return (await listen(app)).port;
}

describe('isLoopbackOrigin', () => {
  it('accepts localhost, 127.0.0.1 and ::1 on any port', () => {
    for (const origin of ['http://localhost', 'http://localhost:6274', 'http://127.0.0.1:3001', 'http://[::1]:8080']) {
      expect(isLoopbackOrigin(origin)).toBe(true);
    }
  });

  it('rejects any other host, and a value that is not a URL', () => {
    for (const origin of ['https://evil.example', 'http://localhost.evil.example', 'not a url', '']) {
      expect(isLoopbackOrigin(origin)).toBe(false);
    }
  });
});

describe('createOriginMiddleware', () => {
  const allowed = () => ['https://allowed.example'];

  it('passes no Origin, a loopback one and an allowed one', async () => {
    const port = await guarded(createOriginMiddleware(allowed));
    expect((await call(port, '/')).status).toBe(HttpStatus.Ok);
    expect((await call(port, '/', { headers: { origin: 'http://localhost:5173' } })).status).toBe(HttpStatus.Ok);
    expect((await call(port, '/', { headers: { origin: 'https://allowed.example' } })).status).toBe(HttpStatus.Ok);
  });

  it('refuses any other Origin with a 403 in the kit envelope', async () => {
    const port = await guarded(createOriginMiddleware(allowed));
    const answer = await call(port, '/', { headers: { origin: 'https://evil.example' } });
    expect(answer.status).toBe(HttpStatus.Forbidden);
    expect(JSON.parse(answer.body)).toEqual({
      error: 'Origin "https://evil.example" is not allowed',
      code: 'FORBIDDEN',
    });
  });

  it('reads the allowlist on every request', async () => {
    const origins: string[] = [];
    const port = await guarded(createOriginMiddleware(() => origins));
    const headers = { origin: 'https://later.example' };
    expect((await call(port, '/', { headers })).status).toBe(HttpStatus.Forbidden);
    origins.push('https://later.example');
    expect((await call(port, '/', { headers })).status).toBe(HttpStatus.Ok);
  });

  it('writes the refusal with the one it was given', async () => {
    const port = await guarded(
      createOriginMiddleware(
        () => [],
        (res, message) => {
          res.status(HttpStatus.Forbidden).json({ custom: message });
        },
      ),
    );
    const answer = await call(port, '/', { headers: { origin: 'https://evil.example' } });
    expect(JSON.parse(answer.body)).toEqual({ custom: 'Origin "https://evil.example" is not allowed' });
  });
});

describe('hostOf', () => {
  it('drops the port, the IPv6 brackets and a trailing dot, and lowercases', () => {
    expect(hostOf('NAS.lan:13307')).toBe('nas.lan');
    expect(hostOf('nas.lan.')).toBe('nas.lan');
    expect(hostOf('[::1]:8080')).toBe('::1');
    expect(hostOf('[::1]')).toBe('::1');
    expect(hostOf('192.168.1.5')).toBe('192.168.1.5');
  });

  it('rejects what is not a host and a port', () => {
    for (const header of ['', 'evil.example@localhost', 'localhost/x', 'localhost?x', 'a b', 'localhost:port']) {
      expect(hostOf(header)).toBeNull();
    }
  });
});

describe('isLocalAddress', () => {
  const interfaces = { eth0: [{ address: '192.168.1.5' }, { address: 'FE80::1' }] } as never;

  it("matches an address one of the machine's interfaces holds", () => {
    expect(isLocalAddress('192.168.1.5', interfaces)).toBe(true);
    expect(isLocalAddress('fe80::1', interfaces)).toBe(true);
    expect(isLocalAddress('192.168.1.6', interfaces)).toBe(false);
    expect(isLocalAddress('nas.lan', interfaces)).toBe(false);
  });
});

describe('createHostMiddleware', () => {
  const names = () => ['nas', 'nas.local', 'https://Router.example.com:8443/app'];

  it("passes loopback, an allowed name on any port, and a URL's host", async () => {
    const port = await guarded(createHostMiddleware(names));
    for (const host of ['localhost:3000', '127.0.0.1', '[::1]:80', 'NAS:13307', 'nas.local.', 'router.example.com']) {
      expect((await call(port, '/', { headers: { host } })).status, host).toBe(HttpStatus.Ok);
    }
  });

  it("passes an address of this machine's", async () => {
    const own = Object.values(networkInterfaces())
      .flat()
      .find((info) => info !== undefined && info.internal === false && info.family === 'IPv4');
    const port = await guarded(createHostMiddleware(() => []));
    if (own !== undefined) {
      expect((await call(port, '/', { headers: { host: `${own.address}:${port}` } })).status).toBe(HttpStatus.Ok);
    }
    expect((await call(port, '/', { headers: { host: '203.0.113.9' } })).status).toBe(HttpStatus.Forbidden);
  });

  it('refuses a rebound name with a 403 in the kit envelope', async () => {
    const port = await guarded(createHostMiddleware(names));
    const answer = await call(port, '/', { headers: { host: 'evil.example:13307' } });
    expect(answer.status).toBe(HttpStatus.Forbidden);
    expect(JSON.parse(answer.body)).toEqual({ error: 'Host "evil.example:13307" is not allowed', code: 'FORBIDDEN' });
    expect((await call(port, '/', { headers: { host: 'nas.evil.example' } })).status).toBe(HttpStatus.Forbidden);
    expect((await call(port, '/', { headers: { host: 'localhost.evil.example' } })).status).toBe(HttpStatus.Forbidden);
  });

  it('reads the names on every request, and writes the refusal with the one it was given', async () => {
    const hosts: string[] = [];
    const port = await guarded(
      createHostMiddleware(
        () => hosts,
        (res, message) => {
          res.status(HttpStatus.Forbidden).json({ custom: message });
        },
      ),
    );
    const answer = await call(port, '/', { headers: { host: 'framework.lan' } });
    expect(JSON.parse(answer.body)).toEqual({ custom: 'Host "framework.lan" is not allowed' });
    hosts.push('framework.lan');
    expect((await call(port, '/', { headers: { host: 'framework.lan' } })).status).toBe(HttpStatus.Ok);
  });
});
