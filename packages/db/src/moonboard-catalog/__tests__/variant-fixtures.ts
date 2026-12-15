import assert from 'node:assert/strict';
import { stageCatalogBatch, type StageCatalogBatchArgs } from '../batch.js';
import {
  catalogClimbUuid,
  catalogFingerprintKey,
  catalogProblemToClimbs,
  legacyCatalogClimbUuid,
  type ExistingCatalogClimb,
  type MoonBoardCatalogProblem,
} from '../catalog-helpers.js';
import type { CatalogVariantFacts } from '../variants.js';

// Shared fixtures for the method-variant unit tests: a listed twin, a variant
// problem with the same holds and the "No kickboard" method, and the variant's
// old unlisted row (OWNED).

export const LAYOUT_ID = 7;
export const MOVES = 's~C7~|s~E5~|r~G7~|r~G9~|r~I3~|e~I12~|r~J11~|e~K12~';
export const TWIN_ID = 810000;
/** The twin's own id-based uuid, so a file holding problem TWIN_ID holds the twin's own problem. */
export const TWIN = catalogClimbUuid({ id: TWIN_ID });
export const VARIANT_ID = 810001;
export const OWNED = legacyCatalogClimbUuid({ id: VARIANT_ID, angle: 40 });
export const NO_KICKBOARD = 'method_no_kickboard';
export const OWN_ID = catalogClimbUuid({ id: VARIANT_ID });

export function problem(overrides: Partial<MoonBoardCatalogProblem> & { id: number }): MoonBoardCatalogProblem {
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

export const variant = (overrides: Partial<MoonBoardCatalogProblem> = {}) =>
  problem({ id: VARIANT_ID, name: 'Variant No Kick', climbMethod: 'No kickboard', ...overrides });

export function fingerprintOf(source: MoonBoardCatalogProblem): string {
  const mapped = catalogProblemToClimbs(source, LAYOUT_ID);
  assert.ok(mapped);
  return mapped.holdFingerprint;
}

/** Facts of a run that writes variant aliases, unless overridden. */
export function facts(overrides: Partial<CatalogVariantFacts> = {}): CatalogVariantFacts {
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

export function stage(overrides: Partial<StageCatalogBatchArgs> & { problems: MoonBoardCatalogProblem[] }) {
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

export const aliasFor = <Row extends { aliasUuid: string }>(aliases: Row[], uuid: string) =>
  aliases.find((row) => row.aliasUuid === uuid);

export const THIRD = 'third-listed-climb-uuid';
export const ownRows: [string, string][] = [
  [TWIN, TWIN],
  [OWNED, OWNED],
  [THIRD, THIRD],
];
export const config40 = variant().configurations![0];

export const busyVariant = variant({
  configurations: [{ apiId: 1, grade: '6B', userGrade: '6B', configuration: '40°', repeats: 9000 }],
});
