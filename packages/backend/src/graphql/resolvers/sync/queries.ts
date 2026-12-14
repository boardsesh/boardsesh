import {
  climbDraftVisibilityCondition,
  hidesWithdrawnClimbsBoardCondition,
  privateSafeFirstAscentName,
  withdrawnCatalogClimbCondition,
} from '@boardsesh/db/queries';
import { QUANTUM_MODELS, QUANTUM_RELEASED_MODELS } from '@boardsesh/board-constants/quantum';
import { sql, type SQL } from 'drizzle-orm';
import type {
  ConnectionContext,
  SyncResult,
  SyncDeletionsResult,
  SyncCursorInput,
  SyncCursor,
  SyncAudience,
} from '@boardsesh/shared-schema';
import { hidesWithdrawnCatalogClimbs, isSizeScopedBoard } from '@boardsesh/board-config';
import { db } from '../../../db/client';
import { rowsFromResult } from '@boardsesh/db/client';
import { withSerialPlan, aliveHolds, type SerialPlanDb } from '@boardsesh/db/queries';
import { isS3Configured, presignGetObject } from '../../../storage/s3';
import { logger } from '../../../utils/logger';
import { requireAuthenticated } from '../shared/helpers';
import { isSprayBoardType, sprayLayoutIsReadableWithCapability } from '../climbs/spray-read-access';
import { normalizeRow, toIso, type RawRow } from './row-normalize';
import { syncClimbDocuments } from './saved-climb';
import {
  validateInput,
  SyncCursorInputSchema,
  SyncLimitSchema,
  SyncBoardScopeIdSchema,
  BoardNameSchema,
  UUIDSchema,
} from '../../../validation/schemas';

/**
 * Offline sync pull resolvers (Phase 2). See docs/data/sync-table-manifest.md — the
 * contract that binds these resolvers, the mobile SQLite DDL, and the mobile
 * table-config together.
 *
 * Each resolver emits opaque snake_case JSON documents (keys = mobile local
 * columns) using a composite cursor `(updated_at, <seq>) > ($ts, $seq)` so the
 * Aurora bulk-update timestamp-collision bug can never skip rows. `<seq>` is the
 * bigserial `id` for user tables and the new `sync_seq` for board tables.
 *
 * These are the one place in the backend where raw `sql` row-value comparison is
 * justified — Drizzle's query builder can't express `(a, b) > (c, d)` tuple
 * comparison. (The lint ban on importing `sql` is web-only.)
 */

// Start of time for the first pull, when the client sends no cursor. Must be a
// value SyncCursorInputSchema accepts, because an empty first page echoes it
// back as the next cursor and clients replay stored cursors verbatim ('epoch'
// casts fine in Postgres but would be rejected by our own validator).
const EPOCH_TS = '1970-01-01T00:00:00.000Z';
const EPOCH_SEQ = '0';

// Rows younger than this are left for the NEXT pull. `updated_at` is stamped at
// transaction start (or earlier — saveTick computes it before a network-bound
// beta-link enrich; a bulk JSON logbook import stamps thousands of rows at a
// transaction start that commits tens of seconds later), so a row can become
// visible with a timestamp that is already behind another device's cursor and
// be skipped forever. Excluding rows younger than the longest realistic write
// transaction bounds that race: a skip is unrecoverable, a re-pull is a free
// upsert. Tests set SYNC_STABILITY_WINDOW_SECONDS=0 to pull their own writes.
// A non-numeric env value falls back to the default rather than poisoning
// every sync query with a NaN interval.
const parsedStabilityWindow = Number(process.env.SYNC_STABILITY_WINDOW_SECONDS ?? 30);
const STABILITY_WINDOW_SECONDS = Number.isFinite(parsedStabilityWindow) ? parsedStabilityWindow : 30;

/**
 * Resolve the incoming cursor into the two bound comparison values. Null/absent
 * components fall back to the epoch boundary so the first pull starts from the
 * beginning.
 */
function cursorBounds(cursor: SyncCursorInput | null | undefined): { ts: string; seq: string } {
  return {
    ts: cursor?.updatedAt ?? EPOCH_TS,
    seq: cursor?.syncSeq ?? EPOCH_SEQ,
  };
}

/**
 * Where a `syncDeletions` page resumes: the earlier of the cursor's timestamp
 * and the `deleted_at` of the marker the cursor names.
 *
 * #6339's backend served deletion sync from 2026-10-13 01:56 UTC until #6431
 * deployed. Its cursors carry the last marker's insertion time (`stream_at`),
 * which is later than that marker's `deleted_at`. Every marker one transaction
 * writes shares one `deleted_at` (its default is the transaction's start), so
 * comparing `deleted_at` with that later time would skip the rest of the
 * transaction for good when a page ended inside it. Resuming from the cursor
 * row's own `deleted_at` delivers them.
 *
 * A cursor this resolver issued already holds that row's exact `deleted_at`, so
 * LEAST returns it unchanged. An epoch cursor, a pruned row, or a row outside
 * the caller's scope matches nothing and keeps the cursor's time. A resumed
 * #6339 cursor can deliver a marker twice, which the client's
 * `updated_at <= deletedAt` guard makes harmless. It can still miss a marker
 * from a transaction that started before the named marker's and committed
 * after it; only devices holding a #6339 cursor are exposed, and that is
 * accepted (docs/data/sync-deletions-cutoff.md). The text cast keeps the
 * microseconds the next comparison needs. Names no column #6339 added, so it
 * stays valid once those are dropped.
 */
async function deletionResumeTimestamp(userId: string, ts: string, seq: string): Promise<string> {
  if (seq === EPOCH_SEQ) {
    return ts;
  }
  const [cursorRow] = rowsFromResult<{ resume_ts: string }>(
    await db.execute(sql`
      SELECT LEAST(${ts}::timestamp, deleted_at)::text AS resume_ts
      FROM sync_deletions
      WHERE id = ${seq}::bigint AND (user_id = ${userId} OR user_id IS NULL)
    `),
  );
  return cursorRow?.resume_ts ?? ts;
}

