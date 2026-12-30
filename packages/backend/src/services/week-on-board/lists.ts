import { resolveFollowedAuthorLists, rowsOf, type BoardTarget, type SerialPlanDb } from '@boardsesh/db/queries';
import type { WeekOnBoardStep, WeekOnBoardTag } from '@boardsesh/shared-schema/generated';
import { readThroughRedis } from '../../utils/redis-read-through';
import type { BoardLevel, DifficultyBand } from '../board-level/level-rules';
import {
  newClimbsForEveryoneSql,
  newListSql,
  trendingListSql,
  type ListPage,
  type ListReader,
  type ListRow,
  type NewClimb,
} from './list-sql';
import { gradesOfStep, weekGrades, weekTag, type WeekGrades } from './rules';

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
  gradeSource: 'CROWD' | 'SETTER' | null;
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

function gradeSourceOf({ gradeId, isCrowdGrade }: ListRow): WeekClimb['gradeSource'] {
  if (gradeId === null) {
    return null;
  }
  return isCrowdGrade ? 'CROWD' : 'SETTER';
}

function describeList(rows: readonly ListRow[], grades: WeekGrades | null, band: DifficultyBand | undefined): WeekList {
  const [first] = rows;
  const step = first ? STEPS[Number(first.step) - 1] : null;
  return {
    step,
    grades: gradesOfStep(step, band),
    totalCount: Number(first?.total ?? 0),
    climbs: rows.flatMap((row) =>
      row.climbUuid === null
        ? []
        : [
            {
              climbUuid: row.climbUuid,
              countKind: row.countSource === 'app' ? ('ASCENTS' as const) : ('CLIMBERS' as const),
              count: Number(row.climbCount),
              usualCount: row.usualCount === null ? null : Number(row.usualCount),
              sends: Number(row.sends),
              topAngle: Number(row.topAngle),
              gradeId: row.gradeId,
              gradeSource: gradeSourceOf(row),
              firstAscentAt: row.firstAscentAt,
              tag: weekTag(row, grades),
              isSetterFollowed: row.isSetterFollowed,
            },
          ],
    ),
  };
}

/** Climbs that rise on the board, for this climber. Empty while the board is not ready. */
export async function readTrendingList(reader: WeekReader, page: ListPage): Promise<WeekList> {
  const rows = rowsOf<ListRow>(await reader.executor.execute(trendingListSql(reader, reader.grades, page)));
  return describeList(rows, reader.grades, reader.grades?.withStepUp);
}

/**
 * `new-climbs:v1:{day}:{board}:{layout}:{size}:{sets}:{angle}:{grades}`. Never who asks:
 * two climbers share an entry when their board and grades are the same. Sets are sorted
 * because their order changes nothing. Bump `v1` when the rules of the list change.
 */
export function newClimbsCacheKey(
  { boardType, layoutId, sizeId, setIds, setAngleOnly, angle }: BoardTarget,
  band: DifficultyBand | null,
  now: Date,
): string {
  const sets = setIds && setIds.length > 0 ? [...setIds].sort((left, right) => left - right).join(',') : 'all';
  // Only a board that grades a climb for one angle asks for it: elsewhere it is no part of the answer.
  const setAngle = setAngleOnly ? angle : 'any';
  const grades = band ? `${band.minDifficultyId}-${band.maxDifficultyId}` : 'all';
  const day = now.toISOString().slice(0, 10);
  return ['new-climbs', 'v1', day, boardType, layoutId, sizeId, sets, setAngle, grades].join(':');
}

async function readNewStep(reader: WeekReader, step: number, band: DifficultyBand | null, page: ListPage) {
  const { target, now, executor } = reader;
  const forEveryone = await readThroughRedis({
    key: newClimbsCacheKey(target, band, now),
    ttlSeconds: NEW_CLIMBS_CACHE_TTL_SECONDS,
    label: 'NewClimbs',
    load: async () => [...rowsOf<NewClimb>(await executor.execute(newClimbsForEveryoneSql(target, band, now)))],
  });
  return rowsOf<ListRow>(await executor.execute(newListSql(reader, step, band, forEveryone, page)));
}

/** Climbs set on the board in the last 30 days, for this climber: at their level, else at every grade. */
export async function readNewList(reader: WeekReader, page: ListPage): Promise<WeekList> {
  const band = reader.grades?.level;
  const atLevel = band ? await readNewStep(reader, 2, band, page) : [];
  const rows = atLevel.length > 0 ? atLevel : await readNewStep(reader, 3, null, page);
  return describeList(rows, reader.grades, band);
}
