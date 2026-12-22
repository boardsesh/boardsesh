import { describe, it, expect } from 'vitest';
import {
  activeFinderFilterCount,
  applyFinderFilter,
  facetCounts,
  gymMatchesFilter,
  hasActiveFinderFilter,
  setFinderBoardTypes,
  toggleAngleState,
  type GymFinderFilter,
} from '../facets';
import { FINDER_BOARD_TYPES, isFinderBoardType } from '../finder-gym';
import { board, gym } from './fixtures';

// Kilter Original (layout 1): size 10 = 12×12 with kickboard, 28 = 16×12. Homewall (layout 8): 21 = 10×10.
const gyms = [
  gym('original-12', { boards: [board('kilter', 'k', { layoutId: 1, sizeId: 10 })] }),
  gym('original-16', { boards: [board('kilter', 'a', { layoutId: 1, sizeId: 28, angleState: 'adjustable' })] }),
  gym('homewall', { boards: [board('kilter', 'o', { layoutId: 8, sizeId: 21 }), board('tension', 'd')] }),
  gym('kilter-default', { boards: [board('kilter', 'd')] }),
  gym('fixed-tension', {
    boards: [board('tension', 'a', { layoutId: 10, sizeId: 6, angleState: 'fixed', fixedAngle: 45 })],
  }),
  gym('moon', { boards: [board('moonboard', 'm')] }),
  gym('garage', { homeWall: true, boards: [board('kilter', 'o', { layoutId: 8, sizeId: 21 })] }),
];

const slugs = (filter: GymFinderFilter) => applyFinderFilter(gyms, filter).map((entry) => entry.slug);

describe('FINDER_BOARD_TYPES', () => {
  it('is the catalogue: every board brand, never spray walls', () => {
    expect(FINDER_BOARD_TYPES).toEqual(expect.arrayContaining(['kilter', 'tension', 'moonboard', 'touchstone']));
    expect(FINDER_BOARD_TYPES).not.toContain('spray');
    expect(FINDER_BOARD_TYPES.slice(0, 3)).toEqual(['kilter', 'tension', 'moonboard']);
    expect([isFinderBoardType('woods'), isFinderBoardType('spray'), isFinderBoardType('crimpwall-2030')]).toEqual([
      true,
      false,
      false,
    ]);
  });
});

describe('gymMatchesFilter', () => {
  it('hides home walls until they are asked for', () => {
    expect(slugs({})).not.toContain('garage');
    expect(slugs({ showHomeWalls: true })).toContain('garage');
  });

  it('never hides your own home wall', () => {
    const mine = gym('my-garage', { homeWall: true, origin: 'mine' });
    const withMine = [...gyms, mine];
    expect(applyFinderFilter(withMine, {}).map((entry) => entry.slug)).toContain('my-garage');
    // "Show home walls" would add only the one someone else listed.
    expect(facetCounts(withMine, {}).homeWalls).toBe(1);
  });

  it('matches a board type on any board', () => {
    expect(slugs({ boardTypes: ['tension'] })).toEqual(['homewall', 'fixed-tension']);
  });

  it('matches layout and size on confirmed setups only', () => {
    expect(slugs({ boardTypes: ['kilter'], layoutIds: [1] })).toEqual(['original-12', 'original-16']);
    expect(slugs({ boardTypes: ['kilter'], layoutIds: [1], sizeIds: [28] })).toEqual(['original-16']);
  });

  it('lets unconfirmed boards through when asked, as maybes', () => {
    expect(slugs({ boardTypes: ['kilter'], layoutIds: [1], includeUnconfirmed: true })).toEqual([
      'original-12',
      'original-16',
      'kilter-default',
    ]);
  });

  it('matches adjustable and fixed from a crawl only', () => {
    expect(slugs({ boardTypes: ['kilter'], angleStates: ['adjustable'] })).toEqual(['original-16']);
    expect(slugs({ boardTypes: ['tension'], angleStates: ['fixed'] })).toEqual(['fixed-tension']);
  });

  it('wants every setup facet on one physical board', () => {
    const split = gym('split', {
      boards: [
        board('kilter', 'k', { layoutId: 1, sizeId: 10 }),
        board('kilter', 'a', { layoutId: 8, sizeId: 21, angleState: 'adjustable' }),
      ],
    });
    expect(gymMatchesFilter(split, { boardTypes: ['kilter'], layoutIds: [1], angleStates: ['adjustable'] })).toBe(
      false,
    );
  });

  it('keeps "two or more board types" a gym-level rule', () => {
    expect(slugs({ multiBoardTypeOnly: true })).toEqual(['homewall']);
  });
});

