import { describe, it, expect } from 'vitest';
import { AURORA_BOARDS, SUPPORTED_BOARDS } from '@boardsesh/shared-schema';
import {
  getBoardCapabilities,
  LAYERED_WALL_BOARD_NAMES,
  QUANTUM_BOARD_FLAG,
  HIDDEN_WITHDRAWN_CLIMB_BOARD_NAMES,
  hidesWithdrawnCatalogClimbs,
  STATIC_BOARD_RENDER_NAMES,
  supportsStaticBoardRender,
  supportsPublicClimbLinks,
  supportsLayerOverlapFiltering,
  type BoardCapabilities,
} from '../board-capabilities';

const AURORA_ROW: BoardCapabilities = {
  catalogSource: 'bundled',
  angleOptionsSource: 'bundled',
  publicClimbLinks: true,
  crowdGrade: true,
  // Aurora grades every angle independently, so the browsed angle is the right
  // one to read and search stays pinned to it unless a caller opts out (#5405).
  angleBoundClimbs: false,
  climbCreation: true,
  explicitClimbRules: false,
  multiFrameClimbs: true,
  nativeBoardControl: true,
  auroraAppLink: true,
  benchmarkTerm: 'benchmark',
  maxActiveWallClimbs: 1,
  maxLightsPerWallClimb: null,
  staticBoardRender: true,
  withdrawnCatalogClimbs: 'readable',
};

// The whole table in one place: change a row here and the reviewer sees exactly
// which surface turns on or off.
const EXPECTED: Record<string, BoardCapabilities> = {
  // Kilter's own app has no benchmarks and calls its list Verified.
  kilter: { ...AURORA_ROW, benchmarkTerm: 'verified' },
  tension: AURORA_ROW,
  decoy: AURORA_ROW,
  touchstone: AURORA_ROW,
  grasshopper: AURORA_ROW,
  soill: AURORA_ROW,
  moonboard: {
    catalogSource: 'bundled',
    angleOptionsSource: 'bundled',
    publicClimbLinks: true,
    crowdGrade: false,
    // One grade per problem, at the angle it was set at — so the same shape as
    // Woods, but held false because the fallback costs 1 ms -> 936 ms on its
    // largest layout and 88% of its searches are at the angle that was never
    // broken. See the field's doc comment for the production measurements.
    angleBoundClimbs: false,
    climbCreation: true,
    explicitClimbRules: false,
    multiFrameClimbs: true,
    nativeBoardControl: true,
    auroraAppLink: false,
    benchmarkTerm: 'benchmark',
    maxActiveWallClimbs: 1,
    maxLightsPerWallClimb: null,
    staticBoardRender: true,
    withdrawnCatalogClimbs: 'readable',
  },
  woods: {
    catalogSource: 'bundled',
    angleOptionsSource: 'bundled',
    publicClimbLinks: true,
    crowdGrade: false,
    // 5,392 listed climbs share 5,398 stats rows — one per climb, at its set angle.
    angleBoundClimbs: true,
    climbCreation: true,
    explicitClimbRules: true,
    multiFrameClimbs: false,
    // The static PRODUCT capability (Swift drives Woods since #3314); consumers
    // still gate per-binary via nativeBleSupportsBoard.
    nativeBoardControl: true,
    auroraAppLink: false,
    benchmarkTerm: 'benchmark',
    maxActiveWallClimbs: 1,
    maxLightsPerWallClimb: null,
    staticBoardRender: true,
    withdrawnCatalogClimbs: 'readable',
  },
  spray: {
    catalogSource: 'personal',
    angleOptionsSource: 'bundled',
    publicClimbLinks: true,
    // A climber's own wall: the only thing it does is let climbs be set on it.
    // No LEDs and no firmware (so nothing native to drive), no vendor site, no
    // crowd grade (the setter's grade is required on publish instead), and one
    // frame per climb. Its angle is fixed at creation, so climbs are browsed at
    // the only angle they exist at and need no cross-angle stats fallback.
    crowdGrade: false,
    angleBoundClimbs: false,
    climbCreation: true,
    explicitClimbRules: false,
    multiFrameClimbs: false,
    nativeBoardControl: false,
    auroraAppLink: false,
    benchmarkTerm: 'benchmark',
    maxActiveWallClimbs: 1,
    maxLightsPerWallClimb: null,
    staticBoardRender: false,
    withdrawnCatalogClimbs: 'readable',
  },
  quantum: {
    launchFlag: QUANTUM_BOARD_FLAG,
    // Pinned by board-visibility-equivalence.test.ts, against the pre-table rule.
    isConfigReleased: expect.any(Function),
    catalogSource: 'bundled',
    angleOptionsSource: 'catalog',
    publicClimbLinks: false,
    crowdGrade: true,
    angleBoundClimbs: false,
    climbCreation: true,
    explicitClimbRules: false,
    multiFrameClimbs: false,
    nativeBoardControl: false,
    auroraAppLink: false,
    benchmarkTerm: 'benchmark',
    maxActiveWallClimbs: 4,
    maxLightsPerWallClimb: 92,
    staticBoardRender: false,
    withdrawnCatalogClimbs: 'hidden',
  },
};

