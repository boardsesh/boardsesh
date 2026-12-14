/**
 * Fetches in server components are cached by default by next.
 * But direct query calls are not, therefore always use the rest api
 * when fetching data in server components, as it will leverage the next cache and be more
 * performant.
 */
import 'server-only';
import { cache } from 'react';
import { unstable_cache } from 'next/cache';
// oxlint-disable-next-line no-restricted-imports -- raw postgres-js sql usage; migrate to drizzle
import { rowsFromResult, sql } from '@/app/lib/db/db';
import {
  getGradeLabel,
  privateSafeFirstAscentAt,
  privateSafeFirstAscentName,
  unavailableCatalogClimbCondition,
} from '@boardsesh/db/queries';
import { and, eq, isNull, not, or, sql as drizzleSql } from 'drizzle-orm';
import { PgDialect, QueryBuilder } from 'drizzle-orm/pg-core';
import { boardClimbs } from '@boardsesh/db/schema';
import { hidesWithdrawnCatalogClimbs } from '@boardsesh/board-config';

import type { Climb, ParsedBoardRouteParametersWithUuid, BoardName, LayoutId, Size } from '../types';
import { getSizesForLayoutId, getAllLayouts, getSetsForLayoutAndSize } from '@/app/lib/board-constants';
import { resolveClimbNoMatch } from '@/app/lib/no-match-climb';
import { withReadDeadline } from '@/app/lib/db/read-deadline';
import { remainingReadBudgetMs } from '@/app/lib/db/request-read-budget';
import { withClimbStage } from '@/app/lib/observability/climb-performance';

/**
 * Thrown by the cached executor for a genuinely missing row, and translated back
 * to `null` outside the cache. `unstable_cache` never stores a rejection, so a
 * climb the crawler reached before the import finished re-reads on the next
 * request instead of answering 404 for the rest of the hour-long entry.
 */
class ClimbRowMissingError extends Error {
  constructor(climbUuid: string) {
    super(`[db] no climb row for ${climbUuid}`);
    this.name = 'ClimbRowMissingError';
  }
}

/**
 * Throws `ClimbRowMissingError` when no row matches — a genuinely missing climb,
 * which the caller turns back into `null`. Anything else (a saturated pool, a
 * read deadline, a dead database) throws its own error, so the page can tell
 * "this climb does not exist" from "we could not answer right now". Alias
 * resolution lives in the same statement as the climb select so one cold page
 * holds one server connection for one round trip rather than two.
 *
 * The requested row is checked first and `board_climb_aliases` is read only
 * when that row is missing or unlisted. Nearly every request is for a listed
 * climb (the sitemap only emits listed, non-alias uuids), and for those the
 * alias probe answered "yourself" at the cost of two random reads into a
 * 90 MB index plus a 178 MB heap. Both scalar subqueries are InitPlans, which
 * Postgres evaluates on first use, so the alias probe on the `ELSE` branch is
 * never executed for a listed row. The rows that do need it:
 *
 * - Kilter and MoonBoard catalog aliases with no `board_climbs` row: missing,
 *   so they resolve through the alias table.
 * - Unlisted husks left behind by the MoonBoard 2024 import and the dedup
 *   passes (~9.6k rows, all `is_listed = false`): unlisted, so they resolve
 *   through the alias table to the canonical climb.
 *
 * One deliberate exception. Four Kilter uuids are listed rows AND carry a
 * non-self alias. Their holds no longer match the canonical they were folded
 * onto (the fingerprints diverged after the fold), each has its own stats, and
 * none has a Boardsesh tick, so this now renders the climb the uuid names
 * rather than the stale fold target. A listed row wins over its alias.
 */
