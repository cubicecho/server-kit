import { withDefaults } from '../settings.ts';
import { NAME_DEFAULTS, type NameSettings } from './defaults.ts';

/** What a name may look like: lowercase letters, digits, dots, dashes and underscores, starting with a letter or digit. */
export const NAME_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

/**
 * The part of a zod string schema the name rule is built from. zod's `ZodString` has it, so the kit needs no zod.
 *
 * @typeParam Schema - The schema each step returns: the caller's own, so it keeps every zod method.
 */
export interface StringSchema<Schema> {
  trim: () => Schema;
  min: (length: number, message: string) => Schema;
  max: (length: number, message: string) => Schema;
  regex: (pattern: RegExp, message: string) => Schema;
}

/**
 * Builds the schema for a name: a workspace's slug, a provider's, a server's or an agent's.
 *
 * @typeParam Schema - The caller's string schema type, such as zod's `ZodString`.
 * @param string - A fresh string schema: `z.string()`.
 * @param label - What the name names, as the messages start it ("Slug").
 * @param [overrides] - Settings that replace `NAME_DEFAULTS`.
 * @returns The schema, which trims before it checks.
 */
export function nameSchema<Schema extends StringSchema<Schema>>(
  string: StringSchema<Schema>,
  label: string,
  overrides: Partial<NameSettings> = {},
): Schema {
  const { maxLength } = withDefaults(NAME_DEFAULTS, overrides);
  return string
    .trim()
    .min(1, `${label} cannot be empty.`)
    .max(maxLength, `${label} is longer than ${maxLength} characters.`)
    .regex(
      NAME_PATTERN,
      `${label} may hold lowercase letters, digits, dots, dashes and underscores, and must start with a letter or digit.`,
    );
}
