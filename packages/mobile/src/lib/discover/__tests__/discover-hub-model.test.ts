import { describe, expect, it } from 'vitest';
import {
  buildQuickGridTiles,
  discoverMutedLine,
  generatedPlaylistDisplay,
  joinDiscoverMutedLine,
  mixesForAngle,
  mixGroupKey,
  pickDiscoverHero,
  quickGridTileKey,
  withoutRepeatedLists,
} from '../discover-hub-model';
import { migrateDiscoverSectionRecord } from '../discover-sections';
import { widenedBoardLabel } from '../discover-scope';

const playlist = (uuid: string) => ({ uuid });
const SMART_WITH_CLIMBS = [
  { type: 'LIKED_CLIMBS' as const, count: 46 },
  { type: 'FIVE_STARS' as const, count: 523 },
  { type: 'CREATED_CLIMBS' as const, count: 4 },
  { type: 'PROJECTS' as const, count: 92 },
  { type: 'MOST_REPEATED' as const, count: 292 },
];

describe('buildQuickGridTiles', () => {
  it('puts saved first, then own (never a saved one twice), then smart lists, six at most', () => {
    const tiles = buildQuickGridTiles({
      saved: [playlist('saved-a'), playlist('both')],
      own: [playlist('both'), playlist('own-b')],
      smart: SMART_WITH_CLIMBS,
    });
    expect(tiles.map(quickGridTileKey)).toEqual([
      'saved:saved-a',
      'saved:both',
      'own:own-b',
      'smart:LIKED_CLIMBS',
      'smart:FIVE_STARS',
      'smart:CREATED_CLIMBS',
    ]);
  });

  it('leaves smart lists out once the climber’s own playlists fill the grid', () => {
    const tiles = buildQuickGridTiles({
      saved: ['a', 'b', 'c'].map(playlist),
      own: ['d', 'e', 'f', 'g'].map(playlist),
      smart: SMART_WITH_CLIMBS,
    });
    expect(tiles.map(quickGridTileKey)).toEqual(['saved:a', 'saved:b', 'saved:c', 'own:d', 'own:e', 'own:f']);
  });

  it('falls back to smart lists, filling with empty ones only up to two rows', () => {
    const tiles = buildQuickGridTiles({
      saved: [],
      own: [],
      smart: [
        { type: 'LIKED_CLIMBS', count: 0 },
        { type: 'FIVE_STARS', count: 1073 },
        { type: 'CREATED_CLIMBS', count: 0 },
        { type: 'PROJECTS', count: 0 },
        { type: 'MOST_REPEATED', count: 0 },
      ],
    });
    expect(tiles.map(quickGridTileKey)).toEqual([
      'smart:FIVE_STARS',
      'smart:LIKED_CLIMBS',
      'smart:CREATED_CLIMBS',
      'smart:PROJECTS',
    ]);
  });

  it('adds no empty smart list once the grid already has two rows', () => {
    const tiles = buildQuickGridTiles({
      saved: ['a', 'b', 'c', 'd'].map(playlist),
      own: [],
      smart: [{ type: 'LIKED_CLIMBS', count: 0 }],
    });
    expect(tiles).toHaveLength(4);
  });
});

describe('buildQuickGridTiles hygiene', () => {
  it('leaves the climber’s own empty playlists for the library', () => {
    const tiles = buildQuickGridTiles({
      saved: [],
      own: [
        { uuid: 'test', climbCount: 0 },
        { uuid: 'warmups', climbCount: 3 },
      ],
      smart: [],
    });
    expect(tiles.map(quickGridTileKey)).toEqual(['own:warmups']);
  });

  it('keeps a saved playlist even with no climbs: the climber chose it', () => {
    const tiles = buildQuickGridTiles({ saved: [{ uuid: 'saved', climbCount: 0 }], own: [], smart: [] });
    expect(tiles.map(quickGridTileKey)).toEqual(['saved:saved']);
  });
});

