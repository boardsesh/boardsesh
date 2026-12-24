import { createHash } from 'node:crypto';

import type { KilterCatalogDeltaQuery, KilterCatalogDeltaRecord } from '../api/catalog-delta';
import type { KilterCatalogClimb, KilterCatalogStat } from '../api/kilter-rest';
import type { CatalogLayoutDefinition } from './catalog-control';
import type { CatalogLayouts } from './catalog-layouts';
import { catalogStatSourceKey } from './catalog-stat-fold';

const HOUR_MS = 60 * 60_000;
/** Re-asked on every request, for clock differences and writes that landed late at Kilter. */
export const CATALOG_DELTA_OVERLAP_MS = 5 * 60_000;
/** A full import at least this often, to repair whatever the change feed missed. */
export const FULL_REFRESH_INTERVAL_MS = 7 * 24 * HOUR_MS;
/** A full import takes over an hour, so one that keeps stopping must not start on every tick. */
export const FULL_RETRY_BACKOFF_MS = 5 * HOUR_MS;
/** How often an incremental refresh also reads the reference data and the short lists. */
export const HOUSEKEEPING_INTERVAL_MS = 6 * HOUR_MS;

export type CatalogDelta = Map<string, { climbs: KilterCatalogClimb[]; stats: KilterCatalogStat[] }>;
export type CatalogPlacement = { layoutId: number | null; id: number; holeId: number | null };

/** True on the first refresh after each six-hour UTC boundary. */
export function isHousekeepingDue(confirmedThrough: Date, now: number): boolean {
  return (
    Math.floor(confirmedThrough.getTime() / HOUSEKEEPING_INTERVAL_MS) !== Math.floor(now / HOUSEKEEPING_INTERVAL_MS)
  );
}

export function isFullRefreshDue(baselineCompletedAt: Date, now: number): boolean {
  return now - baselineCompletedAt.getTime() >= FULL_REFRESH_INTERVAL_MS;
}

export function isFullRetryHeldBack(baselineStartedAt: Date | null, now: number): boolean {
  return baselineStartedAt !== null && now - baselineStartedAt.getTime() < FULL_RETRY_BACKOFF_MS;
}

const byLayoutUuid = (left: CatalogLayoutDefinition, right: CatalogLayoutDefinition): number =>
  left.layoutUuid < right.layoutUuid ? -1 : 1;

/**
 * The layouts Kilter sent, over the ones saved earlier: its list depends on the
 * account and can leave out layouts we know. `undefinedLayouts` are layouts the
 * import read whose edges we have never been sent, so we cannot ask for changes
 * on them.
 */
export function mergeLayoutDefinitions(
  layouts: Pick<CatalogLayouts, 'byBoardLayout' | 'receivedLayouts'>,
  stored: CatalogLayoutDefinition[],
): { definitions: CatalogLayoutDefinition[]; undefinedLayouts: string[] } {
  const definitions = new Map(stored.map((definition) => [definition.layoutUuid, definition]));
  const layoutIdByUuid = new Map<string, number>();
  for (const [layoutId, layoutUuids] of layouts.byBoardLayout) {
    for (const layoutUuid of layoutUuids) {
      layoutIdByUuid.set(layoutUuid, layoutId);
    }
  }
  for (const received of layouts.receivedLayouts) {
    const layoutUuid = received.productLayoutUuid;
    const layoutId = layoutIdByUuid.get(layoutUuid) ?? definitions.get(layoutUuid)?.layoutId;
    const { edgeLeft, edgeRight, edgeBottom, edgeTop, productName, isListed } = received;
    if (layoutId === undefined || ![edgeLeft, edgeRight, edgeBottom, edgeTop].every(Number.isFinite)) {
      continue;
    }
    definitions.set(layoutUuid, {
      layoutUuid,
      layoutId,
      productName,
      edgeLeft,
      edgeRight,
      edgeBottom,
      edgeTop,
      isListed,
    });
  }
  return {
    definitions: [...definitions.values()].sort(byLayoutUuid),
    undefinedLayouts: [...layoutIdByUuid.keys()].filter((layoutUuid) => !definitions.has(layoutUuid)),
  };
}

/** Changes when a listed layout, its board layout or a hold placement does; the next refresh is then a full one. */
export function catalogMappingVersion(definitions: CatalogLayoutDefinition[], placements: CatalogPlacement[]): string {
  const listed = definitions
    .filter((definition) => definition.isListed)
    .sort(byLayoutUuid)
    .map((definition) => [
      definition.layoutUuid,
      definition.layoutId,
      definition.productName,
      definition.edgeLeft,
      definition.edgeRight,
      definition.edgeBottom,
      definition.edgeTop,
    ]);
  const holes = placements
    .map((placement) => [placement.layoutId, placement.id, placement.holeId])
    .sort((left, right) => Number(left[0]) - Number(right[0]) || Number(left[1]) - Number(right[1]));
  return createHash('sha256')
    .update(JSON.stringify([1, listed, holes]))
    .digest('hex');
}

/** One request per distinct product and size: several layouts can share both. */
export function buildDeltaQueries(definitions: CatalogLayoutDefinition[], since: Date): KilterCatalogDeltaQuery[] {
  const queries = new Map<string, KilterCatalogDeltaQuery>();
  for (const definition of definitions) {
    const { productName, edgeLeft, edgeRight, edgeBottom, edgeTop } = definition;
    const scope = JSON.stringify([productName, edgeLeft, edgeRight, edgeBottom, edgeTop]);
    if (definition.isListed && !queries.has(scope)) {
      queries.set(scope, {
        productName,
        edgeLeft,
        edgeRight,
        edgeBottom,
        edgeTop,
        limit: 1000,
        offset: 0,
        excludeProductLayoutUuid: null,
        prioritizedProductLayoutUuid: definition.layoutUuid,
        lastUpdatedAt: new Date(since.getTime() - CATALOG_DELTA_OVERLAP_MS).toISOString(),
      });
    }
  }
  return [...queries.values()];
}

/**
 * Group changed rows by layout. The same row can arrive from several requests;
 * the last one read is the newest. Rows on a layout outside `definitions` are
 * counted and left for the full import that a new layout triggers.
 */
export function groupDelta(
  records: Iterable<KilterCatalogDeltaRecord>,
  definitions: CatalogLayoutDefinition[],
): { delta: CatalogDelta; unknownLayoutRows: number } {
  const known = new Set(definitions.filter((entry) => entry.isListed).map((entry) => entry.layoutUuid));
  const grouped = new Map<string, { climbs: Map<string, KilterCatalogClimb>; stats: Map<string, KilterCatalogStat> }>();
  let unknownLayoutRows = 0;
  for (const { climb, stat } of records) {
    if (!known.has(climb.productLayoutUuid)) {
      unknownLayoutRows += 1;
      continue;
    }
    const group = grouped.get(climb.productLayoutUuid) ?? { climbs: new Map(), stats: new Map() };
    group.climbs.set(climb.climbUuid.toLowerCase(), climb);
    if (stat) {
      group.stats.set(catalogStatSourceKey(stat), stat);
    }
    grouped.set(climb.productLayoutUuid, group);
  }
  const delta: CatalogDelta = new Map(
    [...grouped].map(([layoutUuid, group]) => [
      layoutUuid,
      { climbs: [...group.climbs.values()], stats: [...group.stats.values()] },
    ]),
  );
  return { delta, unknownLayoutRows };
}
