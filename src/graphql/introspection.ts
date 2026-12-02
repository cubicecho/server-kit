import { GraphQLError, NoSchemaIntrospectionCustomRule } from 'graphql';
import type { Plugin, PromiseOrValue } from 'graphql-yoga';

/** What a gate is given to decide who may introspect. */
export interface IntrospectionGateOptions<TServerContext> {
  /**
   * Whether this request may introspect. Asked only for a document that could, and once per request.
   * Leave it out and nobody may. Anything it throws fails the request, so return false for a caller it refuses.
   */
  allow?: (request: Request, serverContext: TServerContext) => PromiseOrValue<boolean>;
  /**
   * Whether a request not let in still reads graphql-js's "Did you mean" hints, which name fields. Off by default.
   * Only a document that could introspect is let in, so with it off a typo gets no hint from anyone.
   */
  suggestions?: boolean;
}

/** A document that could introspect. A field name can't be escaped, so this text is in every one that does. */
const INTROSPECTION = /\b__(?:schema|type)\b/;

/** graphql-js's hint, always the end of its message. */
const SUGGESTION = / Did you mean .*\?$/s;

/**
 * Takes the hint off a validation error, keeping where it points.
 *
 * @param error - A validation error.
 * @returns The error, or a copy without its hint.
 */
function withoutSuggestion(error: Error): Error {
  if (error instanceof GraphQLError === false) {
    return error;
  }
  const message = error.message.replace(SUGGESTION, '');
  if (message === error.message) {
    return error;
  }
  return new GraphQLError(message, {
    nodes: error.nodes,
    source: error.source,
    positions: error.positions,
    path: error.path,
    originalError: error.originalError,
    extensions: error.extensions,
  });
}

/**
 * The Yoga plugin that refuses introspection to everyone `allow` does not let in, so a production server does not
 * hand its schema to whoever asks.
 *
 * @typeParam TServerContext - What the server hands Yoga, such as Express's `req`.
 * @param [options] - Who may introspect, and whether a refused caller reads hints.
 * @returns The plugin, for `createYoga({ plugins })`.
 *
 * @remarks
 * Validation is synchronous and deciding may not be, so `allow` is asked while the request's parameters are read.
 * It fails closed: every request not let in is refused, including one with no query text (a persisted operation) or
 * one that never had its parameters read (a WebSocket). `__typename` is everyone's.
 */
export function useIntrospectionGate<TServerContext extends object = Record<string, unknown>>(
  options: IntrospectionGateOptions<TServerContext> = {},
): Plugin<object, TServerContext> {
  const { allow, suggestions = false } = options;
  const admitted = new WeakSet<Request>();
  return {
    onParams: async ({ params, request, context }) => {
      if (allow === undefined || INTROSPECTION.test(params.query ?? '') === false) {
        return;
      }
      if (await allow(request, context)) {
        admitted.add(request);
      }
    },
    onValidate: ({ context, addValidationRule }) => {
      // Yoga keys its validation cache on the rules, so a person's cached answer is never a refused caller's.
      // A WebSocket operation has no request, so it is never admitted.
      const request: Request | undefined = context.request;
      if (request !== undefined && admitted.has(request)) {
        return;
      }
      addValidationRule(NoSchemaIntrospectionCustomRule);
      if (suggestions) {
        return;
      }
      return ({ result, setResult }) => {
        if (result.length > 0) {
          setResult(result.map(withoutSuggestion));
        }
      };
    },
  };
}
