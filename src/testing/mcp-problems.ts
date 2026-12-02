import { MCP_DEFAULTS, type McpSettings } from '../mcp/defaults.ts';
import { withDefaults } from '../settings.ts';

/** A tool as `tools/list` answers it. */
export interface ListedTool {
  /** The tool's name. */
  name: string;
}

/**
 * Measures a tool listing against the size budgets.
 *
 * @param tools - The tools, as a client was answered them.
 * @param [overrides] - Budgets that replace the defaults.
 * @returns What is over.
 */
export function mcpProblems(
  tools: readonly ListedTool[],
  overrides: Partial<Pick<McpSettings, 'maxToolSchemaChars' | 'maxToolListChars'>> = {},
): string[] {
  const { maxToolSchemaChars, maxToolListChars } = withDefaults(MCP_DEFAULTS, overrides);
  if (tools.length === 0) {
    return ['the listing has no tools'];
  }
  const large = tools
    .map((tool) => ({ name: tool.name, size: JSON.stringify(tool).length }))
    .filter(({ size }) => size > maxToolSchemaChars)
    .map(({ name, size }) => `${name} is ${size} characters, and ${maxToolSchemaChars} is the most for one tool`);
  const total = JSON.stringify({ tools }).length;
  const isOver = total > maxToolListChars;
  return isOver
    ? [...large, `the listing is ${total} characters, and ${maxToolListChars} is the most for all of them`]
    : large;
}
