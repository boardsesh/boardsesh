import test from 'node:test';
import assert from 'node:assert/strict';
import { moonBoardVariantAliasSource } from '../../moonboard/variant-alias.js';
import type { StageCatalogBatchArgs } from '../batch.js';
import { catalogClimbUuid, catalogFingerprintKey, type ExistingCatalogClimb } from '../catalog-helpers.js';
import {
  LAYOUT_ID,
  NO_KICKBOARD,
  OWN_ID,
  TWIN,
  TWIN_ID,
  aliasFor,
  busyVariant,
  facts,
  fingerprintOf,
  problem,
  stage,
  variant,
} from './variant-fixtures.js';

// A method variant on its first run: no row of its own and none of its ids
// resolve to the twin yet. Every variant MoonBoard publishes after its twin was
// imported starts here. The ordinary merge would let the busier variant win
// the in-batch contest and write its repeats, method and description onto the
// twin, and the stats upsert never lowers an ascent count.

const twinProblem = problem({ id: TWIN_ID, name: 'Twin' });
const brandNew: Partial<StageCatalogBatchArgs> = {
  existingClimbUuids: new Set([TWIN]),
  canonicalByAlias: new Map([[TWIN, TWIN]]),
};
const VARIANT_SOURCE = moonBoardVariantAliasSource(NO_KICKBOARD);

