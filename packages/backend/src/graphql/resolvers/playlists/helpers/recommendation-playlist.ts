import { RECOMMENDATION_TYPES, withSerialPlan, type BoardTarget, type SerialPlanDb } from '@boardsesh/db/queries';
import { db } from '../../../../db/client';
import { canViewUserActivity } from '../../../../services/privacy';
import { followedClimbersOnClimbs } from '../../../../services/week-on-board/followed-climbers';
import { readNewList, readTrendingList, weekReader } from '../../../../services/week-on-board/lists';
import { describeReason } from '../../../../services/week-on-board/reasons';
import { resolveAtLevelBand, selectedBoardLevel } from './at-level-band';
import { hydrateClimbsByRefs } from './hydrate-climbs';
import {
  hasEveryRecommendation,
  resolveRecommendationBoardTarget,
  type BoardTargetOverride,
} from './recommendation-board-target';
import {
  countRecommendationCardClimbs,
  countRecommendationClimbRefs,
  selectRecommendationClimbRefs,
} from './recommendation-refs';
import {
  fetchUserMeta,
  isWeekPlaylistType,
  type RecommendationPlaylistType,
  type SmartPlaylistPage,
  type WeekPlaylistType,
} from './smart-list-view';

/** Cap deep pagination for recommendation types — they run heavy catalog joins,
 * so we don't let an authenticated user page past this offset. */
const MAX_RECOMMENDATION_OFFSET = 500;

type RecommendationPlaylistInput = BoardTargetOverride & { type: RecommendationPlaylistType; userId: string };

type RecommendationRefs = Pick<SmartPlaylistPage, 'totalCount' | 'step' | 'reasons'> & {
  boardType: string;
  /** In list order, each with the angle its grade and stats are read at. */
  refs: Array<{ climbUuid: string; angle: number }>;
};

/** A page of Trending or New, the full lists behind Home's section. */
async function readWeekRefs(
  type: WeekPlaylistType,
  { userId, boardUuid }: RecommendationPlaylistInput,
  target: BoardTarget,
  page: number,
  pageSize: number,
  tx: SerialPlanDb,
): Promise<RecommendationRefs> {
  const selected = await selectedBoardLevel(userId, target, boardUuid, tx);
  const reader = await weekReader(userId, target, selected?.level ?? null, tx);
  const isNew = type === 'RECOMMENDED_FRESH';
  const list = await (isNew ? readNewList : readTrendingList)(reader, { limit: pageSize, offset: page * pageSize });
  const climbUuids = list.climbs.map(({ climbUuid }) => climbUuid);
  const followed = await followedClimbersOnClimbs(userId, target.boardType, climbUuids, tx);
  return {
    boardType: target.boardType,
    refs: list.climbs.map(({ climbUuid, topAngle }) => ({ climbUuid, angle: topAngle })),
    totalCount: list.totalCount,
    step: list.step,
    reasons: list.climbs.map((climb) => describeReason(climb, isNew, followed)),
  };
}

async function readRecommendationRefs(
  input: RecommendationPlaylistInput,
  page: number,
  pageSize: number,
  tx: SerialPlanDb,
): Promise<RecommendationRefs | null> {
  const { type, userId, boardUuid, sizeId, angle } = input;
  const isWeekList = isWeekPlaylistType(type);
  const target = await resolveRecommendationBoardTarget(
    userId,
    { boardUuid, sizeId, angle, anyCatalogueBoard: isWeekList },
    tx,
  );
  if (!target) {
    return null;
  }
  if (isWeekList) {
    return readWeekRefs(type, input, target, page, pageSize, tx);
  }
  const gradeBand =
    type === 'RECOMMENDED_AT_LEVEL'
      ? await resolveAtLevelBand(userId, target, await selectedBoardLevel(userId, target, boardUuid, tx), tx)
      : null;
  const [pageRefs, totalCount] = await Promise.all([
    selectRecommendationClimbRefs(type, target, userId, gradeBand, page, pageSize, tx),
    countRecommendationClimbRefs(type, target, userId, gradeBand, tx),
  ]);
  return {
    boardType: target.boardType,
    // The board's angle, not the most-ascended angle.
    refs: pageRefs.map(({ climbUuid }) => ({ climbUuid, angle: target.angle })),
    totalCount,
  };
}

