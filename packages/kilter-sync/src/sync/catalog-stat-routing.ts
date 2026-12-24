import { and, eq, inArray, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardClimbAliases, boardClimbs } from '@boardsesh/db/schema';

import type { KilterCatalogStat } from '../api/kilter-rest';
import { lookupInBatches, storedUuidCasings } from './catalog-index';
import type { CatalogSourceStat, RerouteCandidate } from './catalog-sync';

type DrizzleDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

const KILTER = 'kilter';

/**
 * Where a rerouted climb's stats may be written: only when the climb is its own
 * canonical on the target layout. If it folded onto an existing canonical there,
 * that canonical's own Grips stat row is authoritative, and replaying the
 * duplicate's grade/quality/FA over it would clobber real data — the same
 * distinction foldCatalogStat makes between an own row and a merged one. Pure +
 * exported for unit testing.
 */
export function canonicalForReroutedStats(climbLowerUuid: string, canonicalUuid: string | undefined): string | null {
  if (!canonicalUuid) {
    return null;
  }
  return canonicalUuid.toLowerCase() === climbLowerUuid ? canonicalUuid : null;
}

/**
 * lower(source uuid) → the climb its statistics count towards, for sources the
 * pass did not stage: Kilter keeps serving statistics for climbs it no longer
 * lists. The same rule as `repair-stats`: any climb of ours that is not a draft,
 * or the climb a saved alias on this layout points to.
 */
async function loadUnlistedCanonicals(
  db: DrizzleDb,
  layoutId: number,
  sourceUuids: Iterable<string>,
): Promise<Map<string, string>> {
  const canonicalBySource = new Map<string, string>();
  const casings = storedUuidCasings(sourceUuids);
  const aliasRows = await lookupInBatches(casings, (chunk) =>
    db
      .select({ aliasUuid: boardClimbAliases.aliasUuid, canonicalUuid: boardClimbAliases.canonicalUuid })
      .from(boardClimbAliases)
      .innerJoin(
        boardClimbs,
        and(eq(boardClimbs.boardType, KILTER), eq(boardClimbs.uuid, boardClimbAliases.canonicalUuid)),
      )
      .where(
        and(
          eq(boardClimbAliases.boardType, KILTER),
          inArray(boardClimbAliases.aliasUuid, chunk),
          eq(boardClimbs.layoutId, layoutId),
          sql`${boardClimbs.isDraft} IS NOT TRUE`,
        ),
      ),
  );
  for (const row of aliasRows) {
    canonicalBySource.set(row.aliasUuid.toLowerCase(), row.canonicalUuid);
  }
  // A climb's own row wins over an alias, as it does when Kilter lists the climb.
  const ownRows = await lookupInBatches(casings, (chunk) =>
    db
      .select({ uuid: boardClimbs.uuid, isDraft: boardClimbs.isDraft })
      .from(boardClimbs)
      .where(and(eq(boardClimbs.boardType, KILTER), inArray(boardClimbs.uuid, chunk))),
  );
  for (const row of ownRows) {
    if (row.isDraft) {
      canonicalBySource.delete(row.uuid.toLowerCase());
    } else {
      canonicalBySource.set(row.uuid.toLowerCase(), row.uuid);
    }
  }
  return canonicalBySource;
}

/** Pair a board layout's statistics with the climbs they count towards; the rest belong to climbs we do not have. */
export async function routeCatalogStats(input: {
  db: DrizzleDb;
  layoutId: number;
  /** One per source uuid and angle. */
  stats: Iterable<KilterCatalogStat>;
  /** lower(source uuid) → canonical, for the climbs this pass staged. */
  climbUuidToCanonical: ReadonlyMap<string, string>;
  rerouteCandidates: ReadonlyMap<string, RerouteCandidate>;
}): Promise<CatalogSourceStat[]> {
  const routed: CatalogSourceStat[] = [];
  const unstaged: KilterCatalogStat[] = [];
  for (const stat of input.stats) {
    const lowerUuid = stat.climbUuid.toLowerCase();
    const canonicalUuid = input.climbUuidToCanonical.get(lowerUuid);
    const rerouted = input.rerouteCandidates.get(lowerUuid);
    if (canonicalUuid) {
      routed.push({ stat, canonicalUuid });
    } else if (rerouted) {
      // A climb held for the reroute pass has no canonical yet. Its stats are
      // only served from this (wrongly-tagged) layout, so carry them along or
      // they're lost when the climb lands on the layout it belongs to.
      rerouted.stats.push(stat);
    } else {
      unstaged.push(stat);
    }
  }
  const unlistedCanonicals = await loadUnlistedCanonicals(
    input.db,
    input.layoutId,
    new Set(unstaged.map((stat) => stat.climbUuid.toLowerCase())),
  );
  for (const stat of unstaged) {
    const canonicalUuid = unlistedCanonicals.get(stat.climbUuid.toLowerCase());
    if (canonicalUuid) {
      routed.push({ stat, canonicalUuid });
    }
  }
  return routed;
}
