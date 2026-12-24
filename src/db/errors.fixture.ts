import { DrizzleQueryError } from 'drizzle-orm/errors';

/**
 * An error as a driver throws one, with its code.
 *
 * @param code - A SQLSTATE such as `57P03`, or a Node code such as `ECONNREFUSED`.
 * @returns The error, its message the code.
 */
export function coded(code: string): Error & { code: string } {
  return Object.assign(new Error(code), { code });
}

/** A server that accepts a connection and then hangs up, as each driver reports it through Drizzle. */
export const hangUps = [
  {
    driver: 'postgres-js',
    reason: 'CONNECTION_CLOSED',
    fields: { reason: 'CONNECTION_CLOSED', code: 'CONNECTION_CLOSED' },
    error: new DrizzleQueryError('select 1', [], coded('CONNECTION_CLOSED')),
  },
  {
    driver: 'node-postgres',
    reason: 'Connection terminated unexpectedly',
    fields: { reason: 'Connection terminated unexpectedly' },
    error: new DrizzleQueryError('select 1', [], new Error('Connection terminated unexpectedly')),
  },
];