/**
 * Catalog-derived recommendations are owner-private: they expose the user's board
 * config and grade. Anyone else gets a uniform empty result BEFORE any user lookup,
 * so a non-owner/anonymous caller can't probe user existence and a shared/guessed
 * URL doesn't 500.
 */
export async function recommendationPlaylist(
  input: RecommendationPlaylistInput,
  viewerUserId: string | null | undefined,
  page: number,
  pageSize: number,
): Promise<SmartPlaylistPage> {
  const { type, userId } = input;
  const meta = { type, userId, userName: 'Climber', userAvatar: null };
  const nothing: SmartPlaylistPage = { meta: { ...meta, climbCount: 0 }, climbs: [], totalCount: 0, hasMore: false };
  if (!viewerUserId || viewerUserId !== userId) {
    return nothing;
  }
  const maxPage = Math.floor(MAX_RECOMMENDATION_OFFSET / pageSize);
  const servedPage = Math.min(page, maxPage);

  // Board resolution, the ranked page and the total all hash-join board_climbs
  // and board_climb_stats: one connection, per-gather parallelism off, so a burst
  // can't exhaust Postgres's shared memory (#4235, Sentry BOARDSESH-AK). The PK
  // lookups below stay outside, to hold the pooled connection for less time.
  const listed = await withSerialPlan(db, (tx) => readRecommendationRefs(input, servedPage, pageSize, tx));
  if (!listed) {
    return nothing;
  }
  const { boardType, refs, totalCount, step, reasons } = listed;
  if (!(await canViewUserActivity(viewerUserId, userId))) {
    throw new Error('Playlist not found');
  }
  const owner = await fetchUserMeta(userId);
  const climbs = await hydrateClimbsByRefs(
    refs.map(({ climbUuid }) => ({ climbUuid, boardType })),
    { angleOverrides: new Map(refs.map(({ climbUuid, angle }) => [`${boardType}:${climbUuid}`, angle])), viewerUserId },
  );
  const hydrated = new Set(climbs.map((climb) => climb.uuid));
  return {
    meta: { ...meta, ...owner, climbCount: totalCount },
    climbs,
    totalCount,
    step,
    // One for each climb: a climb hidden since the list was read has neither.
    reasons: reasons?.filter(({ climbUuid }) => hydrated.has(climbUuid)),
    // Paging stops at the offset clamp: past maxPage every request would
    // re-serve the same clamped page, so hasMore must go false there even
    // when totalCount says otherwise (infinite-scroll loop otherwise).
    hasMore: servedPage < maxPage && (servedPage + 1) * pageSize < totalCount,
  };
}

/**
 * The recommendation cards' counts, for the selected or resolved board, and none when
 * there is none. Each count leaves out what its list does. A Decoy and the like only have
 * New, as `RECOMMENDED_FRESH`. RECOMMENDED_TRENDING is not
 * among them: installed apps read these counts and cannot read that value.
 */
export async function recommendationCardCounts(
  userId: string,
  selectedBoard: BoardTargetOverride | undefined,
  tx: SerialPlanDb,
) {
  const target = await resolveRecommendationBoardTarget(
    userId,
    selectedBoard && { ...selectedBoard, anyCatalogueBoard: true },
    tx,
  );
  if (!target) {
    return [];
  }
  const selected = await selectedBoardLevel(userId, target, selectedBoard?.boardUuid, tx);
  const types = RECOMMENDATION_TYPES.filter(
    (type) => isWeekPlaylistType(type) || hasEveryRecommendation(target.boardType),
  );
  const gradeBand = types.includes('RECOMMENDED_AT_LEVEL')
    ? await resolveAtLevelBand(userId, target, selected, tx)
    : null;
  const reader = await weekReader(userId, target, selected?.level ?? null, tx);
  return Promise.all(
    types.map(async (type) => ({
      type,
      count: isWeekPlaylistType(type)
        ? (await readNewList(reader, { limit: 1, offset: 0 })).totalCount
        : await countRecommendationCardClimbs(type, target, userId, gradeBand, tx),
    })),
  );
}