async function fetchClimbFromDb(
  boardName: BoardName,
  layoutId: LayoutId,
  angle: number,
  requestedClimbUuid: string,
): Promise<Climb> {
  return withClimbStage('climb.db', async () => {
    // Direct-by-UUID lookups intentionally do NOT filter `frames_count = 1`.
    // Search/dedupe still skip multi-frame climbs (see queries/climbs/*),
    // but the player needs to be able to render them when a URL points at one.
    const climbQuery = new PgDialect().sqlToQuery(drizzleSql`
        WITH resolved_climb AS NOT MATERIALIZED (
          SELECT CASE
            WHEN EXISTS (
              SELECT 1
              FROM board_climbs requested
              WHERE requested.uuid = ${requestedClimbUuid}
                AND requested.board_type = ${boardName}
                AND requested.is_listed
            ) THEN ${requestedClimbUuid}
            ELSE COALESCE(
              (
                SELECT aliases.canonical_uuid
                FROM board_climb_aliases aliases
                WHERE aliases.board_type = ${boardName}
                  AND aliases.alias_uuid = ${requestedClimbUuid}
                LIMIT 1
              ),
              ${requestedClimbUuid}
            )
          END AS uuid
        )
        -- No author account id. Nothing on www reads it, and this read also opens
        -- an unlisted climb by its link, whose author is named only under the
        -- account rule. The app gets it from the backend's Climb.userId, which
        -- names the author of a published, listed climb to everyone.
        SELECT climbs.uuid, climbs.setter_username, NULL::text as "userId", climbs.name, climbs.description,
        climbs.layout_id as "layoutId", climbs.board_type as "boardType",
        climbs.frames, climbs.frames_count as "framesCount", climbs.frames_pace as "framesPace",
        COALESCE(climb_stats.angle, ${angle}) as angle, climbs.angle as "catalogAngle",
        COALESCE(climb_stats.ascensionist_count, 0) as ascensionist_count,
        ROUND(climb_stats.display_difficulty::numeric, 0) as difficulty_id,
        ROUND(climb_stats.quality_average::numeric, 2) as quality_average,
        ROUND(climb_stats.difficulty_average::numeric - climb_stats.display_difficulty::numeric, 2) AS difficulty_error,
        -- realBenchmarkCondition's rule, written out because this is a postgres-js
        -- template: NaN passes "> 0" in Postgres and would come back as 'NaN' (#6232).
        CASE WHEN climb_stats.benchmark_difficulty > 0 AND climb_stats.benchmark_difficulty <> 'NaN'::double precision
          THEN climb_stats.benchmark_difficulty::text ELSE NULL END as benchmark_difficulty,
        climbs.is_draft, climbs.is_hidden, climbs.created_at, climbs.published_at, climbs.characteristics,
        climbs.compatible_size_ids as "compatibleSizeIds", climbs.required_set_ids as "requiredSetIds"
        FROM resolved_climb
        INNER JOIN board_climbs climbs ON climbs.uuid = resolved_climb.uuid
        LEFT JOIN board_climb_stats climb_stats
          ON climb_stats.climb_uuid = climbs.uuid
          AND climb_stats.angle = ${angle}
          AND climb_stats.board_type = ${boardName}
        WHERE climbs.board_type = ${boardName}
        AND climbs.layout_id = ${layoutId}
        -- A draft is its owner's alone, and this read has no viewer: it backs
        -- public pages and a cache keyed on the uuid. NULL is not a draft.
        AND climbs.is_draft IS NOT TRUE
        AND NOT ${unavailableCatalogClimbCondition(drizzleSql`climbs.`)}
        limit 1
      `);
    const result = rowsFromResult<Climb & { difficulty_id: number | null }>(
      await withReadDeadline(
        'climb-select',
        sql.unsafe(climbQuery.sql, climbQuery.params as Parameters<typeof sql.unsafe>[1]),
        remainingReadBudgetMs(),
      ),
    );
    const row = result[0];
    if (!row) {
      throw new ClimbRowMissingError(requestedClimbUuid);
    }
    return {
      ...row,
      difficulty: getGradeLabel(row.difficulty_id),
      is_no_match: resolveClimbNoMatch(boardName, row.characteristics, row.description),
    } as Climb;
  });
}

