import { badInput } from './errors.ts';

/** What the caller reads when a schema refuses a value and says nothing of its own. */
const INVALID = 'That input is not valid.';

/** One thing a schema found wrong with a value. */
export interface Issue {
  /** What is wrong, for a person to read. */
  message: string;
  /** Where in the value it is, outermost key first. Empty, or missing, for the value itself. */
  path?: readonly PropertyKey[];
}

/**
 * A zod schema, by the one method used here.
 *
 * @typeParam Output - What it parses to.
 */
export interface Parser<Output> {
  safeParse: (
    value: unknown,
  ) => { success: true; data: Output } | { success: false; error: { issues: readonly Issue[] } };
}

/**
 * Names an issue by where it is: `transport.url: Invalid URL`, or the message alone for the value itself.
 *
 * @param issue - The issue.
 * @returns Its path and message.
 */
function describe({ message, path = [] }: Issue): string {
  return path.length === 0 ? message : `${path.map(String).join('.')}: ${message}`;
}

/**
 * Parses with zod, turning a failure into BAD_USER_INPUT.
 *
 * @typeParam Output - What the schema parses to.
 * @param schema - The zod schema.
 * @param value - Untrusted input.
 * @param [label] - What the value is, such as "Install": the message then reads `Install is invalid (…).`
 * @returns The parsed value.
 * @throws BAD_USER_INPUT naming the first issue's path and message, with every issue in `extensions.detail`, one
 * `path: message` each, joined with "; ".
 */
export function parseOrThrow<Output>(schema: Parser<Output>, value: unknown, label?: string): Output {
  const result = schema.safeParse(value);
  if (result.success) {
    return result.data;
  }
  const described = result.error.issues.map(describe);
  const first = described[0] ?? INVALID;
  const message = label === undefined ? first : `${label} is invalid (${first.replace(/\.$/, '')}).`;
  throw badInput(message, described.join('; '));
}
