// Every value someone might tune, as plain data. Nothing here computes, reads the environment or imports.

/** Bounds on one GraphQL operation. */
export interface OperationLimitSettings {
  /** Rows a list returns when the request names no `limit`. */
  defaultPageSize: number;
  /** The largest `limit` a request may ask for. */
  maxPageSize: number;
  /** Tokens per document, counted before it is parsed: graphql-js's validation grows with the square of its length. */
  maxTokens: number;
  /** Deepest selection accepted. */
  maxDepth: number;
  /** Aliases per operation. */
  maxAliases: number;
  /** Cost per operation. One full page of rows with about 10 fields fits. A page of full pages doesn't. */
  maxCost: number;
  /** What a field costs when nothing prices it. */
  defaultFieldCost: number;
}

/** What `useOperationLimits` and an app's `buildSchema` use when the app overrides nothing. */
export const OPERATION_LIMIT_DEFAULTS: Readonly<OperationLimitSettings> = Object.freeze({
  defaultPageSize: 50,
  maxPageSize: 500,
  maxTokens: 1000,
  maxDepth: 8,
  maxAliases: 15,
  maxCost: 10_000,
  defaultFieldCost: 1,
});
