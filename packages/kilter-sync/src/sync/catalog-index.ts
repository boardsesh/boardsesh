import { and, eq, inArray, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardClimbAliases, boardClimbs } from '@boardsesh/db/schema';

import type { KilterCatalogClimb } from '../api/kilter-rest';
import { catalogClimbColumns, isPublishedCatalogClimb, type DraftDetails } from './catalog-climb';
import { decodeGripsClimbConcat } from './catalog-parse';
import { fingerprintFromHolds } from './fingerprint';

type DrizzleDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

const KILTER = 'kilter';
/** Uuids or fingerprints per lookup query of an incremental refresh. */
const LOOKUP_BATCH = 1000;

/** Listing, ownership and draft state of a climb already in board_climbs. */
export type ExistingClimbMeta = { isListed: boolean | null; userId: string | null; isDraft: boolean | null };

/** One board_climbs row as the layout index loads it. */
export type LayoutCatalogClimbRow = ExistingClimbMeta & {
  uuid: string;
  fingerprint: string | null;
  isBoardseshAuthored: boolean;
  synced: boolean;
  framesCount: number | null;
  animatedFrames?: string | null;
  draftDetails?: DraftDetails | null;
};

/**
 * One board layout's existing catalog, loaded once so dedup runs in memory.
 * Staging mutates the uuid map, the fingerprint map and the self-alias set as it
 * adds canonicals. The meta map only ever holds DB-resident rows, so a canonical
 * created earlier in the same run is absent from it (already listed).
 */
export type LayoutCatalogIndex = {
  layoutId: number;
  /** lower(uuid) → uuid as stored. */
  existingByLowerUuid: Map<string, string>;
  /** hold_fingerprint → canonical uuid. {@link claimFingerprint} picks between climbs that share one. */
  fingerprintToCanonical: Map<string, string>;
  /** canonical uuid (as stored) → listing/ownership/draft state. */
  existingCanonicalMeta: Map<string, LayoutCatalogClimbRow>;
  /**
   * lower(uuid) of every canonical that already has its self-alias. Shared by
   * every layout in a run (see loadKilterSelfAliasLower) and grown as staging
   * adds self-aliases, so a later layout or the reroute pass never re-stages one.
   */
  existingSelfAliasLower: Set<string>;
  /** hole_id → placement_id on this layout. */
  holeToPlacement: Map<number, number>;
};

/**
 * Make `row` the canonical for its holds, unless a better one has them already.
 * Two of our climbs can share holds (639 folded Kilter climbs could go to either,
 * 2026-12-24), and a duplicate's ascents follow this choice. So it must not depend
 * on the order rows were loaded in, or a full import and a refresh would move
 * those ascents back and forth: a listed climb wins, then the lowest uuid.
 */
export function claimFingerprint(
  index: Pick<LayoutCatalogIndex, 'fingerprintToCanonical' | 'existingCanonicalMeta'>,
  row: LayoutCatalogClimbRow,
): void {
  if (row.isDraft || !row.fingerprint) {
    return;
  }
  const currentUuid = index.fingerprintToCanonical.get(row.fingerprint);
  if (currentUuid !== undefined) {
    const currentIsListed = index.existingCanonicalMeta.get(currentUuid)?.isListed === true;
    const isListed = row.isListed === true;
    if (currentIsListed === isListed ? currentUuid.toLowerCase() <= row.uuid.toLowerCase() : currentIsListed) {
      return;
    }
  }
  index.fingerprintToCanonical.set(row.fingerprint, row.uuid);
}

/**
 * Build a layout index from already-loaded rows. Pure + exported so staging can
 * be unit-tested against hand-built catalogs.
 */
export function buildLayoutCatalogIndex(input: {
  layoutId: number;
  climbRows: LayoutCatalogClimbRow[];
  existingSelfAliasLower: Set<string>;
  holeToPlacement: Map<number, number>;
}): LayoutCatalogIndex {
  const existingByLowerUuid = new Map<string, string>();
  const fingerprintToCanonical = new Map<string, string>();
  const existingCanonicalMeta = new Map<string, LayoutCatalogClimbRow>();
  for (const row of input.climbRows) {
    existingByLowerUuid.set(row.uuid.toLowerCase(), row.uuid);
    existingCanonicalMeta.set(row.uuid, row);
    claimFingerprint({ fingerprintToCanonical, existingCanonicalMeta }, row);
  }
  return {
    layoutId: input.layoutId,
    existingByLowerUuid,
    fingerprintToCanonical,
    existingCanonicalMeta,
    existingSelfAliasLower: input.existingSelfAliasLower,
    holeToPlacement: input.holeToPlacement,
  };
}

