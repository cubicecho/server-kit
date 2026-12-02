import { applyPermissions, deny } from '@vantreeseba/graphql-casl';
import { graphql } from 'graphql';
import { createSchema } from 'graphql-yoga';
import { describe, expect, it } from 'vitest';
import { ErrorCode, refuseField } from './index.ts';

describe('refuseField', () => {
  it('refuses a denied field as FORBIDDEN, naming it, through graphql-casl', async () => {
    const schema = applyPermissions(
      createSchema({
        typeDefs: 'type Query { open: String, secrets: String }',
        resolvers: { Query: { open: () => 'yes', secrets: () => 'no' } },
      }),
      { Query: { secrets: deny } },
      { fallbackError: refuseField },
    );
    const { data, errors } = await graphql({ schema, source: '{ open secrets }' });
    expect(data).toEqual({ open: 'yes', secrets: null });
    expect(errors?.[0]?.message).toBe('Not allowed to call Query.secrets.');
    expect(errors?.[0]?.extensions.code).toBe(ErrorCode.Forbidden);
  });
});
