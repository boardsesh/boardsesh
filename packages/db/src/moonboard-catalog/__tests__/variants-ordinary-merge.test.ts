import test from 'node:test';
import assert from 'node:assert/strict';
import { moonBoardVariantAliasSource } from '../../moonboard/variant-alias.js';
import type { StageCatalogBatchArgs } from '../batch.js';
import { catalogProblemToClimbs, legacyCatalogClimbUuid } from '../catalog-helpers.js';
import {
  LAYOUT_ID,
  NO_KICKBOARD,
  OWN_ID,
  OWNED,
  TWIN,
  TWIN_ID,
  VARIANT_ID,
  aliasFor,
  busyVariant,
  facts,
  fingerprintOf,
  problem,
  stage,
  variant,
} from './variant-fixtures.js';

// A method variant that an earlier ordinary merge already redirected to its
// twin. The hijack guard cannot see rows that already resolve to the twin, so
// without these checks the ordinary merge would write the variant's stats,
// method and description over the twin's on every run.

const twinProblem = problem({ id: TWIN_ID, name: 'Twin' });
const twinDescription = catalogProblemToClimbs(twinProblem, LAYOUT_ID)?.description ?? null;
const mergedBefore = new Map([
  [TWIN, TWIN],
  [OWNED, TWIN],
  [OWN_ID, TWIN],
]);
/** No row of its own: only the variant's ids redirect to the twin. */
const idsOnly: Partial<StageCatalogBatchArgs> = {
  existingClimbUuids: new Set([TWIN]),
  canonicalByAlias: new Map([
    [TWIN, TWIN],
    [OWN_ID, TWIN],
  ]),
};
const ownedRow = (method: string | null) =>
  new Map([[OWNED, { layoutId: LAYOUT_ID, fingerprint: fingerprintOf(variant()), method }]]);
const twinMethod = new Map([[TWIN, NO_KICKBOARD]]);
const VARIANT_SOURCE = moonBoardVariantAliasSource(NO_KICKBOARD);

type GuardCase = [string, Partial<StageCatalogBatchArgs>, Parameters<typeof facts>[0]];

/** Each case: the variant is skipped, and only the twin's own problem reaches the twin, whether or not the file holds it. */
const guarded: GuardCase[] = [
  ['its old row has no method', { canonicalByAlias: mergedBefore }, { unlistedRows: ownedRow(null) }],
  [
    "its old row has no method and the twin carries the variant's",
    { canonicalByAlias: mergedBefore },
    { unlistedRows: ownedRow(null), methodByListedUuid: twinMethod },
  ],
  ['its old row has another method', { canonicalByAlias: mergedBefore }, { unlistedRows: ownedRow('method_footless') }],
  [
    "its old row has another method and the twin carries the variant's",
    { canonicalByAlias: mergedBefore },
    { unlistedRows: ownedRow('method_footless'), methodByListedUuid: twinMethod },
  ],
  ['its old row is listed', { canonicalByAlias: mergedBefore }, { unlistedRows: new Map() }],
];

/** The twin's stored method is stale or its own: skipped only while the file does not hold the twin's problem. */
const staleTwinMethod: GuardCase[] = [
  ["the twin carries the variant's method", { canonicalByAlias: mergedBefore }, { methodByListedUuid: twinMethod }],
  ["it has no row of its own and the twin carries the variant's method", idsOnly, { methodByListedUuid: twinMethod }],
];

const guardRuns = [
  ...guarded.flatMap((guardCase) => [true, false].map((twinInFile) => ({ guardCase, twinInFile }))),
  ...staleTwinMethod.map((guardCase) => ({ guardCase, twinInFile: false })),
];

for (const { guardCase, twinInFile } of guardRuns) {
  const [reason, overrides, factOverrides] = guardCase;
  for (const aliasNewVariants of [true, false]) {
    const label = `${reason} (twin in file ${twinInFile}, opt-in ${aliasNewVariants})`;
    void test(`an ordinarily merged variant keeps off the twin when ${label}`, () => {
      const { aliases, climbs, stats, counters } = stage({
        problems: twinInFile ? [twinProblem, busyVariant] : [busyVariant],
        ...overrides,
        variantFacts: facts({ aliasNewVariants, ...factOverrides }),
      });
      const twinWrites = twinInFile ? 1 : 0;
      assert.deepEqual([counters.aliasedVariants, counters.skippedHijacked, counters.matched], [0, 1, twinWrites]);
      assert.deepEqual(
        climbs.map((climb) => [climb.uuid, climb.name, climb.characteristics, climb.description]),
        twinInFile ? [[TWIN, 'Twin', null, twinDescription]] : [],
      );
      assert.deepEqual(
        stats.map((stat) => [stat.climbUuid, stat.upstreamAscensionistCount]),
        twinInFile ? [[TWIN, 30]] : [],
      );
      assert.equal(aliasFor(aliases, OWNED), undefined, 'no alias of the variant moves');
      assert.equal(aliasFor(aliases, OWN_ID), undefined);
    });
  }
}

