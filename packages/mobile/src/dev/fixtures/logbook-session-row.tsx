import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { RowWithBookmark, rowBodyBeforeBookmark } from '../../components/climb-later/ClimbLaterBookmarkView';
import { SessionHistoryRowView } from '../../components/session/SessionHistoryRowView';
import { logbookAttemptsText } from '../../components/you/logbook-attempts-label';
import { renderBoardToPlaylistConfig } from '../../lib/playlists/board-details-for-playlist';
import { tickToClimb } from '../../lib/tick-to-climb';
import { renderStoryClimbContent } from '../stories/StoryClimbRow';

/** A climb in a card, as LogbookSessionTickRow draws it, with story board art and no gestures. */
export function StoryLogbookSessionRow({
  ascent,
  groupTries,
  bookmark,
}: {
  ascent: AscentFeedItem;
  groupTries?: number;
  bookmark?: ReactNode;
}) {
  const { t } = useTranslation('you');
  const climb = useMemo(
    () => tickToClimb({ ...ascent, difficultyName: ascent.difficultyName ?? ascent.consensusDifficultyName }),
    [ascent],
  );
  const boardConfig = renderBoardToPlaylistConfig(ascent.boardType, ascent.layoutId, ascent.renderBoard);
  const attempts = logbookAttemptsText(ascent.status, ascent.attemptCount, groupTries, t);
  const detailParts = [attempts.label, ascent.comment.trim() || null].filter((part): part is string => !!part);
  const wrap = (children: ReactNode, style: StyleProp<ViewStyle>) =>
    bookmark ? (
      <RowWithBookmark bookmark={bookmark}>
        <View style={[style, rowBodyBeforeBookmark]}>{children}</View>
      </RowWithBookmark>
    ) : (
      <View style={style}>{children}</View>
    );
  return (
    <SessionHistoryRowView
      status={ascent.status}
      wrap={wrap}
      fallback={{ title: ascent.climbName, subtitle: detailParts.join(' · '), gradeLabel: null, gradeColor: undefined }}
      climbContent={
        climb && boardConfig
          ? renderStoryClimbContent({
              climb,
              boardName: boardConfig.boardName,
              layoutId: boardConfig.layoutId,
              sizeId: boardConfig.sizeId,
              setIds: boardConfig.setIds.join(','),
              angle: ascent.angle,
              subtitleDetailParts: [`${ascent.angle}°`, ...detailParts],
              showAscentStatus: false,
            })
          : undefined
      }
    />
  );
}
