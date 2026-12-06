// Types only: an entry that imports graphql-mcp at load makes every server install it, even one with only a stateless
// door. The literals below are its enums' values, held to them by the types.
import type { HttpHandlerOptions, MutationHints, NullBranches, OperationKind } from '@cubicecho/graphql-mcp';
import { type GraphQLInputField, type GraphQLInputObjectType, getNamedType } from 'graphql';
import { MCP_DEFAULTS, type McpSettings } from './defaults.ts';

/** How drizzle-graphql ends the names of a table's filter and order types. */
const TABLE_INPUTS = ['Filters', 'OrderBy'];
/** How it ends a to-many relation filter's. */
const LIST_RELATION_FILTER = 'ListRelationFilter';
/** `MutationHints.byName`. */
const HINTS_BY_NAME: MutationHints = 'byName';
/** `OperationKind.query`. */
const QUERY: OperationKind = 'query';
/** `NullBranches.never` and `NullBranches.always`. */
const NULL_NEVER: NullBranches = 'never';
const NULL_ALWAYS: NullBranches = 'always';

/** What an app says about its tools. */
export interface ToolOptions extends Partial<Pick<McpSettings, 'selectionDepth'>> {
  /**
   * A line of orientation for a tool, by its MCP name (`create_task`). Generated fields only describe themselves as "the
   * `tasks` query". Other tools are named in it by their MCP names too.
   */
  hints?: Readonly<Record<string, string>>;
}

/** The part of graphql-mcp's options that is the same for every schema drizzle-graphql generates. */
export type SharedToolOptions = Required<
  Pick<HttpHandlerOptions, 'selectionDepth' | 'mutationHints' | 'nullBranches' | 'inputField' | 'decorate'>
>;

/**
 * Builds the options that keep a generated schema's tools small enough to list. Spread them before the app's own.
 *
 * @param [options] - The app's hints, and the depth when it is not the default.
 * @returns Options for `createHttpHandler` or `createServerFactory`.
 */
export function toolOptions({
  hints = {},
  selectionDepth = MCP_DEFAULTS.selectionDepth,
}: ToolOptions = {}): SharedToolOptions {
  return {
    selectionDepth,
    // Read-only and destructive hints, from the create, update and delete prefixes.
    mutationHints: HINTS_BY_NAME,
    // An explicit null on a write is how a model says "clear". On a filter it means nothing and costs bytes.
    nullBranches: (_field, kind) => (kind === QUERY ? NULL_NEVER : NULL_ALWAYS),
    inputField: isOwnColumn,
    decorate: ({ name, description }) => {
      const hint = Object.hasOwn(hints, name) ? hints[name] : undefined;
      return { description: hint === undefined ? description : `${hint}\n\n${description}` };
    },
  };
}

/**
 * Says whether an input field stays in a tool's schema.
 *
 * @param field - A field of a generated input type.
 * @param parent - The type it is a field of.
 * @returns false for a filter or order on another table, which pulls in that table's whole type, and its relations'.
 */
function isOwnColumn(field: GraphQLInputField, parent: GraphQLInputObjectType): boolean {
  const { name } = getNamedType(field.type);
  const isTableInput = TABLE_INPUTS.some((suffix) => name.endsWith(suffix));
  const isAnotherTable = isTableInput && name !== parent.name;
  const isRelation = isAnotherTable || name.endsWith(LIST_RELATION_FILTER);
  return isRelation === false;
}
