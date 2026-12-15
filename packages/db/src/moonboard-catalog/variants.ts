import { getMoonBoardMethod } from '@boardsesh/shared-schema/characteristics';
import { and, eq, isNotNull, isNull, like, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { MOONBOARD_VARIANT_ALIAS_SOURCE_PATTERN, moonBoardVariantAliasSource } from '../moonboard/variant-alias.js';
import { boardClimbAliases, boardClimbHolds, boardClimbs } from '../schema/boards/unified.js';
import type { CatalogAliasRow } from './batch.js';
import {
  catalogAliasRows,
  catalogClimbUuid,
  catalogFingerprintKey,
  existingClimbUuidsForProblem,
  legacyCatalogClimbUuid,
  terminalCanonicalUuid,
  type ExistingCatalogClimb,
  type MappedCatalogClimb,
  type MoonBoardCatalogProblem,
} from './catalog-helpers.js';
import { fingerprintFromHolds } from './moonboard-2024-helpers.js';

// =============================================================================
// Method variants of a listed twin
// =============================================================================
// MoonBoard publishes some problems twice with identical holds: once with the
// default method and once as a variant with a different one, for example
// "No kickboard". Boardsesh treats the variant as the twin's climb. Its ids
// resolve to the twin, and the alias records why, so the logbook import can
// note on the climber's tick that it was logged as the variant.
//
// The rule only covers the case the merge guards refused before: the variant
// already owns an old unlisted row of its own. Every other case keeps the
// guards (see matchMethodVariant for each condition).
//
// Writing the aliases is opt-in (`aliasNewVariants`): only a full import
// turns it on. Every run still recognises a variant and stages nothing for it,
// so a run that does not opt in (a daily comparison) never merges a variant
// over its twin and never moves an alias.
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

/** A problem the rule treats as its twin's method variant. */
export type MethodVariant = { method: string; ownedUuids: string[] };

/**
 * The method and owned rows of a problem that is a method variant of the
 * listed twin its holds matched; undefined when it is not, so the usual guards
 * decide. Every condition must hold:
 *  - the caller matched exactly one listed twin on this layout (not ambiguous);
 *  - the twin is not one of the problem's own ids and no row behind it carries
 *    the problem's name, so it is another problem's climb, not this one's;
 *  - the problem has a method, and the twin does not have that same method;
 *  - the problem owns at least one existing climb row besides the twin;
 *  - each owned row is an unlisted catalog row on the same layout with the
 *    same holds and the same method as the problem: the variant's own old row;
 *  - each owned row resolves to itself or already to the twin, so no other
 *    climb's redirect moves;
 *  - no alias points at an owned row except the problem's own ids.
 * User climbs never qualify: they are not catalog rows.
 */
export function matchMethodVariant(args: {
  problemId: number;
  mapped: MappedCatalogClimb;
  /** ownedClimbAngles of the problem. */
  angles: number[];
  twinUuid: string;
  /** Names of the listed rows the match index holds for the twin. */
  twinNames: readonly (string | null)[];
  existingClimbUuids: ReadonlySet<string>;
  canonicalByAlias: ReadonlyMap<string, string>;
  facts: CatalogVariantFacts | undefined;
}): MethodVariant | undefined {
  const { problemId, mapped, angles, twinUuid, twinNames, existingClimbUuids, canonicalByAlias, facts } = args;
  const method = getMoonBoardMethod(mapped.characteristics);
  const ownIds = problemIds(problemId, angles);
  const sameName = (name: string | null) => (name ?? '').trim().toLowerCase() === mapped.name.trim().toLowerCase();
  if (
    !facts ||
    !method ||
    facts.methodByListedUuid.get(twinUuid) === method ||
    ownIds.has(twinUuid) ||
    twinNames.some(sameName)
  ) {
    return undefined;
  }
  const owned = existingClimbUuidsForProblem({ problemId, angles, existingClimbUuids }).filter(
    (uuid) => uuid !== twinUuid,
  );
  if (owned.length === 0) {
    return undefined;
  }
  const isVariantRow = (uuid: string) => {
    const row = facts.unlistedRows.get(uuid);
    const terminal = terminalCanonicalUuid(uuid, canonicalByAlias);
    return (
      row !== undefined &&
      row.layoutId === mapped.layoutId &&
      row.fingerprint === mapped.holdFingerprint &&
      row.method === method &&
      (terminal === uuid || terminal === twinUuid) &&
      (facts.inboundAliases.get(uuid) ?? []).every((aliasUuid) => ownIds.has(aliasUuid))
    );
  };
  return owned.every(isVariantRow) ? { method, ownedUuids: owned } : undefined;
}

/** The problem's id-based uuid and its legacy uuid at each of these angles. */
function problemIds(problemId: number, angles: readonly number[]): Set<string> {
  return new Set([
    catalogClimbUuid({ id: problemId }),
    ...angles.map((angle) => legacyCatalogClimbUuid({ id: problemId, angle })),
  ]);
}

/**
 * Whether an earlier run aliased this problem as a variant. Such a problem
 * must not fall back to the ordinary merge when the rule stops matching (a
 * relabelled method, a twin that gained the method): its old row already
 * redirects to the twin, so the hijack guard would no longer see it, and the
 * merge would write the variant's name and stats over the twin's.
 */
export function wasAliasedAsVariant(
  problemId: number,
  angles: readonly number[],
  facts: CatalogVariantFacts | undefined,
): boolean {
  return facts !== undefined && [...problemIds(problemId, angles)].some((uuid) => facts.variantAliasUuids.has(uuid));
}

/**
 * The alias rows that make a variant resolve to its twin: the problem's id
 * alias, a legacy alias per graded angle, every row it owns, and any other of
 * its ids that already resolves to the twin or to one of its owned rows (an
 * older merge, or a legacy alias at an angle it is no longer graded at). Each
 * points straight at the twin, so a reader that follows one hop never lands on
 * an unlisted row. All of them take the variant source, so the withdrawn pass,
 * which skips variant aliases, can never reach the twin through one.
 * The twin's self-alias is left out, so the twin keeps its own source.
 */
export function variantAliasRows(args: {
  problemId: number;
  gradedAngles: number[];
  /** ownedClimbAngles of the problem. */
  angles: number[];
  twinUuid: string;
  variant: MethodVariant;
  canonicalByAlias: ReadonlyMap<string, string>;
}): CatalogAliasRow[] {
  const { problemId, gradedAngles, angles, twinUuid, variant, canonicalByAlias } = args;
  const variantTerminals = new Set([twinUuid, ...variant.ownedUuids]);
  const alreadyVariant = [...problemIds(problemId, angles)].filter((uuid) => {
    const terminal = canonicalByAlias.has(uuid) ? terminalCanonicalUuid(uuid, canonicalByAlias) : undefined;
    return terminal !== undefined && variantTerminals.has(terminal);
  });
  const aliasUuids = new Set([
    ...catalogAliasRows({ problemId, angles: gradedAngles, canonicalUuid: twinUuid }).map((row) => row.aliasUuid),
    ...variant.ownedUuids,
    ...alreadyVariant,
  ]);
  aliasUuids.delete(twinUuid);
  return [...aliasUuids].map((aliasUuid) => ({
    boardType: 'moonboard',
    aliasUuid,
    canonicalUuid: twinUuid,
    source: moonBoardVariantAliasSource(variant.method),
  }));
}

/**
 * The batch step for a problem whose holds matched the listed climb
 * `twinUuid`. Returns `variant` for a method variant, whose aliases it stages
 * only when the run opted in (and nothing else either way); `guarded` when an
 * earlier run aliased it as a variant and it no longer qualifies (the caller
 * counts it as hijacked); or undefined to let the usual guards decide.
 */
export function stageMethodVariant(args: {
  problem: MoonBoardCatalogProblem;
  mapped: MappedCatalogClimb;
  /** ownedClimbAngles of the problem. */
  angles: number[];
  twinUuid: string;
  existingIndex: ReadonlyMap<string, readonly ExistingCatalogClimb[]>;
  existingClimbUuids: ReadonlySet<string>;
  canonicalByAlias: ReadonlyMap<string, string>;
  facts: CatalogVariantFacts | undefined;
  aliasByUuid: Map<string, CatalogAliasRow>;
  warn: (message: string) => void;
}): 'variant' | 'guarded' | undefined {
  const { problem, mapped, angles, twinUuid, canonicalByAlias, facts } = args;
  const variant = matchMethodVariant({
    problemId: problem.id,
    mapped,
    angles,
    twinUuid,
    twinNames: (args.existingIndex.get(catalogFingerprintKey(mapped.layoutId, mapped.holdFingerprint)) ?? [])
      .filter((candidate) => candidate.uuid === twinUuid)
      .map((candidate) => candidate.name),
    existingClimbUuids: args.existingClimbUuids,
    canonicalByAlias,
    facts,
  });
  if (variant && !facts?.aliasNewVariants) {
    return 'variant';
  }
  if (variant) {
    const gradedAngles = mapped.stats.map((stat) => stat.angle);
    for (const aliasRow of variantAliasRows({
      problemId: problem.id,
      gradedAngles,
      angles,
      twinUuid,
      variant,
      canonicalByAlias,
    })) {
      args.aliasByUuid.set(aliasRow.aliasUuid, aliasRow);
    }
    return 'variant';
  }
  // Aliased as a variant before, but the rule no longer holds. Its rows now
  // redirect to the twin, so the hijack guard cannot see them, and a merge
  // would write this problem's name and stats over the twin's.
  if (wasAliasedAsVariant(problem.id, angles, facts)) {
    args.warn(
      `   ⚠️  Skipping problem ${problem.id} ("${problem.name}"): an earlier run aliased it to climb ` +
        `${twinUuid} as a method variant, and it no longer qualifies. Merging would overwrite that climb. ` +
        `Reconcile it by hand, then re-run this import.`,
    );
    return 'guarded';
  }
  return undefined;
}

/**
 * The alias map the withdrawn pass follows, without variant aliases. A
 * withdrawn variant must not take its twin out of search: it only shared the
 * climb. Its own unlisted row still resolves, so the pass still finds it.
 */
export function aliasesWithoutVariants(
  canonicalByAlias: ReadonlyMap<string, string>,
  facts: CatalogVariantFacts | undefined,
): ReadonlyMap<string, string> {
  if (!facts || facts.variantAliasUuids.size === 0) {
    return canonicalByAlias;
  }
  return new Map([...canonicalByAlias].filter(([aliasUuid]) => !facts.variantAliasUuids.has(aliasUuid)));
}
