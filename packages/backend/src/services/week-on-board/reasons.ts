import type { WeekOnBoardReason } from '@boardsesh/shared-schema/generated';
import type { FollowedClimbers } from './followed-climbers';
import type { WeekClimb } from './lists';

/** A listed climb's reason, as the API says it. */
export function describeReason(
  { gradeId, ...climb }: WeekClimb,
  isNew: boolean,
  followed: ReadonlyMap<string, FollowedClimbers>,
): WeekOnBoardReason {
  const followedClimbers = followed.get(climb.climbUuid);
  return {
    ...climb,
    isNew,
    grade: gradeId,
    followedClimberCount: followedClimbers?.count ?? 0,
    followedClimbers: followedClimbers?.climbers ?? [],
  };
}
