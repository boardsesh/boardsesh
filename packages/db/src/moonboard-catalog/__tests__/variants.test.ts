import test from 'node:test';
import assert from 'node:assert/strict';
import { moonBoardVariantAliasSource } from '../../moonboard/variant-alias.js';
import { stageCatalogBatch, type StageCatalogBatchArgs } from '../batch.js';
import {
  buildExistingCatalogMatchIndex,
  catalogClimbUuid,
  catalogFingerprintKey,
  catalogProblemToClimbs,
  legacyCatalogClimbUuid,
  type ExistingCatalogClimb,
  type MoonBoardCatalogProblem,
} from '../catalog-helpers.js';
import type { CatalogVariantFacts } from '../variants.js';

const LAYOUT_ID = 7;
const MOVES = 's~C7~|s~E5~|r~G7~|r~G9~|r~I3~|e~I12~|r~J11~|e~K12~';
const TWIN = 'twin-climb-uuid';
const VARIANT_ID = 810001;
const OWNED = legacyCatalogClimbUuid({ id: VARIANT_ID, angle: 40 });
const NO_KICKBOARD = 'method_no_kickboard';
const OWN_ID = catalogClimbUuid({ id: VARIANT_ID });

function problem(overrides: Partial<MoonBoardCatalogProblem> & { id: number }): MoonBoardCatalogProblem {
  return {
    name: `Problem ${overrides.id}`,
    setter: 'A Setter',
    climbMethod: 'Any marked holds',
    moves: MOVES,
    holdsetup: 22,
    dateInserted: '2025-08-12T15:25:21.973',
    dateDeleted: null,
    Active: true,
    configurations: [{ apiId: 1, grade: '6A+', userGrade: '6A+', userRating: 3, configuration: '40°', repeats: 30 }],
    ...overrides,
  };
}

const variant = (overrides: Partial<MoonBoardCatalogProblem> = {}) =>
  problem({ id: VARIANT_ID, name: 'Variant No Kick', climbMethod: 'No kickboard', ...overrides });

function fingerprintOf(source: MoonBoardCatalogProblem): string {
  const mapped = catalogProblemToClimbs(source, LAYOUT_ID);
  assert.ok(mapped);
  return mapped.holdFingerprint;
}

/** Facts of a run that writes variant aliases, unless overridden. */
function facts(overrides: Partial<CatalogVariantFacts> = {}): CatalogVariantFacts {
  return {
    unlistedRows: new Map([
      [OWNED, { layoutId: LAYOUT_ID, fingerprint: fingerprintOf(variant()), method: NO_KICKBOARD }],
    ]),
    methodByListedUuid: new Map(),
    inboundAliases: new Map(),
    variantAliasUuids: new Set(),
    aliasNewVariants: true,
    ...overrides,
  };
}

function stage(overrides: Partial<StageCatalogBatchArgs> & { problems: MoonBoardCatalogProblem[] }) {
  const index = new Map<string, ExistingCatalogClimb[]>([
    [catalogFingerprintKey(LAYOUT_ID, fingerprintOf(variant())), [{ uuid: TWIN, name: 'Twin' }]],
  ]);
  return stageCatalogBatch({
    layoutId: LAYOUT_ID,
    existingIndex: index,
    existingClimbUuids: new Set([TWIN, OWNED]),
    canonicalByAlias: new Map([
      [TWIN, TWIN],
      [OWNED, OWNED],
    ]),
    upstreamSyncedAt: '2026-01-01T00:00:00.000Z',
    variantFacts: facts(),
    onWarning: () => {},
    ...overrides,
  });
}

const aliasFor = <Row extends { aliasUuid: string }>(aliases: Row[], uuid: string) =>
  aliases.find((row) => row.aliasUuid === uuid);