/** lower(alias_uuid) of each self-alias row. Exported for unit tests. */
export function buildSelfAliasLowerSet(aliasUuids: Iterable<string>): Set<string> {
  const lowered = new Set<string>();
  for (const aliasUuid of aliasUuids) {
    lowered.add(aliasUuid.toLowerCase());
  }
  return lowered;
}

/**
 * Every Kilter self-alias (alias_uuid = canonical_uuid), loaded ONCE per run and
 * shared by every layout group and the reroute pass. It replaces a per-layout
 * join of the aliases onto board_climbs that probed board_climbs_pkey once per
 * self-alias on every layout (~1.69M buffers per call on the replica, 6.8 s max
 * and 2.44M blocks read a day on prod). A self-alias key is its canonical uuid,
 * which is unique across layouts, so one run-wide set answers "does this
 * canonical have its self-alias" exactly as the per-layout join did.
 *
 * Plain equality (not lower() = lower()): every self-alias writer assigns the
 * SAME string to both columns, so a self-alias never differs by case only.
 *
 * The planner hints matter: 98% of Kilter aliases are self-aliases, but
 * `alias_uuid = canonical_uuid` is estimated at a few thousand rows, and prod
 * picked an index scan on board_climb_aliases_canonical_idx for this exact query
 * (9.4 s against 2.0 s for the seq scan of the 171 MB heap). SET LOCAL needs
 * the transaction.
 */