/**
 * `unstable_cache` is constructed per call because its `tags` carry the climb
 * uuid — a module-level instance could only hold one static tag set, and a
 * uuid-keyed registry of instances would grow without bound on a crawl. What
 * *is* hoisted is the executor: `unstable_cache` keys on the callback's source
 * text, so passing a stable module-level function with explicit primitive
 * arguments (the pattern `search-climbs.ts` documents) keeps the key derivation
 * deterministic instead of resting on a fresh closure per request.
 *
 * The miss is translated from a rejection to `null` out here, on purpose: a
 * `null` returned from inside would be stored for the full hour, so a climb
 * crawled minutes before its import landed would keep 404-ing until the entry
 * expired. `unstable_cache` does not store rejections.
 */
async function cachedClimbFetch(
  boardName: BoardName,
  layoutId: LayoutId,
  angle: number,
  climbUuid: string,
): Promise<Climb | null> {
  try {
    return await unstable_cache(fetchClimbFromDb, ['climb', boardName, String(layoutId), climbUuid, String(angle)], {
      revalidate: 3600,
      tags: [`climb-${climbUuid}`],
    })(boardName, layoutId, angle, climbUuid);
  } catch (error) {
    if (error instanceof ClimbRowMissingError) {
      return null;
    }
    throw error;
  }
}

/** Catalogue withdrawals and Quantum model release rules apply even while content is cached.
 * Check the resolved canonical identity on every request, outside unstable_cache.
 * A failed read rejects rather than falling back to previously public content. */
async function isClimbCurrentlyPublic(boardName: BoardName, climbUuid: string): Promise<boolean> {
  const query = new QueryBuilder()
    .select({ uuid: boardClimbs.uuid })
    .from(boardClimbs)
    .where(
      and(
        eq(boardClimbs.boardType, boardName),
        eq(boardClimbs.uuid, climbUuid),
        or(isNull(boardClimbs.isDraft), eq(boardClimbs.isDraft, false)),
        not(unavailableCatalogClimbCondition()),
      ),
    )
    .limit(1)
    .toSQL();
  const rows = rowsFromResult<{ uuid: string }>(
    await withReadDeadline(
      'climb-current-visibility',
      sql.unsafe(query.sql, query.params as Parameters<typeof sql.unsafe>[1]),
      remainingReadBudgetMs(),
    ),
  );
  return rows.length > 0;
}

/**
 * React-`cache`d on primitives, so `generateMetadata` and the page body share
 * one read per request. `unstable_cache` has no in-flight single-flight and
 * Next renders the two concurrently, so on a cold key both used to miss and
 * duplicate the climb select.
 * Keying on primitives (rather than the params object) makes the dedupe work in
 * the `/b/{slug}` tree too, where the two entry points build their own objects.
 *
 * Resolves to `null` when the climb genuinely does not exist; rejects when the
 * read failed.
 */
const getClimbCached = cache(
  async (boardName: BoardName, layoutId: LayoutId, angle: number, climbUuid: string): Promise<Climb | null> => {
    return withClimbStage('climb.read', async () => {
      let climb = await cachedClimbFetch(boardName, layoutId, angle, climbUuid);
      if (!climb) {
        return null;
      }
      // An alias URL. The entry above is keyed and tagged on the alias uuid, and
      // `revalidate-climb` only ever clears `climb-${canonical}`, so an edit to
      // the canonical climb would sit behind the alias URL for up to an hour.
      // Keep only the mapping from that entry and serve the row from the
      // canonical's own entry, which the revalidate does clear. Alias URLs are
      // rare (the sitemap never emits them), so the extra read on a cold alias
      // entry is cheap. There are no alias chains, so one hop is enough.
      if (climb.uuid !== climbUuid) {
        climb = await cachedClimbFetch(boardName, layoutId, angle, climb.uuid);
      }
      if (
        climb &&
        (boardName === 'quantum' || hidesWithdrawnCatalogClimbs(boardName)) &&
        !(await isClimbCurrentlyPublic(boardName, climb.uuid))
      ) {
        return null;
      }
      return climb;
    });
  },
);

