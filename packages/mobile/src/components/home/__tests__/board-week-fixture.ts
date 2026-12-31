import type { WeekOnBoardClimbResult, WeekOnBoardListResult } from '@boardsesh/graphql/operations/week-on-board';

export function weekRow(uuid: string, reason: Partial<WeekOnBoardClimbResult['reason']> = {}): WeekOnBoardClimbResult {
  return {
    climb: {
      uuid,
      layoutId: 1,
      boardType: 'kilter',
      setter_username: 'setter',
      name: `Climb ${uuid}`,
      description: '',
      frames: 'p1r1',
      angle: 30,
      statsAngle: 30,
      ascensionist_count: 9,
      difficulty: '6c/V5',
      quality_average: '3',
      stars: 3,
      difficulty_error: '0',
    } as WeekOnBoardClimbResult['climb'],
    reason: {
      climbUuid: uuid,
      isNew: false,
      countKind: 'CLIMBERS',
      count: 9,
      usualCount: 2,
      sends: 4,
      firstAscentAt: null,
      topAngle: 30,
      grade: 20,
      gradeSource: 'CATALOGUE',
      tag: null,
      isSetterFollowed: false,
      followedClimberCount: 0,
      followedClimbers: [],
      ...reason,
    },
  };
}

export function weekList(
  climbs: WeekOnBoardClimbResult[],
  step: WeekOnBoardListResult['step'] = 'WEEK_AT_LEVEL',
): WeekOnBoardListResult {
  return { step: climbs.length > 0 ? step : null, grades: null, totalCount: climbs.length, climbs };
}