export async function loadKilterSelfAliasLower(db: DrizzleDb): Promise<Set<string>> {
  const rows = await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL enable_indexscan = off`);
    await tx.execute(sql`SET LOCAL enable_indexonlyscan = off`);
    await tx.execute(sql`SET LOCAL enable_bitmapscan = off`);
    return tx
      .select({ aliasUuid: boardClimbAliases.aliasUuid })
      .from(boardClimbAliases)
      .where(
        and(eq(boardClimbAliases.boardType, KILTER), eq(boardClimbAliases.aliasUuid, boardClimbAliases.canonicalUuid)),
      );
  });
  return buildSelfAliasLowerSet(rows.map((row) => row.aliasUuid));
}

/**
 * Load one board layout's existing catalog: uuid identity + fingerprint →
 * canonical, carrying listing/ownership so the fold path can re-list a synced
 * canonical an incoming listed alias proves is back on the wall (never a user
 * climb).
 */
export async function loadLayoutCatalogIndex(
  db: DrizzleDb,
  layoutId: number,
  holeToPlacement: Map<number, number>,
  existingSelfAliasLower: Set<string>,
): Promise<LayoutCatalogIndex> {
  const climbRows = await db
    .select(catalogClimbColumns)
    .from(boardClimbs)
    .where(and(eq(boardClimbs.boardType, KILTER), eq(boardClimbs.layoutId, layoutId)));

  return buildLayoutCatalogIndex({ layoutId, climbRows, existingSelfAliasLower, holeToPlacement });
}

/**
 * Every casing a Kilter uuid can be stored in. board_climbs and
 * board_climb_aliases hold each uuid either all upper or all lower case, never
 * mixed (441k climbs and 445k aliases checked on the replica, 2026-12-25), so an
 * exact match on both uses the primary keys. `lower(uuid)` has no index: it
 * scans the whole table.
 */
export function storedUuidCasings(uuids: Iterable<string>): string[] {
  const casings = new Set<string>();
  for (const uuid of uuids) {
    casings.add(uuid);
    casings.add(uuid.toLowerCase());
    casings.add(uuid.toUpperCase());
  }
  return [...casings];
}

export async function lookupInBatches<Row>(
  keys: string[],
  lookup: (chunk: string[]) => Promise<Row[]>,
): Promise<Row[]> {
  const rows: Row[] = [];
  for (let start = 0; start < keys.length; start += LOOKUP_BATCH) {
    rows.push(...(await lookup(keys.slice(start, start + LOOKUP_BATCH))));
  }
  return rows;
}

/**
 * The layout index for an incremental refresh: the same shape as
 * {@link loadLayoutCatalogIndex}, holding only the rows the changed climbs can
 * match, by uuid or by fingerprint. A quarter-hourly refresh cannot afford the
 * full load, which reads every Kilter climb and alias.
 */
export async function loadDeltaCatalogIndex(
  db: DrizzleDb,
  layoutId: number,
  climbs: KilterCatalogClimb[],
  holeToPlacement: Map<number, number>,
): Promise<LayoutCatalogIndex> {
  const uuidRows = await lookupInBatches(storedUuidCasings(climbs.map((climb) => climb.climbUuid)), (chunk) =>
    db
      .select(catalogClimbColumns)
      .from(boardClimbs)
      .where(
        and(eq(boardClimbs.boardType, KILTER), eq(boardClimbs.layoutId, layoutId), inArray(boardClimbs.uuid, chunk)),
      ),
  );
  const knownLowerUuids = new Set(uuidRows.map((row) => row.uuid.toLowerCase()));
  const fingerprints = new Set<string>();
  for (const climb of climbs) {
    if (knownLowerUuids.has(climb.climbUuid.toLowerCase())) {
      continue;
    }
    const decoded = decodeGripsClimbConcat(climb.climbConcat, holeToPlacement, climb.frameCount);
    if (decoded.ok) {
      fingerprints.add(fingerprintFromHolds(decoded.holds));
    }
  }
  const fingerprintRows = await lookupInBatches([...fingerprints], (chunk) =>
    db
      .select(catalogClimbColumns)
      .from(boardClimbs)
      .where(
        and(
          eq(boardClimbs.boardType, KILTER),
          eq(boardClimbs.layoutId, layoutId),
          inArray(boardClimbs.holdFingerprint, chunk),
        ),
      ),
  );
  const climbRows = [...new Map([...uuidRows, ...fingerprintRows].map((row) => [row.uuid, row])).values()];
  const selfAliasRows = await lookupInBatches(
    climbRows.map((row) => row.uuid),
    (chunk) =>
      db
        .select({ aliasUuid: boardClimbAliases.aliasUuid })
        .from(boardClimbAliases)
        .where(
          and(
            eq(boardClimbAliases.boardType, KILTER),
            inArray(boardClimbAliases.aliasUuid, chunk),
            eq(boardClimbAliases.aliasUuid, boardClimbAliases.canonicalUuid),
          ),
        ),
  );
  return buildLayoutCatalogIndex({
    layoutId,
    climbRows,
    existingSelfAliasLower: buildSelfAliasLowerSet(selfAliasRows.map((row) => row.aliasUuid)),
    holeToPlacement,
  });
}

/**
 * Of the climbs in a delta, the ones we have but do not show: the drafts, and
 * whether Kilter now lists any of them. Reads only the delta's own climbs, where
 * a full import loads every draft.
 */
export async function loadHiddenDeltaClimbs(
  db: DrizzleDb,
  delta: ReadonlyMap<string, { climbs: KilterCatalogClimb[] }>,
): Promise<{ draftUuids: Set<string>; mayBeShown: boolean }> {
  const climbs = [...delta.values()].flatMap((layout) => layout.climbs);
  const hiddenRows = await lookupInBatches(storedUuidCasings(climbs.map((climb) => climb.climbUuid)), (chunk) =>
    db
      .select({ uuid: boardClimbs.uuid, isDraft: boardClimbs.isDraft })
      .from(boardClimbs)
      .where(
        and(
          eq(boardClimbs.boardType, KILTER),
          inArray(boardClimbs.uuid, chunk),
          sql`(${boardClimbs.isDraft} IS TRUE OR ${boardClimbs.isListed} IS NOT TRUE)`,
        ),
      ),
  );
  const hiddenUuids = new Set(hiddenRows.map((row) => row.uuid.toLowerCase()));
  return {
    draftUuids: new Set(hiddenRows.filter((row) => row.isDraft).map((row) => row.uuid.toLowerCase())),
    mayBeShown: climbs.some(
      (climb) => isPublishedCatalogClimb(climb) && hiddenUuids.has(climb.climbUuid.toLowerCase()),
    ),
  };
}
