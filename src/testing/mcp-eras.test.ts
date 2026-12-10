import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMcpHttpHandler, createMcpServer } from '../mcp/index.ts';
import { bothEras, connectLatest, connectModern } from './index.ts';

/** A door with no tools, for the connects to answer. */
function emptyDoor(): ReturnType<typeof createMcpHttpHandler> {
  return createMcpHttpHandler(createMcpServer({ name: 'agents', version: '1', register: () => undefined }));
}

describe('the era helpers', () => {
  it('names both eras, modern first', async () => {
    const eras = await bothEras();
    expect(eras.map(([era]) => era)).toEqual(['modern', 'legacy']);
  });

  it("connects on each era and lists the door's tools", async () => {
    const door = emptyDoor();
    try {
      for (const [, connect] of await bothEras()) {
        const client = await connect(door);
        try {
          expect((await client.listTools()).tools).toEqual([]);
        } finally {
          await client.close();
        }
      }
    } finally {
      await door.close();
    }
  });

  it('connects through connectLatest, the old name', async () => {
    const door = emptyDoor();
    try {
      const client = await connectLatest(door);
      try {
        expect((await client.listTools()).tools).toEqual([]);
      } finally {
        await client.close();
      }
    } finally {
      await door.close();
    }
  });

  it('connects through connectModern with headers', async () => {
    const door = emptyDoor();
    try {
      const client = await connectModern(door, { headers: { 'x-api-key': 'k' } });
      try {
        expect((await client.listTools()).tools).toEqual([]);
      } finally {
        await client.close();
      }
    } finally {
      await door.close();
    }
  });
});

describe('the era helpers without mcp-host installed', () => {
  afterEach(() => {
    vi.doUnmock('@cubicecho/mcp-host/testing');
    vi.resetModules();
  });

  it('says how to install it when a helper runs', async () => {
    vi.doMock('@cubicecho/mcp-host/testing', () => {
      throw new Error('@cubicecho/mcp-host/testing is not installed');
    });
    vi.resetModules();
    const entry = await import('./index.ts');
    await expect(entry.bothEras()).rejects.toThrow(
      /needs @cubicecho\/mcp-host and its peer @modelcontextprotocol\/client: npm install/,
    );
    await expect(entry.connectModern(emptyDoor())).rejects.toThrow(/npm install @cubicecho\/mcp-host/);
  });
});