/**
 * Run a composite-cursor page query and shape it into a SyncResult.
 *
 * Both `updatedAtColumn` and `seqColumn` are caller-controlled SQL fragments
 * (never user input). They are emitted in the cursor predicate AND the ORDER BY,
 * so joins that expose more than one `updated_at` (e.g. syncPlaylistClimbs) must
 * pass fully-qualified column references to avoid an ambiguous-column error.
 */
async function runSyncPage(params: {
  executor?: SerialPlanDb;
  selectList: SQL;
  fromClause: SQL;
  scope: SQL;
  updatedAtColumn: SQL;
  seqColumn: SQL;
  cursor: SyncCursorInput | null | undefined;
  limit: number;
}): Promise<SyncResult> {
  const { executor = db, selectList, fromClause, scope, updatedAtColumn, seqColumn, cursor, limit } = params;
  const { ts, seq } = cursorBounds(cursor);

  const result = await executor.execute(sql`
    SELECT ${selectList}, ${updatedAtColumn} AS __updated_at, ${seqColumn} AS __seq
    FROM ${fromClause}
    WHERE ${scope}
      AND (${updatedAtColumn}, ${seqColumn}) > (${ts}::timestamp, ${seq}::bigint)
      AND ${updatedAtColumn} < now() - make_interval(secs => ${STABILITY_WINDOW_SECONDS})
    ORDER BY ${updatedAtColumn} ASC, ${seqColumn} ASC
    LIMIT ${limit}
  `);

  return syncPageResult(rowsFromResult<RawRow>(result), cursor, limit);
}

/** The same cursor and document contract for ordinary and snapshot-only pages. */
function syncPageResult(rows: RawRow[], cursor: SyncCursorInput | null | undefined, limit: number): SyncResult {
  const { ts, seq } = cursorBounds(cursor);

  const documents = rows.map((row) => {
    const normalized = normalizeRow(row);
    // __updated_at and __seq are cursor scaffolding, never part of the document
    // the client stores. (The real updated_at is still in the document via the
    // selectList.)
    delete normalized.__updated_at;
    delete normalized.__seq;
    return normalized;
  });

  const lastRow = rows[rows.length - 1];
  const nextCursor = lastRow
    ? { updatedAt: toIso(lastRow.__updated_at), syncSeq: String(lastRow.__seq) }
    : { updatedAt: ts, syncSeq: seq };

  return {
    documents,
    cursor: nextCursor,
    hasMore: rows.length === limit,
  };
}

/**
 * An empty page that still advances nothing — what a sync resolver returns when the
 * caller may not read the scope it asked for.
 *
 * Deliberately a normal empty page rather than an error: the offline engine drains
 * these in a loop and an error would retry forever, and a distinguishable response
 * would tell a caller which layout ids are private spray walls.
 */
function emptySyncPage(cursor: SyncCursorInput | null | undefined): SyncResult {
  const { ts, seq } = cursorBounds(cursor);
  return { documents: [], cursor: { updatedAt: ts, syncSeq: seq }, hasMore: false };
}

/**
 * Shared guard + validation for every user-scoped sync resolver. Returns the
 * authenticated userId and the validated limit.
 */
function prepareUserSync(
  ctx: ConnectionContext,
  cursor: SyncCursorInput | null | undefined,
  limit: number,
): { userId: string; limit: number } {
  requireAuthenticated(ctx);
  validateInput(SyncCursorInputSchema, cursor, 'cursor');
  const validatedLimit = validateInput(SyncLimitSchema, limit, 'limit');
  return { userId: ctx.userId!, limit: validatedLimit };
}

/**
 * Board-data sync resolvers don't carry a user scope but still require auth and
 * the same cursor/limit validation. Also validates the optional layout/size scope
 * ids (positive ints, or null for "whole board type").
 */
function prepareBoardSync(
  ctx: ConnectionContext,
  cursor: SyncCursorInput | null | undefined,
  limit: number,
  boardType: string,
  layoutId?: number | null,
  sizeId?: number | null,
): { limit: number; boardType: string; layoutId: number | null; sizeId: number | null } {
  requireAuthenticated(ctx);
  validateInput(SyncCursorInputSchema, cursor, 'cursor');
  // Allowlist the board type like the tick/favorite resolvers do — a junk value
  // is only a harmless empty scan (parameterized bind), but rejecting it makes
  // client bugs visible instead of silently syncing nothing.
  const validatedBoardType = validateInput(BoardNameSchema, boardType, 'boardType');
  const validatedLimit = validateInput(SyncLimitSchema, limit, 'limit');
  const validatedLayoutId = validateInput(SyncBoardScopeIdSchema, layoutId, 'layoutId') ?? null;
  const validatedSizeId = validateInput(SyncBoardScopeIdSchema, sizeId, 'sizeId') ?? null;
  return { limit: validatedLimit, boardType: validatedBoardType, layoutId: validatedLayoutId, sizeId: validatedSizeId };
}

/**
 * The optional layout/size scope conditions on board_climbs, `prefix`-qualified so
 * they work both directly (empty prefix) and inside the syncClimbStats EXISTS
 * subquery (`bc.`). sizeId is ignored for moonboard via the shared
 * `isSizeScopedBoard` predicate (single source of truth for that guard).
 */
function boardClimbsLayoutSizeConditions(
  boardType: string,
  layoutId: number | null,
  sizeId: number | null,
  prefix: SQL = sql``,
  includeWithdrawnTombstones = false,
): SQL[] {
  const conditions: SQL[] = [];
  if (boardType === 'quantum') {
    const allowedLayouts = [
      ...new Set(
        QUANTUM_RELEASED_MODELS.map((model) => QUANTUM_MODELS[model])
          .filter((model) => sizeId === null || model.sizeId === sizeId)
          .map((model) => model.layoutId),
      ),
    ];
    if (allowedLayouts.length === 0) {
      return [sql`false`];
    }
    conditions.push(sql`${prefix}layout_id IN ${allowedLayouts}`);
  }
  if (layoutId !== null) {
    conditions.push(sql`${prefix}layout_id = ${layoutId}`);
  }
  if (sizeId !== null && isSizeScopedBoard(boardType)) {
    const member = sql`${prefix}compatible_size_ids @> ARRAY[${sizeId}]::int[]`;
    conditions.push(
      includeWithdrawnTombstones && hidesWithdrawnCatalogClimbs(boardType)
        ? sql`(${member} OR ${withdrawnCatalogClimbCondition(prefix)})`
        : member,
    );
  }
  return conditions;
}

