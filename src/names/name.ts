import { type ZodString, z } from 'zod';
import { withDefaults } from '../settings.ts';
import { NAME_DEFAULTS, type NameSettings } from './defaults.ts';

/** What a name may look like: lowercase letters, digits, dots, dashes and underscores, starting with a letter or digit. */
export const NAME_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

/**
 * Builds the schema for a name: a workspace's slug, a provider's, a server's or an agent's.
 *
 * @param label - What the name names, as the messages start it ("Slug").
 * @param [overrides] - Settings that replace `NAME_DEFAULTS`.
 * @returns The zod schema, which trims before it checks.
 */
export function nameSchema(label: string, overrides: Partial<NameSettings> = {}): ZodString {
  const { maxLength } = withDefaults(NAME_DEFAULTS, overrides);
  return z
    .string()
    .trim()
    .min(1, `${label} cannot be empty.`)
    .max(maxLength, `${label} is longer than ${maxLength} characters.`)
    .regex(
      NAME_PATTERN,
      `${label} may hold lowercase letters, digits, dots, dashes and underscores, and must start with a letter or digit.`,
    );
}