describe('withoutRepeatedLists', () => {
  it('keeps one list per creator and name, ignoring case and edge spaces', () => {
    const lists = [
      { uuid: 'a', creatorId: 'brian', name: 'Kids' },
      { uuid: 'b', creatorId: 'brian', name: ' kids ' },
      { uuid: 'c', creatorId: 'sam', name: 'Kids' },
      { uuid: 'd', creatorId: 'brian', name: 'Kids 2' },
    ];
    expect(withoutRepeatedLists(lists).map((list) => list.uuid)).toEqual(['a', 'c', 'd']);
  });
});

describe('mixesForAngle', () => {
  const mix = (uuid: string, name: string, layoutId = 8) => ({ uuid, name, boardType: 'kilter', layoutId });

  it('keeps each kind once, at the climber’s angle, in the shelf’s order', () => {
    const lists = [
      mix('fresh-45', 'Fresh · Kilter Homewall @ 45°'),
      mix('gems-40', 'Hidden Gems · Kilter Homewall @ 40°'),
      mix('fresh-40', 'Fresh · Kilter Homewall @ 40°'),
      mix('gems-45', 'Hidden Gems · Kilter Homewall @ 45°'),
    ];
    expect(mixesForAngle(lists, 40).map((list) => list.uuid)).toEqual(['gems-40', 'fresh-40']);
  });

  it('keeps the most saved of a kind with none at the climber’s angle, and one per layout', () => {
    const lists = [
      mix('fresh-45', 'Fresh · Kilter Homewall @ 45°'),
      mix('fresh-50', 'Fresh · Kilter Homewall @ 50°'),
      mix('fresh-original', 'Fresh · Kilter Original @ 45°', 1),
    ];
    expect(mixesForAngle(lists, 40).map((list) => list.uuid)).toEqual(['fresh-45', 'fresh-original']);
    expect(mixesForAngle(lists, null).map((list) => list.uuid)).toEqual(['fresh-45', 'fresh-original']);
  });

  it('keeps one per board size: an 8 x 12 board can’t climb all of a 12 x 12 list', () => {
    const lists = [
      mix('crowd-12-45', 'Crowd Favorites · Decoy Dungeon Trainer 12 x 12 @ 45°'),
      mix('crowd-12-40', 'Crowd Favorites · Decoy Dungeon Trainer 12 x 12 @ 40°'),
      mix('crowd-8-40', 'Crowd Favorites · Decoy Dungeon Trainer 8 x 12 @ 40°'),
    ];
    expect(mixesForAngle(lists, 40).map((list) => list.uuid)).toEqual(['crowd-12-40', 'crowd-8-40']);
  });
});

describe('mixGroupKey', () => {
  it('matches the same kind and board at another angle, never another size or layout', () => {
    const at = (name: string, layoutId = 8) => mixGroupKey({ name, boardType: 'kilter', layoutId });
    expect(at('Fresh · Kilter Homewall 10 x 12 @ 40°')).toBe(at('Fresh · Kilter Homewall 10 x 12 @ 45°'));
    expect(at('Fresh · Kilter Homewall 10 x 12 @ 40°')).not.toBe(at('Fresh · Kilter Homewall 8 x 12 @ 40°'));
    expect(at('Fresh · Kilter Homewall 10 x 12 @ 40°')).not.toBe(at('Fresh · Kilter Homewall 10 x 12 @ 40°', 1));
    expect(at('Fresh · Kilter Homewall 10 x 12 @ 40°')).not.toBe(at('Hidden Gems · Kilter Homewall 10 x 12 @ 40°'));
  });
});

describe('generatedPlaylistDisplay', () => {
  it('splits a Boardsesh list name into its kind and its angle', () => {
    expect(generatedPlaylistDisplay('Crowd Favorites · Kilter Original 12 x 12 @ 40°')).toEqual({
      title: 'Crowd Favorites',
      angle: 40,
    });
  });

  it('keeps a name without the separator whole', () => {
    expect(generatedPlaylistDisplay('Sunday Projects')).toEqual({ title: 'Sunday Projects', angle: null });
  });
});