/**
 * Build the board_climbs scope for a per-board pull. Optional layout/size narrow
 * it to a single (layout, size) — all sets — matching the search-side filter.
 */
function boardClimbsScope(boardType: string, layoutId: number | null, sizeId: number | null): SQL {
  return sql.join(
    [sql`board_type = ${boardType}`, ...boardClimbsLayoutSizeConditions(boardType, layoutId, sizeId, sql``, true)],
    sql` AND `,
  );
}

/** Deliver a durable replacement for previously downloaded source rows. The
 * canonical ID keeps tick FKs valid; provider identifiers and climb details
 * never leave the server once the public catalogue withdraws the route. */
function syncClimbSelectList(boardType: string): SQL {
  const redactWithdrawn = hidesWithdrawnCatalogClimbs(boardType);
  const columns = [
    'setter_id',
    'setter_username',
    'description',
    'hsm',
    'edge_left',
    'edge_right',
    'edge_bottom',
    'edge_top',
    'angle',
    'frames_count',
    'frames_pace',
    'frames',
    'controller_route_uuid',
    'created_at',
    'published_at',
    'required_set_ids',
    'compatible_size_ids',
    'characteristics',
    'hold_fingerprint',
    'missing_hold_count',
  ].map((column) => {
    const identifier = sql.identifier(column);
    return redactWithdrawn
      ? sql`CASE WHEN ${withdrawnCatalogClimbCondition(sql``)} THEN NULL ELSE ${identifier} END AS ${identifier}`
      : identifier;
  });
  const name = redactWithdrawn
    ? sql`CASE WHEN ${withdrawnCatalogClimbCondition(sql``)} THEN '' ELSE name END AS name`
    : sql`name`;
  const isHidden = redactWithdrawn
    ? sql`(is_hidden OR ${withdrawnCatalogClimbCondition(sql``)}) AS is_hidden`
    : sql`is_hidden`;
  const isListed = redactWithdrawn
    ? sql`CASE WHEN ${withdrawnCatalogClimbCondition(sql``)} THEN false ELSE is_listed END AS is_listed`
    : sql`is_listed`;
  return sql`uuid, board_type, layout_id, ${name}, ${isListed}, ${isHidden}, ${sql.join(columns, sql`, `)},
    is_draft, user_id, is_boardsesh_authored, retired_by_reset, revision_number, holds_revision_number, updated_at, sync_seq`;
}

/** A supplemental page must name the exact imported climb boundary, never a guessed latest manifest. */
function prepareSnapshotSupplement(
  audience: SyncAudience | null | undefined,
  snapshotClimbWatermark: SyncCursorInput | null | undefined,
): SyncCursor | undefined {
  if (audience != null && audience !== 'ALL' && audience !== 'SNAPSHOT_SUPPLEMENTAL') {
    throw new Error('Invalid audience: expected ALL or SNAPSHOT_SUPPLEMENTAL');
  }
  const watermark = validateInput(SyncCursorInputSchema, snapshotClimbWatermark, 'snapshotClimbWatermark');
  if (audience !== 'SNAPSHOT_SUPPLEMENTAL') {
    return undefined;
  }
  if (!watermark?.updatedAt || !watermark.syncSeq) {
    throw new Error('Invalid snapshotClimbWatermark: both updatedAt and syncSeq are required');
  }
  if (BigInt(watermark.syncSeq) > 9_223_372_036_854_775_807n) {
    throw new Error('Invalid snapshotClimbWatermark: syncSeq must fit a PostgreSQL bigint');
  }
  return { updatedAt: watermark.updatedAt, syncSeq: watermark.syncSeq };
}

/**
 * Exact complement of the public artifact's climb predicate, plus changes since
 * that artifact. The latter also pulls OLD stats/grades for a climb omitted at
 * export time that became an imported reference climb afterward.
 *
 * Keep this aligned with CLIMBS_WHERE in export-board-snapshots.ts. Published
 * unlisted climbs stay public except on a board that hides withdrawn climbs; the
 * existing draft and spray guards still decide authorization independently of
 * artifact membership.
 */
function snapshotSupplementCondition(watermark: SyncCursor, prefix: SQL = sql``): SQL {
  return sql`(
    NOT (
      ${prefix}user_id IS NULL AND NOT ${prefix}is_boardsesh_authored
      AND ${prefix}is_draft IS NOT TRUE
      AND (NOT (${hidesWithdrawnClimbsBoardCondition(sql`${prefix}board_type`)}) OR (
        ${prefix}is_listed IS TRUE AND ${prefix}controller_route_uuid IS NOT NULL
      ))
    )
    OR (${prefix}updated_at, ${prefix}sync_seq) > (${watermark.updatedAt}::timestamp, ${watermark.syncSeq}::bigint)
  )`;
}