void test('a method variant owning an old unlisted row is aliased to its listed twin and writes nothing else', () => {
  const { climbs, stats, holds, aliases, counters } = stage({ problems: [variant()] });

  assert.equal(counters.aliasedVariants, 1);
  assert.equal(counters.skippedHijacked, 0);
  assert.equal(counters.matched, 0);
  assert.deepEqual([climbs.length, stats.length, holds.length], [0, 0, 0]);
  for (const uuid of [catalogClimbUuid({ id: VARIANT_ID }), OWNED]) {
    assert.deepEqual(aliasFor(aliases, uuid), {
      boardType: 'moonboard',
      aliasUuid: uuid,
      canonicalUuid: TWIN,
      source: moonBoardVariantAliasSource('method_no_kickboard'),
    });
  }
  assert.equal(aliasFor(aliases, TWIN), undefined, "the twin's own self-alias keeps its source");
});

void test('a rerun after the aliases landed still treats the problem as a variant', () => {
  const { aliases, climbs, counters } = stage({
    problems: [variant()],
    canonicalByAlias: new Map([
      [TWIN, TWIN],
      [OWNED, TWIN],
      [catalogClimbUuid({ id: VARIANT_ID }), TWIN],
    ]),
  });
  assert.equal(counters.aliasedVariants, 1);
  assert.equal(climbs.length, 0, 'the variant never contests the twin for its climb row');
  assert.equal(aliasFor(aliases, OWNED)?.canonicalUuid, TWIN);
});

void test('the twin in the same file keeps its own name and stats, even against a busier variant', () => {
  const twinProblem = problem({ id: 810000, name: 'Twin', configurations: [variant().configurations![0]] });
  const busyVariant = variant({
    configurations: [{ apiId: 1, grade: '6B', userGrade: '6B', configuration: '40°', repeats: 9000 }],
  });
  const { climbs, stats, counters } = stage({ problems: [busyVariant, twinProblem] });

  assert.equal(counters.aliasedVariants, 1);
  assert.equal(counters.matched, 1);
  assert.equal(counters.sharedClimbInBatch, 0);
  assert.deepEqual(
    climbs.map((climb) => [climb.uuid, climb.name, climb.characteristics]),
    [[TWIN, 'Twin', null]],
  );
  assert.equal(stats[0].upstreamAscensionistCount, 30);
});

const THIRD = 'third-listed-climb-uuid';
const ownRows: [string, string][] = [
  [TWIN, TWIN],
  [OWNED, OWNED],
  [THIRD, THIRD],
];
const config40 = variant().configurations![0];