describe('pickDiscoverHero', () => {
  const lists = [
    { uuid: 'gems', name: 'Hidden Gems · Kilter Original 12 x 12 @ 40°', icon: 'DiamondOutlined' },
    { uuid: 'crowd-45', name: 'Crowd Favorites · Kilter Original 12 x 12 @ 45°', icon: 'LocalFireDepartmentOutlined' },
    { uuid: 'crowd-40', name: 'Crowd Favorites · Kilter Original 12 x 14 @ 40°', icon: 'LocalFireDepartmentOutlined' },
  ];

  it('picks Crowd Favorites at the climber’s angle', () => {
    expect(pickDiscoverHero(lists, 40)?.uuid).toBe('crowd-40');
  });

  it('falls back to the most saved Crowd Favorites, then to the most saved list', () => {
    expect(pickDiscoverHero(lists, 25)?.uuid).toBe('crowd-45');
    expect(pickDiscoverHero(lists, null)?.uuid).toBe('crowd-45');
    expect(pickDiscoverHero([lists[0]], 40)?.uuid).toBe('gems');
    expect(pickDiscoverHero([], 40)).toBeNull();
  });
});

describe('discoverMutedLine', () => {
  it('reads grade first, then who made it', () => {
    const line = discoverMutedLine({
      grade: 'V4–V6',
      byline: 'DynoKing',
      boardLabel: 'Kilter Original',
      widened: false,
    });
    expect(line).toEqual({ grade: 'V4–V6', detail: 'DynoKing' });
    expect(joinDiscoverMutedLine(line)).toBe('V4–V6 · DynoKing');
  });

  it('puts the board in the creator’s place once widened', () => {
    const line = discoverMutedLine({
      grade: 'V4–V6',
      byline: 'CompQueen',
      boardLabel: 'Tension 2 Mirror',
      widened: true,
    });
    expect(joinDiscoverMutedLine(line)).toBe('V4–V6 · Tension 2 Mirror');
  });

  it('keeps the creator when a widened card has no board to name, and drops an empty grade', () => {
    expect(
      joinDiscoverMutedLine(discoverMutedLine({ grade: null, byline: 'Sam', boardLabel: null, widened: true })),
    ).toBe('Sam');
    expect(discoverMutedLine({ grade: '', byline: null, boardLabel: null, widened: false })).toEqual({
      grade: null,
      detail: null,
    });
  });
});

describe('widenedBoardLabel', () => {
  const kilter = { boardType: 'kilter', layoutId: 1 };

  it('names the climber’s own layout too, since a widened shelf mixes boards', () => {
    expect(widenedBoardLabel({ boardType: 'kilter', layoutId: 1 }, kilter)).toBe('Kilter Original');
    expect(widenedBoardLabel({ boardType: 'kilter', layoutId: 8 }, kilter)).toBe('Kilter Homewall');
    expect(widenedBoardLabel({ boardType: 'tension', layoutId: 10 }, kilter)).toBe('Tension 2 Mirror');
  });

  it('names the brand for a playlist with no single layout', () => {
    expect(widenedBoardLabel({ boardType: 'kilter', layoutId: null }, kilter)).toBe('Kilter');
  });
});

describe('migrateDiscoverSectionRecord', () => {
  it('maps the first layout’s shelves onto the new sections, keeping unknown ids', () => {
    expect(
      migrateDiscoverSectionRecord({
        version: 1,
        order: ['saved', 'mine', 'forYou', 'madeByBoardsesh', 'following', 'later-release', 'popular', 'new'],
        visible: {
          saved: false,
          mine: false,
          forYou: false,
          madeByBoardsesh: true,
          following: false,
          'later-release': true,
          popular: true,
          new: true,
        },
      }),
    ).toEqual({
      version: 1,
      order: ['yourPlaylists', 'pick', 'moreFromBoardsesh', 'following', 'later-release', 'popular', 'new'],
      visible: {
        yourPlaylists: false,
        pick: true,
        moreFromBoardsesh: true,
        following: false,
        'later-release': true,
        popular: true,
        new: true,
      },
    });
  });

  it('leaves a record that already has the new sections, and anything malformed, alone', () => {
    const current = { version: 1, order: ['pick', 'yourPlaylists'], visible: { pick: false } };
    expect(migrateDiscoverSectionRecord(current)).toBe(current);
    expect(migrateDiscoverSectionRecord(null)).toBeNull();
    expect(migrateDiscoverSectionRecord({ version: 1, order: 'saved' })).toEqual({ version: 1, order: 'saved' });
  });
});
