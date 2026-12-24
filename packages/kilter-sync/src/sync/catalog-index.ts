import { and, eq, inArray, notExists, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardClimbAliases, boardClimbs, kilterCatalogSourceStats } from '@boardsesh/db/schema';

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
   * every layout in a run (see loadKilterAliases) and grown as staging
   * adds self-aliases, so a later layout or the reroute pass never re-stages one.
   */
  existingSelfAliasLower: Set<string>;
  /** lower(alias) → the canonical it is saved under, for folded duplicates. */
  canonicalByAlias: ReadonlyMap<string, string>;
  /** hole_id → placement_id on this layout. */
  holeToPlacement: Map<number, number>;
};

/**
 * Make `row` the canonical for its holds, unless a better one has them already.
 * Two of our climbs can share holds, and the choice must not depend on the order
 * rows were loaded in: a full import and a refresh have to agree. A listed climb
 * wins, then the lowest uuid.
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
 * The climb of ours an incoming climb with these holds is a duplicate of. One it
 * is already saved under stays its canonical while the holds still match, so its
 * ascents never move between two climbs that share them (639 of 8,466 folded
 * climbs have such a choice, 2026-12-24).
 */
export function canonicalForHolds(
  index: LayoutCatalogIndex,
  lowerUuid: string,
  fingerprint: string,
): string | undefined {
  const savedUuid = index.canonicalByAlias.get(lowerUuid);
  const saved = savedUuid === undefined ? undefined : index.existingCanonicalMeta.get(savedUuid);
  return saved && !saved.isDraft && saved.fingerprint === fingerprint
    ? saved.uuid
    : index.fingerprintToCanonical.get(fingerprint);
}

/**
 * Build a layout index from already-loaded rows. Pure + exported so staging can
 * be unit-tested against hand-built catalogs.
 */