// The twin's own problem in the file says it has no method, so the method on
// its stored row is stale, left by an earlier merge of the variant. The file
// decides: the problem is a variant, and the twin's own problem writes its data.
for (const [reason, overrides, factOverrides] of staleTwinMethod) {
  for (const aliasNewVariants of [true, false]) {
    void test(`the twin's own problem settles a stale method when ${reason} (opt-in ${aliasNewVariants})`, () => {
      const { aliases, climbs, stats, counters } = stage({
        problems: [busyVariant, twinProblem],
        ...overrides,
        variantFacts: facts({ aliasNewVariants, ...factOverrides }),
      });
      assert.deepEqual([counters.aliasedVariants, counters.skippedHijacked, counters.matched], [1, 0, 1]);
      assert.deepEqual(
        climbs.map((climb) => [climb.uuid, climb.name, climb.characteristics]),
        [[TWIN, 'Twin', null]],
      );
      assert.deepEqual(
        stats.map((stat) => [stat.climbUuid, stat.upstreamAscensionistCount]),
        [[TWIN, 30]],
      );
      const expected = aliasNewVariants
        ? { boardType: 'moonboard', aliasUuid: OWN_ID, canonicalUuid: TWIN, source: VARIANT_SOURCE }
        : undefined;
      assert.deepEqual(aliasFor(aliases, OWN_ID), expected);
    });
  }
}

void test("the guard's warning names the ids that already resolve to the twin", () => {
  const warnings: string[] = [];
  stage({
    problems: [busyVariant],
    canonicalByAlias: mergedBefore,
    variantFacts: facts({ unlistedRows: ownedRow(null) }),
    onWarning: (message) => warnings.push(message),
  });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], new RegExp(`${OWNED}.*${OWN_ID}|${OWN_ID}.*${OWNED}`));
  assert.match(warnings[0], new RegExp(TWIN));
});

void test('a variant with no row of its own whose ids redirect to the twin is aliased, not merged again', () => {
  const oldAngle = legacyCatalogClimbUuid({ id: VARIANT_ID, angle: 25 });
  const { aliases, climbs, stats, counters } = stage({
    problems: [twinProblem, busyVariant],
    existingClimbUuids: new Set([TWIN]),
    canonicalByAlias: new Map([
      [TWIN, TWIN],
      [oldAngle, TWIN],
    ]),
  });
  assert.deepEqual([counters.aliasedVariants, counters.skippedHijacked, counters.matched], [1, 0, 1]);
  assert.deepEqual(
    climbs.map((climb) => [climb.uuid, climb.name, climb.characteristics]),
    [[TWIN, 'Twin', null]],
  );
  assert.deepEqual(
    stats.map((stat) => stat.upstreamAscensionistCount),
    [30],
  );
  for (const uuid of [OWN_ID, oldAngle]) {
    assert.deepEqual(aliasFor(aliases, uuid), {
      boardType: 'moonboard',
      aliasUuid: uuid,
      canonicalUuid: TWIN,
      source: moonBoardVariantAliasSource(NO_KICKBOARD),
    });
  }
});

void test('without the opt-in, a variant with only redirected ids stages nothing and leaves the twin alone', () => {
  const { aliases, stats, counters } = stage({
    problems: [twinProblem, busyVariant],
    ...idsOnly,
    variantFacts: facts({ aliasNewVariants: false }),
  });
  assert.deepEqual([counters.aliasedVariants, counters.skippedHijacked, counters.matched], [1, 0, 1]);
  assert.deepEqual(
    stats.map((stat) => stat.upstreamAscensionistCount),
    [30],
  );
  assert.equal(aliasFor(aliases, OWN_ID), undefined);
});

void test('a brand-new variant with no row and no redirect keeps the ordinary merge', () => {
  const { counters } = stage({ problems: [variant()], existingClimbUuids: new Set([TWIN]) });
  assert.equal(counters.aliasedVariants, 0);
  assert.equal(counters.matched, 1);
});

void test('a problem without a method whose ids redirect to the twin keeps the ordinary merge', () => {
  const { counters } = stage({
    problems: [variant({ climbMethod: 'Any marked holds' })],
    ...idsOnly,
  });
  assert.deepEqual([counters.aliasedVariants, counters.skippedHijacked, counters.matched], [0, 0, 1]);
});

void test("a problem sharing the twin's name whose ids redirect to it keeps the ordinary merge", () => {
  const { counters } = stage({ problems: [variant({ name: 'Twin' })], ...idsOnly });
  assert.deepEqual([counters.aliasedVariants, counters.skippedHijacked, counters.matched], [0, 0, 1]);
});
