import { resolveFollowedAuthorLists, rowsOf, type BoardTarget, type SerialPlanDb } from '@boardsesh/db/queries';
import type { WeekOnBoardGradeSource, WeekOnBoardStep, WeekOnBoardTag } from '@boardsesh/shared-schema/generated';
import { readThroughRedis } from '../../utils/redis-read-through';
import type { BoardLevel } from '../board-level/level-rules';
import {
  climbsStillOnBoard,
  newClimbsByFollowedSettersSql,
  newClimbsForEveryoneSql,
  trendingListSql,
  viewerLoggedClimbsSql,
  type ListPage,
  type ListReader,
  type ListRow,
  type NewClimb,
} from './list-sql';
import { gradesOfStep, isInBand, MIN_CLIMBS_PER_STEP, weekGrades, weekTag, type WeekGrades } from './rules';

/** The order the lists fall back in. New has no 7-day step: its climbs are 30 days old at most. */
const STEPS: readonly WeekOnBoardStep[] = ['WEEK_AT_LEVEL', 'MONTH_AT_LEVEL', 'MONTH_ALL_GRADES'];

/** How old the ascents on New may be. The apps' counts sync a few times a day at most. */
export const NEW_CLIMBS_CACHE_TTL_SECONDS = 60 * 60;

export type WeekClimb = {
  climbUuid: string;
  /** `CLIMBERS` from our logs, `ASCENTS` from the apps' counts. They are not the same thing. */
  countKind: 'CLIMBERS' | 'ASCENTS';
  count: number;
  usualCount: number | null;
  sends: number;
  topAngle: number;
  gradeId: number | null;
  gradeSource: WeekOnBoardGradeSource | null;
  firstAscentAt: string | null;
  tag: WeekOnBoardTag | null;
  isSetterFollowed: boolean;
};

export type WeekList = {
  /** Null when no step has enough climbs, and then there are none. */
  step: WeekOnBoardStep | null;
  /** The grades the list was cut to. Null when it holds every grade. */
  grades: { minGrade: number; maxGrade: number } | null;
  climbs: WeekClimb[];
  totalCount: number;
};

/**
 * Everything one request's lists share, read once. `level` is the climber's own, on
 * the board the request named, or null for every grade. Pass the transaction of
 * `withSerialPlan`: the lists join the catalogue with its stats.
 */
export type WeekReader = ListReader & { grades: WeekGrades | null; executor: SerialPlanDb };

export async function weekReader(
  viewerId: string,
  target: BoardTarget,
  level: BoardLevel | null,
  executor: SerialPlanDb,
  now: Date = new Date(),
): Promise<WeekReader> {
  const authors = await resolveFollowedAuthorLists(executor, viewerId, target.boardType);
  return { viewerId, target, authors, now, grades: weekGrades(target.boardType, level), executor };
}

/** Climbs that rise on the board, for this climber. Empty while the board is not ready. */
export async function readTrendingList(reader: WeekReader, page: ListPage): Promise<WeekList> {
  const { grades, executor } = reader;
  const rows = rowsOf<ListRow>(await executor.execute(trendingListSql(reader, grades, page)));
  const [first] = rows;
  const step = first ? STEPS[Number(first.step) - 1] : null;
  return {
    step,
    grades: gradesOfStep(step, grades?.withStepUp),
    totalCount: Number(first?.total ?? 0),
    climbs: rows.flatMap((row) =>
      row.climbUuid === null
        ? []
        : [
            {
              climbUuid: row.climbUuid,
              countKind: row.countSource === 'app' ? ('ASCENTS' as const) : ('CLIMBERS' as const),
              count: Number(row.climbCount),
              usualCount: Number(row.usualCount),
              sends: Number(row.sends),
              topAngle: Number(row.topAngle),
              gradeId: row.gradeId,
              gradeSource: row.gradeSource,
              firstAscentAt: row.firstAscentAt,
              tag: weekTag(row, grades),
              isSetterFollowed: row.isSetterFollowed,
            },
          ],
    ),
  };
}

/**
 * `new-climbs:v1:{day}:{board}:{layout}:{size}:{sets}:{angle}`. Never who asks, nor their
 * grades: every climber on such a board shares the entry. Sets are sorted because their
 * order changes nothing. Bump `v1` when the rules of the list change.
 */
export function newClimbsCacheKey(
  { boardType, layoutId, sizeId, setIds, setAngleOnly, angle }: BoardTarget,
  now: Date,
): string {
  const sets = setIds && setIds.length > 0 ? [...setIds].sort((left, right) => left - right).join(',') : 'all';
  // Only a board that grades a climb for one angle asks for it: elsewhere it is no part of the answer.
  const setAngle = setAngleOnly ? angle : 'any';
  const day = now.toISOString().slice(0, 10);
  return ['new-climbs', 'v1', day, boardType, layoutId, sizeId, sets, setAngle].join(':');
}

