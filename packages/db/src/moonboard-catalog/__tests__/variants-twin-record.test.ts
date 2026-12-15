import test from 'node:test';
import assert from 'node:assert/strict';
import type { StageCatalogBatchArgs } from '../batch.js';
import { buildExistingCatalogMatchIndex, legacyCatalogClimbUuid } from '../catalog-helpers.js';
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

// What decides whether a problem whose ids already reach the twin is its
// method variant: the twin's own rows, never the problem's, and the twin's own
// problem in the file before the twin's stored row.

const twinProblem = problem({ id: TWIN_ID, name: 'Twin' });
const mergedBefore = new Map([
  [TWIN, TWIN],
  [OWNED, TWIN],
  [OWN_ID, TWIN],
]);

/**
 * The index the importer builds when the variant's old row is listed and an
 * earlier merge redirected it to the twin: the row is filed under the twin
 * with the variant's own name.
 */
function indexWithListedOwnedRow() {
  const fingerprint = fingerprintOf(variant());
  return buildExistingCatalogMatchIndex(
    [
      { uuid: TWIN, name: 'Twin', layoutId: LAYOUT_ID, isListed: true },
      { uuid: OWNED, name: 'Variant No Kick', layoutId: LAYOUT_ID, isListed: true },
    ],
    new Map([
      [TWIN, fingerprint],
      [OWNED, fingerprint],
    ]),
    mergedBefore,
  );
}

for (const twinInFile of [true, false]) {
  for (const staleMethod of [true, false]) {
    for (const aliasNewVariants of [true, false]) {
      const label = `twin in file ${twinInFile}, stale method ${staleMethod}, opt-in ${aliasNewVariants}`;
      void test(`a variant whose listed old row redirects to the twin is skipped (${label})`, () => {
        const index = indexWithListedOwnedRow();
        assert.deepEqual(
          [...index.values()].flat().map((entry) => [entry.uuid, entry.storedUuid, entry.name]),
          [
            [TWIN, TWIN, 'Twin'],
            [TWIN, OWNED, 'Variant No Kick'],
          ],
          'the listed old row carries the variant name under the twin',
        );
        const warnings: string[] = [];
        const { aliases, climbs, stats, counters } = stage({
          problems: twinInFile ? [twinProblem, busyVariant] : [busyVariant],
          existingIndex: index,
          canonicalByAlias: mergedBefore,
          variantFacts: facts({
            aliasNewVariants,
            unlistedRows: new Map(),
            methodByListedUuid: staleMethod ? new Map([[TWIN, NO_KICKBOARD]]) : new Map(),
          }),
          onWarning: (message) => warnings.push(message),
        });
        assert.deepEqual([counters.aliasedVariants, counters.skippedHijacked], [0, 1]);
        assert.equal(warnings.length, 1);
        assert.match(warnings[0], new RegExp(OWNED));
        assert.deepEqual(
          climbs.map((climb) => [climb.uuid, climb.name, climb.characteristics]),
          twinInFile ? [[TWIN, 'Twin', null]] : [],
        );
        assert.deepEqual(
          stats.map((stat) => stat.upstreamAscensionistCount),
          twinInFile ? [30] : [],
        );
        assert.equal(aliasFor(aliases, OWNED), undefined);
        assert.equal(aliasFor(aliases, OWN_ID), undefined);
      });
    }
  }
}

// A plain duplicate: another problem with the twin's holds and the twin's own
// method. It is not a variant, so it keeps the ordinary merge on its first run
// (brand new) and on every run after (its ids already resolve to the twin).

const FOOTLESS = 'method_footless';
const footlessTwin = problem({ id: TWIN_ID, name: 'Twin', climbMethod: 'Footless' });
const duplicate = problem({ id: VARIANT_ID, name: 'Other Name', climbMethod: 'Footless' });
const idsOnly: Partial<StageCatalogBatchArgs> = {
  existingClimbUuids: new Set([TWIN]),
  canonicalByAlias: new Map([
    [TWIN, TWIN],
    [OWN_ID, TWIN],
  ]),
};
const duplicateHistories: [string, Partial<StageCatalogBatchArgs>, Parameters<typeof facts>[0]][] = [
  ['its id already resolves to the twin', idsOnly, {}],
  [
    'its old row without a method already redirects to the twin',
    { canonicalByAlias: mergedBefore },
    { unlistedRows: new Map([[OWNED, { layoutId: LAYOUT_ID, fingerprint: fingerprintOf(duplicate), method: null }]]) },
  ],
];

for (const [history, overrides, factOverrides] of duplicateHistories) {
  for (const aliasNewVariants of [true, false]) {
    void test(`a same-method duplicate keeps the ordinary merge when ${history} (opt-in ${aliasNewVariants})`, () => {
      const { aliases, counters } = stage({
        problems: [footlessTwin, duplicate],
        ...overrides,
        variantFacts: facts({ aliasNewVariants, methodByListedUuid: new Map([[TWIN, FOOTLESS]]), ...factOverrides }),
      });
      assert.deepEqual(
        [counters.aliasedVariants, counters.skippedHijacked, counters.matched, counters.sharedClimbInBatch],
        [0, 0, 1, 1],
      );
      const newAngle = legacyCatalogClimbUuid({ id: VARIANT_ID, angle: 40 });
      assert.deepEqual(aliasFor(aliases, newAngle), {
        boardType: 'moonboard',
        aliasUuid: newAngle,
        canonicalUuid: TWIN,
        source: 'moonboard-catalog-import',
      });
    });
  }
}

void test("without the twin's own problem in the file, a same-method duplicate merged before is skipped", () => {
  const warnings: string[] = [];
  const { aliases, climbs, counters } = stage({
    problems: [duplicate],
    ...idsOnly,
    variantFacts: facts({ methodByListedUuid: new Map([[TWIN, FOOTLESS]]) }),
    onWarning: (message) => warnings.push(message),
  });
  assert.deepEqual([counters.aliasedVariants, counters.skippedHijacked, counters.matched], [0, 1, 0]);
  assert.deepEqual([aliases.length, climbs.length], [0, 0]);
  assert.match(warnings[0], /does not hold that climb's own problem/);
});

void test('a brand-new same-method duplicate keeps the ordinary merge', () => {
  const { counters } = stage({
    problems: [footlessTwin, duplicate],
    existingClimbUuids: new Set([TWIN]),
    variantFacts: facts({ unlistedRows: new Map(), methodByListedUuid: new Map([[TWIN, FOOTLESS]]) }),
  });
  assert.deepEqual([counters.aliasedVariants, counters.skippedHijacked, counters.sharedClimbInBatch], [0, 0, 1]);
});
