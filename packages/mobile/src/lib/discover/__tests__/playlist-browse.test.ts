import { describe, expect, it } from 'vitest';
import {
  SHORT_SESSION_MAX_CLIMBS,
  applyCommunityBrowse,
  browseBoards,
  browseTileAnalyticsValue,
  buildBrowseTiles,
  communityBrowseParams,
  parseCommunityBrowse,
  vBandDifficultyIds,
} from '../playlist-browse';

const LABELS = {
  'crowd-favorites': 'Crowd Favorites',
  'hidden-gems': 'Hidden Gems',
  fresh: 'Fresh',
  shortSessions: 'Short',
};
const KILTER = { boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20' };
const KILTER_AGAIN = { boardType: 'kilter', layoutId: 1, sizeId: 7, setIds: '1' };
const TENSION = { boardType: 'tension', layoutId: 10, sizeId: 6, setIds: '12,13' };
const SPRAY = { boardType: 'spray', layoutId: 900, sizeId: 900, setIds: '' };

describe('browseBoards', () => {
  it('takes the active board, then the next owned board on another layout, never a spray wall', () => {
    expect(browseBoards(KILTER, [KILTER_AGAIN, SPRAY, TENSION])).toEqual([KILTER, TENSION]);
    expect(browseBoards(null, [SPRAY])).toEqual([]);
    expect(browseBoards(SPRAY, [TENSION])).toEqual([TENSION]);
  });
});

describe('vBandDifficultyIds', () => {
  it('covers every id in the band on the board scale', () => {
    expect(vBandDifficultyIds('kilter', 0, 2)).toEqual({ minGrade: 10, maxGrade: 15 });
    expect(vBandDifficultyIds('kilter', 3, 5)).toEqual({ minGrade: 16, maxGrade: 21 });
    expect(vBandDifficultyIds('kilter', 9, null)).toEqual({ minGrade: 26 });
  });

  it('follows the MoonBoard label for 6A', () => {
    expect(vBandDifficultyIds('moonboard', 0, 2)).toEqual({ minGrade: 10, maxGrade: 16 });
    expect(vBandDifficultyIds('moonboard', 3, 5)).toEqual({ minGrade: 17, maxGrade: 21 });
  });
});

describe('buildBrowseTiles', () => {
  it('lays out boards, grades, mixes and short sessions, all on the active layout', () => {
    const tiles = buildBrowseTiles({ activeBoard: KILTER, myBoards: [TENSION], labels: LABELS });
    expect(tiles.map((tile) => tile.title)).toEqual([
      'Kilter Original',
      'Tension 2 Mirror',
      'V0–V2',
      'V3–V5',
      'V6–V8',
      'V9+',
      'Crowd Favorites',
      'Hidden Gems',
      'Fresh',
      'Short',
    ]);
    expect(tiles[1].browse).toEqual({ title: 'Tension 2 Mirror', boardType: 'tension', layoutId: 10 });
    expect(tiles[3].browse).toEqual({ boardType: 'kilter', layoutId: 1, title: 'V3–V5', minGrade: 16, maxGrade: 21 });
    expect(tiles[6].browse).toMatchObject({ boardType: 'kilter', layoutId: 1, mixKind: 'crowd-favorites' });
    expect(tiles[9].browse).toMatchObject({ maxClimbs: SHORT_SESSION_MAX_CLIMBS });
    expect(new Set(tiles.map((tile) => tile.color)).size).toBe(tiles.length);
  });

  it('offers no grade tiles without a board, and opens the rest on every board', () => {
    const tiles = buildBrowseTiles({ activeBoard: null, myBoards: null, labels: LABELS });
    expect(tiles.map((tile) => tile.kind)).toEqual(['mix', 'mix', 'mix', 'short']);
    expect(tiles[0].browse).toEqual({ title: 'Crowd Favorites', mixKind: 'crowd-favorites' });
  });

  it('reports a tile by kind and band, never by board name', () => {
    const tiles = buildBrowseTiles({ activeBoard: KILTER, myBoards: [], labels: LABELS });
    expect(tiles.map(browseTileAnalyticsValue)).toEqual([
      'board',
      'v0-v2',
      'v3-v5',
      'v6-v8',
      'v9-plus',
      'crowd-favorites',
      'hidden-gems',
      'fresh',
      'short',
    ]);
  });
});

describe('route params', () => {
  it('round-trips through strings', () => {
    const browse = { title: 'V3–V5', boardType: 'kilter', layoutId: 1, minGrade: 16, maxGrade: 21 };
    expect(parseCommunityBrowse(communityBrowseParams(browse))).toEqual(browse);
    const mix = { title: 'Fresh', mixKind: 'fresh' as const, maxClimbs: 12 };
    expect(parseCommunityBrowse(communityBrowseParams(mix))).toEqual(mix);
  });

  it('drops malformed values and reads a plain See all as none', () => {
    expect(parseCommunityBrowse({})).toBeNull();
    expect(parseCommunityBrowse({ sort: 'popular' } as never)).toBeNull();
    expect(
      parseCommunityBrowse({ boardType: 'Kilter!', layoutId: '1', minGrade: '-3', kind: 'nope', maxClimbs: '0' }),
    ).toBeNull();
    expect(parseCommunityBrowse({ layoutId: '1' })).toBeNull();
  });

  it('keeps a hand-made link inside the bounds the server validates', () => {
    // Unknown boards and spray walls are not tiles; layout and grade id 0 are rejected server-side.
    expect(parseCommunityBrowse({ boardType: 'kiltr', layoutId: '1' })).toBeNull();
    expect(parseCommunityBrowse({ boardType: 'spray', layoutId: '900' })).toBeNull();
    expect(parseCommunityBrowse({ boardType: 'kilter', layoutId: '0' })).toEqual({ boardType: 'kilter' });
    expect(parseCommunityBrowse({ minGrade: '0', maxGrade: '101', maxClimbs: '10001' })).toBeNull();
    // An upside-down band would fail validation and read as a load error: drop it.
    expect(parseCommunityBrowse({ boardType: 'kilter', minGrade: '21', maxGrade: '16' })).toEqual({
      boardType: 'kilter',
    });
    expect(parseCommunityBrowse({ title: 'x'.repeat(61) })).toBeNull();
    expect(parseCommunityBrowse({ boardType: ['kilter', 'tension'] })).toBeNull();
  });
});

describe('applyCommunityBrowse', () => {
  const base = {
    generatedRecommendation: false,
    sortBy: 'popular' as const,
    excludeCreatorIds: ['me'],
    maxClimbs: 150,
  };

  it('passes a plain list through', () => {
    expect(applyCommunityBrowse(base, null)).toBe(base);
  });

  it('turns a mix kind into the server kind filter, and a size cap into the tighter cap', () => {
    expect(applyCommunityBrowse(base, { mixKind: 'hidden-gems', maxClimbs: 12 })).toEqual({
      generatedRecommendation: true,
      generatedKind: 'hidden-gems',
      sortBy: 'popular',
      maxClimbs: 12,
    });
    // The climber's own search inside the list narrows it and never drops the kind.
    expect(applyCommunityBrowse({ ...base, name: 'kilter' }, { mixKind: 'fresh' })).toMatchObject({
      name: 'kilter',
      generatedKind: 'fresh',
      generatedRecommendation: true,
    });
    expect(applyCommunityBrowse(base, { maxClimbs: 12 })).not.toHaveProperty('generatedKind');
  });
});
