import { describe, expect, it } from 'vitest';
import {
  buildQuickGridTiles,
  discoverMutedLine,
  generatedPlaylistDisplay,
  joinDiscoverMutedLine,
  boardMixSizeName,
  mixesForBoard,
  mixesNeedingSize,
  mixGroupKey,
  mixKindKey,
  mixSizeName,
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

  it('puts Climb later ahead of saved playlists while it holds climbs, and nowhere at zero', () => {
    const saved = ['a', 'b', 'c', 'd', 'e', 'f'].map(playlist);
    const grid = (climbLaterCount: number) =>
      buildQuickGridTiles({ climbLaterCount, saved, own: [], smart: SMART_WITH_CLIMBS }).map(quickGridTileKey);
    expect(grid(1)).toEqual(['smart:CLIMB_LATER', 'saved:a', 'saved:b', 'saved:c', 'saved:d', 'saved:e']);
    expect(grid(0)).toEqual(['saved:a', 'saved:b', 'saved:c', 'saved:d', 'saved:e', 'saved:f']);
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

  it('widened, keeps one climber’s same-named lists on two boards: their cards name different boards', () => {
    const lists = [
      { uuid: 'original', creatorId: 'brian', name: 'Kids', board: 'Kilter Original' },
      { uuid: 'homewall', creatorId: 'brian', name: 'Kids', board: 'Kilter Homewall' },
      { uuid: 'original-again', creatorId: 'brian', name: 'kids', board: 'Kilter Original' },
    ];
    const uuids = (boardOf?: (list: (typeof lists)[number]) => string | null) =>
      withoutRepeatedLists(lists, boardOf).map((list) => list.uuid);
    expect(uuids((list) => list.board)).toEqual(['original', 'homewall']);
    // At layout width the card names the creator, so the repeat reads as one list.
    expect(uuids()).toEqual(['original']);
    expect(uuids(() => null)).toEqual(['original']);
  });
});

describe('mixesForBoard', () => {
  const mix = (uuid: string, name: string, layoutId = 8) => ({ uuid, name, boardType: 'kilter', layoutId });
  const decoy = (uuid: string, name: string) => ({ uuid, name, boardType: 'decoy', layoutId: 2 });
  const ids = (lists: readonly { uuid: string }[]) => lists.map((list) => list.uuid);
  /** A Decoy Dungeon Trainer at 40°: 1 is 12 x 12, 2 is 8 x 12, 3 is 8 x 10. */
  const onDecoy = (sizeId: number) => ({ angle: 40, board: { boardType: 'decoy', layoutId: 2, sizeId } });
  const DECOY_CROWDS = [
    decoy('crowd-12-45', 'Crowd Favorites · Decoy Dungeon Trainer 12 x 12 @ 45°'),
    decoy('crowd-12-40', 'Crowd Favorites · Decoy Dungeon Trainer 12 x 12 @ 40°'),
    decoy('crowd-8-40', 'Crowd Favorites · Decoy Dungeon Trainer 8 x 12 @ 40°'),
    decoy('gems-12-40', 'Hidden Gems · Decoy Dungeon Trainer 12 x 12 @ 40°'),
  ];

  it('keeps each kind once, at the climber’s angle, in the shelf’s order', () => {
    const lists = [
      mix('fresh-45', 'Fresh · Kilter Homewall @ 45°'),
      mix('gems-40', 'Hidden Gems · Kilter Homewall @ 40°'),
      mix('fresh-40', 'Fresh · Kilter Homewall @ 40°'),
      mix('gems-45', 'Hidden Gems · Kilter Homewall @ 45°'),
    ];
    expect(ids(mixesForBoard(lists, { angle: 40 }))).toEqual(['gems-40', 'fresh-40']);
  });

  it('keeps the most saved of a kind with none at the climber’s angle, and one per layout', () => {
    const lists = [
      mix('fresh-45', 'Fresh · Kilter Homewall @ 45°'),
      mix('fresh-50', 'Fresh · Kilter Homewall @ 50°'),
      mix('fresh-original', 'Fresh · Kilter Original @ 45°', 1),
    ];
    expect(ids(mixesForBoard(lists, { angle: 40 }))).toEqual(['fresh-45', 'fresh-original']);
    expect(ids(mixesForBoard(lists, { angle: null }))).toEqual(['fresh-45', 'fresh-original']);
  });

  it('at layout width, shows only the list for the climber’s board size', () => {
    expect(ids(mixesForBoard(DECOY_CROWDS, onDecoy(2), mixKindKey))).toEqual(['crowd-8-40', 'gems-12-40']);
    expect(ids(mixesForBoard(DECOY_CROWDS, onDecoy(1), mixKindKey))).toEqual(['crowd-12-40', 'gems-12-40']);
  });

  it('puts the climber’s size before their angle', () => {
    const lists = [
      decoy('crowd-12-40', 'Crowd Favorites · Decoy Dungeon Trainer 12 x 12 @ 40°'),
      decoy('crowd-8-45', 'Crowd Favorites · Decoy Dungeon Trainer 8 x 12 @ 45°'),
    ];
    expect(ids(mixesForBoard(lists, onDecoy(2), mixKindKey))).toEqual(['crowd-8-45']);
  });

  it('falls back to the best other size when none is built for the climber’s, as for the angle', () => {
    // 8 x 10 has no Crowd Favorites: the one at their angle stays.
    expect(ids(mixesForBoard(DECOY_CROWDS, onDecoy(3), mixKindKey))).toEqual(['crowd-12-40', 'gems-12-40']);
  });

  it('reads the size only on the climber’s own layout', () => {
    const elsewhere = { angle: 40, board: { boardType: 'decoy', layoutId: 99, sizeId: 2 } };
    expect(ids(mixesForBoard(DECOY_CROWDS, elsewhere, mixKindKey))).toEqual(['crowd-12-40', 'gems-12-40']);
  });

  it('widened, keeps one per board size: an 8 x 12 board can’t climb all of a 12 x 12 list', () => {
    expect(ids(mixesForBoard(DECOY_CROWDS, onDecoy(2)))).toEqual(['crowd-12-40', 'crowd-8-40', 'gems-12-40']);
  });
});

describe('mixGroupKey and mixKindKey', () => {
  const key = (group: typeof mixGroupKey, name: string, layoutId = 8) => group({ name, boardType: 'kilter', layoutId });

  it('mixGroupKey: the same kind and board at another angle, never another size or layout', () => {
    const at = (name: string, layoutId = 8) => key(mixGroupKey, name, layoutId);
    expect(at('Fresh · Kilter Homewall 10 x 12 @ 40°')).toBe(at('Fresh · Kilter Homewall 10 x 12 @ 45°'));
    expect(at('Fresh · Kilter Homewall 10 x 12 @ 40°')).not.toBe(at('Fresh · Kilter Homewall 8 x 12 @ 40°'));
    expect(at('Fresh · Kilter Homewall 10 x 12 @ 40°')).not.toBe(at('Fresh · Kilter Homewall 10 x 12 @ 40°', 1));
    expect(at('Fresh · Kilter Homewall 10 x 12 @ 40°')).not.toBe(at('Hidden Gems · Kilter Homewall 10 x 12 @ 40°'));
  });

  it('mixKindKey: the same kind on the layout at any size, never another kind or layout', () => {
    const at = (name: string, layoutId = 8) => key(mixKindKey, name, layoutId);
    expect(at('Fresh · Kilter Homewall 10 x 12 @ 40°')).toBe(at('Fresh · Kilter Homewall 8 x 12 @ 45°'));
    expect(at('Fresh · Kilter Homewall 10 x 12 @ 40°')).not.toBe(at('Fresh · Kilter Homewall 10 x 12 @ 40°', 1));
    expect(at('Fresh · Kilter Homewall 10 x 12 @ 40°')).not.toBe(at('Hidden Gems · Kilter Homewall 10 x 12 @ 40°'));
  });
});

describe('mixSizeName and boardMixSizeName', () => {
  it('reads the size a mix names, as the nightly job writes it', () => {
    const decoy = (name: string) => mixSizeName({ name, boardType: 'decoy', layoutId: 2 });
    expect(decoy('Crowd Favorites · Decoy Dungeon Trainer 8 x 12 @ 40°')).toBe('8 x 12');
    expect(decoy('Crowd Favorites · Decoy Dungeon Trainer 12 x 12 @ 40°')).toBe('12 x 12');
    expect(
      mixSizeName({ name: 'Crowd Favorites · Touchstone Winter 2020 @ 40°', boardType: 'touchstone', layoutId: 1 }),
    ).toBeNull();
    expect(boardMixSizeName({ boardType: 'decoy', layoutId: 2, sizeId: 2 })).toBe('8 x 12');
    expect(boardMixSizeName({ boardType: 'touchstone', layoutId: 1, sizeId: 1 })).toBeNull();
  });
});

describe('mixesNeedingSize', () => {
  const decoy = (uuid: string, name: string) => ({ uuid, name, boardType: 'decoy', layoutId: 2 });
  const label = () => 'Dungeon Trainer';

  it('names the size only where two lists of one kind would read the same', () => {
    const lists = [
      decoy('crowd-12', 'Crowd Favorites · Decoy Dungeon Trainer 12 x 12 @ 40°'),
      decoy('crowd-8', 'Crowd Favorites · Decoy Dungeon Trainer 8 x 12 @ 40°'),
      decoy('gems-12', 'Hidden Gems · Decoy Dungeon Trainer 12 x 12 @ 40°'),
    ];
    expect([...mixesNeedingSize(lists, label)].sort()).toEqual(['crowd-12', 'crowd-8']);
  });

  it('leaves lists alone that their board already tells apart', () => {
    const lists = [
      decoy('crowd-12', 'Crowd Favorites · Decoy Dungeon Trainer 12 x 12 @ 40°'),
      decoy('crowd-8', 'Crowd Favorites · Decoy Dungeon Trainer 8 x 12 @ 40°'),
    ];
    expect(mixesNeedingSize(lists, (mix) => mix.uuid).size).toBe(0);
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
    expect(pickDiscoverHero(lists, { angle: 40 })?.uuid).toBe('crowd-40');
  });

  it('falls back to the most saved Crowd Favorites, then to the most saved list', () => {
    expect(pickDiscoverHero(lists, { angle: 25 })?.uuid).toBe('crowd-45');
    expect(pickDiscoverHero(lists, { angle: null })?.uuid).toBe('crowd-45');
    expect(pickDiscoverHero([lists[0]], { angle: 40 })?.uuid).toBe('gems');
    expect(pickDiscoverHero([], { angle: 40 })).toBeNull();
  });

  it('with no Crowd Favorites, picks the most saved list’s kind at the climber’s angle', () => {
    // More from Boardsesh leaves the pick's whole kind off at layout width, so a
    // pick at 45° would hide the 40° Fresh from a climber at 40°.
    const noCrowd = [
      { uuid: 'fresh-45', name: 'Fresh · Kilter Original 12 x 12 @ 45°' },
      { uuid: 'gems-40', name: 'Hidden Gems · Kilter Original 12 x 12 @ 40°' },
      { uuid: 'fresh-40', name: 'Fresh · Kilter Original 12 x 12 @ 40°' },
    ];
    expect(pickDiscoverHero(noCrowd, { angle: 40 })?.uuid).toBe('fresh-40');
    expect(pickDiscoverHero(noCrowd, { angle: 50 })?.uuid).toBe('fresh-45');
    expect(pickDiscoverHero(noCrowd, { angle: null })?.uuid).toBe('fresh-45');
  });

  it('picks the Crowd Favorites for the climber’s board size first', () => {
    const decoy = [
      {
        uuid: 'crowd-12',
        name: 'Crowd Favorites · Decoy Dungeon Trainer 12 x 12 @ 40°',
        boardType: 'decoy',
        layoutId: 2,
      },
      {
        uuid: 'crowd-8',
        name: 'Crowd Favorites · Decoy Dungeon Trainer 8 x 12 @ 45°',
        boardType: 'decoy',
        layoutId: 2,
      },
    ];
    const board = { boardType: 'decoy', layoutId: 2, sizeId: 2 };
    expect(pickDiscoverHero(decoy, { angle: 40, board })?.uuid).toBe('crowd-8');
    expect(pickDiscoverHero(decoy, { angle: 40 })?.uuid).toBe('crowd-12');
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
