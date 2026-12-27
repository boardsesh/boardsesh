import { LogEntry } from '../attempts/AttemptEntry';
import { useLogMenu } from '../attempts/use-log-menu';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { memo, useMemo } from 'react';
import { useBoardseshGradesActive } from '../../hooks/use-display-grade';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { climbLaterTargetOfTick } from '../../lib/climb-later/climb-later-target';
import { useClimbMenu } from '../climb-actions/ClimbActionsMenu';
import { useRowBookmark } from '../climb-later/ClimbLaterBookmark';
import type { LogPictures } from '../climb-videos/use-log-videos';
import type { PlayLogbookRow } from '../climb-videos/use-play-logbook';
import { useRowSocial } from '../climb-videos/use-row-social';
import { useRowVideos } from '../climb-videos/use-row-videos';
import { LogbookRowView, type LogbookRowViewProps } from './LogbookRowView';
type Props = Omit<
  LogbookRowViewProps,
  'menu' | 'bookmark' | 'rowVideos' | 'social' | 'boardseshActive' | 'formatGrade' | 'formatGradeByDifficultyId'
> & {
  /** Another climber's logbook: each climb can be saved for later. */
  canSaveForLater?: boolean;
  /** Whose logbook it is. Nobody gets a bookmark on their own, whatever `canSaveForLater` says. */
  climberId?: string;
  /** Which videos the rows show. The list decides it once for all of them. */
  pictures?: LogPictures;
  /** Their own logbook: plays the videos of a row, and then those of the next. */
  onPlayVideos?: PlayLogbookRow;
  /** View options: how many likes and comments the log has. */
  showSocial?: boolean;
  /** Opens the likes and comments of the log. For the row's menu. */
  onOpenSocial?: (ascent: AscentFeedItem) => void;
};
export const LogbookRow = memo(function LogbookRow({
  canSaveForLater = false,
  climberId,
  pictures = 'off',
  onPlayVideos,
  showSocial = false,
  onOpenSocial,
  ...props
}: Props) {
  const { formatGrade, formatGradeByDifficultyId } = useGradeFormat();
  const boardseshActive = useBoardseshGradesActive();
  const { ascent, onOpenActions } = props;
  const target = useMemo(() => onOpenActions?.(ascent) ?? null, [onOpenActions, ascent]);
  const menu = useLogMenu(useClimbMenu(target), ascent, !!props.onEdit, onOpenSocial);
  const rowVideos = useRowVideos(ascent, { isOwn: !!props.onEdit, pictures, climberId, playOwn: onPlayVideos });
  const social = useRowSocial(ascent, showSocial);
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
        rowVideos={rowVideos}
        social={social}
        boardseshActive={boardseshActive}
        formatGrade={formatGrade}
        formatGradeByDifficultyId={formatGradeByDifficultyId}
      />
      {props.onEdit && menu.rows.length === 0 ? <LogEntry ascent={ascent} /> : null}
    </>
  );
});
