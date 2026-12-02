/**
 * `newBenchmarksForMe`: the Home shelf of climbs that became benchmarks in the
 * last 30 days and fit the caller's boards. See docs/data/new-benchmarks.md.
 *
 * Two halves, like the Discover card counts (`countRecommendationCardClimbs`):
 *
 *  - The candidates for one fit (board type, layout, size, sets, angle mode)
 *    are the same for every climber, so they are cached in Redis until the next
 *    nightly `refresh-recommendations` run, the only writer of the marks.
 *  - What is personal is read live and ranked in TS: the climber's sends, which
 *    drop off, and their grade band, which orders the rest
 *    (`rankNewBenchmarks` in `@boardsesh/new-benchmarks`).
 */
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, ne, not, sql, type SQL } from 'drizzle-orm';
import { getBoardCapabilities, toBoardName } from '@boardsesh/board-config';
import { gradeBandToDifficultyIds } from '@boardsesh/board-constants/grade-conversion';
import {
  newBenchmarksPlaylistKey,
  playlistBoardScopeConditions,
  unavailableQuantumClimbCondition,
  withSerialPlan,
} from '@boardsesh/db/queries';
import * as dbSchema from '@boardsesh/db/schema';
import { fitKey, rankNewBenchmarks, type DifficultyBand, type NewBenchmarkCandidate } from '@boardsesh/new-benchmarks';
import type { Climb, ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../../../db/client';
import { readThroughRedis } from '../../../../utils/redis-read-through';
import { NewBenchmarksForMeInputSchema } from '../../../../validation/schemas';
import { validateInput } from '../../shared/helpers';
import { myBoardsMembershipCondition } from '../../social/my-boards-membership';
import { hydrateClimbsByRefs } from '../helpers/hydrate-climbs';
import { atLevelGradeBand, resolveUserMaxVGrade } from '../helpers/recommendation-refs';

/** How far back a mark counts as new on Home. The generated playlists have no cutoff. */
export const NEW_BENCHMARKS_WINDOW_DAYS = 30;
const DEFAULT_PER_BOARD = 12;
/**
 * Most candidates one fit caches. The breaker stores any day above
 * max(200, 5% of a layout) as baseline, so 30 days on one layout stays well
 * under this in practice; the cap only bounds a pathological month.
 */
const MAX_CANDIDATES_PER_FIT = 1000;
/** Most of the caller's boards one request reads. */
const MAX_BOARDS = 50;
/** Top V −1 to +1: the part of the band that ranks first. */
const MAX_GRADE_BELOW = 1;
const MAX_GRADE_ABOVE = 1;

const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * The nightly run starts at 06:00 UTC (`refresh-recommendations`, `0 6 * * *`)
 * and writes the marks within its first minutes. The cache turns over an hour
 * later, so a slow run still lands before the next window.
 */
const CACHE_ROLLOVER_UTC_MS = 7 * 60 * 60 * 1000;

/**
 * Which nightly window `now` falls in, and the seconds left in it. The window
 * is in the cache key, so a new run's marks are never hidden behind yesterday's
 * entry, and the TTL drops the old one at the same moment.
 */
export function newBenchmarkCacheWindow(now: Date): { window: number; ttlSeconds: number } {
  const window = Math.floor((now.getTime() - CACHE_ROLLOVER_UTC_MS) / DAY_MS);
  const nextRollover = (window + 1) * DAY_MS + CACHE_ROLLOVER_UTC_MS;
  return { window, ttlSeconds: Math.max(60, Math.ceil((nextRollover - now.getTime()) / 1000)) };
}

/** `new-benchmarks:v1:{window}:{fitKey}`. Bump `v1` when the candidate rules change. */
export function newBenchmarkCandidatesCacheKey(boardFitKey: string, window: number): string {
  return `new-benchmarks:v1:${window}:${boardFitKey}`;
}

type ShelfBoard = {
  uuid: string;
  name: string;
  slug: string;
  boardType: string;
  layoutId: number;
  sizeId: number;
  setIds: number[];
  angle: number;
  isAngleAdjustable: boolean;
};

type NewBenchmarkClimbResult = { climb: Climb; angle: number; markedAt: string; inGradeRange: boolean };

type NewBenchmarkShelfResult = {
  fitKey: string;
  boards: ShelfBoard[];
  benchmarkTerm: string;
  playlistUuid: string | null;
  totalNew: number;
  inGradeCount: number;
  newestMarkedAt: string;
  climbs: NewBenchmarkClimbResult[];
};

function parseSetIds(csv: string): number[] {
  return csv
    .split(',')
    .map((part) => Number(part.trim()))
    .filter((setId) => Number.isInteger(setId) && setId > 0);
}

/**
 * The caller's boards, as `myBoards` reads them (owned, or followed and still
 * readable; not deleted), most recently used first. Spray walls never have an
 * official list, so they are left out.
 */
async function readShelfBoards(userId: string, boardUuid: string | null): Promise<ShelfBoard[]> {
  const conditions: SQL[] = [
    await myBoardsMembershipCondition(userId),
    isNull(dbSchema.userBoards.deletedAt),
    ne(dbSchema.userBoards.boardType, 'spray'),
  ];
  if (boardUuid) conditions.push(eq(dbSchema.userBoards.uuid, boardUuid));

  const rows = await db
    .select({
      uuid: dbSchema.userBoards.uuid,
      name: dbSchema.userBoards.name,
      slug: dbSchema.userBoards.slug,
      boardType: dbSchema.userBoards.boardType,
      layoutId: dbSchema.userBoards.layoutId,
      sizeId: dbSchema.userBoards.sizeId,
      setIds: dbSchema.userBoards.setIds,
      angle: dbSchema.userBoards.angle,
      isAngleAdjustable: dbSchema.userBoards.isAngleAdjustable,
    })
    .from(dbSchema.userBoards)
    .leftJoin(
      dbSchema.userBoardActivity,
      and(
        eq(dbSchema.userBoardActivity.boardUuid, dbSchema.userBoards.uuid),
        eq(dbSchema.userBoardActivity.userId, userId),
      ),
    )
    .where(and(...conditions))
    // myBoards' order: pinned first, then the boards they used, most recent first.
    .orderBy(
      sql`${dbSchema.userBoardActivity.pinnedAt} IS NULL`,
      asc(dbSchema.userBoardActivity.pinnedAt),
      sql`${dbSchema.userBoardActivity.lastUsedAt} DESC NULLS LAST`,
      desc(dbSchema.userBoards.id),
    )
    .limit(MAX_BOARDS);

  return rows.map((row) => ({
    ...row,
    layoutId: Number(row.layoutId),
    sizeId: Number(row.sizeId),
    angle: Number(row.angle),
    setIds: parseSetIds(row.setIds),
  }));
}

/**
 * Every new official mark of the last 30 days that fits `board`: not baseline,
 * not cleared, on a listed, published, unhidden climb of the board's layout
 * that fits its size and sets (`playlistBoardScopeConditions`, the playlist
 * view's rule). A fixed-angle board only gets marks at its own angle. Newest
 * first. The same for every climber with this fit.
 */
async function readFitCandidates(board: ShelfBoard): Promise<NewBenchmarkCandidate[]> {
  const marks = dbSchema.boardBenchmarkMarks;
  const climbs = dbSchema.boardClimbs;
  const stats = dbSchema.boardClimbStats;
  const since = new Date(Date.now() - NEW_BENCHMARKS_WINDOW_DAYS * DAY_MS);

  const rows = await db
    .select({
      climbUuid: marks.climbUuid,
      angle: marks.angle,
      markedAt: marks.firstMarkedAt,
      difficultyId: sql<number | null>`ROUND(${stats.displayDifficulty}::numeric, 0)::int`,
      ascents: stats.ascensionistCount,
    })
    .from(marks)
    .innerJoin(climbs, and(eq(climbs.uuid, marks.climbUuid), eq(climbs.boardType, marks.boardType)))
    .leftJoin(
      stats,
      and(eq(stats.boardType, marks.boardType), eq(stats.climbUuid, marks.climbUuid), eq(stats.angle, marks.angle)),
    )
    .where(
      and(
        eq(marks.boardType, board.boardType),
        eq(marks.kind, 'official'),
        eq(marks.isBaseline, false),
        isNull(marks.clearedAt),
        gte(marks.firstMarkedAt, since),
        board.isAngleAdjustable ? isNotNull(marks.angle) : eq(marks.angle, board.angle),
        ...playlistBoardScopeConditions({
          boardName: board.boardType,
          layoutId: board.layoutId,
          sizeId: board.sizeId,
          setIds: board.setIds,
        }),
        eq(climbs.isListed, true),
        eq(climbs.isDraft, false),
        eq(climbs.isHidden, false),
        not(unavailableQuantumClimbCondition()),
      ),
    )
    .orderBy(desc(marks.firstMarkedAt), asc(marks.climbUuid), asc(marks.angle))
    .limit(MAX_CANDIDATES_PER_FIT);

  return rows.flatMap((row) =>
    row.angle === null
      ? []
      : [
          {
            climbUuid: row.climbUuid,
            angle: row.angle,
            markedAt: row.markedAt.toISOString(),
            difficultyId: row.difficultyId === null ? null : Number(row.difficultyId),
            ascents: Number(row.ascents ?? 0),
          },
        ],
  );
}

const sentKey = (boardType: string, climbUuid: string, angle: number) => `${boardType}\u0000${climbUuid}\u0000${angle}`;

/**
 * The climb-angles among `candidates` the climber sent (flash or send), the
 * rule "At your level" uses (`notSentByCondition`): a send at another angle
 * leaves the climb on the shelf.
 */
async function readSentClimbAngles(
  userId: string,
  candidatesByBoardType: ReadonlyMap<string, readonly NewBenchmarkCandidate[]>,
): Promise<Set<string>> {
  const sent = new Set<string>();
  for (const [boardType, candidates] of candidatesByBoardType) {
    if (candidates.length === 0) continue;
    const climbUuids = [...new Set(candidates.map((candidate) => candidate.climbUuid))];
    const rows = await db
      .selectDistinct({
        climbUuid: dbSchema.boardseshTicks.climbUuid,
        angle: dbSchema.boardseshTicks.angle,
      })
      .from(dbSchema.boardseshTicks)
      .where(
        and(
          eq(dbSchema.boardseshTicks.userId, userId),
          eq(dbSchema.boardseshTicks.boardType, boardType),
          inArray(dbSchema.boardseshTicks.climbUuid, climbUuids),
          inArray(dbSchema.boardseshTicks.status, ['flash', 'send']),
        ),
      );
    for (const row of rows) sent.add(sentKey(boardType, row.climbUuid, Number(row.angle)));
  }
  return sent;
}

/** The published generated playlist per key (`new-benchmarks:{board}:{layout}:{angle}`). */
async function readPlaylistUuids(keys: readonly string[]): Promise<Map<string, string>> {
  if (keys.length === 0) return new Map();
  const rows = await db
    .select({ uuid: dbSchema.playlists.uuid, key: dbSchema.playlists.generatedRecommendation })
    .from(dbSchema.playlists)
    .where(and(inArray(dbSchema.playlists.generatedRecommendation, [...keys]), eq(dbSchema.playlists.isPublic, true)));
  return new Map(rows.flatMap((row) => (row.key === null ? [] : [[row.key, row.uuid] as const])));
}

/** Hydrate ranked rows into climbs at their own angle. One read per distinct angle. */
async function hydrateShelfClimbs(
  boardType: string,
  rows: ReadonlyArray<NewBenchmarkCandidate & { inGradeRange: boolean }>,
  viewerUserId: string,
): Promise<NewBenchmarkClimbResult[]> {
  const angles = [...new Set(rows.map((row) => row.angle))];
  const hydratedByKey = new Map<string, Climb>();
  for (const angle of angles) {
    const refs = rows.filter((row) => row.angle === angle).map((row) => ({ climbUuid: row.climbUuid, boardType }));
    const climbs = await hydrateClimbsByRefs(refs, { wallAngle: angle, viewerUserId });
    for (const climb of climbs) hydratedByKey.set(sentKey(boardType, climb.uuid, angle), climb);
  }
  return rows.flatMap((row) => {
    const climb = hydratedByKey.get(sentKey(boardType, row.climbUuid, row.angle));
    return climb ? [{ climb, angle: row.angle, markedAt: row.markedAt, inGradeRange: row.inGradeRange }] : [];
  });
}

export const newBenchmarksForMe = async (
  _: unknown,
  args: { boardUuid?: string | null; perBoard?: number | null },
  ctx: ConnectionContext,
): Promise<NewBenchmarkShelfResult[]> => {
  // Home asks before sign-in settles; an anonymous caller simply has no boards.
  if (!ctx.isAuthenticated || !ctx.userId) return [];
  const userId = ctx.userId;
  const input = validateInput(NewBenchmarksForMeInputSchema, args, 'input');
  const perBoard = input.perBoard ?? DEFAULT_PER_BOARD;

  const boards = await readShelfBoards(userId, input.boardUuid ?? null);
  if (boards.length === 0) return [];

  // Boards that fit the same way collapse into one shelf, led by the most recently used.
  const boardsByFit = new Map<string, ShelfBoard[]>();
  for (const board of boards) {
    const key = fitKey(board);
    const group = boardsByFit.get(key);
    if (group) group.push(board);
    else boardsByFit.set(key, [board]);
  }

  const { window, ttlSeconds } = newBenchmarkCacheWindow(new Date());
  const candidatesByFit = new Map<string, NewBenchmarkCandidate[]>();
  for (const [key, group] of boardsByFit) {
    candidatesByFit.set(
      key,
      await readThroughRedis({
        key: newBenchmarkCandidatesCacheKey(key, window),
        ttlSeconds,
        label: 'NewBenchmarks',
        load: () => readFitCandidates(group[0]),
      }),
    );
  }

  const candidatesByBoardType = new Map<string, NewBenchmarkCandidate[]>();
  for (const [key, candidates] of candidatesByFit) {
    const boardType = boardsByFit.get(key)![0].boardType;
    candidatesByBoardType.set(boardType, [...(candidatesByBoardType.get(boardType) ?? []), ...candidates]);
  }
  if ([...candidatesByBoardType.values()].every((candidates) => candidates.length === 0)) return [];

  const [sent, maxV] = await Promise.all([
    readSentClimbAngles(userId, candidatesByBoardType),
    // The send-grade read joins ticks to stats; same guard as "At your level" (#4235).
    withSerialPlan(db, (transaction) => resolveUserMaxVGrade(userId, transaction)),
  ]);
  const gradeBand: DifficultyBand | null = maxV === null ? null : atLevelGradeBand(maxV);
  const maxGradeBand: DifficultyBand | null =
    maxV === null ? null : gradeBandToDifficultyIds(maxV, MAX_GRADE_BELOW, MAX_GRADE_ABOVE);

  const playlistKeyByFit = new Map(
    [...boardsByFit].map(([key, group]) => [
      key,
      newBenchmarksPlaylistKey(group[0].boardType, group[0].layoutId, group[0].angle),
    ]),
  );
  const playlistUuids = await readPlaylistUuids([...new Set(playlistKeyByFit.values())]);

  const shelves: NewBenchmarkShelfResult[] = [];
  for (const [key, group] of boardsByFit) {
    const lead = group[0];
    const unsent = (candidatesByFit.get(key) ?? []).filter(
      (candidate) => !sent.has(sentKey(lead.boardType, candidate.climbUuid, candidate.angle)),
    );
    const ranked = rankNewBenchmarks(unsent, {
      gradeBand,
      maxGradeBand,
      boardAngle: lead.angle,
      isAngleAdjustable: lead.isAngleAdjustable,
    });
    if (ranked.length === 0) continue;

    const climbs = await hydrateShelfClimbs(lead.boardType, ranked.slice(0, perBoard), userId);
    if (climbs.length === 0) continue;
    const newestMarkedAt = ranked.reduce(
      (newest, row) => (row.markedAt > newest ? row.markedAt : newest),
      ranked[0].markedAt,
    );
    shelves.push({
      fitKey: key,
      boards: group,
      benchmarkTerm: getBoardCapabilities(toBoardName(lead.boardType) ?? undefined).benchmarkTerm,
      playlistUuid: playlistUuids.get(playlistKeyByFit.get(key)!) ?? null,
      totalNew: ranked.length,
      inGradeCount: ranked.filter((row) => row.inGradeRange).length,
      newestMarkedAt,
      climbs,
    });
  }
  return shelves;
};