/** Sparse artifact omissions must drive PK lookups, not filter a full grade-cursor scan. */
async function runSnapshotSupplementRefPage(params: {
  table: SQL;
  climbUuidColumn: SQL;
  viewerUserId?: string;
  selectList: SQL;
  updatedAtColumn: SQL;
  seqColumn: SQL;
  boardType: string;
  layoutId: number | null;
  sizeId: number | null;
  cursor: SyncCursorInput | null | undefined;
  limit: number;
  snapshotClimbWatermark: SyncCursor;
}): Promise<SyncResult> {
  const { table, climbUuidColumn, selectList, updatedAtColumn, seqColumn, boardType, layoutId, sizeId, cursor, limit } =
    params;
  const { ts, seq } = cursorBounds(cursor);
  const candidates = sql.join(
    [
      sql`bc.board_type = ${boardType}`,
      ...boardClimbsLayoutSizeConditions(boardType, layoutId, sizeId, sql`bc.`),
      ...(hidesWithdrawnCatalogClimbs(boardType) ? [sql`NOT ${withdrawnCatalogClimbCondition(sql`bc.`)}`] : []),
      climbDraftVisibilityCondition(
        { isDraft: sql`bc.is_draft`, userId: sql`bc.user_id`, boardType: sql`bc.board_type` },
        params.viewerUserId,
      ),
      snapshotSupplementCondition(params.snapshotClimbWatermark, sql`bc.`),
    ],
    sql` AND `,
  );
  return withSerialPlan(db, async (transactionDb) => {
    const result = await transactionDb.execute(sql`
      WITH snapshot_candidates AS MATERIALIZED (
        SELECT bc.uuid FROM board_climbs bc WHERE ${candidates}
      )
      SELECT supplemental_rows.*
      FROM snapshot_candidates
      CROSS JOIN LATERAL (
        SELECT ${selectList}, ${updatedAtColumn} AS __updated_at, ${seqColumn} AS __seq
        FROM ${table}
        WHERE board_type = ${boardType} AND ${climbUuidColumn} = snapshot_candidates.uuid
          AND (${updatedAtColumn}, ${seqColumn}) > (${ts}::timestamp, ${seq}::bigint)
          AND ${updatedAtColumn} < now() - make_interval(secs => ${STABILITY_WINDOW_SECONDS})
        ORDER BY ${updatedAtColumn} ASC, ${seqColumn} ASC
        LIMIT ${limit}
      ) supplemental_rows
      ORDER BY supplemental_rows.__updated_at ASC, supplemental_rows.__seq ASC
      LIMIT ${limit}
    `);
    return syncPageResult(rowsFromResult<RawRow>(result), cursor, limit);
  });
}

/**
 * Run one page of a per-board reference table that has no layout_id of its own
 * (board_climb_stats, board_climb_grades) — building the correlated-EXISTS scope
 * AND running the page under the serial-plan guard, together, in one call.
 *
 * Both belong to the same function on purpose. Such a pull walks the reference
 * table in cursor order and probes 375k-row board_climbs through the EXISTS
 * filter; production chooses a Gather Merge for that shape, which has exhausted
 * Postgres's DSM during sync bursts (Sentry BOARDSESH-AK, pgCode 53100). The
 * guard's load-bearing part is `executor: transactionDb` — `runSyncPage`
 * silently defaults to the bare pool, so a caller that builds the scope itself
 * and forgets the executor gets no guard and no error. That is exactly how
 * syncClimbGrades shipped unguarded (#4528) after the scope was copy-pasted from
 * syncClimbStats (#4468). Keeping them in one helper makes the omission
 * unrepresentable; `SET LOCAL` and the page SELECT stay on the same transaction
 * handle.
 *
 * The guard is unconditional, including for the unscoped `board_type`-only pull:
 * a full-table walk of either reference table can pick a parallel plan too, and
 * a serial plan can only change latency, never results.
 */
async function runScopedBoardRefSyncPage(params: {
  table: SQL;
  climbUuidColumn: SQL;
  viewerUserId?: string;
  selectList: SQL;
  updatedAtColumn: SQL;
  seqColumn: SQL;
  boardType: string;
  layoutId: number | null;
  sizeId: number | null;
  cursor: SyncCursorInput | null | undefined;
  limit: number;
  snapshotClimbWatermark?: SyncCursor;
}): Promise<SyncResult> {
  const { table, climbUuidColumn, selectList, updatedAtColumn, seqColumn, boardType, layoutId, sizeId, cursor, limit } =
    params;

  if (params.snapshotClimbWatermark) {
    return runSnapshotSupplementRefPage({ ...params, snapshotClimbWatermark: params.snapshotClimbWatermark });
  }

  // The reference row has no layout_id, so scope it to the climbs of that
  // (layout, size) via a correlated EXISTS on board_climbs, reusing the same
  // shared conditions syncClimbs uses (bc.-qualified here), and the same climb
  // rule: a draft's stats and grades go only to the draft's owner. A published
  // climb has no audience, so its rows go to everyone whoever set it.
  const scopeConditions = [
    ...boardClimbsLayoutSizeConditions(boardType, layoutId, sizeId, sql`bc.`),
    ...(hidesWithdrawnCatalogClimbs(boardType) ? [sql`NOT ${withdrawnCatalogClimbCondition(sql`bc.`)}`] : []),
    climbDraftVisibilityCondition(
      { isDraft: sql`bc.is_draft`, userId: sql`bc.user_id`, boardType: sql`bc.board_type` },
      params.viewerUserId,
    ),
  ];
  let scope: SQL = sql`board_type = ${boardType}`;
  if (scopeConditions.length > 0) {
    const sub = sql.join(
      [sql`bc.uuid = ${climbUuidColumn}`, sql`bc.board_type = ${boardType}`, ...scopeConditions],
      sql` AND `,
    );
    scope = sql`board_type = ${boardType} AND EXISTS (SELECT 1 FROM board_climbs bc WHERE ${sub})`;
  }

  return withSerialPlan(db, (transactionDb) =>
    runSyncPage({
      executor: transactionDb,
      selectList,
      fromClause: table,
      scope,
      updatedAtColumn,
      seqColumn,
      cursor,
      limit,
    }),
  );
}

/**
 * A wall's alive holds, in the shape the offline mirror stores and the mobile
 * render path reads back: canonical centre, radius and silhouette.
 *
 * Internal ids stay on the server. `installed_version_id` / `removed_version_id`
 * are the wall's own history bookkeeping and a device that holds only the
 * published generation has nothing to do with them; `moved_from_hold_id` belongs
 * to remix, which is a network operation.
 */
type CanonicalSprayHold = {
  id: number;
  cx: number;
  cy: number;
  r: number;
  outline: number[] | null;
};