for (const order of ['twin first', 'variant first']) {
  for (const aliasNewVariants of [true, false]) {
    void test(`a brand-new variant never reaches the twin (${order}, opt-in ${aliasNewVariants})`, () => {
      const { aliases, climbs, stats, counters } = stage({
        problems: order === 'twin first' ? [twinProblem, busyVariant] : [busyVariant, twinProblem],
        ...brandNew,
        variantFacts: facts({ aliasNewVariants, unlistedRows: new Map() }),
      });
      assert.deepEqual(
        [counters.aliasedVariants, counters.matched, counters.sharedClimbInBatch, counters.skippedHijacked],
        [1, 1, 0, 0],
      );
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

void test("without the twin's own problem, a brand-new variant of a twin with no method stages only aliases", () => {
  const { aliases, climbs, stats, counters } = stage({
    problems: [busyVariant],
    ...brandNew,
    variantFacts: facts({ unlistedRows: new Map() }),
  });
  assert.deepEqual([counters.aliasedVariants, counters.matched, counters.skippedHijacked], [1, 0, 0]);
  assert.deepEqual([climbs.length, stats.length], [0, 0]);
  assert.equal(aliasFor(aliases, OWN_ID)?.source, VARIANT_SOURCE);
});

void test("without the twin's own problem, a brand-new problem with the twin's stored method is skipped", () => {
  // The stored method may be the twin's own (a duplicate) or one an earlier
  // merge of another variant wrote: neither path is safe.
  const warnings: string[] = [];
  const { aliases, climbs, stats, counters } = stage({
    problems: [busyVariant],
    ...brandNew,
    variantFacts: facts({ unlistedRows: new Map(), methodByListedUuid: new Map([[TWIN, NO_KICKBOARD]]) }),
    onWarning: (message) => warnings.push(message),
  });
  assert.deepEqual([counters.aliasedVariants, counters.matched, counters.skippedHijacked], [0, 0, 1]);
  assert.deepEqual([aliases.length, climbs.length, stats.length], [0, 0, 0]);
  assert.match(warnings[0], /does not hold that climb's own problem/);
});

void test('a brand-new variant whose holds reach the twin only through a redirect is skipped', () => {
  const redirected = 'listed-row-redirected-to-the-twin';
  const { aliases, stats, counters } = stage({
    problems: [busyVariant],
    ...brandNew,
    existingIndex: new Map([
      [
        catalogFingerprintKey(LAYOUT_ID, fingerprintOf(variant())),
        [{ uuid: TWIN, storedUuid: redirected, name: 'Twin' }],
      ],
    ]),
    variantFacts: facts({ unlistedRows: new Map() }),
  });
  assert.deepEqual([counters.aliasedVariants, counters.matched, counters.skippedHijacked], [0, 0, 1]);
  assert.deepEqual([aliases.length, stats.length], [0, 0]);
});

// Most listed twins kept an older importer's uuid when the catalogue import
// matched them. The twin's own problem then reaches it through its id alias.

const FOREIGN_TWIN = 'moonboard-2024-listed-twin';
const FOOTLESS = 'method_footless';
const foreignIndex = (name = 'Twin') =>
  new Map<string, ExistingCatalogClimb[]>([
    [catalogFingerprintKey(LAYOUT_ID, fingerprintOf(variant())), [{ uuid: FOREIGN_TWIN, name }]],
  ]);
const foreignTwin = (extra: [string, string][] = []): Partial<StageCatalogBatchArgs> => ({
  existingIndex: foreignIndex(),
  existingClimbUuids: new Set([FOREIGN_TWIN]),
  canonicalByAlias: new Map([
    [FOREIGN_TWIN, FOREIGN_TWIN],
    [catalogClimbUuid({ id: TWIN_ID }), FOREIGN_TWIN],
    ...extra,
  ]),
});

void test('a same-method duplicate of a twin at an older uuid keeps the ordinary merge', () => {
  const warnings: string[] = [];
  const { counters } = stage({
    problems: [
      problem({ id: TWIN_ID, name: 'Twin', climbMethod: 'Footless' }),
      variant({ name: 'Other Name', climbMethod: 'Footless' }),
    ],
    ...foreignTwin([[OWN_ID, FOREIGN_TWIN]]),
    variantFacts: facts({ unlistedRows: new Map(), methodByListedUuid: new Map([[FOREIGN_TWIN, FOOTLESS]]) }),
    onWarning: (message) => warnings.push(message),
  });
  assert.deepEqual(
    [counters.aliasedVariants, counters.skippedHijacked, counters.matched, counters.sharedClimbInBatch],
    [0, 0, 1, 1],
  );
  assert.deepEqual(warnings, []);
});

void test("the twin's own problem settles a stale method on a twin at an older uuid", () => {
  const { aliases, stats, counters } = stage({
    problems: [twinProblem, busyVariant],
    ...foreignTwin([[OWN_ID, FOREIGN_TWIN]]),
    variantFacts: facts({ unlistedRows: new Map(), methodByListedUuid: new Map([[FOREIGN_TWIN, NO_KICKBOARD]]) }),
  });
  assert.deepEqual([counters.aliasedVariants, counters.skippedHijacked, counters.matched], [1, 0, 1]);
  assert.deepEqual(
    stats.map((stat) => [stat.climbUuid, stat.upstreamAscensionistCount]),
    [[FOREIGN_TWIN, 30]],
  );
  assert.equal(aliasFor(aliases, OWN_ID)?.source, VARIANT_SOURCE);
});

void test("another problem redirected to the twin under another name is not the twin's record", () => {
  // An earlier merge of a second "No kickboard" problem redirected it to the
  // twin and left its method there. It is not the twin's own problem, so the
  // stored method stays unexplained and the brand-new variant is skipped.
  const OTHER_ID = 810002;
  const { stats, counters } = stage({
    problems: [problem({ id: OTHER_ID, name: 'Another Variant', climbMethod: 'No kickboard' }), busyVariant],
    ...foreignTwin([[catalogClimbUuid({ id: OTHER_ID }), FOREIGN_TWIN]]),
    variantFacts: facts({ unlistedRows: new Map(), methodByListedUuid: new Map([[FOREIGN_TWIN, NO_KICKBOARD]]) }),
  });
  assert.equal(counters.matched, 0);
  assert.equal(counters.skippedHijacked, 2);
  assert.deepEqual(stats, []);
});
