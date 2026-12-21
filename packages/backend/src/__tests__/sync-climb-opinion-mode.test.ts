import { createRequire } from 'node:module';
import type * as GraphQLModule from 'graphql';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { schema } from '../graphql';

// Use the same GraphQL module instance as the executable schema.
const { execute, parse } = createRequire(import.meta.url)('graphql') as typeof GraphQLModule;
const document = parse(`
  query OpinionPull {
    climbOpinionReadsEnabled
    syncClimbOpinions {
      documents
      hasMore
    }
  }
`);

describe('opinion sync mode', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['off', false],
    ['write', false],
    ['read', true],
  ] as const)('identifies %s even when a page is empty', async (mode, enabled) => {
    vi.stubEnv('BOARDSESH_CLIMB_OPINIONS', mode);
    const result = await execute({
      schema,
      document,
      contextValue: { connectionId: 'test-mode', isAuthenticated: true, userId: 'opinion-sync-empty-user' },
    });
    expect(result.errors ?? []).toEqual([]);
    expect(result.data).toEqual({
      climbOpinionReadsEnabled: enabled,
      syncClimbOpinions: { documents: [], hasMore: false },
    });
  });

  it('requires an authenticated account even when opinions are disabled', async () => {
    vi.stubEnv('BOARDSESH_CLIMB_OPINIONS', 'off');
    const result = await execute({
      schema,
      document: parse('{ climbOpinionReadsEnabled }'),
      contextValue: { connectionId: 'test-mode', isAuthenticated: false },
    });
    expect(result.errors).toHaveLength(1);
    expect(result.data).toBeNull();
  });
});
