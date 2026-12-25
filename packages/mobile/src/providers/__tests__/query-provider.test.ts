import { afterEach, describe, expect, it, vi } from 'vitest';

// query-provider now wires React Query to RN connectivity/lifecycle, so it
// imports `react-native` (AppState/Platform). The real entry is Flow source
// Rolldown can't parse — stub the two members it touches. NetInfo is aliased to
// a stub in vite.config.ts.
vi.mock('react-native', () => ({
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: 'ios' },
}));

import { createQueryClient, reportMutationFailure, reportQueryFailure } from '../query-provider';
import { reportHandledError } from '../../lib/error-reporting';

// The global caches are the whole point — a query/mutation failure anywhere in
// the app must reach error tracking once retries are exhausted. The cache
// onError handlers delegate to these reporters, so testing them covers the
// key serialization + tags without running the fetch/retry loop.
vi.mock('../../lib/error-reporting', () => ({
  reportHandledError: vi.fn(),
}));

const mockedReport = vi.mocked(reportHandledError);

afterEach(() => {
  mockedReport.mockClear();
});

describe('reportQueryFailure', () => {
  const keyOf = (queryKey: unknown): unknown => {
    reportQueryFailure(new Error('boom'), queryKey);
    const { queryKey: said, ...others } = mockedReport.mock.calls.at(-1)?.[1]?.extra ?? {};
    // Not the hash either: React Query makes it of the whole key.
    expect(others).toEqual({});
    return JSON.parse(String(said));
  };

  it('reports with the name of the query', () => {
    const error = new Error('query boom');
    reportQueryFailure(error, ['discoverPlaylists']);
    expect(mockedReport).toHaveBeenCalledWith(error, {
      tags: { source: 'react-query', kind: 'query' },
      extra: { queryKey: '["discoverPlaylists"]' },
    });
  });

  it('says the board and the shape of the rest, never who or where or what they typed', () => {
    const input = {
      boardName: 'kilter',
      name: 'my project',
      near: { latitude: -33.9, longitude: 151.2 },
      onlyMine: true,
      holds: ['h1', 'h2'],
      byClimber: { 'a1b2-c3': 4 },
    };
    expect(keyOf(['searchClimbs', input, 'user-1', 40, null, undefined])).toEqual([
      'searchClimbs',
      {
        boardName: 'kilter',
        name: '<string>',
        near: { latitude: '<number>', longitude: '<number>' },
        onlyMine: '<boolean>',
        holds: '<list>',
        byClimber: { '<id>': '<number>' },
      },
      '<string>',
      '<number>',
      null,
      '<undefined>',
    ]);
    expect(keyOf([{ boardName: 'kilter', climber: 'user-1' }, 'user-1'])).toEqual([
      { boardName: 'kilter', climber: '<string>' },
      '<string>',
    ]);
  });

  it('still reports the error when the key cannot be read', () => {
    const error = new Error('boom');
    const key = Object.defineProperty({}, 'id', { enumerable: true, get: () => expect.fail('user-1') });
    reportQueryFailure(error, ['profile', key]);
    expect(mockedReport.mock.calls[0]).toEqual([
      error,
      expect.objectContaining({ extra: { queryKey: '<unreadable>' } }),
    ]);
  });

  it('is what the app reports for a query that failed', async () => {
    const client = createQueryClient();
    const queryFn = () => Promise.reject(new Error('boom'));
    await client.fetchQuery({ queryKey: ['profile', 'user-1'], queryFn, retry: false }).catch(() => {});
    expect(mockedReport.mock.calls[0]?.[1]?.extra).toEqual({ queryKey: '["profile","<string>"]' });
  });
});

describe('reportMutationFailure', () => {
  it('reports with the name of the mutation', () => {
    const error = new Error('mutation boom');
    reportMutationFailure(error, ['setSprayWallTrainingConsent', 'wall-1']);
    expect(mockedReport).toHaveBeenCalledWith(error, {
      tags: { source: 'react-query', kind: 'mutation' },
      extra: { mutationKey: '["setSprayWallTrainingConsent","<string>"]' },
    });
  });

  it('reports a keyless mutation with a null mutationKey', () => {
    const error = new Error('keyless');
    reportMutationFailure(error, undefined);
    expect(mockedReport).toHaveBeenCalledWith(error, {
      tags: { source: 'react-query', kind: 'mutation' },
      extra: { mutationKey: null },
    });
  });
});

describe('createQueryClient default retry', () => {
  // Retrying a RATE_LIMITED response only hammers the already-throttled
  // endpoint harder (#3285), so it must never retry regardless of failureCount;
  // everything else keeps the previous retry-up-to-2-times behavior.
  it('never retries a RATE_LIMITED GraphQL rejection', () => {
    const retry = createQueryClient().getDefaultOptions().queries?.retry;
    if (typeof retry !== 'function') {
      throw new Error('expected retry to be a function');
    }
    const rateLimited = Object.assign(new Error('Rate limit exceeded. Try again in 7 seconds.'), {
      response: {
        status: 200,
        errors: [{ message: 'Rate limit exceeded.', extensions: { code: 'RATE_LIMITED', retryAfterSeconds: 7 } }],
      },
    });
    expect(retry(0, rateLimited)).toBe(false);
  });

  it('never retries a GRAPHQL_VALIDATION_FAILED rejection (schema mismatch, #5370)', () => {
    const retry = createQueryClient().getDefaultOptions().queries?.retry;
    if (typeof retry !== 'function') {
      throw new Error('expected retry to be a function');
    }
    const validationFailed = Object.assign(new Error('Cannot query field "layoutId" on type "Board".'), {
      response: {
        status: 400,
        errors: [
          {
            message: 'Cannot query field "layoutId" on type "Board".',
            extensions: { code: 'GRAPHQL_VALIDATION_FAILED', http: { status: 400 } },
          },
        ],
      },
    });
    expect(retry(0, validationFailed)).toBe(false);
  });

  it('retries an ordinary error up to 2 times, matching the previous retry: 2 behavior', () => {
    const retry = createQueryClient().getDefaultOptions().queries?.retry;
    if (typeof retry !== 'function') {
      throw new Error('expected retry to be a function');
    }
    const plainError = new Error('boom');
    expect(retry(0, plainError)).toBe(true);
    expect(retry(1, plainError)).toBe(true);
    expect(retry(2, plainError)).toBe(false);
  });
});
