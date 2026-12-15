import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogClimbUuid, legacyCatalogClimbUuid } from '../catalog-helpers.js';
import {
  LAYOUT_ID,
  NO_KICKBOARD,
  OWN_ID,
  OWNED,
  TWIN,
  TWIN_ID,
  facts,
  fingerprintOf,
  problem,
  stage,
  variant,
} from './variant-fixtures.js';

// A variant an earlier run aliased to its twin, after the twin stopped being
// listed (its own problem withdrawn, or unlisted by hand). The match index
// holds only listed climbs, so the variant's holds match nothing and the
// variant rule never runs. The unmatched path must not give it a climb of its
// own or fold it onto another new climb: either would move its ids off the twin.

const withdrawnTwin = problem({ id: TWIN_ID, name: 'Twin', dateDeleted: '2026-12-01T00:00:00' });
const DUPLICATE_ID = 810002;
const duplicate = problem({ id: DUPLICATE_ID, name: 'Twin Again' });
const OLD_ANGLE = legacyCatalogClimbUuid({ id: 810001, angle: 25 });

/** The twin is unlisted, so the match index is empty; `aliased` are the variant ids an earlier run pointed at it. */
function stageUnlistedTwin(problems: ReturnType<typeof problem>[], aliased: string[], aliasNewVariants: boolean) {
  const warnings: string[] = [];
  const staging = stage({
    problems,
    existingIndex: new Map(),
    existingClimbUuids: new Set([TWIN]),
    canonicalByAlias: new Map([[TWIN, TWIN], ...aliased.map((uuid): [string, string] => [uuid, TWIN])]),
    variantFacts: facts({ aliasNewVariants, unlistedRows: new Map(), variantAliasUuids: new Set(aliased) }),
    onWarning: (message) => warnings.push(message),
  });
  return { ...staging, warnings };
}

for (const aliasNewVariants of [true, false]) {
  for (const [history, aliased] of [
    ['its id alias', [OWN_ID]],
    ['a legacy alias at an angle it is no longer graded at', [OLD_ANGLE]],
  ] as const) {
    void test(`a variant aliased through ${history} keeps it once its twin is unlisted (opt-in ${aliasNewVariants})`, () => {
      for (const problems of [[withdrawnTwin, variant()], [variant()]]) {
        const { climbs, aliases, counters, withdrawnClimbUuids, warnings } = stageUnlistedTwin(
          problems,
          [...aliased],
          aliasNewVariants,
        );
        assert.deepEqual(climbs, [], 'no climb of its own');
        assert.deepEqual(aliases, [], 'no alias moves');
        assert.deepEqual([counters.inserted, counters.skippedHijacked, counters.skippedDrifted], [0, 1, 0]);
        assert.deepEqual(withdrawnClimbUuids, problems.length === 2 ? [TWIN] : []);
        assert.equal(warnings.length, 1);
        assert.match(warnings[0], new RegExp(`aliased it as a method variant to climb ${TWIN}`));
      }
    });
  }

  void test(`a variant of an unlisted twin never folds onto a new same-holds problem (opt-in ${aliasNewVariants})`, () => {
    for (const problems of [
      [duplicate, variant()],
      [variant(), duplicate],
    ]) {
      const { climbs, aliases, counters } = stageUnlistedTwin(problems, [OWN_ID], aliasNewVariants);
      const duplicateUuid = catalogClimbUuid({ id: DUPLICATE_ID });
      assert.deepEqual(
        climbs.map((climb) => climb.uuid),
        [duplicateUuid],
      );
      assert.ok(aliases.every((row) => row.canonicalUuid === duplicateUuid && row.aliasUuid !== OWN_ID));
      assert.deepEqual([counters.inserted, counters.foldedInBatch, counters.skippedHijacked], [1, 0, 1]);
    }
  });

  void test(`a variant with an old row and an unlisted twin is held as aliased, not drifted (opt-in ${aliasNewVariants})`, () => {
    const { climbs, aliases, counters } = stage({
      problems: [variant()],
      existingIndex: new Map(),
      canonicalByAlias: new Map([
        [TWIN, TWIN],
        [OWNED, TWIN],
        [OWN_ID, TWIN],
      ]),
      variantFacts: facts({ aliasNewVariants, variantAliasUuids: new Set([OWNED, OWN_ID]) }),
    });
    assert.deepEqual([climbs, aliases], [[], []]);
    assert.deepEqual([counters.skippedHijacked, counters.skippedDrifted], [1, 0]);
  });
}

