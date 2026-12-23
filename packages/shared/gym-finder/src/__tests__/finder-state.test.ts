import { describe, it, expect } from 'vitest';
import { GYM_FINDER_COPY } from '../copy-keys';
import {
  formatCachedAt,
  resolveFinderState,
  type FinderState,
  type FinderStateInput,
  type FinderStateKey,
} from '../finder-state';

const ready: FinderStateInput = {
  snapshotStatus: 'ready',
  online: true,
  cachedAt: '2026-12-21T14:20:00.000Z',
  permission: 'granted',
  zoom: 11,
  inView: 18,
  matched: 18,
  query: '',
  placesStatus: 'idle',
  locale: 'en-GB',
  timeZone: 'UTC',
  now: new Date('2026-12-21T16:00:00.000Z'),
};

const resolve = (changes: Partial<FinderStateInput>): FinderState => resolveFinderState({ ...ready, ...changes });

/** Every key in verdict §4.2, with an input that reaches it. */
const cases: [FinderStateKey, Partial<FinderStateInput>, (state: FinderState) => unknown][] = [
  ['loading', { snapshotStatus: 'loading', cachedAt: null }, (state) => state.key],
  ['error', { snapshotStatus: 'error', cachedAt: null }, (state) => state.key],
  ['errorCached', { snapshotStatus: 'error' }, (state) => state.notice?.key],
  ['offlineCached', { online: false }, (state) => state.notice?.key],
  ['offline', { online: false, snapshotStatus: 'error', cachedAt: null }, (state) => state.key],
  ['locationAsk', { permission: 'undetermined' }, (state) => state.prompt?.key],
  ['locationDenied', { permission: 'denied' }, (state) => state.prompt?.key],
  ['zoomedOut', { zoom: 4 }, (state) => state.key],
  ['area', {}, (state) => state.key],
  ['emptyArea', { inView: 0, matched: 0 }, (state) => state.key],
  ['filteredEmpty', { matched: 0 }, (state) => state.key],
  ['noMatch', { query: 'zzqq', suggestions: 0, placesStatus: 'ready' }, (state) => state.key],
  ['townsUnavailable', { query: 'zzqq', placesStatus: 'error' }, (state) => state.key],
  [
    'truncated',
    { snapshotStatus: 'fallback', cachedAt: null, matched: 50, inView: 50, fallbackTotal: 74 },
    (state) => state.key,
  ],
];

describe('resolveFinderState', () => {
  it.each(cases)('reaches %s', (key, changes, pick) => {
    expect(pick(resolve(changes))).toBe(key);
  });

  it('covers every key once', () => {
    expect(new Set(cases.map(([key]) => key)).size).toBe(14);
  });

  it('never reads an error or no signal as "No gyms"', () => {
    for (const changes of [
      { snapshotStatus: 'error' as const, cachedAt: null },
      { online: false, cachedAt: null, snapshotStatus: 'loading' as const },
    ]) {
      const state = resolve(changes);
      expect(['error', 'offline']).toContain(state.key);
      expect(state.title?.key).not.toBe(GYM_FINDER_COPY.state.emptyAreaTitle);
    }
  });

  it('keeps the cached list under an offline or failed-refresh pill', () => {
    expect(resolve({ online: false })).toMatchObject({
      key: 'area',
      notice: { key: 'offlineCached', title: { key: GYM_FINDER_COPY.state.offlineCached, params: { time: '14:20' } } },
    });
    expect(resolve({ snapshotStatus: 'error' })).toMatchObject({ key: 'area', notice: { actions: ['retry'] } });
  });

  it('carries the copy and actions for each body', () => {
    expect(resolve({ snapshotStatus: 'error', cachedAt: null })).toMatchObject({
      title: { key: GYM_FINDER_COPY.state.errorTitle },
      body: { key: GYM_FINDER_COPY.state.errorBody },
      actions: ['retry'],
    });
    expect(resolve({ zoom: 4, matched: 2960, inView: 2960 }).title).toEqual({
      key: GYM_FINDER_COPY.state.zoomedOutTitle,
      params: { count: 2960 },
    });
    expect(resolve({}).title).toEqual({ key: GYM_FINDER_COPY.state.area, params: { count: 18 } });
    expect(resolve({ matched: 0 })).toMatchObject({
      body: { key: GYM_FINDER_COPY.state.filteredEmptyBody, params: { count: 18 } },
      actions: ['clearFilters'],
    });
    expect(resolve({ query: 'zzqq', placesStatus: 'ready' })).toMatchObject({
      title: { params: { query: 'zzqq' } },
      actions: ['searchAllListings', 'addGym'],
    });
    expect(resolve({ snapshotStatus: 'fallback', cachedAt: null, matched: 50, fallbackTotal: 74 }).title).toEqual({
      key: GYM_FINDER_COPY.state.truncated,
      params: { shown: 50, total: 74 },
    });
  });

  it('offers the closest gym from an empty area, when there is one', () => {
    const distance = { key: GYM_FINDER_COPY.distance.km, params: { value: '41' } } as const;
    expect(resolve({ inView: 0, matched: 0, nearest: { name: 'Ratho', distance } })).toMatchObject({
      body: { key: GYM_FINDER_COPY.state.emptyAreaClosest, params: { name: 'Ratho', distance } },
      actions: ['goToNearest', 'addGym'],
    });
    expect(resolve({ inView: 0, matched: 0 })).toMatchObject({ body: null, actions: ['addGym'] });
  });

  it('asks for a zoom past 300 matching gyms, counted after the filters', () => {
    expect(resolve({ inView: 301, matched: 301 }).key).toBe('zoomedOut');
    expect(resolve({ inView: 500, matched: 12 }).key).toBe('area');
  });

  it('blames the filter, not the zoom, when the filter leaves nothing', () => {
    expect(resolve({ zoom: 3, inView: 500, matched: 0 })).toMatchObject({
      key: 'filteredEmpty',
      body: { params: { count: 500 } },
      actions: ['clearFilters'],
    });
  });

  it('waits for towns before saying nothing matched', () => {
    expect(resolve({ query: 'Euston', suggestions: 0, placesStatus: 'loading' }).key).toBe('area');
    expect(resolve({ query: 'Euston', suggestions: 0, placesStatus: 'idle' }).key).toBe('area');
    expect(resolve({ query: 'Euston', suggestions: 3, placesStatus: 'ready' }).key).toBe('area');
  });

  it("asks for location as the list's first row only, never over an error", () => {
    expect(resolve({ permission: 'undetermined', snapshotStatus: 'error', cachedAt: null }).prompt).toBeNull();
    expect(resolve({ permission: 'undetermined' }).prompt).toMatchObject({ actions: ['allowLocation'] });
    expect(resolve({ permission: 'denied' }).prompt).toMatchObject({ actions: ['openSettings'] });
    expect(resolve({ permission: 'unavailable' }).prompt).toBeNull();
  });
});

