import { describe, expect, it } from 'vitest';
import type { PlaylistScopeCounts } from '@boardsesh/graphql/operations/playlists';
import {
  DISCOVER_LADDER_THRESHOLD,
  buildDiscoverLadder,
  isDiscoverLadderNeeded,
  joinLayoutNames,
  type LayoutNameJoiner,
} from '../discover-ladder';

const MOONBOARD_COUNTS: PlaylistScopeCounts = {
  boardType: 'moonboard',
  layoutId: 3,
  layoutCount: 1,
  boardTypeCount: 4,
  allBoardsCount: 2140,
  otherLayouts: [
    { layoutId: 2, layoutName: 'MoonBoard 2016', count: 2 },
    { layoutId: 5, layoutName: 'MoonBoard Masters 2019', count: 1 },
    { layoutId: 1, layoutName: 'MoonBoard 2010', count: 0 },
  ],
};

const BASE = { width: 'layout' as const, counts: MOONBOARD_COUNTS, privatePlaylistCount: 0, hasBoard: true };

describe('isDiscoverLadderNeeded', () => {
  it('shows below the threshold only', () => {
    expect(DISCOVER_LADDER_THRESHOLD).toBe(3);
    expect(isDiscoverLadderNeeded('layout', 0)).toBe(true);
    expect(isDiscoverLadderNeeded('layout', 2)).toBe(true);
    expect(isDiscoverLadderNeeded('layout', 3)).toBe(false);
    expect(isDiscoverLadderNeeded('brand', 1)).toBe(true);
  });

  it('never shows at every board or before the shelf knows its total', () => {
    expect(isDiscoverLadderNeeded('all', 0)).toBe(false);
    expect(isDiscoverLadderNeeded('layout', null)).toBe(false);
  });
});

describe('buildDiscoverLadder', () => {
  it('is null when the shelves have enough', () => {
    expect(buildDiscoverLadder({ ...BASE, shelfCount: 12 })).toBeNull();
  });

  it('counts what the shelf shows, not the wider total', () => {
    const ladder = buildDiscoverLadder({ ...BASE, shelfCount: 1 });
    expect(ladder?.count).toBe(1);
  });

  it('offers the brand, then every board, with no numbers to contradict', () => {
    const ladder = buildDiscoverLadder({ ...BASE, shelfCount: 1 });
    expect(ladder?.widen).toEqual([{ target: 'brand', layoutIds: [2, 5], moreLayouts: 1 }, { target: 'all' }]);
    expect(ladder?.showSetters).toBe(true);
  });

  it('skips the brand rung when the other layouts are empty, and on spray walls', () => {
    const lonely = { ...MOONBOARD_COUNTS, boardTypeCount: 1, otherLayouts: [] };
    expect(buildDiscoverLadder({ ...BASE, counts: lonely, shelfCount: 1 })?.widen).toEqual([{ target: 'all' }]);
    const wall = { ...MOONBOARD_COUNTS, boardType: 'spray', boardTypeCount: 9, otherLayouts: [] };
    expect(buildDiscoverLadder({ ...BASE, counts: wall, boardType: 'spray', shelfCount: 0 })?.widen).toEqual([
      { target: 'all' },
    ]);
  });

  it('only offers every board once widened to the brand', () => {
    const ladder = buildDiscoverLadder({ ...BASE, width: 'brand', shelfCount: 2 });
    expect(ladder?.widen).toEqual([{ target: 'all' }]);
    expect(ladder?.showSetters).toBe(false);
  });

  it('offers nothing wider while the counts load', () => {
    const ladder = buildDiscoverLadder({ ...BASE, counts: undefined, shelfCount: 0 });
    expect(ladder).toEqual({ count: 0, privatePlaylistCount: 0, widen: [], showSetters: true });
  });

  it('carries the private playlists for Make public', () => {
    expect(buildDiscoverLadder({ ...BASE, shelfCount: 1, privatePlaylistCount: 3 })?.privatePlaylistCount).toBe(3);
  });
});

describe('joinLayoutNames', () => {
  // Stands in for the translated pair templates ("{{first}} and {{second}}",
  // "{{first}}、{{second}}"), so the test sees which one each join used.
  const join: LayoutNameJoiner = (kind, first, second) =>
    kind === 'pair' ? `${first} & ${second}` : `${first} + ${second}`;

  it('closes a full list with the pair template', () => {
    expect(joinLayoutNames(['2016', '2024'], false, join)).toBe('2016 & 2024');
    expect(joinLayoutNames(['2010', '2016', '2024'], false, join)).toBe('2010 + 2016 & 2024');
  });

  it('keeps the series template when "and N more" follows', () => {
    expect(joinLayoutNames(['2016', '2024'], true, join)).toBe('2016 + 2024');
  });

  it('passes one name through, and none as empty', () => {
    expect(joinLayoutNames(['2016'], false, join)).toBe('2016');
    expect(joinLayoutNames([], false, join)).toBe('');
  });
});