/**
 * Fill in the two fields a single SELECT cannot produce: the wall's holds and a
 * presigned URL for its photo.
 *
 * `holds` is fetched through `aliveHolds` rather than re-expressed as a JSON
 * aggregate in the page query on purpose. "Which holds are on the wall right
 * now" is a three-way range test over version status that took a long docblock
 * to get right (an abandoned draft's additions AND its removals both have to be
 * ignored), and a second copy of it in SQL would be a second chance to get it
 * wrong — a wall whose offline copy disagreed with the server would draw holds
 * that are not there. One extra round trip is the right price: a readable page
 * carries at most one wall, because the visibility gate below answers an empty
 * page unless the caller named a layout, and a layout is exactly one wall.
 *
 * `photo_url` is a TRANSIENT field — it is not a local column, the device hands
 * it to its photo store and drops it (`TableSyncConfig.transientColumns`). The
 * bucket is private and the signature lapses in fifteen minutes, so nothing may
 * persist it; `photo_key` is the identity that survives.
 */
async function enrichSprayWallDocument(document: RawRow): Promise<RawRow> {
  // `spray_walls.id` is both the cursor's seq component and the wall id
  // `aliveHolds` takes — the page selects it once, as `sync_seq`.
  const wallId = Number(document.sync_seq);
  const versionNumber = document.current_version_number == null ? undefined : Number(document.current_version_number);

  // No published version means no generation to be alive at. `aliveHolds` would
  // answer [] for it anyway; skipping the query says so without asking.
  const holds: CanonicalSprayHold[] =
    versionNumber === undefined
      ? []
      : (await aliveHolds(db, wallId, versionNumber)).map((hold) => ({
          id: hold.holdId,
          cx: hold.cx,
          cy: hold.cy,
          r: hold.r,
          outline: hold.outline ?? null,
        }));

  let photoUrl: string | null = null;
  const photoKey = typeof document.photo_key === 'string' ? document.photo_key : null;
  if (photoKey && isS3Configured('private')) {
    try {
      photoUrl = (await presignGetObject('private', photoKey)).url;
    } catch (error) {
      // A wall that syncs its holds and not its photo still renders a board with
      // an empty background, and the renderer re-asks for a signature on demand.
      // Failing the page would cost the holds too.
      logger.warn('Failed to presign a spray wall photo for sync', { photoKey }, error);
    }
  }

  return { ...document, holds, photo_url: photoUrl };
}

