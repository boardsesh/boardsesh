import { memo, useCallback, useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { posterOf } from '../../lib/climb-videos/poster';
import type { SessionVideos } from '../../lib/climb-videos/session-videos';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { usePosterTries } from '../../lib/climb-videos/use-poster-tries';
import { hapticSelection } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { iosSystemColors } from '../../theme/ios-colors';
import { spacing } from '../../theme/tokens';
import { useVideoWords } from '../climb-videos/use-video-words';
import { VideoCardCorner, VideoCardFace, VideoCardTag } from '../climb-videos/VideoCardFace';
import { Icon } from '../Icon';
import { ProfileGradePill } from '../profile/ProfileGradePill';
import { Text } from '../Text';
import { climbLine } from '../video-compare/climb-line';
import { clockSeconds, formatClock } from '../video-compare/format-clock';
import { useSpokenTime } from '../video-post/use-spoken-time';
import { gradeBadgeColor } from './profile-chart-colors';

/** The same for one video or three and before any still is in, so a card never changes height. */
export const SESSION_VIDEOS_HEIGHT = 220;
/** On a tablet's card, where the other would cut a portrait video down to a strip. */
export const WIDE_SESSION_VIDEOS_HEIGHT = 320;
const WIDE_CARD = 500;
const GAP = 2;
const PLAY_DISC = 56;

type SessionVideosViewProps = SessionVideos & {
  onOpen: (video: ShownVideo) => void;
  /** The still with "+N" on it: the player could not get to the videos of the session's other climbers. */
  onOpenSession: () => void;
  onPosterError: () => void;
  /** Around the line that says which climb the large video is of. Without it the line is only to read. */
  climbButton?: (line: ReactNode) => ReactNode;
  /** Saves the climb of the large video. */
  bookmark?: ReactNode;
};

/** The videos of a session on its card: the newest large, up to two more beside it, and the large one's climb. */
export const SessionVideosView = memo(function SessionVideosView({
  videos,
  largePosterUrl,
  moreCount,
  onOpen,
  onOpenSession,
  onPosterError,
  climbButton,
  bookmark,
}: SessionVideosViewProps) {
  const { mediaRef, isWide, onLayout } = useIsWide();
  const [large, ...small] = videos;
  if (!large) {
    return null;
  }
  // By id: a cell that goes to another session draws its videos from nothing.
  return (
    <View testID="session-videos">
      <View
        testID="session-videos-media"
        ref={mediaRef}
        style={[styles.media, isWide && styles.wideMedia]}
        onLayout={onLayout}
      >
        <View style={styles.large}>
          <Still
            key={large.id}
            video={large}
            largeUrl={largePosterUrl}
            isLarge
            moreCount={small.length === 0 ? moreCount : 0}
            onOpen={onOpen}
            onPosterError={onPosterError}
          />
        </View>
        {small.length > 0 ? (
          <View style={styles.small}>
            {small.map((video, place) => (
              <Still
                key={video.id}
                video={video}
                moreCount={place === small.length - 1 ? moreCount : 0}
                onOpen={onOpen}
                onOpenSession={onOpenSession}
                onPosterError={onPosterError}
              />
            ))}
          </View>
        ) : null}
      </View>
      <View style={styles.caption}>
        <View style={styles.climbSlot}>
          {climbButton ? climbButton(<ClimbOf video={large} />) : <ClimbOf video={large} />}
        </View>
        {bookmark}
      </View>
    </View>
  );
});

/** Measured before the first frame is drawn, so the card has its height from the start. */
function useIsWide() {
  const mediaRef = useRef<ComponentRef<typeof View>>(null);
  const [isWide, setIsWide] = useState(false);
  useLayoutEffect(() => setIsWide((mediaRef.current?.getBoundingClientRect().width ?? 0) > WIDE_CARD), []);
  const onLayout = useCallback(
    ({ nativeEvent }: LayoutChangeEvent) => setIsWide(nativeEvent.layout.width > WIDE_CARD),
    [],
  );
  return { mediaRef, isWide, onLayout };
}

type StillProps = Pick<SessionVideosViewProps, 'onOpen' | 'onPosterError'> & {
  video: ShownVideo;
  isLarge?: boolean;
  /** The cover in full size, for the large one. */
  largeUrl?: string | null;
  moreCount: number;
  /** For a small one that says how many more there are. The large one always plays. */
  onOpenSession?: () => void;
};

const Still = memo(function Still({
  video,
  isLarge = false,
  largeUrl = null,
  moreCount,
  onOpen,
  onOpenSession,
  onPosterError,
}: StillProps) {
  const { t } = useTranslation('feed');
  const { t: tVideo } = useTranslation('video');
  const { formatGrade } = useGradeFormat();
  const spokenTime = useSpokenTime();
  const words = useVideoWords()(video);
  const { id, seconds, stage, climb } = video;
  // The two covers are two pictures, so each has its own place in the cache.
  const cover = largeUrl ?? video.posterUrl;
  const coverId = largeUrl ? `${id}-large` : id;
  const { tryCount, fail } = usePosterTries(cover);
  const handleError = useCallback(() => {
    fail();
    onPosterError();
  }, [fail, onPosterError]);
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
  const opensSession = hasMore && onOpenSession !== undefined;
  return (
    <VideoCardFace
      size="default"
      isFilling
      picture={
        cover
          ? {
              pictureKey: `${tryCount} ${cover}`,
              ...posterOf(coverId, cover),
              recyclingKey: id,
              isMasked: true,
              onError: handleError,
            }
          : null
      }
      isDimmed={!isLive || opensSession}
      onPress={opensSession ? onOpenSession : open}
      accessibilityRole="button"
      accessibilityLabel={
        opensSession ? t('sessionFeedCard.moreVideos', { count: moreCount }) : label.filter(Boolean).join(', ')
      }
      accessibilityHint={opensSession ? t('sessionFeedCard.openHint') : tVideo('card.hint')}
    >
      {isLarge && isLive ? (
        <View style={styles.middle} pointerEvents="none">
          <View style={styles.disc}>
            <Icon name="play.fill" size={24} color={iosSystemColors.white} />
          </View>
        </View>
      ) : null}
      {hasMore && !opensSession ? (
        <VideoCardTag at="leading" size="default">
          {`+${moreCount}`}
        </VideoCardTag>
      ) : null}
      {opensSession ? (
        <View style={styles.middle} pointerEvents="none">
          <Text variant="title3" color={iosSystemColors.white} maxFontSizeMultiplier={1.5} style={styles.more}>
            {`+${moreCount}`}
          </Text>
        </View>
      ) : null}
      {isLive || opensSession ? null : <VideoCardCorner at="trailing" size="default" icon="visibility.off" />}
      {isLive && !opensSession && seconds !== null ? (
        <VideoCardTag at="trailing" size="default">
          {formatClock(seconds)}
        </VideoCardTag>
      ) : null}
    </VideoCardFace>
  );
});

/** Which climb the large video is of. Its still, and the button around this, say it to a screen reader. */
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
        <ProfileGradePill grade={grade} color={gradeBadgeColor(climb.difficulty ?? grade)} isOnTextLine />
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
  wideMedia: { height: WIDE_SESSION_VIDEOS_HEIGHT },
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
  // Outside the climb's menu, which has a view of its own: the bookmark stands at the edge and a long name gives way.
  climbSlot: { flex: 1, minWidth: 0 },
  climb: { flexGrow: 1, flexShrink: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  name: { flexShrink: 1 },
  angle: { flexShrink: 0 },
});
