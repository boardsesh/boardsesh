/**
 * The generated "New benchmarks" playlists (a step of `refresh-recommendations`,
 * right after the benchmark diff): one public playlist per (board, layout,
 * angle), keyed `{board}:{layout}:0:{angle}:new-benchmarks`, holding the layout's
 * 100 newest marks. Rules: `planNewBenchmarkPlaylists`; design:
 * docs/data/new-benchmarks.md.
 *
 * This module reads and plans; `refresh-recommendations` writes each list with
 * the same writer as the cohort lists (`writeGeneratedPlaylist`), so a
 * new-benchmarks list has the same owner, credit and visibility.
 *
 * Stored unscoped by size and sets: `playlistBoardScopeConditions` trims the
 * list to the viewer's board when they open it, as it does for every playlist.
 */
import { and, asc, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { boardBenchmarkMarks, type BenchmarkMarkKind } from '../schema/app/benchmark-marks';
import { playlists, playlistClimbs } from '../schema/app/playlists';
import { boardClimbs } from '../schema/boards/unified';
import {
  GENERATED_RECOMMENDATION_KIND_PART,
  NEW_BENCHMARKS_KIND,
} from '../queries/playlists/generated-recommendation-key';
import {
  planNewBenchmarkPlaylists,
  type ExistingNewBenchmarksPlaylist,
  type NewBenchmarkMark,
} from '../queries/benchmark-marks/playlists';
import type { JobDatabase } from './types';

const OFFICIAL: BenchmarkMarkKind = 'official';
const COLOR = '#5B8DEF';
// One of the icons both clients render (mobile playlist-icon.ts, web
// playlist-preview-square.tsx); an unknown name falls back to a label.
const ICON = 'StarOutlined';

export type NewBenchmarkPlaylistsResult = {
  written: Array<{ name: string; count: number }>;
  unchanged: number;
  belowMinimum: number;
  unpublished: number;
};

/** What `refresh-recommendations` writes: whole playlists, then the ones to unpublish. */
export type NewBenchmarkPlaylistWritePlan = {
  writes: Array<{
    spec: {
      key: string;
      boardType: string;
      layoutId: number;
      name: string;
      color: string;
      icon: string;
      climbs: Array<{ climbUuid: string; angle: number }>;
    };
    markCount: number;
  }>;
  unchanged: string[];
  belowMinimum: string[];
  unpublish: Array<{ id: bigint; key: string }>;
};

/**
 * Every new (non-baseline, uncleared) official mark on a listed, published,
 * unhidden climb, through `board_benchmark_marks_new_idx`. The same climb rules
 * as the cohort playlists. Spray walls never have official marks.
 */
async function readNewMarks(db: JobDatabase): Promise<NewBenchmarkMark[]> {
  const rows = await db
    .select({
      boardType: boardBenchmarkMarks.boardType,
      layoutId: boardClimbs.layoutId,
      angle: boardBenchmarkMarks.angle,
      climbUuid: boardBenchmarkMarks.climbUuid,
      firstMarkedAt: boardBenchmarkMarks.firstMarkedAt,
    })
    .from(boardBenchmarkMarks)
    .innerJoin(
      boardClimbs,
      and(
        eq(boardClimbs.uuid, boardBenchmarkMarks.climbUuid),
        eq(boardClimbs.boardType, boardBenchmarkMarks.boardType),
      ),
    )
    .where(
      and(
        eq(boardBenchmarkMarks.kind, OFFICIAL),
        eq(boardBenchmarkMarks.isBaseline, false),
        isNull(boardBenchmarkMarks.clearedAt),
        isNotNull(boardBenchmarkMarks.angle),
        ne(boardBenchmarkMarks.boardType, 'spray'),
        eq(boardClimbs.isListed, true),
        eq(boardClimbs.isDraft, false),
        eq(boardClimbs.isHidden, false),
      ),
    );
  // The planner groups and orders them; no ORDER BY needed here.
  return rows.flatMap((row) => (row.angle === null ? [] : [{ ...row, angle: row.angle }]));
}

/** The new-benchmarks playlists already published, with their climbs in order. */
async function readExistingPlaylists(db: JobDatabase): Promise<ExistingNewBenchmarksPlaylist[]> {
  const rows = await db
    .select({
      id: playlists.id,
      key: playlists.generatedRecommendation,
      name: playlists.name,
      isPublic: playlists.isPublic,
    })
    .from(playlists)
    // By the kind part of the key, the way Discover's `generatedKind` filter reads it.
    .where(
      sql`split_part(${playlists.generatedRecommendation}, ':', ${sql.raw(String(GENERATED_RECOMMENDATION_KIND_PART))}) = ${NEW_BENCHMARKS_KIND}`,
    );
  if (rows.length === 0) {
    return [];
  }
  const climbs = await db
    .select({ playlistId: playlistClimbs.playlistId, climbUuid: playlistClimbs.climbUuid })
    .from(playlistClimbs)
    .where(
      inArray(
        playlistClimbs.playlistId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(asc(playlistClimbs.playlistId), asc(playlistClimbs.position));
  const climbsByPlaylist = new Map<bigint, string[]>();
  for (const climb of climbs) {
    const list = climbsByPlaylist.get(climb.playlistId) ?? [];
    list.push(climb.climbUuid);
    climbsByPlaylist.set(climb.playlistId, list);
  }
  return rows.flatMap((row) =>
    row.key === null
      ? []
      : [
          {
            id: row.id,
            key: row.key,
            name: row.name,
            isPublic: row.isPublic ?? false,
            climbUuids: climbsByPlaylist.get(row.id) ?? [],
          },
        ],
  );
}

/** Read the marks and the published lists, and plan which lists to write or unpublish. */
export async function planNewBenchmarkPlaylistWrites(db: JobDatabase): Promise<NewBenchmarkPlaylistWritePlan> {
  const [marks, existing] = await Promise.all([readNewMarks(db), readExistingPlaylists(db)]);
  const plan = planNewBenchmarkPlaylists(marks, existing);
  return {
    writes: plan.writes.map((write) => ({
      spec: {
        key: write.key,
        boardType: write.boardType,
        layoutId: write.layoutId,
        name: write.name,
        color: COLOR,
        icon: ICON,
        climbs: write.climbUuids.map((climbUuid) => ({ climbUuid, angle: write.angle })),
      },
      markCount: write.markCount,
    })),
    unchanged: plan.unchanged,
    belowMinimum: plan.belowMinimum,
    unpublish: plan.unpublish,
  };
}
