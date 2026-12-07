import { GraphQLError, NoSchemaIntrospectionCustomRule } from 'graphql';
import { handleStreamOrSingleExecutionResult, type Plugin, type PromiseOrValue } from 'graphql-yoga';

/** What a gate is given to decide who may introspect. */
export interface IntrospectionGateOptions<TServerContext> {
  /**
   * Whether this request may introspect. Asked only for a document that could, and once per request.
   * Leave it out and nobody may. Anything it throws fails the request, so return false for a caller it refuses.
   */
  allow?: (request: Request, serverContext: TServerContext) => PromiseOrValue<boolean>;
  /**
   * Whether a request not let in still reads graphql-js's "Did you mean" hints, which name fields, enum values and
   * input fields, from validation and from coercing variables. Off by default. Only a document that could introspect
   * is let in, so with it off a typo gets no hint from anyone.
   */
  suggestions?: boolean;
}

/** A document that could introspect. A field name can't be escaped, so this text is in every one that does. */
const INTROSPECTION = /\b__(?:schema|type)\b/;

/**
 * graphql-js's hint. A name never holds a `?`, so the first one ends it. It may be followed by more of the message,
 * as a variable's `Found: …` is.
 */
const SUGGESTION = / Did you mean [^?]*\?/g;

/**
 * Takes the hint off an error, keeping where it points.
 *
 * @param error - An error from validation or execution.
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
 * one that never had its parameters read (a WebSocket). `__typename` is everyone's. Hints are taken off the errors of
 * validation and of execution, where variables are coerced.
 */
export function useIntrospectionGate<TServerContext extends object = Record<string, unknown>>(
  options: IntrospectionGateOptions<TServerContext> = {},
): Plugin<object, TServerContext> {
  const { allow, suggestions = false } = options;
  const admitted = new WeakSet<Request>();
  // A WebSocket operation has no request, so it is never admitted.
  const isAdmitted = (request: Request | undefined): boolean => request !== undefined && admitted.has(request);
  const isHinted = (request: Request | undefined): boolean => suggestions || isAdmitted(request);
  // Coercing variables happens in execution, after validation, and its errors carry hints too.
  const withoutHints = (request: Request | undefined) => {
    if (isHinted(request)) {
      return undefined;
    }
    return {
      onExecuteDone: (payload: Parameters<typeof handleStreamOrSingleExecutionResult>[0]) =>
        handleStreamOrSingleExecutionResult(payload, ({ result, setResult }) => {
          if (result.errors !== undefined && result.errors.length > 0) {
            setResult({ ...result, errors: result.errors.map(withoutSuggestion) });
          }
        }),
    };
  };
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
      const request: Request | undefined = context.request;
      if (isAdmitted(request)) {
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
    onExecute: ({ args }) => withoutHints(args.contextValue.request),
    onSubscribe: ({ args }) => {
      const hooks = withoutHints(args.contextValue.request);
      return hooks && { onSubscribeResult: hooks.onExecuteDone };
    },
  };
}
