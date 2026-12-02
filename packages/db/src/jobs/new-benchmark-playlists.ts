/**
 * The generated "New benchmarks" playlists (a step of `refresh-recommendations`,
 * right after the benchmark diff): one public playlist per (board, layout,
 * angle), keyed `new-benchmarks:{board}:{layout}:{angle}`, holding the layout's
 * 100 newest marks. Rules: `planNewBenchmarkPlaylists`; design:
 * docs/data/new-benchmarks.md.
 *
 * Stored unscoped by size and sets: `playlistBoardScopeConditions` trims the
 * list to the viewer's board when they open it, as it does for every playlist.
 */
import { and, asc, eq, inArray, isNotNull, isNull, like, ne } from 'drizzle-orm';
import { boardBenchmarkMarks, type BenchmarkMarkKind } from '../schema/app/benchmark-marks';
import { playlists, playlistClimbs } from '../schema/app/playlists';
import { boardClimbs } from '../schema/boards/unified';
import {
  NEW_BENCHMARKS_KEY_PREFIX,
  planNewBenchmarkPlaylists,
  type ExistingNewBenchmarksPlaylist,
  type NewBenchmarkMark,
} from '../queries/benchmark-marks/playlists';
import { replaceGeneratedPlaylist } from './generated-playlists';
import type { JobDatabase, JobLogger, JobTransact } from './types';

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

export type RefreshNewBenchmarkPlaylistsOptions = {
  db: JobDatabase;
  transact: JobTransact;
  signal: AbortSignal;
  log: JobLogger;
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
    .where(like(playlists.generatedRecommendation, `${NEW_BENCHMARKS_KEY_PREFIX}%`));
  if (rows.length === 0) return [];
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

/** Build, refresh or unpublish the new-benchmarks playlists. One transaction per playlist. */
export async function refreshNewBenchmarkPlaylists(
  options: RefreshNewBenchmarkPlaylistsOptions,
): Promise<NewBenchmarkPlaylistsResult> {
  const { db, transact, signal, log } = options;
  const [marks, existing] = await Promise.all([readNewMarks(db), readExistingPlaylists(db)]);
  const plan = planNewBenchmarkPlaylists(marks, existing);

  const written: NewBenchmarkPlaylistsResult['written'] = [];
  for (const write of plan.writes) {
    signal.throwIfAborted();
    await transact((transaction) =>
      replaceGeneratedPlaylist(
        transaction,
        {
          key: write.key,
          boardType: write.boardType,
          layoutId: write.layoutId,
          name: write.name,
          color: COLOR,
          icon: ICON,
          climbs: write.climbUuids.map((climbUuid) => ({ climbUuid, angle: write.angle })),
        },
        log,
      ),
    );
    written.push({ name: write.name, count: write.climbUuids.length });
    log.info(`[recs]   ${write.name} → ${write.climbUuids.length} climbs (${write.markCount} new marks)`);
  }

  for (const playlist of plan.unpublish) {
    signal.throwIfAborted();
    // Unpublish, never delete: the list comes back if its layout gets marks again.
    await transact((transaction) =>
      transaction
        .update(playlists)
        .set({ isPublic: false, updatedAt: new Date() })
        .where(eq(playlists.id, playlist.id)),
    );
    log.info(`[recs]   ${playlist.key} → unpublished (no new marks left)`);
  }

  log.info(
    `[recs]   new-benchmarks playlists: ${written.length} written, ${plan.unchanged.length} unchanged, ${plan.belowMinimum.length} below the minimum, ${plan.unpublish.length} unpublished`,
  );
  return {
    written,
    unchanged: plan.unchanged.length,
    belowMinimum: plan.belowMinimum.length,
    unpublished: plan.unpublish.length,
  };
}
