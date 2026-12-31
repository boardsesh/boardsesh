import { useEffectiveClimbStats } from '@boardsesh/board-react';
import { climbStatsKnown, isProjectClimb } from '@boardsesh/play-view';
import type { SessionDetailTick } from '@boardsesh/shared-schema';
import { memo, useMemo, type ComponentProps } from 'react';
import { useBoardseshGradesActive } from '../../hooks/use-display-grade';
import { useGradeFormat } from '../../hooks/use-grade-format';
import {
  ClimbGradeView,
  ClimbListItemContent,
  LiveClimbSubtitle,
  type ClimbRowGradeLeafProps,
  type ClimbRowSubtitleLeafProps,
} from '../ClimbListItemContent';
import { resolveLogbookTickGrade } from '../you/logbook-tick-grade';
import {
  LogbookTickGradeProvider,
  useLogbookTickGrade,
  type LogbookTickRowGrade,
} from '../you/logbook-sessions/logbook-tick-row-leaves';

// Session detail already folds the consensus into difficulty when the climber
// logged no grade. Only a tick without either needs the Boardsesh fallback.
export function useSessionTickGrade(tick: SessionDetailTick): LogbookTickRowGrade {
  const formatters = useGradeFormat();
  const boardseshActive = useBoardseshGradesActive();
  return useMemo(
    () =>
      resolveLogbookTickGrade(
        {
          boardType: tick.boardType,
          difficulty: tick.difficulty ?? null,
          difficultyName: tick.difficultyName ?? null,
          consensusDifficulty: null,
          consensusDifficultyName: null,
          boardseshDifficulty: tick.boardseshDifficulty ?? null,
          boardseshConfidence: tick.boardseshConfidence ?? null,
        },
        boardseshActive && tick.difficulty == null,
        formatters,
      ),
    [tick, boardseshActive, formatters],
  );
}

// A Spraywall attempt can carry a grade before the first send. Keep the
// tick's grade and consult live stats only for the Project marker. Neither
// tick mapper carries a stats angle or a real count: its zero is a placeholder.
const SessionTickGrade = memo(function SessionTickGrade({ climb, boardName, layoutId, angle }: ClimbRowGradeLeafProps) {
  const { gradeLabel, gradeColor } = useLogbookTickGrade();
  const statsKnown = climbStatsKnown(boardName, climb.statsAngle);
  const stats = useEffectiveClimbStats(boardName, layoutId, climb.uuid, angle, {}, { enabled: statsKnown });
  const isProject = isProjectClimb({
    boardName,
    gradeLabel,
    statsKnown,
    isDraft: climb.is_draft,
    ascensionistCount: stats.hasCanonical ? stats.ascensionistCount : undefined,
  });
  return (
    <ClimbGradeView
      label={gradeLabel ?? ''}
      color={gradeColor}
      markedAsMine={false}
      isProject={isProject}
      setAtAngle={null}
      reserveSetAngleLine={false}
    />
  );
});

// Keep live sends, rating and setter on the Session tab. The grade and angle
// belong to the tick, so neither should trigger a lookup in the viewer's logbook.
const SessionTickSubtitle = memo(function SessionTickSubtitle(props: ClimbRowSubtitleLeafProps) {
  return <LiveClimbSubtitle {...props} showCommunityGrade={false} setAtAngle={null} />;
});
const SESSION_TICK_LEAVES = { Grade: SessionTickGrade, Subtitle: SessionTickSubtitle };

type SessionTickClimbContentProps = Omit<ComponentProps<typeof ClimbListItemContent>, 'leaves' | 'showAscentStatus'> & {
  grade: LogbookTickRowGrade;
};

export function SessionTickClimbContent({ grade, ...props }: SessionTickClimbContentProps) {
  return (
    <LogbookTickGradeProvider value={grade}>
      <ClimbListItemContent {...props} showAscentStatus={false} leaves={SESSION_TICK_LEAVES} />
    </LogbookTickGradeProvider>
  );
}
