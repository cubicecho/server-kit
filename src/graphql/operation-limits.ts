import { maxAliasesRule } from '@escape.tech/graphql-armor-max-aliases';
import { maxDepthRule } from '@escape.tech/graphql-armor-max-depth';
import {
  type DocumentNode,
  type ExecutionArgs,
  GraphQLError,
  type GraphQLSchema,
  Lexer,
  type ParseOptions,
  parse,
  Source,
  TokenKind,
  TypeNameMetaFieldDef,
  validate,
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
 * @returns The cost, or 0 when the variables do not fit, which execution reports.
 * @throws QUERY_TOO_COMPLEX when it has too many selections to price. Fragments spread many times can make a short
 * document select a great many fields, so one too big to price is refused, never let through unpriced.
 */
function priceOf({ schema, document, operationName, variables = {} }: Operation, defaultFieldCost: number): number {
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
  // Armor's own error has no code, so each rule throws ours in its place.
  const refuse = (message: string) => () => {
    throw tooComplex(message);
  };
  validate(operation.schema, operation.document, [
    maxDepthRule({
      n: maxDepth,
      flattenFragments: true,
      propagateOnRejection: false,
      onReject: [refuse(`A query may nest at most ${maxDepth} levels deep.`)],
    }),
    maxAliasesRule({
      n: maxAliases,
      propagateOnRejection: false,
      onReject: [refuse(`A query may use at most ${maxAliases} aliases.`)],
    }),
  ]);
  const cost = priceOf(operation, defaultFieldCost);
  if (cost > maxCost) {
    throw tooComplex(`This query costs ${cost}; the most one may cost is ${maxCost}. Ask for fewer rows.`);
  }
}

/**
 * The Yoga plugin that holds every operation, subscriptions included, to the limits before it runs. The token limit
 * is held before the document is parsed, and the others once it has been validated.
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
    onExecute: check,
    onSubscribe: check,
  };
}