const stillHijacked: [string, Partial<StageCatalogBatchArgs>][] = [
  ['no facts were loaded', { variantFacts: undefined }],
  ['the problem has no method', { problems: [variant({ climbMethod: 'Any marked holds' })] }],
  ['the twin has the same method', { variantFacts: facts({ methodByListedUuid: new Map([[TWIN, NO_KICKBOARD]]) }) }],
  ['the owned row is listed', { variantFacts: facts({ unlistedRows: new Map() }) }],
  [
    'the owned row has other holds',
    {
      variantFacts: facts({
        unlistedRows: new Map([[OWNED, { layoutId: 7, fingerprint: 'other', method: NO_KICKBOARD }]]),
      }),
    },
  ],
  [
    'the owned row sits on another layout',
    {
      variantFacts: facts({
        unlistedRows: new Map([[OWNED, { layoutId: 6, fingerprint: fingerprintOf(variant()), method: NO_KICKBOARD }]]),
      }),
    },
  ],
  [
    'the owned row has another method',
    {
      variantFacts: facts({
        unlistedRows: new Map([[OWNED, { layoutId: 7, fingerprint: fingerprintOf(variant()), method: null }]]),
      }),
    },
  ],
  [
    'the owned row redirects to a third climb',
    {
      existingClimbUuids: new Set([TWIN, OWNED, 'third']),
      canonicalByAlias: new Map([
        [TWIN, TWIN],
        [OWNED, 'third'],
      ]),
    },
  ],
  [
    'another climb redirects through the owned row',
    { variantFacts: facts({ inboundAliases: new Map([[OWNED, ['someone-else']]]) }) },
  ],
  [
    'the twin has the same name',
    {
      existingIndex: new Map([
        [catalogFingerprintKey(LAYOUT_ID, fingerprintOf(variant())), [{ uuid: TWIN, name: ' variant no kick ' }]],
      ]),
    },
  ],
  [
    "its holds reach the twin only through another listed row's redirect",
    {
      existingIndex: new Map([
        [
          catalogFingerprintKey(LAYOUT_ID, fingerprintOf(variant())),
          [{ uuid: TWIN, name: 'Listed A', storedUuid: 'listed-a' }],
        ],
      ]),
    },
  ],
  [
    'its id alias already resolves to a third climb',
    {
      existingClimbUuids: new Set([TWIN, OWNED, THIRD]),
      canonicalByAlias: new Map([...ownRows, [OWN_ID, THIRD]]),
    },
  ],
  [
    'its legacy alias at a graded angle already resolves to a third climb',
    {
      problems: [variant({ configurations: [...variant().configurations!, { ...config40, configuration: '25°' }] })],
      existingClimbUuids: new Set([TWIN, OWNED, THIRD]),
      canonicalByAlias: new Map([...ownRows, [legacyCatalogClimbUuid({ id: VARIANT_ID, angle: 25 }), THIRD]]),
    },
  ],
  [
    'its id alias sits in a redirect cycle',
    {
      canonicalByAlias: new Map([...ownRows, [OWN_ID, 'cycle-step'], ['cycle-step', OWN_ID]]),
    },
  ],
  [
    "the twin is the problem's own climb",
    {
      existingIndex: new Map([
        [catalogFingerprintKey(LAYOUT_ID, fingerprintOf(variant())), [{ uuid: OWN_ID, name: 'Twin' }]],
      ]),
      existingClimbUuids: new Set([OWN_ID, OWNED]),
      canonicalByAlias: new Map([
        [OWN_ID, OWN_ID],
        [OWNED, OWNED],
      ]),
      variantFacts: facts({
        unlistedRows: new Map([
          [OWN_ID, { layoutId: LAYOUT_ID, fingerprint: fingerprintOf(variant()), method: NO_KICKBOARD }],
          [OWNED, { layoutId: LAYOUT_ID, fingerprint: fingerprintOf(variant()), method: NO_KICKBOARD }],
        ]),
      }),
    },
  ],
];

for (const [reason, overrides] of stillHijacked) {
  void test(`the hijack guard still skips the problem when ${reason}`, () => {
    const { aliases, climbs, counters } = stage({ problems: [variant()], ...overrides });
    assert.equal(counters.aliasedVariants, 0);
    assert.equal(counters.skippedHijacked, 1);
    assert.deepEqual([aliases.length, climbs.length], [0, 0]);
  });
}

void test('a problem aliased as a variant before is skipped, not merged, once the rule stops holding', () => {
  const { aliases, climbs, counters } = stage({
    problems: [variant()],
    canonicalByAlias: new Map([
      [TWIN, TWIN],
      [OWNED, TWIN],
      [OWN_ID, TWIN],
    ]),
    variantFacts: facts({
      methodByListedUuid: new Map([[TWIN, NO_KICKBOARD]]),
      variantAliasUuids: new Set([OWNED, OWN_ID]),
    }),
  });
  assert.equal(counters.aliasedVariants, 0);
  assert.equal(counters.matched, 0);
  assert.equal(counters.skippedHijacked, 1);
  assert.deepEqual([aliases.length, climbs.length], [0, 0], "the twin's name and stats stay");
});

const aliasedBefore = new Map([
  [TWIN, TWIN],
  [OWNED, TWIN],
  [OWN_ID, TWIN],
]);

const busyVariant = variant({
  configurations: [{ apiId: 1, grade: '6B', userGrade: '6B', configuration: '40°', repeats: 9000 }],
});

