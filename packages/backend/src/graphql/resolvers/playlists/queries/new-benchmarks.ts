/**
 * `newBenchmarksForMe`: the Home shelf of climbs that became benchmarks in the
 * last 30 days and fit the caller's boards. See docs/data/new-benchmarks.md.
 *
 * Two halves, like the Discover card counts (`countRecommendationCardClimbs`):
 *
 *  - The candidates for one fit (board type, layout, size, sets, angle mode)
 *    are the same for every climber, so they are cached in Redis under the
 *    board's ledger generation: any write to the marks names a new key.
 *  - What is live on every request: whether each climb is still listed,
 *    published and unhidden, the climber's sends, which drop off, and their
 *    grade band, which orders the rest (`rankNewBenchmarks` in
 *    `@boardsesh/new-benchmarks`).
 */
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, max, ne, not, sql, type SQL } from 'drizzle-orm';
import { getBoardCapabilities, toBoardName } from '@boardsesh/board-config';
import { gradeBandToDifficultyIds } from '@boardsesh/board-constants/grade-conversion';
import { boardKey, gradeBandForBoard } from '@boardsesh/board-level';
import { playlistBoardScopeConditions, unavailableCatalogClimbCondition, withSerialPlan } from '@boardsesh/db/queries';
import * as dbSchema from '@boardsesh/db/schema';
import { fitKey, rankNewBenchmarks, type DifficultyBand, type NewBenchmarkCandidate } from '@boardsesh/new-benchmarks';
import type { Climb, ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../../../db/client';
import { readThroughRedis } from '../../../../utils/redis-read-through';
import { warmBoardLevelRecommendationsFlag } from '../../../../services/board-level-recommendations-flag';
import { NewBenchmarksForMeInputSchema } from '../../../../validation/schemas';
import { validateInput } from '../../shared/helpers';
import { myBoardsMembershipCondition } from '../../social/my-boards-membership';
import { hydrateClimbsByRefs } from '../helpers/hydrate-climbs';
import { atLevelGradeBand, resolveUserMaxVGrade } from '../helpers/recommendation-refs';
import { resolveBoardLevel } from '../helpers/board-level';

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
 * How long one fit's candidates stay in Redis. The generation in the key is
 * what makes a new run's marks show at once; the TTL only bounds how long a
 * climb-level change the ledger does not see (a climb's sizes or sets edited)
 * can wait. Listing and hiding are re-read on every request, never cached.
 */
const CANDIDATE_CACHE_TTL_SECONDS = 6 * 60 * 60;
/** How long one process reuses the ledger generations before asking again. */
const GENERATION_MEMO_MS = 60 * 1000;

/**
 * `new-benchmarks:v2:{generation}:{fitKey}`. The generation is the board's
 * newest ledger write (`readLedgerGenerations`), so an insert, clear or relist
 * moves every fit of that board to a new key. Bump `v2` when the candidate
 * rules change.
 */
export function newBenchmarkCandidatesCacheKey(boardFitKey: string, generation: string): string {
  return `new-benchmarks:v2:${generation}:${boardFitKey}`;
}

let generationMemo: { readAt: number; generations: Promise<Map<string, string>> } | null = null;

/**
 * The newest `updated_at` in `board_benchmark_marks` per board type, as epoch
 * milliseconds ('0' for a board with no rows). The nightly diff stamps
 * `updated_at` on every insert (its default), clear and relist, and never
 * deletes a row, so the value moves whenever a board's marks change.
 *
 * One grouped read for every board, memoised per process for a minute, so it
 * costs one statement a minute, not one a request. There is no index on
 * `updated_at`: the table holds a few tens of thousands of rows (a mark per
 * benchmark climb-angle), and a sequential pass over them once a minute is
 * cheaper than an index every write would have to maintain.
 */
function readLedgerGenerations(now: number): Promise<Map<string, string>> {
  if (generationMemo && now - generationMemo.readAt < GENERATION_MEMO_MS) return generationMemo.generations;
  const generations = db
    .select({
      boardType: dbSchema.boardBenchmarkMarks.boardType,
      newestWrite: max(dbSchema.boardBenchmarkMarks.updatedAt),
    })
    .from(dbSchema.boardBenchmarkMarks)
    .groupBy(dbSchema.boardBenchmarkMarks.boardType)
    .then(
      (rows) =>
        new Map(
          rows.map((row) => [row.boardType, row.newestWrite ? String(new Date(row.newestWrite).getTime()) : '0']),
        ),
    );
  generationMemo = { readAt: now, generations };
  // A failed read is not kept: the next request asks again.
  generations.catch(() => {
    if (generationMemo?.generations === generations) generationMemo = null;
  });
  return generations;
}

/** For tests: forget the memoised generations so the next request reads the ledger. */
export function resetNewBenchmarkGenerationsForTests(): void {
  generationMemo = null;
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
 * first. The same for every climber with this fit, so it is cached; the
 * listing rules here only keep the cache small, and `readVisibleClimbUuids`
 * re-checks them on every request.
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
        not(unavailableCatalogClimbCondition()),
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
const climbKey = (boardType: string, climbUuid: string) => `${boardType}\u0000${climbUuid}`;

/**
 * Which of the cached candidates' climbs may be shown right now: listed,
 * published and not hidden. The candidates are cached for hours, and a climb
 * hidden by moderation or unlisted by its setter in that time must leave the
 * shelf on the next request, so this is read live, by primary key, before
 * anything is counted or ranked.
 */
async function readVisibleClimbs(
  candidatesByBoardType: ReadonlyMap<string, readonly NewBenchmarkCandidate[]>,
): Promise<Set<string>> {
  const visible = new Set<string>();
  for (const [boardType, candidates] of candidatesByBoardType) {
    if (candidates.length === 0) continue;
    const climbUuids = [...new Set(candidates.map((candidate) => candidate.climbUuid))];
    const rows = await db
      .select({ uuid: dbSchema.boardClimbs.uuid })
      .from(dbSchema.boardClimbs)
      .where(
        and(
          inArray(dbSchema.boardClimbs.uuid, climbUuids),
          eq(dbSchema.boardClimbs.boardType, boardType),
          eq(dbSchema.boardClimbs.isListed, true),
          eq(dbSchema.boardClimbs.isDraft, false),
          eq(dbSchema.boardClimbs.isHidden, false),
        ),
      );
    for (const row of rows) visible.add(climbKey(boardType, row.uuid));
  }
  return visible;
}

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

/**
 * Hydrate ranked rows into climbs at their own angle, in one call with a
 * per-climb angle override. The hydrator keys by climb, so a climb marked at
 * two angles on one shelf (rare: an adjustable board's list naming it twice)
 * takes a second call for its second angle; a shelf with no such climb takes
 * exactly one.
 */
async function hydrateShelfClimbs(
  boardType: string,
  rows: ReadonlyArray<NewBenchmarkCandidate & { inGradeRange: boolean }>,
  viewerUserId: string,
): Promise<NewBenchmarkClimbResult[]> {
  // Each pass holds every climb at most once, in rank order.
  const passes: Array<Map<string, number>> = [];
  for (const row of rows) {
    const key = `${boardType}:${row.climbUuid}`;
    const pass = passes.find((angles) => !angles.has(key));
    if (pass) pass.set(key, row.angle);
    else passes.push(new Map([[key, row.angle]]));
  }

  const hydratedByKey = new Map<string, Climb>();
  for (const angleOverrides of passes) {
    const refs = [...angleOverrides.keys()].map((key) => ({ climbUuid: key.slice(boardType.length + 1), boardType }));
    const climbs = await hydrateClimbsByRefs(refs, { angleOverrides, viewerUserId });
    for (const climb of climbs) {
      const angle = angleOverrides.get(`${boardType}:${climb.uuid}`)!;
      // The mark's angle, whatever stats angle the hydrator fell back to.
      hydratedByKey.set(sentKey(boardType, climb.uuid, angle), { ...climb, angle });
    }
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

  const now = Date.now();
  const generations = await readLedgerGenerations(now);
  // A cached list was cut at 30 days when it was read; it ages out here.
  const since = new Date(now - NEW_BENCHMARKS_WINDOW_DAYS * DAY_MS).toISOString();
  const candidatesByFit = new Map<string, NewBenchmarkCandidate[]>();
  for (const [key, group] of boardsByFit) {
    const cached = await readThroughRedis({
      key: newBenchmarkCandidatesCacheKey(key, generations.get(group[0].boardType) ?? '0'),
      ttlSeconds: CANDIDATE_CACHE_TTL_SECONDS,
      label: 'NewBenchmarks',
      load: () => readFitCandidates(group[0]),
    });
    candidatesByFit.set(
      key,
      cached.filter((candidate) => candidate.markedAt >= since),
    );
  }

  const candidatesByBoardType = new Map<string, NewBenchmarkCandidate[]>();
  for (const [key, candidates] of candidatesByFit) {
    const boardType = boardsByFit.get(key)![0].boardType;
    candidatesByBoardType.set(boardType, [...(candidatesByBoardType.get(boardType) ?? []), ...candidates]);
  }
  if ([...candidatesByBoardType.values()].every((candidates) => candidates.length === 0)) return [];

  const useBoardLevels = await warmBoardLevelRecommendationsFlag();
  const [visible, sent, rankingByBoard] = await Promise.all([
    readVisibleClimbs(candidatesByBoardType),
    readSentClimbAngles(userId, candidatesByBoardType),
    // The send-grade read joins ticks to stats; same guard as "At your level" (#4235).
    withSerialPlan(db, async (transaction) => {
      const rankings = new Map<string, { gradeBand: DifficultyBand | null; maxGradeBand: DifficultyBand | null }>();
      if (!useBoardLevels) {
        const maxV = await resolveUserMaxVGrade(userId, transaction);
        const ranking = {
          gradeBand: maxV === null ? null : atLevelGradeBand(maxV),
          maxGradeBand: maxV === null ? null : gradeBandToDifficultyIds(maxV, MAX_GRADE_BELOW, MAX_GRADE_ABOVE),
        };
        for (const group of boardsByFit.values()) rankings.set(boardKey(group[0]), ranking);
        return rankings;
      }
      // Different sizes and angles on one layout share one level read.
      for (const group of boardsByFit.values()) {
        const board = group[0];
        const key = boardKey(board);
        if (rankings.has(key)) continue;
        const level = await resolveBoardLevel(userId, board, transaction, new Date(now));
        rankings.set(key, {
          gradeBand: level,
          maxGradeBand:
            level?.bestDifficultyId == null
              ? null
              : gradeBandForBoard(board.boardType, level.bestDifficultyId, MAX_GRADE_BELOW, MAX_GRADE_ABOVE),
        });
      }
      return rankings;
    }),
  ]);

  const shelves: NewBenchmarkShelfResult[] = [];
  for (const [key, group] of boardsByFit) {
    const lead = group[0];
    const { gradeBand, maxGradeBand } = rankingByBoard.get(boardKey(lead))!;
    // Still listed, published and unhidden right now, and not sent at that angle.
    const eligible = (candidatesByFit.get(key) ?? []).filter(
      (candidate) =>
        visible.has(climbKey(lead.boardType, candidate.climbUuid)) &&
        !sent.has(sentKey(lead.boardType, candidate.climbUuid, candidate.angle)),
    );
    const ranked = rankNewBenchmarks(eligible, {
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
      totalNew: ranked.length,
      inGradeCount: ranked.filter((row) => row.inGradeRange).length,
      newestMarkedAt,
      climbs,
    });
  }
  return shelves;
};