export async function getClimb(params: ParsedBoardRouteParametersWithUuid): Promise<Climb | null> {
  return getClimbCached(params.board_name, params.layout_id, params.angle, params.climb_uuid);
}

export type ClimbStatsForAngle = {
  angle: number;
  ascensionist_count: string; // comes as string from DB
  quality_average: string | null; // comes as string from DB
  difficulty_average: number | null;
  display_difficulty: number | null;
  fa_username: string | null;
  fa_at: string | null;
  difficulty: string | null;
  /**
   * True once `quality_average` is on the canonical 1-5 scale. Aurora reports
   * quality on 1-3, and the 1-3→1-5 backfill (migrations 0115/0116) records
   * itself here. Publishing an unnormalized average as a schema.org rating with
   * `bestRating: 5` would understate every row it touched.
   */
  quality_normalized: boolean;
  /**
   * The quality blend's OWN denominator — how many ratings are behind
   * `quality_average`.
   *
   * Not `ascensionist_count`, which is the blended ascent total
   * (`upstream + boardsesh`). Precisely: the upstream side counts only when
   * upstream actually supplied a quality, plus Boardsesh's one-vote-per-climber
   * count. On an upstream-sourced climb with no native ratings that lands close
   * to `upstream_ascensionist_count`, and legitimately so — Aurora's quality
   * average IS an average over the ascents that rated it, so those ascents are
   * its rating population. What it never does is claim Boardsesh ascents, or
   * upstream ascents on a climb upstream never rated, as ratings.
   */
  rating_count: string; // comes as string from DB
};

async function fetchClimbStatsForAllAnglesFromDb(
  boardName: BoardName,
  climbUuid: string,
): Promise<ClimbStatsForAngle[]> {
  return withClimbStage('climb.angles.db', async () => {
    // The first ascent is a tick projection, not the stored `fa_username`: for a
    // climb set on Boardsesh the stored name is the earliest sender whatever their
    // tick or account privacy, and after the author deletes their account it may
    // be theirs. This page has no viewer, so it credits the earliest send an
    // anonymous visitor may read, and dates that same send. Manufacturer climbs
    // keep their stored credit. On the primary: tick audiences are privacy rules.
    //
    // The projection is built with drizzle and rendered to text, then run through
    // postgres.js `unsafe`, so the read deadline can still `.cancel()` a
    // timed-out statement (a drizzle `execute` promise has no cancel).
    const firstAscentStats = {
      boardType: drizzleSql`climb_stats.board_type`,
      climbUuid: drizzleSql`climb_stats.climb_uuid`,
      angle: drizzleSql`climb_stats.angle`,
    };
    const statsQuery = new PgDialect().sqlToQuery(drizzleSql`
    SELECT
      climb_stats.angle,
      COALESCE(climb_stats.ascensionist_count, 0) as ascensionist_count,
      ROUND(climb_stats.quality_average::numeric, 2) as quality_average,
      climb_stats.difficulty_average,
      climb_stats.display_difficulty,
      ${privateSafeFirstAscentName({ ...firstAscentStats, username: drizzleSql`climb_stats.fa_username` }, null)} as fa_username,
      ${privateSafeFirstAscentAt({ ...firstAscentStats, at: drizzleSql`climb_stats.fa_at` }, null)} as fa_at,
      climb_stats.quality_normalized,
      -- The blend's own denominator, verbatim from the definition on
      -- board_climb_stats.quality_average: the upstream side counts only when it
      -- actually supplied a quality, plus Boardsesh's one-vote-per-climber count.
      COALESCE(CASE WHEN climb_stats.upstream_quality_average IS NOT NULL
                    THEN climb_stats.upstream_ascensionist_count END, 0)
        + COALESCE(climb_stats.boardsesh_quality_count, 0) as rating_count,
      ROUND(climb_stats.display_difficulty::numeric, 0) as difficulty_id
    FROM board_climb_stats climb_stats
    WHERE climb_stats.board_type = ${boardName}
    AND climb_stats.climb_uuid = ${climbUuid}
    -- A draft's stats are its owner's alone, like the draft, and this read has
    -- no viewer. A stats row with no climb row is unaffected.
    AND NOT EXISTS (
      SELECT 1 FROM board_climbs draft_climb
      WHERE draft_climb.board_type = climb_stats.board_type
        AND draft_climb.uuid = climb_stats.climb_uuid
        AND draft_climb.is_draft IS TRUE
    )
    ORDER BY climb_stats.angle ASC
  `);
    const result = rowsFromResult<ClimbStatsForAngle & { difficulty_id: number | null }>(
      await withReadDeadline(
        'climb-stats-all-angles',
        sql.unsafe(statsQuery.sql, statsQuery.params as Parameters<typeof sql.unsafe>[1]),
        remainingReadBudgetMs(),
      ),
    );
    return result.map((row) => ({
      ...row,
      difficulty: getGradeLabel(row.difficulty_id),
    })) as ClimbStatsForAngle[];
  });
}

