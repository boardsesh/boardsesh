import { getGradeColor } from '@boardsesh/board-constants/grade-colors';
import { useEffectiveClimbStats } from '@boardsesh/board-react';
import { climbStatsKnown, isProjectClimb } from '@boardsesh/play-view';
import type { BoardName } from '@boardsesh/shared-schema';
import { memo } from 'react';
import { useGradeFormat } from '../../../hooks/use-grade-format';
import { ProfileGradePill } from '../../profile/ProfileGradePill';
import { ProjectChip } from '../../ProjectChip';
import type { GradedTick } from '../page/session-standing';

/** The grade on its colour. Nothing for a climb that nobody has graded. */
export function ClimbRowGrade({ graded: { gradeName, tick } }: { graded: GradedTick }) {
  const { formatGrade } = useGradeFormat();
  const grade = formatGrade(gradeName, tick.boardType);
  return grade ? <ProfileGradePill grade={grade} color={getGradeColor(gradeName)} /> : null;
}

/** The same, but a climb on a Spraywall that nobody has sent yet says that it is a project. */
export const LiveClimbRowGrade = memo(function LiveClimbRowGrade({ graded }: { graded: GradedTick }) {
  const { gradeName, tick } = graded;
  const { formatGrade } = useGradeFormat();
  const boardName = tick.boardType as BoardName;
  const layoutId = tick.layoutId ?? 0;
  // A log only carries the grade. Whether anybody ever sent the climb is known for a Spraywall alone.
  const statsKnown = climbStatsKnown(boardName, null);
  const stats = useEffectiveClimbStats(boardName, layoutId, tick.climbUuid, tick.angle, {}, { enabled: statsKnown });
  const gradeLabel = formatGrade(gradeName, boardName);
  const isProject = isProjectClimb({
    boardName,
    gradeLabel,
    statsKnown,
    ascensionistCount: stats.hasCanonical ? stats.ascensionistCount : undefined,
  });
  return isProject ? <ProjectChip grade={gradeLabel ?? ''} /> : <ClimbRowGrade graded={graded} />;
});
