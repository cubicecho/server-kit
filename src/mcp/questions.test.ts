import type { Server as HttpServer } from 'node:http';
import { type ElicitResult, type JSONRPCResponse, McpServer, type ServerContext } from '@cubicecho/mcp-host';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import express, { type Request, type Response } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HttpStatus } from '../http/status.ts';
import { isJsonRpcResponse, JSON_RPC_REFUSED, McpCalls, McpQuestions } from './index.ts';

const DECLINED: ElicitResult = { action: 'decline' };
/** The scope a key reads as, in these tests. */
const SCOPE = 'k';

/** A question with a one-field form. */
const QUESTION = {
  mode: 'form' as const,
  message: 'Which name?',
  requestedSchema: { type: 'object' as const, properties: { name: { type: 'string' as const } } },
};

/**
 * Builds a client's response to a question.
 *
 * @param id - The question's id.
 * @param result - What the client answered.
 * @returns The JSON-RPC response.
 */
function response(id: string | undefined, result: Record<string, unknown>): JSONRPCResponse {
  return { jsonrpc: '2.0', id: id ?? '', result };
}

describe('McpQuestions', () => {
  it('sends a question to a follower who comes later, and takes the answer within its scope only', async () => {
    const questions = new McpQuestions();
    const asked = questions.ask('run', SCOPE, QUESTION, new AbortController().signal);
    expect(questions.isAsking('run')).toBe(true);
    const sent: string[] = [];
    questions.follow('run', (id) => sent.push(id), new AbortController().signal);
    const [id] = sent;
    expect(questions.answer('other', response(id, { action: 'accept', content: { name: 'x' } }))).toBe(false);
    expect(questions.answer(SCOPE, response(id, { action: 'accept', content: { name: 'x' } }))).toBe(true);
    expect(await asked).toEqual({ action: 'accept', content: { name: 'x' } });
    expect(questions.isAsking('run')).toBe(false);
  });

  it('declines a malformed answer, and a question whose signal aborts', async () => {
    const questions = new McpQuestions();
    const sent: string[] = [];
    questions.follow('run', (id) => sent.push(id), new AbortController().signal);
    const malformed = questions.ask('run', SCOPE, QUESTION, new AbortController().signal);
    questions.answer(SCOPE, response(sent[0], { action: 'maybe' }));
    expect(await malformed).toEqual(DECLINED);
    const refused = questions.ask('run', SCOPE, QUESTION, new AbortController().signal);
    questions.answer(SCOPE, { jsonrpc: '2.0', id: sent[1] ?? '', error: { code: -1, message: 'no' } });
    expect(await refused).toEqual(DECLINED);
    const stop = new AbortController();
    const abandoned = questions.ask('run', SCOPE, QUESTION, stop.signal);
    stop.abort();
    expect(await abandoned).toEqual(DECLINED);
    expect(await questions.ask('run', SCOPE, QUESTION, stop.signal)).toEqual(DECLINED);
  });

  it('rejects a question it could not send, and stops waiting for it', async () => {
    const questions = new McpQuestions();
    questions.follow(
      'run',
      () => {
        throw new Error('stream closed');
      },
      new AbortController().signal,
    );
    await expect(questions.ask('run', SCOPE, QUESTION, new AbortController().signal)).rejects.toThrow('stream closed');
    expect(questions.isAsking('run')).toBe(false);
  });

  it('rejects each waiting question a new follower could not send, and still sends the rest', async () => {
    const questions = new McpQuestions();
    const first = questions.ask('run', SCOPE, QUESTION, new AbortController().signal);
    const second = questions.ask('run', SCOPE, QUESTION, new AbortController().signal);
    const sent: string[] = [];
    questions.follow(
      'run',
      (id) => {
        if (sent.length === 0) {
          sent.push('');
          throw new Error('stream closed');
        }
        sent.push(id);
      },
      new AbortController().signal,
    );
    await expect(first).rejects.toThrow('stream closed');
    expect(questions.answer(SCOPE, response(sent[1], { action: 'accept', content: { name: 'x' } }))).toBe(true);
    expect(await second).toEqual({ action: 'accept', content: { name: 'x' } });
    expect(questions.isAsking('run')).toBe(false);
  });

  it('stops sending to a follower whose request ended', () => {
    const questions = new McpQuestions();
    const sent: string[] = [];
    const ended = new AbortController();
    questions.follow('run', (id) => sent.push(id), ended.signal);
    ended.abort();
    void questions.ask('run', SCOPE, QUESTION, new AbortController().signal);
    expect(sent).toEqual([]);
  });
});

describe('isJsonRpcResponse', () => {
  it('takes a result or an error with an id, and never a request', () => {
    expect(isJsonRpcResponse({ id: 'q', result: {} })).toBe(false);
    expect(isJsonRpcResponse({ jsonrpc: '2.0', id: 'q', result: {} })).toBe(true);
    expect(isJsonRpcResponse({ jsonrpc: '2.0', id: 'q', error: { code: 1, message: 'no' } })).toBe(true);
    expect(isJsonRpcResponse({ jsonrpc: '2.0', id: 1, method: 'tools/call' })).toBe(false);
    expect(isJsonRpcResponse({ jsonrpc: '2.0', result: {} })).toBe(false);
    expect(isJsonRpcResponse(null)).toBe(false);
  });
});

