import { describe, expect, it } from 'vitest';
import { checkMcpBudget, mcpProblems } from './index.ts';

/**
 * A listed tool of about a given size.
 *
 * @param name - Its name.
 * @param size - How long its description is.
 * @returns The tool.
 */
const tool = (name: string, size: number) => ({ name, description: 'x'.repeat(size) });

describe('mcpProblems', () => {
  it('accepts a listing within both budgets', () => {
    expect(mcpProblems([tool('a', 10)])).toEqual([]);
  });

  it('names a tool that is too large', () => {
    expect(mcpProblems([tool('a', 10), tool('b', 200)], { maxToolSchemaChars: 100 })).toEqual([
      expect.stringMatching(/^b is \d+ characters, and 100/),
    ]);
  });

  it('measures the whole listing too', () => {
    const problems = mcpProblems([tool('a', 60), tool('b', 60)], { maxToolListChars: 100 });
    expect(problems).toEqual([expect.stringMatching(/^the listing is \d+ characters, and 100/)]);
  });

  it('does not pass an empty listing', () => {
    expect(mcpProblems([])).toEqual(['the listing has no tools']);
  });
});

checkMcpBudget(async () => [tool('a', 10)]);
