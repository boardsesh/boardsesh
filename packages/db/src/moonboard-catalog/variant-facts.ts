import { getMoonBoardMethod, moonBoardMethodToCharacteristic } from '@boardsesh/shared-schema/characteristics';
import { and, eq, isNotNull, isNull, like, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { MOONBOARD_VARIANT_ALIAS_SOURCE_PATTERN } from '../moonboard/variant-alias.js';
import { boardClimbAliases, boardClimbHolds, boardClimbs } from '../schema/boards/unified.js';
import {
  catalogClimbUuid,
  legacyCatalogClimbUuid,
  ownedClimbAngles,
  problemSkipReason,
  terminalCanonicalUuid,
  type MoonBoardCatalogProblem,
} from './catalog-helpers.js';
import { fingerprintFromHolds } from './moonboard-2024-helpers.js';

// =============================================================================
// What the method-variant rule reads (variants.ts)
// =============================================================================
// The database facts are read once per run, before anything is written. The
// file facts come from the catalogue file being staged: which problem a listed
// climb belongs to, and the method its record carries, which is the truth for
// a listed twin whose stored row an earlier merge may have changed.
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

/** The problem in the file being staged that a listed climb belongs to. */
export type ClimbRecord = { problemId: number; method: string | null; withdrawn: boolean };

/** A listed climb as the match index knows it: its uuid and its own row's name. */
export type ListedClimb = { uuid: string; name: string | null };

const normalisedName = (name: string | null) => (name ?? '').trim().toLowerCase();

/**
 * Looks up the problem in this file that a listed climb belongs to, and the
 * method its record carries (a method token, or null for the default method).
 * That is the problem whose id-based or legacy uuid is the climb's uuid, or
 * otherwise the one problem whose ids resolve to the climb through an alias
 * and whose name is the climb's name. Most listed climbs kept an older uuid
 * (an earlier importer's) when the catalogue import matched them, so the
 * alias is the usual route. Other problems whose ids resolve there (variants,
 * duplicates an earlier merge redirected) carry another name. Undefined when
 * no problem qualifies, or when several do. Withdrawn problems count: their
 * record still says which method the climb has. Built on the first lookup, so
 * a file without a variant or a withdrawn problem pays nothing.
 */
export function climbRecordLookup(
  problems: readonly MoonBoardCatalogProblem[],
  canonicalByAlias: ReadonlyMap<string, string>,
): (climb: ListedClimb) => ClimbRecord | undefined {
  let byOwnUuid: Map<string, ClimbRecord> | undefined;
  const byResolvedUuid = new Map<string, { record: ClimbRecord; name: string }[]>();
  const build = () => {
    const own = new Map<string, ClimbRecord>();
    for (const problem of problems) {
      const record: ClimbRecord = {
        problemId: problem.id,
        // The same mapping catalogProblemToClimbs applies to the problem's characteristics.
        method: moonBoardMethodToCharacteristic(problem.climbMethod ?? undefined),
        withdrawn: problemSkipReason(problem) === 'withdrawn',
      };
      const resolvedUuids = new Set<string>();
      for (const ownId of problemIds(problem.id, ownedClimbAngles([]))) {
        own.set(ownId, record);
        const resolved = canonicalByAlias.has(ownId) ? terminalCanonicalUuid(ownId, canonicalByAlias) : undefined;
        if (resolved !== undefined && resolved !== ownId) {
          resolvedUuids.add(resolved);
        }
      }
      for (const resolved of resolvedUuids) {
        const entries = byResolvedUuid.get(resolved) ?? [];
        entries.push({ record, name: normalisedName(problem.name) });
        byResolvedUuid.set(resolved, entries);
      }
    }
    return own;
  };
  return (climb) => {
    byOwnUuid ??= build();
    const ownRecord = byOwnUuid.get(climb.uuid);
    if (ownRecord) {
      return ownRecord;
    }
    const climbName = normalisedName(climb.name);
    const named = climbName ? (byResolvedUuid.get(climb.uuid) ?? []).filter((entry) => entry.name === climbName) : [];
    return named.length === 1 ? named[0].record : undefined;
  };
}
