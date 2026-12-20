import { getClimbSearchAdmission } from '@boardsesh/db/client';
import { ReadObservation } from '@boardsesh/db/client/read-observation';
import { resetClimbPopularityReadinessForTests } from '@boardsesh/db/queries';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { searchPressure } from '../db/search-transactions';
import { searchClimbs } from '../db/queries/climbs';
import { climbFieldResolvers } from '../graphql/resolvers/climbs/field-resolvers';
import type { ClimbSearchContext } from '../graphql/resolvers/shared/types';
import { createYogaInstance } from '../graphql/yoga';
import { searchCache } from '../services/search-cache';
import { logger } from '../utils/logger';

const yoga = createYogaInstance();

function requestSearch(signal?: AbortSignal) {
  return yoga.fetch('http://localhost/graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/graphql-response+json' },
    body: JSON.stringify({
      query: `query Search {
        searchClimbs(input: { boardName: "moonboard", layoutId: 1, sizeId: 1, setIds: "1", angle: 40 }) {
          climbs { uuid }
          hasMore
          totalCount
        }
      }`,
    }),
    signal,
  });
}

function occupySearchSlots() {
  const admission = getClimbSearchAdmission();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const holders = Array.from({ length: admission.limit ?? 0 }, () => admission.run(() => held));
  return async () => {
    release();
    await Promise.all(holders);
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  expect(searchPressure()).toMatchObject({ queued: 0, waiting: 0, acquired: 0 });
});

describe('GraphQL climb search under load', () => {
  it('keeps a cold popular-sort readiness check behind admission', async () => {
    resetClimbPopularityReadinessForTests();
    const reads = new ReadObservation(() => {});
    const finish = occupySearchSlots();
    const controller = new AbortController();
    const pending = reads.run(() =>
      searchClimbs(
        { board_name: 'kilter', layout_id: 1, size_id: 7, set_ids: [1, 2], angle: 40 },
        { page: 0, pageSize: 10, sortBy: 'popular', sortOrder: 'desc' },
        undefined,
        controller.signal,
      ),
    );
    try {
      await vi.waitFor(() => expect(searchPressure().queued).toBe(1));
      controller.abort();
      await expect(pending).rejects.toMatchObject({ reason: 'cancelled' });
      expect(reads.snapshot().attempts).toBe(0);
    } finally {
      await finish();
    }
  });

  it('discards the page and count when the HTTP caller disconnects in the queue', async () => {
    const finish = occupySearchSlots();
    const controller = new AbortController();
    const response = Promise.resolve(requestSearch(controller.signal)).catch(() => undefined);
    try {
      await vi.waitFor(() => expect(searchPressure().queued).toBe(2));
      controller.abort();
      await vi.waitFor(() => expect(searchPressure().queued).toBe(0));
      await response;
    } finally {
      await finish();
      await response;
    }
  });

  it('returns a retryable error instead of an empty list, then recovers', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
    const finish = occupySearchSlots();
    try {
      const response = await requestSearch();
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({
        errors: [
          expect.objectContaining({
            extensions: expect.objectContaining({ code: 'SERVICE_UNAVAILABLE', retryAfterSeconds: 1 }),
          }),
        ],
      });
      await vi.waitFor(() => expect(searchPressure().queued).toBe(0));
      for (const operation of ['searchClimbs', 'countClimbs']) {
        expect(warn).toHaveBeenCalledWith(
          '[climbSearch] admission refused',
          expect.objectContaining({
            operation,
            reason: 'timeout',
            acquired: 0,
            waiting: 0,
          }),
        );
      }
    } finally {
      await finish();
    }
    const retried = await requestSearch();
    expect(retried.status).toBe(200);
    expect(await retried.json()).toMatchObject({
      data: { searchClimbs: { climbs: [], hasMore: false, totalCount: 0 } },
    });
  });

  it('leaves Redis hits and precomputed results outside the queue', async () => {
    const finish = occupySearchSlots();
    const cached: ClimbSearchContext = {
      params: { board_name: 'kilter', layout_id: 1, size_id: 7, set_ids: [1, 2], angle: 40 },
      searchParams: { page: 0, pageSize: 10, sortBy: 'ascents', sortOrder: 'desc' },
      userId: undefined,
      _isCacheable: true,
    };
    const precomputed = { ...cached, _cachedClimbs: [], _cachedHasMore: false, _cachedTotalCount: 0 };
    const cache = vi
      .spyOn(searchCache, 'getCachedResult')
      .mockResolvedValueOnce({
        climbs: [{ uuid: 'cached' }],
        hasMore: true,
      })
      .mockResolvedValueOnce(10);
    try {
      for (const parent of [precomputed, cached]) {
        const result = await Promise.all([
          climbFieldResolvers.climbs(parent),
          climbFieldResolvers.hasMore(parent),
          climbFieldResolvers.totalCount(parent),
        ]);
        expect(result).toEqual(parent === cached ? [[{ uuid: 'cached' }], true, 10] : [[], false, 0]);
      }
      expect(cache).toHaveBeenCalledTimes(2);
    } finally {
      await finish();
    }
  });
});
