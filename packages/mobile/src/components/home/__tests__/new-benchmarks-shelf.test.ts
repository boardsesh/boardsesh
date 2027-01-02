import { describe, expect, it } from 'vitest';
import type { NewBenchmarkShelf } from '@boardsesh/graphql/operations';
import { buildNewBenchmarksListItems, buildNewBenchmarksShelf, listedFitKeys } from '../new-benchmarks-shelf';

function shelf(fitKey: string, overrides: Partial<NewBenchmarkShelf> = {}, climbUuids = ['a', 'b', 'c']) {
  return {
    fitKey,
    boards: [
      {
        uuid: `${fitKey}-board`,
        name: 'Garage',
        slug: 'garage',
        boardType: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: [1, 20],
        angle: 40,
        isAngleAdjustable: true,
      },
    ],
    benchmarkTerm: 'verified',
    totalNew: climbUuids.length,
    inGradeCount: 1,
    newestMarkedAt: '2026-11-28T06:00:00.000Z',
    climbs: climbUuids.map((uuid) => ({
      angle: 40,
      markedAt: '2026-11-28T06:00:00.000Z',
      inGradeRange: true,
      climb: {
        uuid: `${fitKey}-${uuid}`,
        name: uuid,
        setter_username: 'setter',
        description: '',
        frames: 'p1r12',
        angle: 40,
        ascensionist_count: 3,
        difficulty: '6c/V5',
        quality_average: '3',
        stars: 3,
        difficulty_error: '0',
        benchmark_difficulty: '20',
      },
    })),
    ...overrides,
  } satisfies NewBenchmarkShelf;
}

/** One more than the shelf has cards. */
const ELEVEN = Array.from('abcdefghijk');

const neverSeen = () => null;
const rowClimbs = (model: ReturnType<typeof buildNewBenchmarksShelf>) => model?.rows.map((row) => row.entry.climb.uuid);

describe('buildNewBenchmarksShelf', () => {
  it('draws nothing before an answer, with no shelf, or with no climb', () => {
    expect(buildNewBenchmarksShelf(undefined, neverSeen)).toBeNull();
    expect(buildNewBenchmarksShelf([], neverSeen)).toBeNull();
    expect(buildNewBenchmarksShelf([shelf('k', {}, [])], neverSeen)).toBeNull();
  });

  it('shows ten climbs of one Kilter shelf under the Verified title, with its board for the caption', () => {
    const model = buildNewBenchmarksShelf([shelf('k', { totalNew: 17 }, ELEVEN)], neverSeen);
    expect(model).toMatchObject({
      titleKind: 'verified',
      totalNew: 17,
      showSeeAll: true,
      fitKeys: ['k'],
    });
    expect(model?.captionBoard?.uuid).toBe('k-board');
    expect(rowClimbs(model)).toEqual(ELEVEN.slice(0, 10).map((uuid) => `k-${uuid}`));
  });

  it('uses "benchmarks" for other boards and "on your boards" for a mix', () => {
    expect(buildNewBenchmarksShelf([shelf('t', { benchmarkTerm: 'benchmark' })], neverSeen)?.titleKind).toBe(
      'benchmark',
    );
    const mixed = buildNewBenchmarksShelf(
      [shelf('k', {}, ['a', 'b']), shelf('m', { benchmarkTerm: 'benchmark' }, ['x', 'y'])],
      neverSeen,
    );
    expect(mixed?.titleKind).toBe('mixed');
    expect(mixed?.captionBoard).toBeNull();
    expect(mixed?.totalNew).toBe(4);
    // Boards take turns, the most recently used first.
    expect(rowClimbs(mixed)).toEqual(['k-a', 'm-x', 'k-b', 'm-y']);
    expect(mixed?.rows.map((row) => row.benchmarkTerm)).toEqual(['verified', 'benchmark', 'verified', 'benchmark']);
    expect(mixed?.fitKeys).toEqual(['k', 'm']);
  });

  it('hides a shelf while it was seen after its newest mark, and shows it again when a newer one lands', () => {
    const seenAt = (fitKey: string) => (fitKey === 'k' ? '2026-11-29T00:00:00.000Z' : null);
    expect(buildNewBenchmarksShelf([shelf('k')], seenAt)).toBeNull();
    expect(
      buildNewBenchmarksShelf([shelf('k', { newestMarkedAt: '2026-11-30T06:00:00.000Z' })], seenAt)?.fitKeys,
    ).toEqual(['k']);
    // A seen shelf drops out of a mix; the rest still shows.
    const rest = buildNewBenchmarksShelf([shelf('k'), shelf('t', { benchmarkTerm: 'benchmark' })], seenAt);
    expect(rest).toMatchObject({ titleKind: 'benchmark', fitKeys: ['t'] });
  });

  it('ends in See all past ten climbs or with two shelves, and offers Mark as seen otherwise', () => {
    expect(buildNewBenchmarksShelf([shelf('k', {}, ELEVEN.slice(0, 10))], neverSeen)?.showSeeAll).toBe(false);
    expect(buildNewBenchmarksShelf([shelf('k', {}, ELEVEN)], neverSeen)?.showSeeAll).toBe(true);
    expect(buildNewBenchmarksShelf([shelf('k', {}, ['a']), shelf('t', {}, ['x'])], neverSeen)?.showSeeAll).toBe(true);
  });
});

describe('buildNewBenchmarksListItems', () => {
  it('heads every shelf with its boards and count, then its climbs in order with their card position', () => {
    const items = buildNewBenchmarksListItems([
      shelf('k', { totalNew: 3 }),
      shelf('t', { benchmarkTerm: 'benchmark', totalNew: 1 }, ['x']),
      shelf('empty', {}, []),
    ]);
    expect(
      items.map((item) => (item.kind === 'header' ? `# ${item.benchmarkTerm} ${item.totalNew}` : item.position)),
    ).toEqual(['# verified 3', 'first', 'middle', 'last', '# benchmark 1', 'only']);
    const [header] = items;
    expect(header).toMatchObject({ kind: 'header', boardNames: ['Garage'] });
    const rows = items.flatMap((item) => (item.kind === 'row' ? [item.row] : []));
    expect(rows.map((row) => row.entry.climb.uuid)).toEqual(['k-a', 'k-b', 'k-c', 't-x']);
    expect(rows.map((row) => row.benchmarkTerm)).toEqual(['verified', 'verified', 'verified', 'benchmark']);
    expect(new Set(items.map((item) => item.key)).size).toBe(items.length);
  });

  it('marks as seen only the shelves it lists', () => {
    expect(listedFitKeys([shelf('k'), shelf('empty', {}, []), shelf('t')])).toEqual(['k', 't']);
  });
});
