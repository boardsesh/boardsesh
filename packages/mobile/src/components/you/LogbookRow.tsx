import { LogEntry } from '../attempts/AttemptEntry';
import { useLogMenu } from '../attempts/use-log-menu';
import { memo, useMemo } from 'react';
import { useBoardseshGradesActive } from '../../hooks/use-display-grade';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { climbLaterTargetOfTick } from '../../lib/climb-later/climb-later-target';
import { useClimbMenu } from '../climb-actions/ClimbActionsMenu';
import { useRowBookmark } from '../climb-later/ClimbLaterBookmark';
import { LogbookRowView, type LogbookRowViewProps } from './LogbookRowView';
type Props = Omit<
  LogbookRowViewProps,
  'menu' | 'bookmark' | 'boardseshActive' | 'formatGrade' | 'formatGradeByDifficultyId'
> & {
  /** Another climber's logbook: each climb can be saved for later. */
  canSaveForLater?: boolean;
  /** Whose logbook it is. Nobody gets a bookmark on their own, whatever `canSaveForLater` says. */
  climberId?: string;
};
export const LogbookRow = memo(function LogbookRow({ canSaveForLater = false, climberId, ...props }: Props) {
  const { formatGrade, formatGradeByDifficultyId } = useGradeFormat();
  const boardseshActive = useBoardseshGradesActive();
  const { ascent, onOpenActions } = props;
  const target = useMemo(() => onOpenActions?.(ascent) ?? null, [onOpenActions, ascent]);
  const menu = useLogMenu(useClimbMenu(target), ascent, !!props.onEdit);
  const saveTarget = useMemo(() => climbLaterTargetOfTick(ascent), [ascent]);
  const bookmark = useRowBookmark({
    target: saveTarget,
    source: 'logbook',
    climbName: ascent.climbName,
    climberId,
    isOffered: canSaveForLater,
    hasMenu: target !== null,
  });
  return (
    <>
      <LogbookRowView
        {...props}
        menu={menu}
        bookmark={bookmark}
        boardseshActive={boardseshActive}
        formatGrade={formatGrade}
        formatGradeByDifficultyId={formatGradeByDifficultyId}
      />
      {props.onEdit ? <LogEntry ascent={ascent} hasMenu={menu.rows.length > 0} /> : null}
    </>
  );
});
