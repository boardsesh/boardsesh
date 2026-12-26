import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { RowWithBookmark, rowBodyBeforeBookmark } from '../../components/climb-later/ClimbLaterBookmarkView';
import { SessionHistoryRowView } from '../../components/session/SessionHistoryRowView';
import { logbookAttemptsText } from '../../components/you/logbook-attempts-label';
import { renderBoardToPlaylistConfig } from '../../lib/playlists/board-details-for-playlist';
import { tickToClimb } from '../../lib/tick-to-climb';
import type { LogVideos } from '../../lib/climb-videos/log-videos';
import { renderStoryClimbContent, StoryLogPictureContext } from '../stories/StoryClimbRow';
import { StoryLogVideos } from '../stories/StoryLogVideos';

/** A climb in a card, as LogbookSessionTickRow draws it, with story board art and no gestures. */
export function StoryLogbookSessionRow({
  ascent,
  groupTries,
  bookmark,
  videos,
  social = null,
}: {
  ascent: AscentFeedItem;
  groupTries?: number;
  bookmark?: ReactNode;
  /** The videos on this log. */
  videos?: LogVideos;
  /** "2 likes · 1 comment". */
  social?: string | null;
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
  const row = (
    <SessionHistoryRowView
      status={ascent.status}
      wrap={wrap}
      fallback={{
        title: ascent.climbName,
        subtitle: detailParts.join(' · '),
        social,
        gradeLabel: null,
        gradeColor: undefined,
      }}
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
              subtitleWhole: social,
              showAscentStatus: false,
            })
          : undefined
      }
    />
  );
  return videos ? (
    <StoryLogPictureContext value={<StoryLogVideos videos={videos} isOnCard />}>{row}</StoryLogPictureContext>
  ) : (
    row
  );
}
