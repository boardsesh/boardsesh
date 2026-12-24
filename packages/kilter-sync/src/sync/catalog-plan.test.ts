import { describe, expect, it } from 'vitest';

import type { CatalogLayoutDefinition } from './catalog-control';
import {
  buildDeltaQueries,
  catalogMappingVersion,
  groupDelta,
  isFullRefreshDue,
  isFullRetryHeldBack,
  isHousekeepingDue,
  mergeLayoutDefinitions,
} from './catalog-plan';
import { catalogClimb } from './__fixtures__/catalog';

function definition(overrides: Partial<CatalogLayoutDefinition> = {}): CatalogLayoutDefinition {
  return {
    layoutUuid: '27',
    layoutId: 1,
    productName: 'Kilter Board Original',
    edgeLeft: 0,
    edgeRight: 144,
    edgeBottom: 0,
    edgeTop: 156,
    isListed: true,
    ...overrides,
  };
}

const { layoutUuid: _layoutUuid, layoutId: _layoutId, ...receivedFields } = definition();
const received = (productLayoutUuid: string, overrides: Partial<typeof receivedFields> = {}) => ({
  ...receivedFields,
  productLayoutUuid,
  ...overrides,
});

const at = (iso: string) => new Date(iso);

describe('when each kind of refresh is due', () => {
  it('runs housekeeping once per six-hour UTC window', () => {
    const now = at('2026-12-25T06:08:00Z').getTime();
    expect(isHousekeepingDue(at('2026-12-25T05:53:00Z'), now)).toBe(true);
    expect(isHousekeepingDue(at('2026-12-25T06:00:00Z'), now)).toBe(false);
    // An outage that spans whole windows still owes one.
    expect(isHousekeepingDue(at('2026-12-24T06:05:00Z'), now)).toBe(true);
  });

  it('wants a full import weekly, and holds back one that started under five hours ago', () => {
    const now = at('2026-12-25T06:00:00Z').getTime();
    expect(isFullRefreshDue(at('2026-12-18T06:00:01Z'), now)).toBe(false);
    expect(isFullRefreshDue(at('2026-12-18T06:00:00Z'), now)).toBe(true);
    expect(isFullRetryHeldBack(null, now)).toBe(false);
    expect(isFullRetryHeldBack(at('2026-12-25T01:00:01Z'), now)).toBe(true);
    expect(isFullRetryHeldBack(at('2026-12-25T01:00:00Z'), now)).toBe(false);
  });
});

describe('mergeLayoutDefinitions', () => {
  it('keeps saved layouts Kilter left out and names the ones it never described', () => {
    const { definitions, undefinedLayouts } = mergeLayoutDefinitions(
      { byBoardLayout: new Map([[1, ['27', '28', '29']]]), receivedLayouts: [received('27', { edgeRight: 170 })] },
      [definition(), definition({ layoutUuid: '28' })],
    );
    expect(definitions).toEqual([definition({ edgeRight: 170 }), definition({ layoutUuid: '28' })]);
    expect(undefinedLayouts).toEqual(['29']);
  });

  it('records a delisted layout, and ignores unmapped layouts and unusable edges', () => {
    const { definitions, undefinedLayouts } = mergeLayoutDefinitions(
      {
        byBoardLayout: new Map([[1, ['28']]]),
        receivedLayouts: [
          received('27', { isListed: false }),
          received('28', { edgeTop: Number.NaN }),
          received('unmapped'),
        ],
      },
      [definition()],
    );
    expect(definitions).toEqual([definition({ isListed: false })]);
    expect(undefinedLayouts).toEqual(['28']);
  });
});

describe('catalogMappingVersion', () => {
  const placements = [
    { layoutId: 1, id: 100, holeId: 10 },
    { layoutId: 1, id: 101, holeId: 11 },
  ];
  const initial = catalogMappingVersion([definition(), definition({ layoutUuid: '28' })], placements);

  it('does not depend on row order or on delisted layouts', () => {
    expect(
      catalogMappingVersion(
        [definition({ layoutUuid: '28' }), definition(), definition({ layoutUuid: '99', isListed: false })],
        [...placements].reverse(),
      ),
    ).toBe(initial);
  });

  it.each([
    ['a new layout', [definition(), definition({ layoutUuid: '28' }), definition({ layoutUuid: '29' })], placements],
    ['another board layout', [definition({ layoutId: 8 }), definition({ layoutUuid: '28' })], placements],
    ['new edges', [definition({ edgeTop: 170 }), definition({ layoutUuid: '28' })], placements],
    [
      'a moved placement',
      [definition(), definition({ layoutUuid: '28' })],
      [placements[0], { ...placements[1], holeId: 12 }],
    ],
  ])('changes with %s', (_, definitions, holes) => {
    expect(catalogMappingVersion(definitions, holes)).not.toBe(initial);
  });
});

describe('buildDeltaQueries', () => {
  it('asks once per product and size, five minutes back, and never for a delisted layout', () => {
    const queries = buildDeltaQueries(
      [
        definition(),
        definition({ layoutUuid: '28' }),
        definition({ layoutUuid: '29', edgeTop: 170 }),
        definition({ layoutUuid: '30', edgeTop: 200, isListed: false }),
      ],
      at('2026-12-25T06:00:00Z'),
    );
    expect(queries.map((query) => query.prioritizedProductLayoutUuid)).toEqual(['27', '29']);
    expect(queries[0]).toMatchObject({
      productName: 'Kilter Board Original',
      edgeTop: 156,
      lastUpdatedAt: '2026-12-25T05:55:00.000Z',
    });
  });
});

describe('groupDelta', () => {
  const stat = (climbUuid: string, angle: number, ascentCount: number) => ({
    climbUuid,
    angle,
    ascentCount,
    currentDifficultyId: null,
    difficultyAverage: null,
    qualityAverage: null,
    faUsername: null,
    faAt: null,
  });

  it('keeps the newest copy of a repeated row and one climb per uuid, whatever its casing', () => {
    const { delta, unknownLayoutRows } = groupDelta(
      [
        { climb: catalogClimb({ climbUuid: 'ABC', name: 'Old' }), stat: stat('ABC', 40, 5) },
        { climb: catalogClimb({ climbUuid: 'abc', name: 'New' }), stat: stat('abc', 40, 6) },
        { climb: catalogClimb({ climbUuid: 'abc', name: 'New' }), stat: stat('abc', 45, 1) },
        { climb: catalogClimb({ climbUuid: 'other', productLayoutUuid: 'unmapped' }), stat: null },
      ],
      [definition()],
    );
    expect(unknownLayoutRows).toBe(1);
    expect([...delta.keys()]).toEqual(['27']);
    expect(delta.get('27')?.climbs.map((climb) => climb.name)).toEqual(['New']);
    expect(delta.get('27')?.stats.map((row) => [row.angle, row.ascentCount])).toEqual([
      [40, 6],
      [45, 1],
    ]);
  });
});