/**
 * Per-angle grade/ascents/FA for one climb — the angle cross-links on the climb
 * front door.
 *
 * Cached under the same `climb-${uuid}` tag as `getClimb`, so one
 * `revalidateTag` clears both: a page that renders the climb's own facts from a
 * fresh row and its angle table from an hour-old one is worse than either.
 *
 * Pass the uuid `getClimb` returned, not the one in the URL. For an alias URL
 * the URL's uuid names a husk with no stats of its own (or no row at all), and
 * a cache entry keyed on it would never be cleared by the canonical's
 * revalidate.
 */
export const getClimbStatsForAllAngles = cache(
  async (boardName: BoardName, climbUuid: string): Promise<ClimbStatsForAngle[]> => {
    return withClimbStage('climb.angles.read', async () => {
      const angleStats: readonly (ClimbStatsForAngle | null | undefined)[] = await unstable_cache(
        fetchClimbStatsForAllAnglesFromDb,
        ['climb-stats-all-angles', boardName, climbUuid],
        {
          revalidate: 3600,
          tags: [`climb-${climbUuid}`],
        },
      )(boardName, climbUuid);
      // A failed streamed read used to leave holes in the driver's next result.
      // JSON caching turns those holes into null. Normalize AFTER the cache so
      // already-stored entries cannot crash canonical selection or the page.
      return angleStats.filter((stats) => stats != null);
    });
  },
);

export type LayoutRow = {
  id: number;
  name: string;
};

export const getLayouts = (board_name: BoardName): LayoutRow[] => {
  // Use hardcoded data instead of database query
  const layouts = getAllLayouts(board_name);
  return layouts.map((layout) => ({
    id: layout.id,
    name: layout.name,
  }));
};

export type SizeRow = {
  id: number;
  name: string;
  description: string;
};

export const getSizes = (board_name: BoardName, layout_id: LayoutId): SizeRow[] => {
  // Use hardcoded data instead of database query
  const sizes = getSizesForLayoutId(board_name, layout_id);
  return sizes.map((size) => ({
    id: size.id,
    name: size.name,
    description: size.description,
  }));
};

export type SetRow = {
  id: number;
  name: string;
};

export const getSets = (board_name: BoardName, layout_id: LayoutId, size_id: Size): SetRow[] => {
  // Use hardcoded data instead of database query
  return getSetsForLayoutAndSize(board_name, layout_id, size_id);
};
