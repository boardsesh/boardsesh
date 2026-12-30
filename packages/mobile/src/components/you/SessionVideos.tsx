import { useQueryClient } from '@tanstack/react-query';
import type { SessionFeedTickHighlight } from '@boardsesh/shared-schema';
import { memo, useCallback, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet } from 'react-native';
import { climbLaterTargetOfTick } from '../../lib/climb-later/climb-later-target';
import { renewOldPosters } from '../../lib/climb-videos/crew-posters';
import type { SessionVideos as VideosOfSession } from '../../lib/climb-videos/session-videos';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { hapticLight } from '../../lib/haptics';
import { openClimbInPlayDrawer } from '../../lib/open-climb-in-play-drawer';
import { renderBoardToPlaylistConfig } from '../../lib/playlists/board-details-for-playlist';
import { describeTickRow } from '../../lib/playlists/use-tick-list-activation';
import { useScopedRouter } from '../../lib/routing/scoped-navigation';
import { useDrawerHost } from '../../providers/drawer-host-provider';
import { ClimbActionsPressable } from '../climb-actions/ClimbActionsPressable';
import { ClimbLaterCardBookmark } from '../climb-later/ClimbLaterBookmark';
import { openVideo } from '../video-player/open-video';
import { useVideoClimb } from '../video-player/use-video-climb';
import { SessionVideosView } from './SessionVideosView';

type SessionVideosProps = VideosOfSession & {
  /** Often the climb of the large video. Its holds came with the feed, so nothing has to be looked up then. */
  hardestSend: SessionFeedTickHighlight | null;
  onOpenSession: () => void;
};

const NOT_GIVEN = {};

/** The whole climb of a video, when that is the session's hardest send at the angle of the video. */
function givenBy(tick: SessionFeedTickHighlight | null, { climb }: ShownVideo) {
  if (tick?.climbUuid !== climb.uuid || tick.boardType !== climb.boardName || tick.angle !== climb.angle) {
    return NOT_GIVEN;
  }
  const described = describeTickRow(tick);
  return described.climb && described.board ? { climb: described.climb, board: described.board } : NOT_GIVEN;
}

/** The videos on a session's card. A tap plays that one. Swipes go through the session's, then its climber's others. */
export const SessionVideos = memo(function SessionVideos({
  videos,
  largePosterUrl,
  moreCount,
  hardestSend,
  onOpenSession,
}: SessionVideosProps) {
  const client = useQueryClient();
  const open = useCallback(
    (video: ShownVideo) =>
      openVideo({
        video,
        list: video.climber ? { videos, from: { kind: 'climber', userId: video.climber.id } } : undefined,
        source: 'feed_card',
      }),
    [videos],
  );
  const renewPosters = useCallback(() => renewOldPosters(client), [client]);

  const [large] = videos;
  const saveTarget = useMemo(
    () =>
      large
        ? climbLaterTargetOfTick({
            boardType: large.climb.boardName,
            climbUuid: large.climb.uuid,
            climbName: large.climb.name,
            angle: large.climb.angle,
            isMirror: large.climb.isMirror,
          })
        : null,
    [large],
  );
  if (!large) {
    return null;
  }
  return (
    <SessionVideosView
      videos={videos}
      largePosterUrl={largePosterUrl}
      moreCount={moreCount}
      onOpen={open}
      onOpenSession={onOpenSession}
      onPosterError={renewPosters}
      climbButton={(line) => (
        <ClimbButton video={large} hardestSend={hardestSend}>
          {line}
        </ClimbButton>
      )}
      bookmark={
        large.climb.name && saveTarget ? (
          <ClimbLaterCardBookmark
            target={saveTarget}
            source="feed"
            climberId={large.climber?.id}
            climbName={large.climb.name}
          />
        ) : null
      }
    />
  );
});

/** The climb of the large video. A tap opens it and holding it has the climb's menu, as on the hardest send. */
function ClimbButton({
  video,
  hardestSend,
  children,
}: Pick<SessionVideosProps, 'hardestSend'> & { video: ShownVideo; children: ReactNode }) {
  const { t } = useTranslation('feed');
  const router = useScopedRouter();
  const { openPlayDrawer, getClimbActions } = useDrawerHost();
  const { boardName, uuid, layoutId, angle, name } = video.climb;
  const known = useVideoClimb(
    video.climb,
    useMemo(() => givenBy(hardestSend, video), [hardestSend, video]),
    true,
  );
  const target = useMemo(() => known && getClimbActions(known.climb, known.board), [known, getClimbActions]);
  // The climb's own page looks it up, for one that this phone doesn't have yet.
  const page = layoutId === null ? null : renderBoardToPlaylistConfig(boardName, layoutId, null);
  if (!known && !page) {
    return children;
  }
  const openClimb = () => {
    hapticLight();
    if (known) {
      openClimbInPlayDrawer(
        { kind: 'climb', climb: known.climb, boardConfig: known.board },
        { openPlayDrawer, router },
      );
    } else if (page) {
      openClimbInPlayDrawer(
        {
          kind: 'ref',
          climbUuid: uuid,
          boardType: boardName,
          layoutId: page.layoutId,
          sizeId: page.sizeId,
          setIds: page.setIds.join(','),
          angle,
        },
        { openPlayDrawer, router },
      );
    }
  };
  return (
    <ClimbActionsPressable
      target={target}
      onPress={openClimb}
      style={styles.climb}
      accessibilityLabel={t('sessionFeedCard.openHardestClimb', { climb: name ?? t('sessionFeedCard.unknownClimb') })}
    >
      {children}
    </ClimbActionsPressable>
  );
}

const styles = StyleSheet.create({ climb: { minHeight: 44, justifyContent: 'center' } });