void test('a problem never aliased as a variant still gets its own climb when nothing matches', () => {
  const { climbs, counters } = stageUnlistedTwin([variant()], [], true);
  assert.deepEqual(
    climbs.map((climb) => climb.uuid),
    [OWN_ID],
  );
  assert.deepEqual([counters.inserted, counters.skippedHijacked], [1, 0]);
});

// The same twin, but the variant's ids reached it through an earlier ordinary
// merge (import source), so wasAliasedAsVariant does not see them. A run that
// does not opt in recognises the variant, stages nothing for it, and the twin's
// withdrawal unlists the twin with those aliases unchanged.
function stageMergedUnderUnlistedTwin(
  problems: ReturnType<typeof problem>[],
  options: { aliasNewVariants: boolean; twinHolds?: string },
) {
  const warnings: string[] = [];
  const staging = stage({
    problems,
    existingIndex: new Map(),
    existingClimbUuids: new Set([TWIN]),
    canonicalByAlias: new Map([
      [TWIN, TWIN],
      [OWN_ID, TWIN],
      [OLD_ANGLE, TWIN],
    ]),
    variantFacts: facts({
      aliasNewVariants: options.aliasNewVariants,
      unlistedRows: new Map([
        [
          TWIN,
          { layoutId: LAYOUT_ID, fingerprint: options.twinHolds ?? fingerprintOf(variant()), method: NO_KICKBOARD },
        ],
      ]),
    }),
    onWarning: (message) => warnings.push(message),
  });
  return { ...staging, warnings };
}

for (const aliasNewVariants of [true, false]) {
  void test(`a variant merged onto its twin keeps it once the twin is unlisted (opt-in ${aliasNewVariants})`, () => {
    for (const problems of [[withdrawnTwin, variant()], [variant()], [duplicate, variant()], [variant(), duplicate]]) {
      const { climbs, aliases, counters, warnings } = stageMergedUnderUnlistedTwin(problems, { aliasNewVariants });
      const label = problems.map((source) => source.id).join(',');
      assert.ok(
        climbs.every((climb) => climb.uuid !== OWN_ID && climb.uuid !== TWIN),
        `${label}: no climb of its own`,
      );
      assert.ok(
        aliases.every((row) => row.aliasUuid !== OWN_ID && row.aliasUuid !== OLD_ANGLE),
        `${label}: no alias moves`,
      );
      assert.equal(counters.skippedHijacked, 1, label);
      assert.equal(counters.foldedInBatch, 0, label);
      assert.match(warnings.join('\n'), new RegExp(`an earlier merge redirected its ids to climb ${TWIN}`));
    }
  });
}

void test('an unlisted climb with other holds, or a problem with no method, still takes the unmatched path', () => {
  const otherHolds = fingerprintOf(problem({ id: 1, moves: 's~A5~|r~B7~|e~C18~' }));
  const drifted = stageMergedUnderUnlistedTwin([variant()], { aliasNewVariants: true, twinHolds: otherHolds });
  const plain = stageMergedUnderUnlistedTwin([variant({ climbMethod: 'Any marked holds' })], {
    aliasNewVariants: true,
  });
  for (const { climbs, counters } of [drifted, plain]) {
    assert.deepEqual(
      climbs.map((climb) => climb.uuid),
      [OWN_ID],
    );
    assert.deepEqual([counters.inserted, counters.skippedHijacked], [1, 0]);
  }
});
