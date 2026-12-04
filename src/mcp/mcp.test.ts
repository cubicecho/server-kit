import type { Server } from 'node:http';
import { createHttpHandler } from '@cubicecho/graphql-mcp';
import { ProtocolEra } from '@cubicecho/mcp-host';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import express from 'express';
import { buildSchema, GraphQLObjectType } from 'graphql';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { contextFromRequest, toolOptions } from './index.ts';

/** The inputs drizzle-graphql generates for two related tables. */
const schema = buildSchema(`
  input StringFilter { eq: String }
  input InnerOrder { direction: String }
  input TaskFilters { name: StringFilter, OR: [TaskFilters!], runs: RunListRelationFilter, agent: AgentFilters }
  input RunListRelationFilter { some: RunFilters }
  input RunFilters { status: StringFilter, task: TaskFilters }
  input AgentFilters { endpoint: StringFilter }
  input TaskOrderBy { name: InnerOrder, agent: AgentOrderBy }
  input AgentOrderBy { endpoint: InnerOrder }
  input CreateTaskInput { name: String!, notes: String }
  type Run { id: ID, output: String }
  type Task { id: ID, name: String, runs: [Run!]! }
  type Query { tasks(where: TaskFilters, orderBy: TaskOrderBy): [Task!]!, caller: String }
  type Mutation { createTask(values: CreateTaskInput!): Task, deleteTask(id: ID!): Task }
`);

/** What a test context holds. */
interface Context {
  key: string | null;
  ip: string | undefined;
}

const contextFor = vi.fn(async (headers: Headers, ip?: string): Promise<Context> => {
  return { key: headers.get('x-api-key'), ip };
});

/**
 * Answers `caller` with what the context factory read.
 *
 * @returns The schema.
 */
function served() {
  const query = schema.getQueryType();
  if (query instanceof GraphQLObjectType) {
    const { caller } = query.getFields();
    if (caller !== undefined) {
      caller.resolve = (_parent, _args, { key, ip }: Context) => `${key} from ${ip}`;
    }
  }
  return schema;
}

/** Each era a client may speak, and how a client asks for it. */
const ERAS = [
  { era: ProtocolEra.Modern, mode: 'auto' },
  { era: ProtocolEra.Legacy, mode: 'legacy' },
] as const;

describe.each(ERAS)('the MCP helpers, through a real client on the $era era', ({ era, mode }) => {
  let server: Server;
  let client: Client;

  beforeAll(async () => {
    const app = express();
    app.set('trust proxy', 1);
    const handler = createHttpHandler({
      ...toolOptions({ hints: { tasks: 'Every task.', constructor: 'never' } }),
      schema: served(),
      contextFromRequest: contextFromRequest(contextFor),
    });
    app.all('/mcp', express.json(), handler);
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((done) => server.once('listening', done));
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    client = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode } });
    const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: { headers: { 'x-api-key': 'k', 'x-forwarded-for': '203.0.113.9' } },
    });
    await client.connect(transport);
  });

  afterAll(async () => {
    await client.close();
    server.closeAllConnections();
    server.close();
  });

  /**
   * Reads one listed tool.
   *
   * @param name - The tool's name.
   * @returns The tool as the listing has it.
   */
  async function tool(name: string) {
    const { tools } = await client.listTools();
    const found = tools.find((one) => one.name === name);
    expect(found).toBeDefined();
    return { json: JSON.stringify(found?.inputSchema), ...found };
  }

  it('speaks the era it was asked for', () => {
    expect(client.getProtocolEra()).toBe(era);
  });

  it('reads the caller from the headers and the address Express trusts', async () => {
    const result = await client.callTool({ name: 'caller', arguments: {} });
    expect(JSON.stringify(result)).toContain('k from 203.0.113.9');
  });

  it("drops filters and orders on other tables, and keeps the table's own", async () => {
    const { json } = await tool('tasks');
    expect(json).toContain('"name"');
    expect(json).toContain('"OR"');
    expect(json).toContain('"direction"');
    expect(json).not.toContain('runs');
    expect(json).not.toContain('agent');
  });

  it('allows null on a write and not on a filter', async () => {
    expect((await tool('create_task')).json).toContain('"null"');
    expect((await tool('tasks')).json).not.toContain('"null"');
  });

  it('selects one level, so a list does not carry its relations', async () => {
    const { tasks } = schema.getQueryType()?.getFields() ?? {};
    if (tasks !== undefined) {
      tasks.resolve = () => [{ id: '1', name: 'n', runs: [{ id: '2', output: 'long' }] }];
    }
    const answer = JSON.stringify(await client.callTool({ name: 'tasks', arguments: {} }));
    expect(answer).toContain('\\"n\\"');
    expect(answer).not.toContain('long');
  });

  it('puts a hint above the description, and only where there is one', async () => {
    expect((await tool('tasks')).description).toMatch(/^Every task\.\n\n/);
    expect((await tool('create_task')).description).not.toContain('never');
  });

  it('marks a create as harmless and a delete as destructive', async () => {
    expect((await tool('create_task')).annotations).toMatchObject({ destructiveHint: false });
    expect((await tool('delete_task')).annotations).toMatchObject({ destructiveHint: true });
  });
});

describe('contextFromRequest', () => {
  it('leaves the address out off Express', async () => {
    contextFor.mockClear();
    const { IncomingMessage } = await import('node:http');
    const { Socket } = await import('node:net');
    const request = new IncomingMessage(new Socket());
    request.headers['set-cookie'] = ['a', 'b'];
    await contextFromRequest(contextFor)(request);
    const [headers, ip] = contextFor.mock.calls.at(0) ?? [];
    expect(headers?.getSetCookie()).toEqual(['a', 'b']);
    expect(ip).toBeUndefined();
  });
});

describe('toolOptions', () => {
  it('takes another depth', () => {
    expect(toolOptions({ selectionDepth: 2 }).selectionDepth).toBe(2);
  });
});
