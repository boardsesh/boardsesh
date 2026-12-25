import { memo, useMemo } from 'react';
import { useBoardseshGradesActive } from '../../hooks/use-display-grade';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { climbLaterTargetOfTick } from '../../lib/climb-later/climb-later-target';
import { useClimbMenu } from '../climb-actions/ClimbActionsMenu';
import { ClimbLaterRowBookmark } from '../climb-later/ClimbLaterBookmark';
import { LogbookRowView, type LogbookRowViewProps } from './LogbookRowView';
type Props = Omit<
  LogbookRowViewProps,
  'menu' | 'bookmark' | 'boardseshActive' | 'formatGrade' | 'formatGradeByDifficultyId'
> & {
  /** Another climber's logbook: each climb can be saved for later. */
  canSaveForLater?: boolean;
};
export const LogbookRow = memo(function LogbookRow({ canSaveForLater = false, ...props }: Props) {
  const { formatGrade, formatGradeByDifficultyId } = useGradeFormat();
  const boardseshActive = useBoardseshGradesActive();
  const { ascent, onOpenActions } = props;
  const target = useMemo(() => onOpenActions?.(ascent) ?? null, [onOpenActions, ascent]);
  const menu = useClimbMenu(target);
  const saveTarget = useMemo(() => climbLaterTargetOfTick(ascent), [ascent]);
  return (
    <LogbookRowView
      {...props}
      menu={menu}
      bookmark={
        canSaveForLater ? (
          <ClimbLaterRowBookmark
            target={saveTarget}
            source="logbook"
            spokenName={target ? undefined : ascent.climbName}
          />
        ) : undefined
      }
      boardseshActive={boardseshActive}
      formatGrade={formatGrade}
      formatGradeByDifficultyId={formatGradeByDifficultyId}
    />
  );
});