/** A run that does not write variant aliases must leave the twin's data and every alias alone. */
function assertKeptWithoutStaging(overrides: Partial<StageCatalogBatchArgs>) {
  const { aliases, climbs, stats, counters } = stage({
    problems: [busyVariant, problem({ id: 810000, name: 'Twin' })],
    ...overrides,
  });
  assert.equal(counters.aliasedVariants, 1);
  assert.equal(counters.skippedHijacked, 0);
  assert.equal(counters.sharedClimbInBatch, 0, 'the variant never contests the twin for its climb row');
  assert.deepEqual(
    climbs.map((climb) => [climb.uuid, climb.name]),
    [[TWIN, 'Twin']],
  );
  assert.equal(stats[0].upstreamAscensionistCount, 30);
  assert.equal(aliasFor(aliases, OWNED), undefined, 'no variant alias is staged');
  assert.equal(aliasFor(aliases, OWN_ID), undefined);
}

void test('without the opt-in, a variant is kept off its twin and nothing of it is staged', () => {
  assertKeptWithoutStaging({ variantFacts: facts({ aliasNewVariants: false }) });
});

void test('without the opt-in, a variant aliased before keeps its aliases and never merges over the twin', () => {
  assertKeptWithoutStaging({
    canonicalByAlias: aliasedBefore,
    variantFacts: facts({ aliasNewVariants: false, variantAliasUuids: new Set([OWNED, OWN_ID]) }),
  });
});

void test('without the opt-in, a variant whose row already redirects to the twin does not merge over it', () => {
  // An ordinary redirect (for example a repaired dedup alias) hides the row from the hijack guard.
  assertKeptWithoutStaging({
    canonicalByAlias: new Map([
      [TWIN, TWIN],
      [OWNED, TWIN],
    ]),
    variantFacts: facts({ aliasNewVariants: false }),
  });
});

void test('the match index marks a listed row filed under its own holds but resolving to another climb', () => {
  const holds = fingerprintOf(variant());
  const index = buildExistingCatalogMatchIndex(
    [
      { uuid: 'listed-a', layoutId: LAYOUT_ID, name: 'Listed A', isListed: true },
      { uuid: TWIN, layoutId: LAYOUT_ID, name: 'Twin', isListed: true },
    ],
    new Map([
      ['listed-a', holds],
      [TWIN, 'other-holds'],
    ]),
    new Map([
      ['listed-a', TWIN],
      [TWIN, TWIN],
    ]),
  );
  assert.deepEqual(index.get(catalogFingerprintKey(LAYOUT_ID, holds)), [
    { uuid: TWIN, storedUuid: 'listed-a', name: 'Listed A' },
  ]);
  assert.deepEqual(index.get(catalogFingerprintKey(LAYOUT_ID, 'other-holds')), [
    { uuid: TWIN, storedUuid: TWIN, name: 'Twin' },
  ]);
});

void test('without the opt-in, an id alias on a third climb is still reported, not counted as a variant', () => {
  const { aliases, counters } = stage({
    problems: [variant()],
    existingClimbUuids: new Set([TWIN, OWNED, THIRD]),
    canonicalByAlias: new Map([...ownRows, [OWN_ID, THIRD]]),
    variantFacts: facts({ aliasNewVariants: false }),
  });
  assert.deepEqual([counters.aliasedVariants, counters.skippedHijacked, aliases.length], [0, 1, 0]);
});

// An earlier ordinary merge redirected the variant's rows to the twin and left
// its method on the twin, so the variant looks like a duplicate of the twin.
for (const aliasNewVariants of [true, false]) {
  void test(`a twin carrying the variant's method from an ordinary merge keeps its stats (opt-in ${aliasNewVariants})`, () => {
    const { aliases, climbs, stats, counters } = stage({
      problems: [problem({ id: 810000, name: 'Twin' }), busyVariant],
      canonicalByAlias: new Map([
        [TWIN, TWIN],
        [OWNED, TWIN],
        [OWN_ID, TWIN],
      ]),
      variantFacts: facts({ aliasNewVariants, methodByListedUuid: new Map([[TWIN, NO_KICKBOARD]]) }),
    });
    assert.deepEqual([counters.aliasedVariants, counters.skippedHijacked, counters.matched], [0, 1, 1]);
    assert.deepEqual(
      climbs.map((climb) => [climb.uuid, climb.name, climb.characteristics]),
      [[TWIN, 'Twin', null]],
    );
    assert.deepEqual(
      stats.map((stat) => stat.upstreamAscensionistCount),
      [30],
    );
    assert.equal(aliasFor(aliases, OWNED), undefined);
    assert.equal(aliasFor(aliases, OWN_ID), undefined);
  });
}

