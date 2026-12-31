import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { QueryWeekOnBoardArgs, WeekOnBoard, WeekOnBoardList } from '@boardsesh/shared-schema/generated';
import { withSerialPlan, type SerialPlanDb } from '@boardsesh/db/queries';
import { db } from '../../../../db/client';
import { describeBoardLevel, type BoardLevel } from '../../../../services/board-level/level-rules';
import { levelForBoard } from '../../../../services/board-level/level-for-board';
import { followedClimbersOnClimbs } from '../../../../services/week-on-board/followed-climbers';
import { readNewList, readTrendingList, weekReader, type WeekList } from '../../../../services/week-on-board/lists';
import { describeReason } from '../../../../services/week-on-board/reasons';
import { WeekOnBoardInputSchema } from '../../../../validation/schemas';
import { applyRateLimit, requireAuthenticated, validateInput } from '../../shared/helpers';
import { hydrateClimbsByRefs } from '../helpers/hydrate-climbs';
import { resolveRecommendationBoardTarget, type BoardTargetOverride } from '../helpers/recommendation-board-target';

const DEFAULT_LIMIT = 3;
const emptyList = (): WeekOnBoardList => ({ step: null, grades: null, totalCount: 0, climbs: [] });

async function readBothLists(viewerId: string, board: BoardTargetOverride, limit: number, tx: SerialPlanDb) {
  const target = await resolveRecommendationBoardTarget(viewerId, { ...board, anyCatalogueBoard: true }, tx);
  if (!target) {
    return null;
  }
  const level: BoardLevel | null = await levelForBoard(viewerId, target, tx);
  const reader = await weekReader(viewerId, target, level, tx);
  const page = { limit, offset: 0 };
  const trending = await readTrendingList(reader, page);
  const fresh = await readNewList(reader, page);
  const climbUuids = [...trending.climbs, ...fresh.climbs].map(({ climbUuid }) => climbUuid);
  const followed = await followedClimbersOnClimbs(viewerId, target.boardType, climbUuids, tx);
  return { target, level, trending, fresh, followed };
}

/**
 * Home's "This week on your board": the top of Trending and of New, for one of the
 * caller's boards (docs/data/trending.md, "The lists"). The level is read once.
 */
export const weekOnBoard = async (
  _: unknown,
  { input }: QueryWeekOnBoardArgs,
  ctx: ConnectionContext,
): Promise<WeekOnBoard> => {
  requireAuthenticated(ctx);
  await applyRateLimit(ctx, 60, 'weekOnBoard');
  const viewerId = ctx.userId!;
  const { limit, ...board } = validateInput(WeekOnBoardInputSchema, input, 'input');

  const week = await withSerialPlan(db, (tx) => readBothLists(viewerId, board, limit ?? DEFAULT_LIMIT, tx));
  if (!week) {
    return { level: null, trending: emptyList(), new: emptyList() };
  }
  const { target, level, trending, fresh, followed } = week;
  const { boardType } = target;
  const listed = [...trending.climbs, ...fresh.climbs];
  // One read for both: Trending never holds a climb that New can.
  const climbs = await hydrateClimbsByRefs(
    listed.map(({ climbUuid }) => ({ climbUuid, boardType })),
    {
      angleOverrides: new Map(listed.map(({ climbUuid, topAngle }) => [`${boardType}:${climbUuid}`, topAngle])),
      viewerUserId: viewerId,
    },
  );
  const climbByUuid = new Map(climbs.map((climb) => [climb.uuid, climb]));
  const describeList = (list: WeekList, isNew: boolean): WeekOnBoardList => ({
    step: list.step,
    grades: list.grades,
    totalCount: list.totalCount,
    climbs: list.climbs.flatMap((listedClimb) => {
      const climb = climbByUuid.get(listedClimb.climbUuid);
      return climb ? [{ climb, reason: describeReason(listedClimb, isNew, followed) }] : [];
    }),
  });
  return {
    level: level && describeBoardLevel(target, level),
    trending: describeList(trending, false),
    new: describeList(fresh, true),
  };
};