describe('filter changes', () => {
  it('drops angle states and the include switch when the board type changes', () => {
    const kilter: GymFinderFilter = {
      boardTypes: ['kilter'],
      layoutIds: [1],
      angleStates: ['fixed'],
      includeUnconfirmed: true,
    };
    expect(setFinderBoardTypes(kilter, ['tension'])).toMatchObject({
      boardTypes: ['tension'],
      layoutIds: undefined,
      angleStates: undefined,
      includeUnconfirmed: undefined,
    });
    expect(setFinderBoardTypes(kilter, ['kilter'])).toMatchObject({ layoutIds: [1], angleStates: ['fixed'] });
  });

  it('toggles angle states', () => {
    expect(toggleAngleState({}, 'fixed')).toEqual({ angleStates: ['fixed'] });
    expect(toggleAngleState({ angleStates: ['fixed'] }, 'fixed')).toEqual({ angleStates: undefined });
  });

  it('knows when anything is filtered', () => {
    expect(hasActiveFinderFilter({})).toBe(false);
    expect(hasActiveFinderFilter({ includeUnconfirmed: true })).toBe(false);
    expect(hasActiveFinderFilter({ showHomeWalls: true })).toBe(true);
    expect(hasActiveFinderFilter({ angleStates: ['adjustable'] })).toBe(true);
  });
});

describe('facetCounts', () => {
  it('counts gyms per board type in view, home walls left out', () => {
    const counts = facetCounts(gyms, {});
    expect(counts.boardTypes.slice(0, 3)).toEqual([
      { boardType: 'kilter', count: 4 },
      { boardType: 'tension', count: 2 },
      { boardType: 'moonboard', count: 1 },
    ]);
    expect(counts.setup).toBeNull();
    expect(counts).toMatchObject({ matched: 6, withoutFilters: 6, multiBoardType: 1, homeWalls: 1 });
  });

  it('counts confirmed setups only, with the caption numbers', () => {
    const counts = facetCounts(gyms, { boardTypes: ['kilter'] });
    expect(counts.setup).toMatchObject({ kind: 'counts', boardType: 'kilter', confirmedGyms: 3, totalGyms: 4 });
    if (counts.setup?.kind !== 'counts') {
      return;
    }
    const layouts = Object.fromEntries(counts.setup.layouts.map((option) => [option.id, option.count]));
    expect(layouts).toMatchObject({ 1: 2, 8: 1 });
    expect(counts.setup.sizes).toEqual([]);
    expect(counts.setup.angleStates).toEqual({ adjustable: 1, fixed: 0 });
  });

  it('counts sizes once one layout is picked, whatever the include switch says', () => {
    for (const includeUnconfirmed of [false, true]) {
      const counts = facetCounts(gyms, { boardTypes: ['kilter'], layoutIds: [1], includeUnconfirmed });
      if (counts.setup?.kind !== 'counts') {
        throw new Error('expected setup counts');
      }
      const sizes = Object.fromEntries(counts.setup.sizes.map((option) => [option.label, option.count]));
      expect(sizes).toMatchObject({ '12 x 12 with kickboard': 1, '16 x 12': 1, '12 x 14': 0 });
    }
  });

  it('hides the Angle row when no crawled board is in view', () => {
    const counts = facetCounts(gyms.slice(0, 1), { boardTypes: ['kilter'] });
    expect(counts.setup?.kind === 'counts' && counts.setup.angleStates).toBeNull();
  });

  it('has no setup section for MoonBoard', () => {
    expect(facetCounts(gyms, { boardTypes: ['moonboard'] }).setup).toEqual({ kind: 'moonboard' });
  });

  it('tells a filtered-out view from an empty one', () => {
    const counts = facetCounts(gyms, { boardTypes: ['kilter'], layoutIds: [1], sizeIds: [14] });
    expect(counts).toMatchObject({ matched: 0, withoutFilters: 6 });
  });
});

describe('activeFinderFilterCount', () => {
  it('counts each board type, each setup facet in use and each switch', () => {
    expect(activeFinderFilterCount({})).toBe(0);
    expect(activeFinderFilterCount({ boardTypes: ['kilter', 'tension'] })).toBe(2);
    expect(
      activeFinderFilterCount({
        boardTypes: ['kilter'],
        layoutIds: [1],
        sizeIds: [10, 28],
        angleStates: ['fixed'],
        multiBoardTypeOnly: true,
        showHomeWalls: true,
      }),
    ).toBe(6);
  });

  it('leaves out the include switch, which widens a setup filter rather than adding one', () => {
    expect(activeFinderFilterCount({ boardTypes: ['kilter'], layoutIds: [1], includeUnconfirmed: true })).toBe(2);
    expect(activeFinderFilterCount({ layoutIds: [], sizeIds: [] })).toBe(0);
  });
});