void test("an alias from the problem's own id into its owned row does not block the rule", () => {
  const { aliases, counters } = stage({
    problems: [variant()],
    canonicalByAlias: new Map([
      [TWIN, TWIN],
      [OWNED, OWNED],
      [OWN_ID, OWNED],
    ]),
    variantFacts: facts({ inboundAliases: new Map([[OWNED, [OWN_ID]]]) }),
  });
  assert.equal(counters.aliasedVariants, 1);
  assert.equal(aliasFor(aliases, OWN_ID)?.canonicalUuid, TWIN);
});

void test('an old legacy alias that resolves through the owned row points straight at the twin', () => {
  const oldAngle = legacyCatalogClimbUuid({ id: VARIANT_ID, angle: 25 });
  const { aliases, counters } = stage({
    problems: [variant()],
    canonicalByAlias: new Map([
      [TWIN, TWIN],
      [OWNED, OWNED],
      [oldAngle, OWNED],
    ]),
    variantFacts: facts({ inboundAliases: new Map([[OWNED, [oldAngle]]]) }),
  });
  assert.equal(counters.aliasedVariants, 1);
  assert.deepEqual(aliasFor(aliases, oldAngle), {
    boardType: 'moonboard',
    aliasUuid: oldAngle,
    canonicalUuid: TWIN,
    source: moonBoardVariantAliasSource(NO_KICKBOARD),
  });
});

void test('an older alias at an angle the variant is no longer graded at takes the variant source', () => {
  const oldAngle = legacyCatalogClimbUuid({ id: VARIANT_ID, angle: 25 });
  const { aliases, counters } = stage({
    problems: [variant()],
    canonicalByAlias: new Map([
      [TWIN, TWIN],
      [OWNED, OWNED],
      [oldAngle, TWIN],
    ]),
  });
  assert.equal(counters.aliasedVariants, 1);
  assert.equal(aliasFor(aliases, oldAngle)?.source, moonBoardVariantAliasSource(NO_KICKBOARD));
});

void test('a variant with no row of its own keeps the ordinary merge', () => {
  const { counters } = stage({ problems: [variant()], existingClimbUuids: new Set([TWIN]) });
  assert.equal(counters.aliasedVariants, 0);
  assert.equal(counters.matched, 1);
});

void test('a withdrawn variant does not take its twin out of search', () => {
  const idAlias = catalogClimbUuid({ id: VARIANT_ID });
  const { withdrawnClimbUuids, counters } = stage({
    problems: [variant({ dateDeleted: '2026-12-01T00:00:00' })],
    canonicalByAlias: new Map([
      [TWIN, TWIN],
      [OWNED, TWIN],
      [idAlias, TWIN],
    ]),
    variantFacts: facts({ variantAliasUuids: new Set([OWNED, idAlias]) }),
  });
  assert.equal(counters.withdrawn, 1);
  assert.deepEqual(withdrawnClimbUuids, [OWNED], 'only its own unlisted row, never the twin');
});

void test('every problem lands in exactly one counter with variants in the file', () => {
  const problems = [variant(), problem({ id: 810000, name: 'Twin' }), problem({ id: 810002, moves: 's~A1~|e~B18~' })];
  const { counters } = stage({ problems });
  const accounted =
    counters.matched +
    counters.inserted +
    counters.sharedClimbInBatch +
    counters.skippedProblems +
    counters.skippedAmbiguous +
    counters.skippedDrifted +
    counters.skippedHijacked +
    counters.aliasedVariants;
  assert.equal(accounted, problems.length);
});
