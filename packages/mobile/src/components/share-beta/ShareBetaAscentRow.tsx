import { memo } from 'react';
import { tickTimeMs } from '@boardsesh/profile-stats';
import { useBoardseshGradesActive } from '../../hooks/use-display-grade';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { useTranslation } from 'react-i18next';
import { renderBoardToPlaylistConfig } from '../../lib/playlists/board-details-for-playlist';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { ShareBetaAscentRowView, type ShareBetaAscentRowViewProps } from './ShareBetaAscentRowView';
export const ShareBetaAscentRow = memo(function ShareBetaAscentRow(
  props: Omit<
    ShareBetaAscentRowViewProps,
    'thumbnail' | 'relativeTime' | 'boardseshActive' | 'formatGrade' | 'formatGradeByDifficultyId'
  >,
) {
  const { ascent } = props;
  const { i18n } = useTranslation('session');
  const { formatGrade, formatGradeByDifficultyId } = useGradeFormat();
  const boardseshActive = useBoardseshGradesActive();
  const config = ascent.frames
    ? renderBoardToPlaylistConfig(ascent.boardType, ascent.layoutId, ascent.renderBoard)
    : null;
  return (
    <ShareBetaAscentRowView
      {...props}
      boardseshActive={boardseshActive}
      formatGrade={formatGrade}
      formatGradeByDifficultyId={formatGradeByDifficultyId}
      relativeTime={new Date(tickTimeMs(ascent.climbedAt)).toLocaleString(i18n?.resolvedLanguage, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })}
      thumbnail={
        config && ascent.frames ? (
          <ClimbListThumbnail
            frames={ascent.frames}
            boardName={config.boardName}
            layoutId={config.layoutId}
            sizeId={config.sizeId}
            setIds={config.setIds.join(',')}
            mirrored={ascent.isMirror}
            size={{ width: 60, height: 76 }}
          />
        ) : undefined
      }
    />
  );
});