describe('resolveFinderState: a search with no row (review of #8966)', () => {
  const noRow = { query: 'Sheffield', suggestions: 0 };
  it.each<[string, Partial<FinderStateInput>, string, unknown]>([
    [
      'offline, nothing cached',
      { online: false, cachedAt: null, snapshotStatus: 'error', placesStatus: 'error' },
      'offline',
      null,
    ],
    ['offline, snapshot cached', { online: false, placesStatus: 'error' }, 'townsUnavailable', 'state.townsOffline'],
    ['offline, cached, towns idle', { online: false, placesStatus: 'idle' }, 'townsUnavailable', 'state.townsOffline'],
    [
      'snapshot error, nothing cached',
      { snapshotStatus: 'error', cachedAt: null, placesStatus: 'ready' },
      'error',
      null,
    ],
    [
      'snapshot loading, nothing cached',
      { snapshotStatus: 'loading', cachedAt: null, placesStatus: 'ready' },
      'loading',
      null,
    ],
    ['town search failed', { placesStatus: 'error' }, 'townsUnavailable', 'state.townsFailed'],
    ['towns on their way', { placesStatus: 'loading' }, 'area', null],
    ['town search answered with nothing', { placesStatus: 'ready' }, 'noMatch', 'state.noMatch'],
  ])('%s', (_case, changes, key, titleKey) => {
    const state = resolve({ ...noRow, ...changes });
    expect(state.key).toBe(key);
    if (titleKey) {
      expect(state.title?.key).toBe(titleKey);
    }
    expect(state.key === 'noMatch').toBe(key === 'noMatch');
  });

  it('keeps the offline pill and offers a retry after a failed town search', () => {
    expect(resolve({ ...noRow, online: false, placesStatus: 'error' }).notice?.key).toBe('offlineCached');
    expect(resolve({ ...noRow, placesStatus: 'error' }).actions).toEqual(['retrySearch']);
    expect(resolve({ ...noRow, online: false }).actions).toEqual([]);
  });
});

describe('formatCachedAt', () => {
  it('shows the time for today and the date before that', () => {
    const now = new Date('2026-12-21T16:00:00.000Z');
    expect(formatCachedAt('2026-12-21T14:20:00.000Z', 'en-GB', now, 'UTC')).toBe('14:20');
    expect(formatCachedAt('2026-12-19T14:20:00.000Z', 'en-GB', now, 'UTC')).toBe('19 Dec');
    expect(formatCachedAt('not a date', 'en-GB', now, 'UTC')).toBe('');
  });
});
