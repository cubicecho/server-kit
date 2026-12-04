import type { Server as HttpServer } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  CallToolRequestSchema,
  CancelledNotificationSchema,
  ElicitRequestSchema,
  type ElicitResult,
  type JSONRPCResponse,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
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
});

describe('a stateless door, through a real client', () => {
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
  function serverFor(transport: StreamableHTTPServerTransport): Server {
    const server = new Server({ name: 'test', version: '1' }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [] }));
    server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      const call = calls.start(SCOPE, extra.requestId);
      const signal = AbortSignal.any([extra.signal, call.signal]);
      try {
        if (request.params.name === 'wait') {
          wait.started = true;
          await new Promise((done) => signal.addEventListener('abort', done, { once: true }));
          wait.cancelled = true;
          return { content: [] };
        }
        const askerId = String(extra.requestId);
        questions.follow(
          askerId,
          (id, params) => {
            void transport.send(
              { jsonrpc: '2.0', id, method: 'elicitation/create', params },
              { relatedRequestId: extra.requestId },
            );
          },
          signal,
        );
        const answer = await questions.ask(askerId, SCOPE, QUESTION, signal);
        return { content: [{ type: 'text', text: JSON.stringify(answer) }] };
      } finally {
        call.end();
      }
    });
    server.setNotificationHandler(CancelledNotificationSchema, (notification) => {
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
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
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
    const client = new Client({ name: 'test', version: '1' }, { capabilities: { elicitation: { form: {} } } });
    client.setRequestHandler(ElicitRequestSchema, () => ({ action: 'accept', content: { name: 'ada' } }));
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
    const called = client.callTool({ name: 'wait', arguments: {} }, undefined, { signal: stop.signal });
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
