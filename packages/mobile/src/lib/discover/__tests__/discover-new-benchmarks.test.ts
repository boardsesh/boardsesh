import { describe, expect, it } from 'vite-plus/test';
import {
  newBenchmarksCardTitle,
  newBenchmarksShelfInput,
  newBenchmarksTerm,
  orderNewBenchmarkLists,
  scopeHasNewBenchmarks,
} from '../discover-new-benchmarks';

describe('newBenchmarksShelfInput', () => {
  it("sends the board's size at the default width, so a card counts only climbs that fit it", () => {
    expect(newBenchmarksShelfInput({ width: 'layout', boardType: 'kilter', layoutId: 1 }, 14)).toEqual({
      generatedRecommendation: true,
      generatedKind: 'new-benchmarks',
      sortBy: 'recent',
      boardType: 'kilter',
      layoutId: 1,
      sizeId: 14,
    });
  });

  it('drops the size once the capsule widens past one layout', () => {
    expect(newBenchmarksShelfInput({ width: 'brand', boardType: 'kilter' }, 14)).toEqual({
      generatedRecommendation: true,
      generatedKind: 'new-benchmarks',
      sortBy: 'recent',
      boardType: 'kilter',
    });
    expect(newBenchmarksShelfInput({ width: 'all' }, 14)).toEqual({
      generatedRecommendation: true,
      generatedKind: 'new-benchmarks',
      sortBy: 'recent',
    });
  });
});

describe('newBenchmarksTerm', () => {
  it("uses Kilter's Verified and every other board's benchmark", () => {
    expect(newBenchmarksTerm('kilter')).toBe('verified');
    expect(newBenchmarksTerm('tension')).toBe('benchmark');
    expect(newBenchmarksTerm('moonboard')).toBe('benchmark');
    expect(newBenchmarksTerm(undefined)).toBe('benchmark');
  });
});

describe('scopeHasNewBenchmarks', () => {
  it('is false only for a spray wall', () => {
    expect(scopeHasNewBenchmarks({ boardType: 'spray' })).toBe(false);
    expect(scopeHasNewBenchmarks({ boardType: 'moonboard' })).toBe(true);
    expect(scopeHasNewBenchmarks({})).toBe(true);
  });
});

describe('orderNewBenchmarkLists', () => {
  const lists = [
    { uuid: 'a', name: 'New Verified climbs · Kilter Board Original @ 45°', boardType: 'kilter', layoutId: 1 },
    { uuid: 't', name: 'New benchmarks · Tension Board 2 Spray @ 40°', boardType: 'tension', layoutId: 1 },
    { uuid: 'b', name: 'New Verified climbs · Kilter Board Homewall @ 40°', boardType: 'kilter', layoutId: 8 },
    { uuid: 'c', name: 'New Verified climbs · Kilter Board Original @ 40°', boardType: 'kilter', layoutId: 1 },
  ];

  it("leads with the climber's layout at their angle, then the server's order", () => {
    // Layout ids repeat across board types: the Tension list with layout 1 is not the Kilter climber's.
    const ordered = orderNewBenchmarkLists(lists, { boardType: 'kilter', layoutId: 1, angle: 40 });
    expect(ordered.lists.map((list) => list.uuid)).toEqual(['c', 'a', 't', 'b']);
    expect(ordered.ownBoardList?.uuid).toBe('c');
  });

  it('reads a synced list by its primary layout', () => {
    const ordered = orderNewBenchmarkLists(
      [
        {
          uuid: 'd',
          name: 'New benchmarks · MoonBoard 2016 @ 40°',
          boardType: 'moonboard',
          layoutId: null,
          primaryLayoutId: 2,
        },
      ],
      { boardType: 'moonboard', layoutId: 2, angle: 40 },
    );
    expect(ordered.ownBoardList?.uuid).toBe('d');
  });

  it('keeps the order and has no See all without a list for the board', () => {
    expect(orderNewBenchmarkLists(lists, { boardType: 'kilter', layoutId: 1, angle: 25 })).toEqual({
      lists,
      ownBoardList: null,
    });
    expect(orderNewBenchmarkLists(lists, null)).toEqual({ lists, ownBoardList: null });
  });
});

describe('newBenchmarksCardTitle', () => {
  it('keeps the board and angle; the shelf title names the list', () => {
    expect(newBenchmarksCardTitle('New Verified climbs · Kilter Board Original @ 40°')).toBe(
      'Kilter Board Original @ 40°',
    );
    expect(newBenchmarksCardTitle('Odd name')).toBe('Odd name');
  });
});
