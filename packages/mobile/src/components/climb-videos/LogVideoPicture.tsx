import { Image } from 'expo-image';
import { PostHogMaskView } from 'posthog-react-native';
import { memo } from 'react';
import { StyleSheet, View, type ColorValue, type StyleProp, type ViewStyle } from 'react-native';
import { useArchive } from '../../lib/attempts/use-archive';
import type { LogVideo, LogVideos } from '../../lib/climb-videos/log-videos';
import { posterOf } from '../../lib/climb-videos/poster';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { useTheme } from '../../providers/theme-provider';
import { iosSystemColors } from '../../theme/ios-colors';
import { borderRadius } from '../../theme/tokens';
import { AttemptStill } from '../attempts/AttemptStill';
import { Icon } from '../Icon';
import { Text } from '../Text';
import { useOwnStill } from './use-own-still';
import { VideoRing } from './VideoRing';

/** The same at every text size: it is a picture, and the rows beside it line up on it. */
export const LOG_PICTURE = { width: 36, height: 48 } as const;
const EDGE = 1.5;
const DISC = 18;

/** The picture of a posted video: this phone's own while it has the file, then the server's. */
export const PosterCard = memo(function PosterCard({ video: { id, post, posterUrl } }: { video: ShownVideo }) {
  const still = useOwnStill(post);
  const picture = posterUrl ? posterOf(id, posterUrl) : null;
  if (!still && !picture) {
    return null;
  }
  return (
    <PostHogMaskView style={StyleSheet.absoluteFill}>
      <Image
        {...(still ? { source: still, cachePolicy: 'none' } : picture)}
        // Without it a row that scrolled to another log shows the last picture until its own is in.
        recyclingKey={id}
        contentFit="cover"
        // It is made this small already.
        allowDownscaling={false}
        style={StyleSheet.absoluteFill}
      />
    </PostHogMaskView>
  );
});

/** A saved attempt. Its picture is read out of the video itself, one at a time and after the row is drawn. */
function SavedCard({ attempt }: { attempt: Extract<LogVideo, { kind: 'saved' }>['attempt'] }) {
  const archive = useArchive();
  return archive ? <AttemptStill archive={archive} attempt={attempt} isPlain style={styles.still} /> : null;
}

/** What stands in the middle of a single video, or over any of their own that is not live. */
function Mark({ video, isAlone }: { video: LogVideo; isAlone: boolean }) {
  if (video.kind === 'posted' && video.video.stage.kind !== 'live') {
    const { stage, post } = video.video;
    if (stage.kind === 'failed' || stage.kind === 'taken-down') {
      return <Icon name="warning" size={16} maxFontSizeMultiplier={1} color={iosSystemColors.white} />;
    }
    const isBusy = stage.kind === 'almost-live' || stage.kind === 'elsewhere';
    return <VideoRing size={DISC} percent={isBusy ? null : (post?.percent ?? 0)} />;
  }
  if (!isAlone) {
    return null;
  }
  const isPrivate = video.kind === 'saved' && video.isPrivate;
  return (
    <View style={[styles.disc, isPrivate ? null : styles.playDisc]}>
      <Icon
        name={isPrivate ? 'lock' : 'play.fill'}
        size={isPrivate ? 10 : 9}
        maxFontSizeMultiplier={1}
        color={iosSystemColors.white}
      />
    </View>
  );
}

const isDimmed = (video: LogVideo) =>
  video.kind === 'posted' && (video.video.stage.kind === 'failed' || video.video.stage.kind === 'taken-down');

type LogVideoPictureProps = {
  videos: LogVideos;
  /** The colour of the row behind it, which keeps the cards of a stack apart. */
  edgeColor: ColorValue;
  style?: StyleProp<ViewStyle>;
};

/**
 * The picture of a log's videos: the one in front, up to two more peeking out beside it, and how many there are.
 * Drawing only. The row or the button around it says it to a screen reader.
 */
export const LogVideoPicture = memo(function LogVideoPicture({ videos, edgeColor, style }: LogVideoPictureProps) {
  const { systemColors } = useTheme();
  const { front, behind, total, privateCount } = videos;
  const card = { backgroundColor: systemColors.fill, borderColor: edgeColor };
  return (
    <View
      testID="log-videos"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.picture, style]}
    >
      {/* The last one is the furthest back, so it is drawn first. Saved ones stay plain: only the front is worth decoding. */}
      {behind
        .map((video, index) => (
          <View key={index} style={[styles.card, PEEKS[index], card]}>
            {video.kind === 'posted' ? <PosterCard video={video.video} /> : null}
          </View>
        ))
        .reverse()}
      <View style={[styles.card, styles.front, card]}>
        {front.kind === 'posted' ? <PosterCard video={front.video} /> : <SavedCard attempt={front.attempt} />}
        {isDimmed(front) ? <View style={styles.dim} /> : null}
        <Mark video={front} isAlone={total === 1} />
        {total > 1 ? (
          <View style={styles.count}>
            {privateCount === total ? (
              <Icon name="lock" size={9} maxFontSizeMultiplier={1} color={iosSystemColors.white} />
            ) : null}
            <Text variant="caption2" color={iosSystemColors.white} maxFontSizeMultiplier={1} style={styles.number}>
              {total}
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );
});

const PEEKS: readonly ViewStyle[] = [
  { left: -5, top: 2.5, height: 43 },
  { left: -9, top: 5, height: 38 },
];

const styles = StyleSheet.create({
  picture: LOG_PICTURE,
  card: {
    position: 'absolute',
    width: LOG_PICTURE.width,
    borderRadius: borderRadius.md,
    borderWidth: EDGE,
    overflow: 'hidden',
  },
  front: { left: 0, top: 0, height: LOG_PICTURE.height, alignItems: 'center', justifyContent: 'center' },
  still: { width: '100%', height: '100%', borderRadius: 0 },
  dim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(0,0,0,0.55)' },
  disc: {
    width: DISC,
    height: DISC,
    borderRadius: DISC / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  // The triangle is heavier on its left.
  playDisc: { paddingLeft: 1 },
  count: {
    position: 'absolute',
    right: 3 - EDGE,
    bottom: 3 - EDGE,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 4,
    flexDirection: 'row',
    gap: 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.65)',
  },
  number: { fontSize: 11, lineHeight: 14, fontWeight: '600' },
});
