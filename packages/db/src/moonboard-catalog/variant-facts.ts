import { getMoonBoardMethod, moonBoardMethodToCharacteristic } from '@boardsesh/shared-schema/characteristics';
import { and, eq, isNotNull, isNull, like, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { MOONBOARD_VARIANT_ALIAS_SOURCE_PATTERN } from '../moonboard/variant-alias.js';
import { boardClimbAliases, boardClimbHolds, boardClimbs } from '../schema/boards/unified.js';
import {
  catalogClimbUuid,
  legacyCatalogClimbUuid,
  ownedClimbAngles,
  type MoonBoardCatalogProblem,
} from './catalog-helpers.js';
import { fingerprintFromHolds } from './moonboard-2024-helpers.js';

// =============================================================================
// What the method-variant rule reads (variants.ts)
// =============================================================================
// The database facts are read once per run, before anything is written. The
// file facts come from the catalogue file being staged: the method each
// problem's own record carries, which is the truth for a listed twin whose
// stored row an earlier merge may have changed.
// =============================================================================

type UnlistedCatalogRow = { layoutId: number; fingerprint: string; method: string | null };

/** What the rule needs to know about existing rows, read once per run. */
export type CatalogVariantFacts = {
  /** Catalog climbs that are not listed (user climbs excluded), with their holds. */
  unlistedRows: ReadonlyMap<string, UnlistedCatalogRow>;
  /** The method of each listed catalog climb that has one. */
  methodByListedUuid: ReadonlyMap<string, string>;
  /** Aliases pointing at each unlisted row, its own self-alias left out. */
  inboundAliases: ReadonlyMap<string, readonly string[]>;
  /** Aliases an earlier run wrote under the variant rule. */
  variantAliasUuids: ReadonlySet<string>;
  /** Write a matched variant's aliases. Without it a variant is recognised and left as it is. */
  aliasNewVariants: boolean;
};

type VariantDb = PostgresJsDatabase<Record<string, never>>;

/** Reads the facts. Unlisted catalog rows are a small share of the catalog, so their holds fit in memory. */
export async function loadCatalogVariantFacts(
  db: VariantDb,
  canonicalByAlias: ReadonlyMap<string, string>,
  options: { aliasNewVariants: boolean },
): Promise<CatalogVariantFacts> {
  const unlisted = and(
    eq(boardClimbs.boardType, 'moonboard'),
    isNull(boardClimbs.userId),
    sql`${boardClimbs.isListed} IS NOT TRUE`,
  );
  const rows = await db
    .select({ uuid: boardClimbs.uuid, layoutId: boardClimbs.layoutId, characteristics: boardClimbs.characteristics })
    .from(boardClimbs)
    .where(unlisted);
  const holds = await db
    .select({
      climbUuid: boardClimbHolds.climbUuid,
      holdId: boardClimbHolds.holdId,
      holdState: boardClimbHolds.holdState,
    })
    .from(boardClimbHolds)
    .innerJoin(
      boardClimbs,
      and(eq(boardClimbs.boardType, boardClimbHolds.boardType), eq(boardClimbs.uuid, boardClimbHolds.climbUuid)),
    )
    .where(and(eq(boardClimbHolds.boardType, 'moonboard'), unlisted));
  const holdsByUuid = new Map<string, { holdId: number; holdState: string }[]>();
  for (const hold of holds) {
    const list = holdsByUuid.get(hold.climbUuid) ?? [];
    list.push({ holdId: hold.holdId, holdState: hold.holdState });
    holdsByUuid.set(hold.climbUuid, list);
  }
  const unlistedRows = new Map<string, UnlistedCatalogRow>();
  for (const row of rows) {
    const rowHolds = holdsByUuid.get(row.uuid);
    if (rowHolds) {
      unlistedRows.set(row.uuid, {
        layoutId: row.layoutId,
        fingerprint: fingerprintFromHolds(rowHolds),
        method: getMoonBoardMethod(row.characteristics),
      });
    }
  }

  const methodRows = await db
    .select({ uuid: boardClimbs.uuid, characteristics: boardClimbs.characteristics })
    .from(boardClimbs)
    .where(
      and(
        eq(boardClimbs.boardType, 'moonboard'),
        isNull(boardClimbs.userId),
        eq(boardClimbs.isListed, true),
        isNotNull(boardClimbs.characteristics),
      ),
    );
  const methodByListedUuid = new Map<string, string>();
  for (const row of methodRows) {
    const method = getMoonBoardMethod(row.characteristics);
    if (method) {
      methodByListedUuid.set(row.uuid, method);
    }
  }

  const inboundAliases = new Map<string, string[]>();
  for (const [aliasUuid, canonicalUuid] of canonicalByAlias) {
    if (aliasUuid !== canonicalUuid && unlistedRows.has(canonicalUuid)) {
      inboundAliases.set(canonicalUuid, [...(inboundAliases.get(canonicalUuid) ?? []), aliasUuid]);
    }
  }

  const variantAliases = await db
    .select({ aliasUuid: boardClimbAliases.aliasUuid })
    .from(boardClimbAliases)
    .where(
      and(
        eq(boardClimbAliases.boardType, 'moonboard'),
        like(boardClimbAliases.source, MOONBOARD_VARIANT_ALIAS_SOURCE_PATTERN),
      ),
    );
  return {
    unlistedRows,
    methodByListedUuid,
    inboundAliases,
    variantAliasUuids: new Set(variantAliases.map((row) => row.aliasUuid)),
    aliasNewVariants: options.aliasNewVariants,
  };
}

/** The problem's id-based uuid and its legacy uuid at each of these angles. */
export function problemIds(problemId: number, angles: readonly number[]): Set<string> {
  return new Set([
    catalogClimbUuid({ id: problemId }),
    ...angles.map((angle) => legacyCatalogClimbUuid({ id: problemId, angle })),
  ]);
}

/**
 * Looks up the method of the problem in this file that owns a climb uuid (its
 * id-based uuid or a legacy uuid at any angle): a method token, null for a
 * problem with the default method, undefined when no problem in the file owns
 * the uuid. Withdrawn problems count: their record still says which method the
 * climb has. Built on the first lookup, so a file without a variant pays nothing.
 */
export function ownRecordMethodLookup(
  problems: readonly MoonBoardCatalogProblem[],
): (uuid: string) => string | null | undefined {
  let methodByUuid: Map<string, string | null> | undefined;
  return (uuid) => {
    if (!methodByUuid) {
      methodByUuid = new Map();
      for (const problem of problems) {
        // The same mapping catalogProblemToClimbs applies to the problem's characteristics.
        const method = moonBoardMethodToCharacteristic(problem.climbMethod ?? undefined);
        for (const ownId of problemIds(problem.id, ownedClimbAngles([]))) {
          methodByUuid.set(ownId, method);
        }
      }
    }
    return methodByUuid.get(uuid);
  };
}
