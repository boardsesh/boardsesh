import { describe, expect, it, vi } from 'vitest';
import type { QueryInvalidator } from '../../database';
import { createInvalidationBatch } from '../invalidation-batch';
import { TABLE_INVALIDATE_KEYS } from '../invalidate-keys';

type Filters = Parameters<QueryInvalidator['invalidateQueries']>[0];

const KILTER_1 = { boardType: 'kilter', layoutId: 1 };
const SPRAY_36 = { boardType: 'spray', layoutId: 36 };

function recordingClient() {
  const invalidateQueries = vi.fn<QueryInvalidator['invalidateQueries']>();
  const filtersFor = (head: string): Filters[] =>
    invalidateQueries.mock.calls.map(([filters]) => filters).filter((filters) => filters.queryKey[0] === head);
  return { client: { invalidateQueries }, invalidateQueries, filtersFor };
}

describe('createInvalidationBatch', () => {
  it('refreshes a Liked playlist once when beta ticks and favorites sync together', () => {
    const { client, filtersFor } = recordingClient();
    const batch = createInvalidationBatch(client);
    batch.add(TABLE_INVALIDATE_KEYS.boardsesh_ticks);
    batch.add(TABLE_INVALIDATE_KEYS.user_favorites);
    batch.flush();
    const likedRefreshes = filtersFor('smartPlaylist').filter(
      ({ queryKey }) => queryKey.length === 1 || queryKey[1] === 'LIKED_CLIMBS',
    );
    expect(likedRefreshes).toEqual([{ queryKey: ['smartPlaylist', 'LIKED_CLIMBS'] }]);
    expect(filtersFor('playlistClimbs')).toEqual([{ queryKey: ['playlistClimbs'] }]);
    expect(filtersFor('playlistSetters')).toEqual([{ queryKey: ['playlistSetters'] }]);
    expect(filtersFor('smartPlaylist')).toContainEqual({ queryKey: ['smartPlaylist', 'CREATED_CLIMBS'] });
  });

  it('invalidates nothing until it is flushed', () => {
    const { client, invalidateQueries } = recordingClient();
    const batch = createInvalidationBatch(client);

    batch.add([['logbook'], ['userTicks']]);

    expect(invalidateQueries).not.toHaveBeenCalled();
  });

  it('invalidates a key several tables share once, in the order it was first queued', () => {
    const { client, invalidateQueries } = recordingClient();
    const batch = createInvalidationBatch(client);

    batch.add([['logbook'], ['searchClimbs']]);
    batch.add([['favoriteStatus'], ['searchClimbs']]);
    batch.add([['logbook']]);
    batch.flush();

    expect(invalidateQueries.mock.calls).toEqual([
      [{ queryKey: ['logbook'] }],
      [{ queryKey: ['searchClimbs'] }],
      [{ queryKey: ['favoriteStatus'] }],
    ]);
  });

  it('keeps a board-scoped key apart per board, each reaching only its own queries', () => {
    const { client, filtersFor } = recordingClient();
    const batch = createInvalidationBatch(client);

    // Climbs then stats of the same wall, then another board.
    batch.add([['infiniteSearchClimbs']], SPRAY_36);
    batch.add([['infiniteSearchClimbs']], SPRAY_36);
    batch.add([['infiniteSearchClimbs']], KILTER_1);
    batch.flush();

    const [sprayFilters, kilterFilters] = filtersFor('infiniteSearchClimbs');
    expect(filtersFor('infiniteSearchClimbs')).toHaveLength(2);
    const kilterList = { queryKey: ['infiniteSearchClimbs', { boardName: 'kilter', layoutId: 1 }] };
    const sprayList = { queryKey: ['infiniteSearchClimbs', { boardName: 'spray', layoutId: 36 }] };
    expect(sprayFilters.predicate?.(sprayList)).toBe(true);
    expect(sprayFilters.predicate?.(kilterList)).toBe(false);
    expect(kilterFilters.predicate?.(kilterList)).toBe(true);
    expect(kilterFilters.predicate?.(sprayList)).toBe(false);
  });

  it.each([
    ['queued before', true],
    ['queued after', false],
  ])('lets the same key for every board absorb the one board, %s', (_label, unscopedFirst) => {
    const { client, filtersFor } = recordingClient();
    const batch = createInvalidationBatch(client);

    if (unscopedFirst) {
      batch.add([['infiniteSearchClimbs']]);
    }
    batch.add([['infiniteSearchClimbs']], SPRAY_36);
    if (!unscopedFirst) {
      batch.add([['infiniteSearchClimbs']]);
    }
    batch.flush();

    expect(filtersFor('infiniteSearchClimbs')).toEqual([{ queryKey: ['infiniteSearchClimbs'] }]);
  });

  it('ignores the board for a key that is not board-scoped', () => {
    const { client, invalidateQueries } = recordingClient();
    const batch = createInvalidationBatch(client);

    batch.add([['climb']], SPRAY_36);
    batch.add([['climb']], KILTER_1);
    batch.flush();

    expect(invalidateQueries.mock.calls).toEqual([[{ queryKey: ['climb'] }]]);
  });

  it('passes a direct filter through as given, and keeps exact apart from prefix', () => {
    const { client, invalidateQueries } = recordingClient();
    const batch = createInvalidationBatch(client);

    batch.addFilters({ queryKey: ['sprayWallByLayout', 4], exact: true });
    batch.addFilters({ queryKey: ['sprayWallByLayout', 4], exact: true });
    batch.addFilters({ queryKey: ['sprayWallByLayout', 4] });
    batch.addFilters({ queryKey: ['sprayWallRenderData', 'board-4'] });
    batch.flush();

    expect(invalidateQueries.mock.calls).toEqual([
      [{ queryKey: ['sprayWallByLayout', 4], exact: true }],
      [{ queryKey: ['sprayWallByLayout', 4] }],
      [{ queryKey: ['sprayWallRenderData', 'board-4'] }],
    ]);
  });

  it('is empty after a flush', () => {
    const { client, invalidateQueries } = recordingClient();
    const batch = createInvalidationBatch(client);

    batch.add([['logbook']]);
    batch.flush();
    batch.flush();
    expect(invalidateQueries).toHaveBeenCalledTimes(1);

    batch.add([['logbook']]);
    batch.flush();
    expect(invalidateQueries).toHaveBeenCalledTimes(2);
  });

  it('tries every key of a flush that throws, reports the first failure, and does not replay it', () => {
    const invalidateQueries = vi.fn<QueryInvalidator['invalidateQueries']>((filters) => {
      if (filters.queryKey[0] === 'logbook') {
        throw new Error('logbook reader is gone');
      }
    });
    const batch = createInvalidationBatch({ invalidateQueries });

    batch.add([['logbook'], ['userTicks']]);
    expect(() => batch.flush()).toThrow('logbook reader is gone');
    expect(invalidateQueries.mock.calls).toEqual([[{ queryKey: ['logbook'] }], [{ queryKey: ['userTicks'] }]]);

    batch.flush();
    expect(invalidateQueries).toHaveBeenCalledTimes(2);
  });
});
