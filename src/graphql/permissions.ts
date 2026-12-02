import type { GraphQLError, GraphQLResolveInfo } from 'graphql';
import { forbidden } from './errors.ts';

/**
 * Refuses a field a permission rule denied, naming it, so a client can tell which call to stop making.
 *
 * @param _original - What the rule threw, if anything. Never shown: it may hold the rule's internals.
 * @param _parent - The parent value.
 * @param _args - The field's arguments.
 * @param _context - The request's context.
 * @param info - Where the field is.
 * @returns `FORBIDDEN`, as `Not allowed to call Type.field.`
 *
 * @remarks
 * For graphql-casl's `applyPermissions(schema, permissions, { fallbackError: refuseField })`. A denial that names its
 * own error keeps it.
 */
export function refuseField(
  _original: unknown,
  _parent: unknown,
  _args: unknown,
  _context: unknown,
  info: GraphQLResolveInfo,
): GraphQLError {
  return forbidden(`Not allowed to call ${info.parentType.name}.${info.fieldName}.`);
}