describe('McpCalls', () => {
  it('cancels a call by its id within its scope, and forgets it once it ends', () => {
    const calls = new McpCalls();
    const call = calls.start(SCOPE, 1);
    calls.cancel('other', 1);
    calls.cancel(SCOPE, '1');
    calls.cancel(SCOPE);
    expect(call.signal.aborted).toBe(false);
    calls.cancel(SCOPE, 1);
    expect(call.signal.aborted).toBe(true);
    const next = calls.start(SCOPE, 2);
    next.end();
    calls.cancel(SCOPE, 2);
    expect(next.signal.aborted).toBe(false);
  });

  it('reaches every call that shares a scope and an id, however they end', () => {
    const calls = new McpCalls();
    const first = calls.start(SCOPE, 3);
    const second = calls.start(SCOPE, 3);
    calls.cancel(SCOPE, 3);
    expect([first.signal.aborted, second.signal.aborted]).toEqual([true, true]);
    const early = calls.start(SCOPE, 4);
    const late = calls.start(SCOPE, 4);
    early.end();
    calls.cancel(SCOPE, 4);
    expect(late.signal.aborted).toBe(true);
    late.end();
    const after = calls.start(SCOPE, 4);
    expect(after.signal.aborted).toBe(false);
  });
});

describe('a stateless door, through a real 2025-era client', () => {
  let http: HttpServer;
  let url: URL;
  const calls = new McpCalls();
  const questions = new McpQuestions();
  /** Whether the `wait` tool has started, and whether it has seen its cancel. */
  const wait = { started: false, cancelled: false };

  /**
   * Builds the MCP server for one request, as a stateless door does.
   *
   * @param transport - The request's transport, which questions go out on.
   * @returns The server.
   */
  function serverFor(transport: NodeStreamableHTTPServerTransport): McpServer {
    const server = new McpServer({ name: 'test', version: '1' });
    /**
     * Runs a tool as a door does: tracked for cancels, and asking its question on the call's own stream.
     *
     * @param ctx - The call's context.
     * @param work - The tool's body, given the signal that ends it.
     * @returns The tool's result.
     */
    const tracked = async (ctx: ServerContext, work: (signal: AbortSignal) => Promise<string | undefined>) => {
      const call = calls.start(SCOPE, ctx.mcpReq.id);
      const signal = AbortSignal.any([ctx.mcpReq.signal, call.signal]);
      try {
        const text = await work(signal);
        return { content: text === undefined ? [] : [{ type: 'text' as const, text }] };
      } finally {
        call.end();
      }
    };
    server.registerTool('wait', {}, (ctx) =>
      tracked(ctx, async (signal) => {
        wait.started = true;
        await new Promise((done) => signal.addEventListener('abort', done, { once: true }));
        wait.cancelled = true;
        return undefined;
      }),
    );
    server.registerTool('ask', {}, (ctx) =>
      tracked(ctx, async (signal) => {
        const askerId = String(ctx.mcpReq.id);
        questions.follow(
          askerId,
          (id, params) => {
            void transport.send(
              { jsonrpc: '2.0', id, method: 'elicitation/create', params },
              { relatedRequestId: ctx.mcpReq.id },
            );
          },
          signal,
        );
        return JSON.stringify(await questions.ask(askerId, SCOPE, QUESTION, signal));
      }),
    );
    server.server.setNotificationHandler('notifications/cancelled', (notification) => {
      calls.cancel(SCOPE, notification.params.requestId);
    });
    return server;
  }

  beforeAll(async () => {
    const app = express();
    app.post('/mcp', express.json(), async (request: Request, response: Response) => {
      const isAnswer = isJsonRpcResponse(request.body) && questions.answer(SCOPE, request.body);
      if (isAnswer) {
        response.status(HttpStatus.Accepted).end();
        return;
      }
      const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      const server = serverFor(transport);
      response.on('close', () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(request, response, request.body);
    });
    http = app.listen(0, '127.0.0.1');
    await new Promise<void>((done) => http.once('listening', done));
    const address = http.address();
    url = new URL(`http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}/mcp`);
  });

  afterAll(() => {
    http.closeAllConnections();
    http.close();
  });

  /**
   * Connects a client that answers every question with one name.
   *
   * @returns The client.
   */
  async function connect(): Promise<Client> {
    const client = new Client(
      { name: 'test', version: '1' },
      { capabilities: { elicitation: { form: {} } }, versionNegotiation: { mode: 'legacy' } },
    );
    client.setRequestHandler('elicitation/create', () => ({ action: 'accept', content: { name: 'ada' } }));
    await client.connect(new StreamableHTTPClientTransport(url));
    return client;
  }

  it("puts a tool's question to the client, and takes its answer from a POST of its own", async () => {
    const client = await connect();
    const result = await client.callTool({ name: 'ask', arguments: {} });
    expect(result.content).toEqual([{ type: 'text', text: '{"action":"accept","content":{"name":"ada"}}' }]);
    await client.close();
  });

  it("aborts a call when the client's cancel arrives on another request", async () => {
    const client = await connect();
    const stop = new AbortController();
    const called = client.callTool({ name: 'wait', arguments: {} }, { signal: stop.signal });
    await expect.poll(() => wait.started).toBe(true);
    stop.abort();
    await expect(called).rejects.toThrow();
    await expect.poll(() => wait.cancelled).toBe(true);
    await client.close();
  });
});

describe('refuseJsonRpc', () => {
  it('answers in the JSON-RPC envelope', async () => {
    const { refuseJsonRpc } = await import('./index.ts');
    const app = express();
    app.all('/mcp', (_request, response) => refuseJsonRpc(response, HttpStatus.MethodNotAllowed, 'POST each request.'));
    const http = app.listen(0, '127.0.0.1');
    await new Promise<void>((done) => http.once('listening', done));
    const address = http.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    const answer = await fetch(`http://127.0.0.1:${port}/mcp`);
    expect(answer.status).toBe(HttpStatus.MethodNotAllowed);
    expect(await answer.json()).toEqual({
      jsonrpc: '2.0',
      error: { code: JSON_RPC_REFUSED, message: 'POST each request.' },
      id: null,
    });
    http.close();
  });
});
