import { memo, useCallback, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { posterOf } from '../../lib/climb-videos/poster';
import type { SessionVideos } from '../../lib/climb-videos/session-videos';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { hapticSelection } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { iosSystemColors } from '../../theme/ios-colors';
import { spacing } from '../../theme/tokens';
import { useVideoWords } from '../climb-videos/use-video-words';
import { VideoCardCorner, VideoCardFace, VideoCardTag } from '../climb-videos/VideoCardFace';
import { Icon } from '../Icon';
import { Text } from '../Text';
import { climbLine } from '../video-compare/climb-line';
import { clockSeconds, formatClock } from '../video-compare/format-clock';
import { useSpokenTime } from '../video-post/use-spoken-time';
import { gradeBadgeColor } from './profile-chart-colors';

/** The same for one video or three and before any still is in, so a card never changes height. */
export const SESSION_VIDEOS_HEIGHT = 220;
const GAP = 2;
const PLAY_DISC = 56;

type SessionVideosViewProps = SessionVideos & {
  onOpen: (video: ShownVideo) => void;
  onPosterError: () => void;
  /** Saves the climb of the large video. */
  bookmark?: ReactNode;
};

/** The videos of a session on its card: the newest large, up to two more beside it, and the large one's climb. */
export const SessionVideosView = memo(function SessionVideosView({
  videos,
  moreCount,
  onOpen,
  onPosterError,
  bookmark,
}: SessionVideosViewProps) {
  const [large, ...small] = videos;
  if (!large) {
    return null;
  }
  const last = videos[videos.length - 1];
  // By id: a cell that goes to another session draws its videos from nothing.
  const renderStill = (video: ShownVideo) => (
    <Still
      key={video.id}
      video={video}
      isLarge={video === large}
      moreCount={video === last ? moreCount : 0}
      onOpen={onOpen}
      onPosterError={onPosterError}
    />
  );
  return (
    <View testID="session-videos">
      <View style={styles.media}>
        <View style={styles.large}>{renderStill(large)}</View>
        {small.length > 0 ? <View style={styles.small}>{small.map(renderStill)}</View> : null}
      </View>
      <View style={styles.caption}>
        <ClimbOf video={large} />
        {bookmark}
      </View>
    </View>
  );
});

type StillProps = Pick<SessionVideosViewProps, 'onOpen' | 'onPosterError'> & {
  video: ShownVideo;
  isLarge: boolean;
  moreCount: number;
};

const Still = memo(function Still({ video, isLarge, moreCount, onOpen, onPosterError }: StillProps) {
  const { t } = useTranslation('feed');
  const { t: tVideo } = useTranslation('video');
  const { formatGrade } = useGradeFormat();
  const spokenTime = useSpokenTime();
  const words = useVideoWords()(video);
  const { id, posterUrl, seconds, stage, climb } = video;
  const open = useCallback(() => {
    hapticSelection();
    onOpen(video);
  }, [onOpen, video]);

  const say = () => {
    const climber = video.climber?.displayName?.trim();
    const name = climb.name ?? tVideo('card.climb');
    if (video.isMine) {
      return t('sessionFeedCard.playYourVideo', { climb: name });
    }
    return climber
      ? t('sessionFeedCard.playVideoBy', { climber, climb: name })
      : t('sessionFeedCard.playVideo', { climb: name });
  };
  const label = [
    say(),
    climbLine(climb, formatGrade, tVideo),
    words?.spoken,
    seconds === null ? null : spokenTime(clockSeconds(seconds) * 1000),
    moreCount > 0 ? t('sessionFeedCard.moreVideos', { count: moreCount }) : null,
  ];
  const isLive = stage.kind === 'live';
  const hasMore = moreCount > 0;
  return (
    <VideoCardFace
      size="default"
      isFilling
      picture={
        posterUrl
          ? {
              pictureKey: posterUrl,
              ...posterOf(id, posterUrl),
              recyclingKey: id,
              isMasked: true,
              onError: onPosterError,
            }
          : null
      }
      isDimmed={!isLive || (hasMore && !isLarge)}
      onPress={open}
      accessibilityRole="button"
      accessibilityLabel={label.filter(Boolean).join(', ')}
      accessibilityHint={tVideo('card.hint')}
    >
      {isLarge && isLive ? (
        <View style={styles.middle} pointerEvents="none">
          <View style={styles.disc}>
            <Icon name="play.fill" size={24} color={iosSystemColors.white} />
          </View>
        </View>
      ) : null}
      {hasMore && isLarge ? (
        <VideoCardTag at="leading" size="default">
          {`+${moreCount}`}
        </VideoCardTag>
      ) : null}
      {hasMore && !isLarge ? (
        <View style={styles.middle} pointerEvents="none">
          <Text variant="title3" color={iosSystemColors.white} maxFontSizeMultiplier={1.5} style={styles.more}>
            {`+${moreCount}`}
          </Text>
        </View>
      ) : null}
      {isLive ? null : <VideoCardCorner at="trailing" size="default" icon="visibility.off" />}
      {isLive && seconds !== null ? (
        <VideoCardTag at="trailing" size="default">
          {formatClock(seconds)}
        </VideoCardTag>
      ) : null}
    </VideoCardFace>
  );
});

/** Which climb the large video is of. Its still says the same to a screen reader. */
function ClimbOf({ video: { climb } }: { video: ShownVideo }) {
  const { t } = useTranslation('feed');
  const { t: tVideo } = useTranslation('video');
  const { formatGrade } = useGradeFormat();
  const { systemColors } = useTheme();
  const grade = climb.difficulty ? (formatGrade(climb.difficulty, climb.boardName) ?? climb.difficulty) : null;
  return (
    <View style={styles.climb} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Text variant="headline" numberOfLines={1} style={styles.name}>
        {climb.name ?? t('sessionFeedCard.unknownClimb')}
      </Text>
      {/* The name gives way, never the grade. */}
      {grade ? (
        <Text variant="headline" style={[styles.grade, { color: gradeBadgeColor(climb.difficulty ?? grade) }]}>
          {grade}
        </Text>
      ) : null}
      <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.angle}>
        {tVideo('compare.angle', { angle: climb.angle })}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // Edge to edge: out over the card's own padding.
  media: {
    flexDirection: 'row',
    gap: GAP,
    height: SESSION_VIDEOS_HEIGHT,
    marginHorizontal: -spacing[4],
    marginTop: spacing[3],
  },
  large: { flex: 2 },
  small: { flex: 1, gap: GAP },
  middle: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  disc: {
    width: PLAY_DISC,
    height: PLAY_DISC,
    borderRadius: PLAY_DISC / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  more: { fontWeight: '700' },
  // As tall as the bookmark, which comes and goes with the saves.
  caption: { flexDirection: 'row', alignItems: 'center', minHeight: 44, marginTop: spacing[1] },
  climb: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  name: { flexShrink: 1 },
  grade: { flexShrink: 0, fontWeight: '700' },
  angle: { flexShrink: 0 },
});