export const syncQueries = {
  syncClimbDocuments,
  /**
   * Pull the authenticated user's ticks. Local PK = uuid (the idempotency key).
   * Seq = id. Skips aurora_/kilter_ sync bookkeeping, board_id, inferred_session_id.
   */
  syncTicks: async (
    _: unknown,
    { cursor, limit }: { cursor?: SyncCursorInput | null; limit: number },
    ctx: ConnectionContext,
  ): Promise<SyncResult> => {
    const { userId, limit: lim } = prepareUserSync(ctx, cursor, limit);
    return runSyncPage({
      selectList: sql`uuid, user_id, board_type, climb_uuid, climb_revision, angle, is_mirror, status,
        attempt_count, quality, difficulty, is_benchmark, comment, climbed_at, session_id,
        created_at, updated_at`,
      fromClause: sql`boardsesh_ticks`,
      scope: sql`user_id = ${userId}`,
      updatedAtColumn: sql`updated_at`,
      seqColumn: sql`id`,
      cursor,
      limit: lim,
    });
  },

  /**
   * Pull playlists owned by the authenticated user (join playlist_ownership).
   * Local PK = uuid. Seq = playlists.id.
   */
  syncPlaylists: async (
    _: unknown,
    { cursor, limit }: { cursor?: SyncCursorInput | null; limit: number },
    ctx: ConnectionContext,
  ): Promise<SyncResult> => {
    const { userId, limit: lim } = prepareUserSync(ctx, cursor, limit);
    return runSyncPage({
      selectList: sql`playlists.uuid, playlists.board_type, playlists.layout_id, playlists.name,
        playlists.description, playlists.is_public, playlists.color, playlists.icon,
        playlists.created_at, playlists.updated_at, playlists.last_accessed_at`,
      fromClause: sql`playlists
        JOIN playlist_ownership po ON po.playlist_id = playlists.id
          AND po.user_id = ${userId} AND po.role = 'owner'`,
      scope: sql`TRUE`,
      updatedAtColumn: sql`playlists.updated_at`,
      seqColumn: sql`playlists.id`,
      cursor,
      limit: lim,
    });
  },

  /**
   * Pull playlist-climb rows for the user's owned playlists. Local PK =
   * (playlist_uuid, climb_uuid) — the resolver emits playlist_uuid, NOT the
   * bigint playlist_id. Seq = playlist_climbs.id.
   */
  syncPlaylistClimbs: async (
    _: unknown,
    { cursor, limit }: { cursor?: SyncCursorInput | null; limit: number },
    ctx: ConnectionContext,
  ): Promise<SyncResult> => {
    const { userId, limit: lim } = prepareUserSync(ctx, cursor, limit);
    return runSyncPage({
      selectList: sql`p.uuid AS playlist_uuid, pc.climb_uuid, pc.angle, pc.position,
        pc.added_at, pc.updated_at`,
      fromClause: sql`playlist_climbs pc
        JOIN playlists p ON p.id = pc.playlist_id
        JOIN playlist_ownership po ON po.playlist_id = pc.playlist_id
          AND po.user_id = ${userId} AND po.role = 'owner'`,
      scope: sql`TRUE`,
      updatedAtColumn: sql`pc.updated_at`,
      seqColumn: sql`pc.id`,
      cursor,
      limit: lim,
    });
  },

  /**
   * Pull the authenticated user's favorites. Local PK =
   * (board_name, climb_uuid, angle). Seq = id.
   */
  syncFavorites: async (
    _: unknown,
    { cursor, limit }: { cursor?: SyncCursorInput | null; limit: number },
    ctx: ConnectionContext,
  ): Promise<SyncResult> => {
    const { userId, limit: lim } = prepareUserSync(ctx, cursor, limit);
    return runSyncPage({
      selectList: sql`board_name, climb_uuid, angle, user_id, created_at, updated_at`,
      fromClause: sql`user_favorites`,
      scope: sql`user_id = ${userId}`,
      updatedAtColumn: sql`updated_at`,
      seqColumn: sql`id`,
      cursor,
      limit: lim,
    });
  },

  /**
   * Pull the authenticated user's user-follows. Local PK = (following_id).
   * Scope = follower_id = userId. Seq = id.
   */
  syncUserFollows: async (
    _: unknown,
    { cursor, limit }: { cursor?: SyncCursorInput | null; limit: number },
    ctx: ConnectionContext,
  ): Promise<SyncResult> => {
    const { userId, limit: lim } = prepareUserSync(ctx, cursor, limit);
    return runSyncPage({
      selectList: sql`following_id, follower_id, created_at, updated_at`,
      fromClause: sql`user_follows`,
      scope: sql`follower_id = ${userId}`,
      updatedAtColumn: sql`updated_at`,
      seqColumn: sql`id`,
      cursor,
      limit: lim,
    });
  },

  /**
   * Pull the authenticated user's setter-follows. Local PK = (setter_username).
   * Scope = follower_id = userId. Seq = id.
   */
  syncSetterFollows: async (
    _: unknown,
    { cursor, limit }: { cursor?: SyncCursorInput | null; limit: number },
    ctx: ConnectionContext,
  ): Promise<SyncResult> => {
    const { userId, limit: lim } = prepareUserSync(ctx, cursor, limit);
    return runSyncPage({
      selectList: sql`setter_username, follower_id, created_at, updated_at`,
      fromClause: sql`setter_follows`,
      scope: sql`follower_id = ${userId}`,
      updatedAtColumn: sql`updated_at`,
      seqColumn: sql`id`,
      cursor,
      limit: lim,
    });
  },

  /**
   * Pull the authenticated user's playlist-follows. Local PK = (playlist_uuid).
   * Scope = follower_id = userId. Seq = id.
   */
  syncPlaylistFollows: async (
    _: unknown,
    { cursor, limit }: { cursor?: SyncCursorInput | null; limit: number },
    ctx: ConnectionContext,
  ): Promise<SyncResult> => {
    const { userId, limit: lim } = prepareUserSync(ctx, cursor, limit);
    return runSyncPage({
      selectList: sql`playlist_uuid, follower_id, created_at, updated_at`,
      fromClause: sql`playlist_follows`,
      scope: sql`follower_id = ${userId}`,
      updatedAtColumn: sql`updated_at`,
      seqColumn: sql`id`,
      cursor,
      limit: lim,
    });
  },

  /**
   * Pull board climbs for a board type (reference data, per-board). Local PK =
   * uuid. Seq = sync_seq. Optional layoutId/sizeId scope the pull to one
   * (layout, size) — all sets — so a downloaded board is a fixed, cacheable
   * superset (sizeId ignored for moonboard).
   */
  syncClimbs: async (
    _: unknown,
    {
      boardType,
      layoutId,
      sizeId,
      sprayWallUuid,
      cursor,
      limit,
      audience,
      snapshotClimbWatermark,
    }: {
      boardType: string;
      layoutId?: number | null;
      sizeId?: number | null;
      sprayWallUuid?: string | null;
      cursor?: SyncCursorInput | null;
      limit: number;
      audience?: SyncAudience | null;
      snapshotClimbWatermark?: SyncCursorInput | null;
    },
    ctx: ConnectionContext,
  ): Promise<SyncResult> => {
    const {
      limit: lim,
      boardType: validBoardType,
      layoutId: lid,
      sizeId: sid,
    } = prepareBoardSync(ctx, cursor, limit, boardType, layoutId, sizeId);
    const supplementalWatermark = prepareSnapshotSupplement(audience, snapshotClimbWatermark);

    // The board scope here is `board_type` + an optional `layout_id` and the
    // draft rule — no `is_listed`, no account privacy (a published climb is
    // public whoever set it) — because this is a full row
    // mirror for the offline database: unlisted climbs ship and the device's lists
    // hide them. A draft ships only to its owner (`user_id` = viewer); a draft with
    // no Boardsesh owner, imported from a Kilter or Tension account, ships to
    // nobody. On spray the layout scope is the highest-fidelity leak in the API,
    // because one authenticated account could walk `layoutId` 1..N and pull every
    // column of every private wall's climbs. An unreadable scope returns an
    // ordinary empty page.
    if (
      isSprayBoardType(validBoardType) &&
      !(await sprayLayoutIsReadableWithCapability(
        validBoardType,
        lid,
        ctx.userId,
        sprayWallUuid == null ? null : validateInput(UUIDSchema, sprayWallUuid, 'sprayWallUuid'),
      ))
    ) {
      return emptySyncPage(cursor);
    }

    return runSyncPage({
      selectList: syncClimbSelectList(validBoardType),
      fromClause: sql`board_climbs`,
      scope: sql`(${boardClimbsScope(validBoardType, lid, sid)}) AND ${climbDraftVisibilityCondition({ isDraft: sql`board_climbs.is_draft`, userId: sql`board_climbs.user_id`, boardType: sql`board_climbs.board_type` }, ctx.userId)}${supplementalWatermark ? sql` AND ${snapshotSupplementCondition(supplementalWatermark, sql`board_climbs.`)}` : sql``}`,
      updatedAtColumn: sql`updated_at`,
      seqColumn: sql`sync_seq`,
      cursor,
      limit: lim,
    });
  },

  /**
   * Pull board climb stats for a board type (reference data, per-board). Local PK
   * = (board_type, climb_uuid, angle). Seq = sync_seq. Optional layoutId/sizeId
   * scope the stats to the climbs of that (layout, size) via a correlated EXISTS
   * on board_climbs (board_climb_stats has no layout_id column). Cursor columns
   * are fully qualified to stay unambiguous alongside the subquery.
   */
  syncClimbStats: async (
    _: unknown,
    {
      boardType,
      layoutId,
      sizeId,
      sprayWallUuid,
      cursor,
      limit,
      audience,
      snapshotClimbWatermark,
    }: {
      boardType: string;
      layoutId?: number | null;
      sizeId?: number | null;
      sprayWallUuid?: string | null;
      cursor?: SyncCursorInput | null;
      limit: number;
      audience?: SyncAudience | null;
      snapshotClimbWatermark?: SyncCursorInput | null;
    },
    ctx: ConnectionContext,
  ): Promise<SyncResult> => {
    const {
      limit: lim,
      boardType: validBoardType,
      layoutId: lid,
      sizeId: sid,
    } = prepareBoardSync(ctx, cursor, limit, boardType, layoutId, sizeId);
    const supplementalWatermark = prepareSnapshotSupplement(audience, snapshotClimbWatermark);

    // Same enumeration as `syncClimbs`: this scope reaches `board_climbs` by
    // layout to decide which rows belong to the pull, so a private spray wall
    // would hand over its climbs' stats (and grades) to any account that guessed
    // the layout id.
    if (
      isSprayBoardType(validBoardType) &&
      !(await sprayLayoutIsReadableWithCapability(
        validBoardType,
        lid,
        ctx.userId,
        sprayWallUuid == null ? null : validateInput(UUIDSchema, sprayWallUuid, 'sprayWallUuid'),
      ))
    ) {
      return emptySyncPage(cursor);
    }

    return runScopedBoardRefSyncPage({
      viewerUserId: ctx.userId,
      snapshotClimbWatermark: supplementalWatermark,
      table: sql`board_climb_stats`,
      climbUuidColumn: sql`board_climb_stats.climb_uuid`,
      selectList: sql`board_type, climb_uuid, angle, display_difficulty, benchmark_difficulty,
        ascensionist_count, difficulty_average, quality_average, ${privateSafeFirstAscentName({ boardType: sql`board_climb_stats.board_type`, climbUuid: sql`board_climb_stats.climb_uuid`, angle: sql`board_climb_stats.angle`, username: sql`board_climb_stats.fa_username` }, ctx.userId)} AS fa_username, fa_at, updated_at, sync_seq`,
      updatedAtColumn: sql`board_climb_stats.updated_at`,
      seqColumn: sql`board_climb_stats.sync_seq`,
      boardType: validBoardType,
      layoutId: lid,
      sizeId: sid,
      cursor,
      limit: lim,
    });
  },

  /**
   * Pull Boardsesh grades for a board type (reference data, per-board). Local PK =
   * (board_type, climb_uuid, angle). Seq = sync_seq, cursor timestamp = computed_at.
   * Optional layoutId/sizeId scope the grades to the climbs of that (layout, size)
   * via a correlated EXISTS on board_climbs (board_climb_grades has no layout_id
   * column, exactly like board_climb_stats). Cursor columns are fully qualified to
   * stay unambiguous alongside the subquery. model_version/coeff_version/
   * content_prior are dropped — the device only needs the surfaced grade + band.
   */
  syncClimbGrades: async (
    _: unknown,
    {
      boardType,
      layoutId,
      sizeId,
      sprayWallUuid,
      cursor,
      limit,
      audience,
      snapshotClimbWatermark,
    }: {
      boardType: string;
      layoutId?: number | null;
      sizeId?: number | null;
      sprayWallUuid?: string | null;
      cursor?: SyncCursorInput | null;
      limit: number;
      audience?: SyncAudience | null;
      snapshotClimbWatermark?: SyncCursorInput | null;
    },
    ctx: ConnectionContext,
  ): Promise<SyncResult> => {
    const {
      limit: lim,
      boardType: validBoardType,
      layoutId: lid,
      sizeId: sid,
    } = prepareBoardSync(ctx, cursor, limit, boardType, layoutId, sizeId);
    const supplementalWatermark = prepareSnapshotSupplement(audience, snapshotClimbWatermark);

    // Same enumeration as `syncClimbs`: this scope reaches `board_climbs` by
    // layout to decide which rows belong to the pull, so a private spray wall
    // would hand over its climbs' stats (and grades) to any account that guessed
    // the layout id.
    if (
      isSprayBoardType(validBoardType) &&
      !(await sprayLayoutIsReadableWithCapability(
        validBoardType,
        lid,
        ctx.userId,
        sprayWallUuid == null ? null : validateInput(UUIDSchema, sprayWallUuid, 'sprayWallUuid'),
      ))
    ) {
      return emptySyncPage(cursor);
    }

    return runScopedBoardRefSyncPage({
      viewerUserId: ctx.userId,
      snapshotClimbWatermark: supplementalWatermark,
      table: sql`board_climb_grades`,
      climbUuidColumn: sql`board_climb_grades.climb_uuid`,
      selectList: sql`board_type, climb_uuid, angle, local_grade, universal_grade, grade_low, grade_high,
        confidence, ascensionist_count, computed_at, sync_seq`,
      updatedAtColumn: sql`board_climb_grades.computed_at`,
      seqColumn: sql`board_climb_grades.sync_seq`,
      boardType: validBoardType,
      layoutId: lid,
      sizeId: sid,
      cursor,
      limit: lim,
    });
  },

  /**
   * Pull the spray wall at a layout (board data, per-board). Local PK =
   * `layout_id`. Seq = `spray_walls.id`.
   *
   * ## What it carries
   *
   * Everything the mobile render path needs to draw a wall with no signal: the
   * wall's name and canonical frame, the published version number, the holds
   * alive at that version, that version's homography, and the private-bucket
   * `photo_key` plus a short-lived presigned URL the device turns into bytes on
   * disk. The photo is the one piece that is not a row.
   *
   * ## Visibility
   *
   * The by-layout rule — owner, gym member, or a PUBLIC wall — through the same
   * `sprayLayoutIsReadable` gate `syncClimbs`, `syncClimbStats` and
   * `syncClimbGrades` carry, and the decision is deliberately the same in all
   * four: **unlisted is not an exemption here.** Unlisted means "reachable by
   * uuid", and a layout id is not a uuid — it comes out of
   * `spray_wall_catalog_id_seq`, i.e. 1, 2, 3 — so honouring unlisted on this key
   * would let one authenticated account walk the sequence and collect a live
   * presigned photograph of every unlisted home wall in the database. A client
   * that "already knows the layout" knows nothing: the id is the guess. The uuid
   * path that DOES honour unlisted is `sprayWall(uuid:)` / `sprayWallRenderData`,
   * where the capability is the uuid itself. Keep this in step with
   * `viewerCanSeeSprayWallByLayout`.
   *
   * An unreadable (or unscoped, or non-spray) request is an ordinary empty page,
   * never an error and never a different shape, so nothing here tells a caller
   * which layout ids are private walls.
   *
   * Soft-deleted walls are excluded; migration 0228's tombstone trigger is what
   * removes them from a device that already has one.
   */
  syncSprayWalls: async (
    _: unknown,
    {
      boardType,
      layoutId,
      sizeId,
      sprayWallUuid,
      cursor,
      limit,
    }: {
      boardType: string;
      layoutId?: number | null;
      sizeId?: number | null;
      sprayWallUuid?: string | null;
      cursor?: SyncCursorInput | null;
      limit: number;
    },
    ctx: ConnectionContext,
  ): Promise<SyncResult> => {
    // `sizeId` is validated and then deliberately unused: a wall IS its own size
    // (`spraySizeIdForLayout`), so `layout_id` already identifies it and there is
    // no size dimension to filter on. Clients still send it because the scope key
    // carries it for every board type; a wrong value here changes nothing rather
    // than silently narrowing the page. Said in the SDL too, so a caller can tell
    // without reading this.
    const {
      limit: lim,
      boardType: validBoardType,
      layoutId: lid,
    } = prepareBoardSync(ctx, cursor, limit, boardType, layoutId, sizeId);

    // Only spray has walls, and `sprayLayoutIsReadable` answers false without a
    // layout id — there is no wall an unscoped pull could be checked against.
    // Both land on the same empty page.
    if (
      !isSprayBoardType(validBoardType) ||
      !(await sprayLayoutIsReadableWithCapability(
        validBoardType,
        lid,
        ctx.userId,
        sprayWallUuid == null ? null : validateInput(UUIDSchema, sprayWallUuid, 'sprayWallUuid'),
      ))
    ) {
      return emptySyncPage(cursor);
    }

    // NO `withSerialPlan` here, unlike syncClimbStats / syncClimbGrades. Their
    // guard exists because those pages walk a reference table in cursor order and
    // probe 375k-row board_climbs through a correlated EXISTS — a shape production
    // plans as a Gather Merge, which has exhausted Postgres's DSM during sync
    // bursts (Sentry BOARDSESH-AK). This page is a unique-index lookup on
    // `spray_walls.layout_id` joined to two rows, returning at most one; there is
    // no plan a parallel worker would be chosen for. If this query ever grows a
    // scan — every wall for a board type, a join onto climbs — wrap it, because
    // `runSyncPage` silently defaults to the bare pool and the omission is
    // invisible.
    const page = await runSyncPage({
      // `ub.name` is the wall's name: a wall's name, angle, visibility and gym
      // all live on the user_boards row, so nothing about a wall is stored twice.
      selectList: sql`sw.layout_id, sw.board_uuid, ub.name, sw.reference_width, sw.reference_height,
        cv.version_number AS current_version_number, cv.photo_key, cv.homography,
        sw.updated_at, sw.id AS sync_seq`,
      fromClause: sql`spray_walls sw
        JOIN user_boards ub ON ub.uuid = sw.board_uuid
        LEFT JOIN spray_wall_versions cv ON cv.id = sw.current_version_id`,
      scope: sql`sw.layout_id = ${lid} AND sw.deleted_at IS NULL AND ub.deleted_at IS NULL`,
      updatedAtColumn: sql`sw.updated_at`,
      seqColumn: sql`sw.id`,
      cursor,
      limit: lim,
    });

    // `SyncResult.documents` is `unknown[]` on the wire (opaque JSON), but every
    // element here came out of `runSyncPage`, which builds them as RawRow.
    const documents = await Promise.all(page.documents.map((document) => enrichSprayWallDocument(document as RawRow)));
    return { ...page, documents };
  },

  /**
   * Pull hard deletions for the client to apply locally. Scoped to the user's own
   * deletions plus reference-data deletions (user_id IS NULL). Cursor on
   * (deleted_at, id), resumed through {@link deletionResumeTimestamp}.
   */
  syncDeletions: async (
    _: unknown,
    { cursor, limit }: { cursor?: SyncCursorInput | null; limit: number },
    ctx: ConnectionContext,
  ): Promise<SyncDeletionsResult> => {
    const { userId, limit: lim } = prepareUserSync(ctx, cursor, limit);
    const { ts, seq } = cursorBounds(cursor);
    const resumeTs = await deletionResumeTimestamp(userId, ts, seq);

    const result = await db.execute(sql`
      SELECT table_name, record_id, deleted_at, id AS __seq
      FROM sync_deletions
      WHERE (user_id = ${userId} OR user_id IS NULL)
        AND (deleted_at, id) > (${resumeTs}::timestamp, ${seq}::bigint)
        AND deleted_at < now() - make_interval(secs => ${STABILITY_WINDOW_SECONDS})
      ORDER BY deleted_at ASC, id ASC
      LIMIT ${lim}
    `);

    const rows = rowsFromResult<RawRow>(result);

    const deletions = rows.map((row) => ({
      tableName: String(row.table_name),
      recordId: String(row.record_id),
      deletedAt: toIso(row.deleted_at),
    }));

    const lastRow = rows[rows.length - 1];
    const nextCursor = lastRow
      ? { updatedAt: toIso(lastRow.deleted_at), syncSeq: String(lastRow.__seq) }
      : { updatedAt: ts, syncSeq: seq };

    return {
      deletions,
      cursor: nextCursor,
      hasMore: rows.length === lim,
    };
  },
};