describe('getBoardCapabilities', () => {
  it.each(Object.entries(EXPECTED))('answers the whole table for %s', (boardName, capabilities) => {
    expect(getBoardCapabilities(boardName)).toEqual(capabilities);
  });

  it('covers every supported board', () => {
    // A new board in SUPPORTED_BOARDS without a row here would silently inherit
    // the Aurora defaults — every feature on, including ones it can't do.
    expect(Object.keys(EXPECTED).sort()).toEqual([...SUPPORTED_BOARDS].sort());
  });

  it('gives every Aurora board the full feature set', () => {
    for (const auroraBoard of AURORA_BOARDS) {
      expect({ ...getBoardCapabilities(auroraBoard), benchmarkTerm: AURORA_ROW.benchmarkTerm }).toEqual(AURORA_ROW);
    }
  });

  it('lets climbs be authored on every supported board', () => {
    // Woods was the last board that could be browsed but not authored on
    // (#4750). If a new board arrives that genuinely can't, give it its own row
    // above and delete this case — don't loosen it.
    for (const boardName of SUPPORTED_BOARDS) {
      expect(getBoardCapabilities(boardName).climbCreation).toBe(true);
    }
  });

  it('states both climb rules explicitly on Woods only', () => {
    const explicit = SUPPORTED_BOARDS.filter((boardName) => getBoardCapabilities(boardName).explicitClimbRules);
    expect(explicit).toEqual(['woods']);
  });

  it('withholds multi-frame climbs from Woods and spray', () => {
    // `getWoodsBluetoothPacket` throws WoodsMultiFrameError on the comma a second
    // frame introduces, so a multi-frame Woods climb would save and then refuse
    // to light the wall. Spray is a product decision instead: a wall has no
    // lights to step through, so a route/circuit has nothing to animate.
    const singleFrameOnly = SUPPORTED_BOARDS.filter((boardName) => !getBoardCapabilities(boardName).multiFrameClimbs);
    expect(singleFrameOnly.sort()).toEqual(['quantum', 'spray', 'woods']);
  });

  it('drives no board natively except through a Boardsesh binary, and never spray', () => {
    // The one board with no hardware at all. A true here would route a wall with
    // no LEDs to the Swift encoder and try to write a packet to nothing.
    expect(getBoardCapabilities('spray').nativeBoardControl).toBe(false);
  });

  it('is case-insensitive', () => {
    // The play drawer passes the board name straight through from a climb row,
    // where it has shown up capitalised ("MoonBoard").
    expect(getBoardCapabilities('MoonBoard').crowdGrade).toBe(false);
    expect(getBoardCapabilities('Woods').explicitClimbRules).toBe(true);
  });

  it('falls back to the Aurora defaults for an unknown or absent board', () => {
    // Today's behaviour for every caller that used to ask `boardName !== 'woods'`:
    // anything unrecognised keeps every feature on, and callers that care about a
    // missing board guard on it separately.
    expect(getBoardCapabilities(undefined)).toEqual(AURORA_ROW);
    expect(getBoardCapabilities('')).toEqual(AURORA_ROW);
    expect(getBoardCapabilities('not-a-board')).toEqual(AURORA_ROW);
  });

  it('derives the static renderer allowlist from the same total table', () => {
    expect(STATIC_BOARD_RENDER_NAMES).toContain('woods');
    expect(STATIC_BOARD_RENDER_NAMES).not.toContain('quantum');
    expect(supportsStaticBoardRender('Kilter')).toBe(true);
    expect(supportsStaticBoardRender('quantum')).toBe(false);
    expect(supportsStaticBoardRender('not-a-board')).toBe(false);
  });
});

describe('public climb links', () => {
  it.each(SUPPORTED_BOARDS)('keeps the public link contract for %s', (boardName) => {
    expect(supportsPublicClimbLinks(boardName)).toBe(boardName !== 'quantum');
  });
  it('keeps the established unknown-board fallback', () => {
    expect(supportsPublicClimbLinks(undefined)).toBe(true);
    expect(supportsPublicClimbLinks('QUANTUM')).toBe(false);
  });
});

describe('independent-layer occupancy filtering', () => {
  it.each(SUPPORTED_BOARDS)('uses the controller layer capability for %s', (boardName) => {
    expect(supportsLayerOverlapFiltering(boardName)).toBe(boardName === 'quantum');
  });
  it('keeps unknown boards on the single-climb fallback', () => {
    expect(supportsLayerOverlapFiltering(undefined)).toBe(false);
    expect(supportsLayerOverlapFiltering('QUANTUM')).toBe(true);
  });
  it('lists the layered boards from the same capability', () => {
    expect(LAYERED_WALL_BOARD_NAMES).toEqual(['quantum']);
  });
  it.each(LAYERED_WALL_BOARD_NAMES)('caps the lights of every layer on %s', (boardName) => {
    // Layer presence and the overlap filter are bounded by this cap
    // (@boardsesh/board-layers), so a layered board without one would leave
    // every layer's geometry unknown and the filter permanently off.
    expect(getBoardCapabilities(boardName).maxLightsPerWallClimb).toBeGreaterThan(0);
  });
});

describe('withdrawn catalogue climbs', () => {
  it('hides them on Quantum only; every other board keeps them readable by uuid', () => {
    // MoonBoard withdrawn problems and Kilter deletions stay readable so a logbook
    // entry still resolves. Quantum's supplier withdraws a route it may no longer show.
    expect(HIDDEN_WITHDRAWN_CLIMB_BOARD_NAMES).toEqual(['quantum']);
  });
  it.each(SUPPORTED_BOARDS)('answers the gate from the capability row for %s', (boardName) => {
    expect(hidesWithdrawnCatalogClimbs(boardName)).toBe(
      getBoardCapabilities(boardName).withdrawnCatalogClimbs === 'hidden',
    );
  });
  it('matches board names exactly, as the SQL predicates and the old `=== quantum` gates do', () => {
    expect(hidesWithdrawnCatalogClimbs('QUANTUM')).toBe(false);
    expect(hidesWithdrawnCatalogClimbs(undefined)).toBe(false);
    expect(hidesWithdrawnCatalogClimbs(null)).toBe(false);
    expect(hidesWithdrawnCatalogClimbs('not-a-board')).toBe(false);
  });
});
