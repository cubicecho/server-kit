import {
  type DocumentNode,
  type ExecutionArgs,
  type FragmentDefinitionNode,
  GraphQLError,
  type GraphQLSchema,
  Kind,
  Lexer,
  type ParseOptions,
  parse,
  SchemaMetaFieldDef,
  type SelectionSetNode,
  Source,
  TokenKind,
  TypeNameMetaFieldDef,
} from 'graphql';
import {
  type ComplexityEstimator,
  fieldExtensionsEstimator,
  getComplexity,
  simpleEstimator,
} from 'graphql-query-complexity';
import type { Plugin } from 'graphql-yoga';
import { withDefaults } from '../settings.ts';
import { OPERATION_LIMIT_DEFAULTS, type OperationLimitSettings } from './defaults.ts';
import { tooComplex } from './errors.ts';

/** One request's operation, as pricing needs it. */
export interface Operation {
  /** The schema it runs against. */
  schema: GraphQLSchema;
  /** The parsed, validated document. */
  document: DocumentNode;
  /** Which operation in the document runs, when it has more than one. */
  operationName?: string;
  /** Its variables, which a list's size may come from. */
  variables?: Record<string, unknown>;
}

/**
 * Prices `__typename` at nothing, since Apollo adds one to every selection.
 *
 * @param options - The field being priced.
 * @param options.field - The field.
 * @returns 0 for `__typename`, otherwise undefined, so the next estimator prices it.
 */
const typenameEstimator: ComplexityEstimator = ({ field }) =>
  field.name === TypeNameMetaFieldDef.name ? 0 : undefined;

/**
 * What graphql-query-complexity throws once it has walked `maxQueryNodes` selections (10,000), before it has a price.
 * Its class is the same as a variables error's, so only the message tells them apart.
 */
const NODE_LIMIT_MESSAGE = 'Query exceeds the maximum allowed number of nodes.';

/**
 * Prices an operation with its own variables.
 *
 * @param operation - The operation.
 * @param defaultFieldCost - What a field costs when nothing prices it.
 * @returns The cost, or 0 when the variables do not fit or no operation has the name asked for, which execution
 *   reports.
 * @throws QUERY_TOO_COMPLEX when it has too many selections to price. Fragments spread many times can make a short
 * document select a great many fields, so one too big to price is refused, never let through unpriced.
 */
function priceOf({ schema, document, operationName, variables = {} }: Operation, defaultFieldCost: number): number {
  // graphql-query-complexity reads the name of each operation it passes, and an anonymous one has none.
  const isNameMissing =
    operationName !== undefined &&
    document.definitions.some(
      (definition) => definition.kind === Kind.OPERATION_DEFINITION && definition.name?.value === operationName,
    ) === false;
  if (isNameMissing) {
    return 0;
  }
  try {
    return getComplexity({
      schema,
      query: document,
      operationName,
      variables,
      estimators: [
        typenameEstimator,
        fieldExtensionsEstimator(),
        simpleEstimator({ defaultComplexity: defaultFieldCost }),
      ],
    });
  } catch (error) {
    if (error instanceof GraphQLError && error.message === NODE_LIMIT_MESSAGE) {
      throw tooComplex('This query selects too many fields to price. Ask for fewer, or spread fragments less often.');
    }
    if (error instanceof GraphQLError) {
      return 0;
    }
    throw error;
  }
}

/** What a selection set measures, given what each named fragment it spreads measures. */
type Measure = (selectionSet: SelectionSetNode, spread: (name: string) => number) => number;

/**
 * Binds a measure to a document, reading each fragment once however often it is spread. A fragment the document
 * lacks, or one already being measured (a cycle, which validation refuses), measures nothing.
 *
 * @param document - The document, whose fragments a spread names.
 * @param measure - The measure.
 * @returns What a selection set in the document measures.
 */
function measuring(document: DocumentNode, measure: Measure): (selectionSet: SelectionSetNode) => number {
  const fragments = new Map<string, FragmentDefinitionNode>();
  for (const definition of document.definitions) {
    if (definition.kind === Kind.FRAGMENT_DEFINITION) {
      fragments.set(definition.name.value, definition);
    }
  }
  const measured = new Map<string, number>();
  const spread = (name: string): number => {
    const known = measured.get(name);
    if (known !== undefined) {
      return known;
    }
    const fragment = fragments.get(name);
    if (fragment === undefined) {
      return 0;
    }
    measured.set(name, 0);
    const value = measure(fragment.selectionSet, spread);
    measured.set(name, value);
    return value;
  };
  return (selectionSet) => measure(selectionSet, spread);
}

/**
 * How many fields deep a selection set nests. A fragment adds no level, and introspection's `__schema` counts
 * nothing, so a client's schema fetch is held only by the introspection gate.
 *
 * @param selectionSet - The selection set.
 * @param spread - What a named fragment measures.
 * @returns The depth.
 */
const depthOf: Measure = (selectionSet, spread) => {
  let depth = 0;
  for (const selection of selectionSet.selections) {
    if (selection.kind === Kind.FIELD) {
      if (selection.name.value !== SchemaMetaFieldDef.name) {
        depth = Math.max(depth, 1 + (selection.selectionSet ? depthOf(selection.selectionSet, spread) : 0));
      }
    } else if (selection.kind === Kind.INLINE_FRAGMENT) {
      depth = Math.max(depth, depthOf(selection.selectionSet, spread));
    } else {
      depth = Math.max(depth, spread(selection.name.value));
    }
  }
  return depth;
};