function byMostAscents(left: NewClimb, right: NewClimb): number {
  return right.ascents - left.ascents || (left.climbUuid < right.climbUuid ? -1 : 1);
}

/** The new climbs one climber may get, most ascents first, before the grades. */
async function readNewCandidates(reader: WeekReader) {
  const { target, now, executor } = reader;
  const forEveryone = await readThroughRedis({
    key: newClimbsCacheKey(target, now),
    ttlSeconds: NEW_CLIMBS_CACHE_TTL_SECONDS,
    label: 'NewClimbs',
    load: async () => [...rowsOf<NewClimb>(await executor.execute(newClimbsForEveryoneSql(target, now)))],
  });
  const bySettersTheyFollow = newClimbsByFollowedSettersSql(reader);
  const followed = bySettersTheyFollow ? rowsOf<NewClimb>(await executor.execute(bySettersTheyFollow)) : [];
  const logs = rowsOf<{ climbUuid: string; isSent: boolean }>(await executor.execute(viewerLoggedClimbsSql(reader)));
  const isSent = new Map(logs.map((log) => [log.climbUuid, log.isSent]));
  const followedUuids = new Set(followed.map(({ climbUuid }) => climbUuid));
  const listed = new Map([...forEveryone, ...followed].map((climb) => [climb.climbUuid, climb]));
  return [...listed.values()]
    .filter(({ climbUuid }) => isSent.get(climbUuid) !== true)
    .sort(byMostAscents)
    .map((climb) => ({
      ...climb,
      // They logged it and it is still here, so they never sent it.
      isProject: isSent.has(climb.climbUuid),
      isSetterFollowed: followedUuids.has(climb.climbUuid),
    }));
}

/**
 * How many climbs each round checks after the ones the page needs. The first is enough on
 * an ordinary day. The rest are for a catalogue import that took many climbs off at once.
 */
const SPARE_CHECKS = [20, 500, 1000, 1000, 1000];

/**
 * One page of `climbs`, without those hidden or unlisted while they sat in the cache. Only
 * a climb that was checked is ever on it: when the rounds run out, the page is short.
 */
async function pageOfShown<Climb extends NewClimb>(reader: WeekReader, climbs: Climb[], { limit, offset }: ListPage) {
  const needed = Math.max(offset + limit, MIN_CLIMBS_PER_STEP);
  const shown: Climb[] = [];
  let checked = 0;
  for (const spare of SPARE_CHECKS) {
    if (shown.length >= needed || checked >= climbs.length) {
      break;
    }
    const batch = climbs.slice(checked, checked + needed - shown.length + spare);
    const climbUuids = batch.map(({ climbUuid }) => climbUuid);
    const onBoard = await climbsStillOnBoard(reader.target, climbUuids, reader.executor);
    shown.push(...batch.filter(({ climbUuid }) => onBoard.has(climbUuid)));
    checked += batch.length;
  }
  return {
    isFullStep: shown.length >= MIN_CLIMBS_PER_STEP,
    total: shown.length + climbs.length - checked,
    page: shown.slice(offset, offset + limit),
  };
}

/** Climbs set on the board in the last 30 days, for this climber: at their level, else at every grade. */
export async function readNewList(reader: WeekReader, page: ListPage): Promise<WeekList> {
  const { grades } = reader;
  const candidates = await readNewCandidates(reader);
  const steps = [
    ...(grades
      ? [
          {
            step: 'MONTH_AT_LEVEL' as const,
            climbs: candidates.filter(({ gradeId }) => gradeId !== null && isInBand(grades.level, gradeId)),
          },
        ]
      : []),
    { step: 'MONTH_ALL_GRADES' as const, climbs: candidates },
  ];
  for (const { step, climbs } of steps) {
    if (climbs.length < MIN_CLIMBS_PER_STEP) {
      continue;
    }
    const shown = await pageOfShown(reader, climbs, page);
    if (shown.isFullStep) {
      return {
        step,
        grades: gradesOfStep(step, grades?.level),
        totalCount: shown.total,
        climbs: shown.page.map(({ ascents, isProject, ...climb }) => ({
          ...climb,
          countKind: 'ASCENTS',
          count: ascents,
          usualCount: null,
          sends: ascents,
          tag: weekTag({ gradeId: climb.gradeId, isProject }, grades),
        })),
      };
    }
  }
  return { step: null, grades: null, totalCount: 0, climbs: [] };
}
