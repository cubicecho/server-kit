import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { NAME_DEFAULTS, nameSchema } from './index.ts';

describe('nameSchema', () => {
  it('trims, then takes lowercase letters, digits, dots, dashes and underscores', () => {
    expect(nameSchema(z.string(), 'Slug').parse('  my-agent_2.v1 ')).toBe('my-agent_2.v1');
  });

  it('names what it checks in every refusal', () => {
    const slug = nameSchema(z.string(), 'Slug');
    const refusal = (value: string) => slug.safeParse(value).error?.issues[0]?.message;
    expect(refusal('   ')).toBe('Slug cannot be empty.');
    expect(refusal('a'.repeat(NAME_DEFAULTS.maxLength + 1))).toBe(
      `Slug is longer than ${NAME_DEFAULTS.maxLength} characters.`,
    );
    expect(refusal('-dash')).toMatch(/^Slug may hold lowercase letters/);
    expect(refusal('Upper')).toMatch(/^Slug may hold lowercase letters/);
  });

  it('takes another length', () => {
    expect(nameSchema(z.string(), 'Name', { maxLength: 3 }).safeParse('abcd').success).toBe(false);
  });

  it("keeps the caller's zod schema, so it can be refined and nested", () => {
    const worker = z.object({ name: nameSchema(z.string(), 'Name').refine((name) => name !== 'local') });
    expect(worker.safeParse({ name: 'local' }).success).toBe(false);
    expect(worker.parse({ name: 'w1' })).toEqual({ name: 'w1' });
  });
});