export function buildLayoutCatalogIndex(input: {
  layoutId: number;
  climbRows: LayoutCatalogClimbRow[];
  existingSelfAliasLower: Set<string>;
  canonicalByAlias?: ReadonlyMap<string, string>;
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
    canonicalByAlias: input.canonicalByAlias ?? new Map(),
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

export type KilterAliases = { selfAliasLower: Set<string>; canonicalByAlias: Map<string, string> };

/**
 * Every Kilter alias, loaded ONCE per run and shared by every layout group and
 * the reroute pass. It replaces a per-layout join of the aliases onto
 * board_climbs that probed board_climbs_pkey once per self-alias on every layout
 * (~1.69M buffers per call on the replica, 6.8 s max and 2.44M blocks read a day
 * on prod). An alias key is unique across layouts, so one run-wide set answers
 * "does this canonical have its self-alias" exactly as the per-layout join did.
 *
 * Plain equality decides what is a self-alias: every self-alias writer assigns
 * the SAME string to both columns, so one never differs by case only.
 *
 * The planner hints matter: prod picked an index scan for the self-alias half of
 * this query (9.4 s against 2.0 s for the seq scan of the 171 MB heap). SET LOCAL
 * needs the transaction.
 */
export async function loadKilterAliases(db: DrizzleDb): Promise<KilterAliases> {
  const rows = await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL enable_indexscan = off`);
    await tx.execute(sql`SET LOCAL enable_indexonlyscan = off`);
    await tx.execute(sql`SET LOCAL enable_bitmapscan = off`);
    return tx
      .select({ aliasUuid: boardClimbAliases.aliasUuid, canonicalUuid: boardClimbAliases.canonicalUuid })
      .from(boardClimbAliases)
      .where(eq(boardClimbAliases.boardType, KILTER));
  });
  return splitAliases(rows);
}

function splitAliases(rows: { aliasUuid: string; canonicalUuid: string }[]): KilterAliases {
  const isSelf = (row: (typeof rows)[number]) => row.aliasUuid === row.canonicalUuid;
  return {
    selfAliasLower: buildSelfAliasLowerSet(rows.filter(isSelf).map((row) => row.aliasUuid)),
    canonicalByAlias: new Map(
      rows.filter((row) => !isSelf(row)).map((row) => [row.aliasUuid.toLowerCase(), row.canonicalUuid]),
    ),
  };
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
  canonicalByAlias: ReadonlyMap<string, string>,
): Promise<LayoutCatalogIndex> {
  const climbRows = await db
    .select(catalogClimbColumns)
    .from(boardClimbs)
    .where(and(eq(boardClimbs.boardType, KILTER), eq(boardClimbs.layoutId, layoutId)));

  return buildLayoutCatalogIndex({ layoutId, climbRows, existingSelfAliasLower, canonicalByAlias, holeToPlacement });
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
  const aliasKeys = new Set([
    ...climbRows.map((row) => row.uuid),
    ...storedUuidCasings(climbs.map((climb) => climb.climbUuid)),
  ]);
  const aliasRows = await lookupInBatches([...aliasKeys], (chunk) =>
    db
      .select({ aliasUuid: boardClimbAliases.aliasUuid, canonicalUuid: boardClimbAliases.canonicalUuid })
      .from(boardClimbAliases)
      .where(and(eq(boardClimbAliases.boardType, KILTER), inArray(boardClimbAliases.aliasUuid, chunk))),
  );
  const { selfAliasLower, canonicalByAlias } = splitAliases(aliasRows);
  return buildLayoutCatalogIndex({
    layoutId,
    climbRows,
    existingSelfAliasLower: selfAliasLower,
    canonicalByAlias,
    holeToPlacement,
  });
}

/**
 * What a delta needs to know about climbs we do not show: its drafts, and whether
 * Kilter now lists one we hide, or a duplicate whose alias a deletion removed.
 * The change feed never says that a climb is deleted, so those need the deletion
 * list. A dropped duplicate leaves only its saved statistics behind.
 */
export async function loadHiddenDeltaClimbs(
  db: DrizzleDb,
  delta: ReadonlyMap<string, { climbs: KilterCatalogClimb[] }>,
): Promise<{ draftUuids: Set<string>; needsDeletionList: boolean }> {
  const climbs = [...delta.values()].flatMap((layout) => layout.climbs);
  const ownRows = await lookupInBatches(storedUuidCasings(climbs.map((climb) => climb.climbUuid)), (chunk) =>
    db
      .select({ uuid: boardClimbs.uuid, isDraft: boardClimbs.isDraft, isListed: boardClimbs.isListed })
      .from(boardClimbs)
      .where(and(eq(boardClimbs.boardType, KILTER), inArray(boardClimbs.uuid, chunk))),
  );
  const ownByLowerUuid = new Map(ownRows.map((row) => [row.uuid.toLowerCase(), row]));
  const draftUuids = new Set(ownRows.filter((row) => row.isDraft).map((row) => row.uuid.toLowerCase()));
  const published = climbs.filter(isPublishedCatalogClimb).map((climb) => climb.climbUuid.toLowerCase());
  const isHidden = (lowerUuid: string) => {
    const own = ownByLowerUuid.get(lowerUuid);
    return own !== undefined && (own.isDraft === true || own.isListed !== true);
  };
  if (published.some(isHidden)) {
    return { draftUuids, needsDeletionList: true };
  }
  const withoutRow = [...new Set(published.filter((lowerUuid) => !ownByLowerUuid.has(lowerUuid)))];
  const droppedRows = await lookupInBatches(withoutRow, (chunk) =>
    db
      .select({ sourceUuid: kilterCatalogSourceStats.sourceUuid })
      .from(kilterCatalogSourceStats)
      .where(
        and(
          inArray(kilterCatalogSourceStats.sourceUuid, chunk),
          notExists(
            db
              .select({ uuid: boardClimbAliases.aliasUuid })
              .from(boardClimbAliases)
              .where(
                and(
                  eq(boardClimbAliases.boardType, KILTER),
                  sql`${boardClimbAliases.aliasUuid} IN (${kilterCatalogSourceStats.sourceUuid}, upper(${kilterCatalogSourceStats.sourceUuid}))`,
                ),
              ),
          ),
        ),
      )
      .limit(1),
  );
  return { draftUuids, needsDeletionList: droppedRows.length > 0 };
}
