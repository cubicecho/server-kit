import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.doUnmock('@electric-sql/pglite');
  vi.doUnmock('@cubicecho/mcp-host/testing');
  vi.resetModules();
});

describe('the testing entry', () => {
  it('loads without PGlite, which only checkPostgresVersion needs', async () => {
    vi.doMock('@electric-sql/pglite', () => {
      throw new Error('@electric-sql/pglite is not installed');
    });
    vi.resetModules();
    const entry = await import('./index.ts');
    expect(entry.checkSchemaConventions).toBeTypeOf('function');
    expect(entry.checkMcpBudget).toBeTypeOf('function');
  });

  it('loads without mcp-host, which only the era helpers load', async () => {
    vi.doMock('@cubicecho/mcp-host/testing', () => {
      throw new Error('@cubicecho/mcp-host/testing is not installed');
    });
    vi.resetModules();
    const entry = await import('./index.ts');
    expect(entry.checkSchemaConventions).toBeTypeOf('function');
    expect(entry.bothEras).toBeTypeOf('function');
  });
});