/**
 * How many aliases a selection set uses, counting a fragment's each time it is spread. An alias of the `__typename`
 * field is free, since clients add them; another field aliased `__typename` is not.
 *
 * @param selectionSet - The selection set.
 * @param spread - What a named fragment measures.
 * @returns The count.
 */
const aliasesOf: Measure = (selectionSet, spread) => {
  let aliases = 0;
  for (const selection of selectionSet.selections) {
    if (selection.kind === Kind.FIELD) {
      // Only the field itself is free: any other field may be aliased __typename.
      const isFree = selection.name.value === TypeNameMetaFieldDef.name;
      if (selection.alias !== undefined && isFree === false) {
        aliases++;
      }
      if (selection.selectionSet) {
        aliases += aliasesOf(selection.selectionSet, spread);
      }
    } else if (selection.kind === Kind.INLINE_FRAGMENT) {
      aliases += aliasesOf(selection.selectionSet, spread);
    } else {
      aliases += spread(selection.name.value);
    }
  }
  return aliases;
};

/**
 * Refuses a document with more than `maxTokens` tokens. It reads no further than one past the limit, so a long
 * document costs no more than a short one. A malformed one is left for the parse to report.
 *
 * @param source - The document.
 * @param maxTokens - The most tokens it may have.
 * @throws QUERY_TOO_COMPLEX when it has more.
 */
function assertFewTokens(source: string | Source, maxTokens: number): void {
  const lexer = new Lexer(typeof source === 'string' ? new Source(source) : source);
  try {
    for (let count = 0; lexer.advance().kind !== TokenKind.EOF; count++) {
      if (count === maxTokens) {
        throw tooComplex(`A query may have at most ${maxTokens} tokens.`);
      }
    }
  } catch (error) {
    const isSyntaxError = error instanceof GraphQLError && error.extensions.code === undefined;
    if (isSyntaxError === false) {
      throw error;
    }
  }
}

/**
 * Parses a document, refusing it first when it has more than `maxTokens` tokens: validation's cost grows with the
 * square of a document's length, and the parse is unbounded. For a door that doesn't go through Yoga.
 *
 * @param source - The document.
 * @param [overrides] - Bounds that replace the defaults. Only `maxTokens` is read.
 * @param [options] - graphql-js's parse options.
 * @returns The parsed document.
 * @throws QUERY_TOO_COMPLEX when it has more than `maxTokens` tokens. A malformed one throws graphql-js's syntax error,
 * as `parse` does.
 */
export function parseWithinLimits(
  source: string | Source,
  overrides: Partial<OperationLimitSettings> = {},
  options?: ParseOptions,
): DocumentNode {
  assertFewTokens(source, withDefaults(OPERATION_LIMIT_DEFAULTS, overrides).maxTokens);
  return parse(source, options);
}

/**
 * Holds an operation to the limits.
 *
 * @param operation - The validated operation.
 * @param [overrides] - Bounds that replace the defaults.
 * @throws QUERY_TOO_COMPLEX when it is too deep, too aliased or too costly.
 */
export function assertWithinLimits(operation: Operation, overrides: Partial<OperationLimitSettings> = {}): void {
  const { maxDepth, maxAliases, maxCost, defaultFieldCost } = withDefaults(OPERATION_LIMIT_DEFAULTS, overrides);
  // Every operation in the document, not only the one that runs, so a document is refused whichever is named.
  const depthIn = measuring(operation.document, depthOf);
  const aliasesIn = measuring(operation.document, aliasesOf);
  for (const definition of operation.document.definitions) {
    if (definition.kind !== Kind.OPERATION_DEFINITION) {
      continue;
    }
    if (depthIn(definition.selectionSet) > maxDepth) {
      throw tooComplex(`A query may nest at most ${maxDepth} levels deep.`);
    }
    if (aliasesIn(definition.selectionSet) > maxAliases) {
      throw tooComplex(`A query may use at most ${maxAliases} aliases.`);
    }
  }
  const cost = priceOf(operation, defaultFieldCost);
  if (cost > maxCost) {
    throw tooComplex(`This query costs ${cost}; the most one may cost is ${maxCost}. Ask for fewer rows.`);
  }
}

/**
 * The Yoga plugin that holds every operation, subscriptions included, to the limits before it runs. The token limit
 * is held before the document is parsed, and the others once it has been validated. The token limit is held again at
 * the parse, for a door that never hands Yoga params, such as graphql-ws through `yoga.getEnveloped()`.
 *
 * @param [overrides] - Bounds that replace the defaults.
 * @returns The plugin, for `createYoga({ plugins })`.
 */
export function useOperationLimits(overrides: Partial<OperationLimitSettings> = {}): Plugin {
  const check = ({ args }: { args: ExecutionArgs }): void =>
    assertWithinLimits(
      {
        schema: args.schema,
        document: args.document,
        operationName: args.operationName ?? undefined,
        variables: args.variableValues ?? undefined,
      },
      overrides,
    );
  const { maxTokens } = withDefaults(OPERATION_LIMIT_DEFAULTS, overrides);
  return {
    // Before the parse, not in it: Yoga answers an error thrown while parsing with 200 to an `application/json` client.
    onParams: ({ params }) => {
      if (typeof params.query === 'string') {
        assertFewTokens(params.query, maxTokens);
      }
    },
    onParse: ({ params }) => {
      assertFewTokens(params.source, maxTokens);
    },
    onExecute: check,
    onSubscribe: check,
  };
}
