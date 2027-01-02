import { memo, useState, type ComponentProps, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Image, type ImageProps } from 'expo-image';
import { PostHogMaskView } from 'posthog-react-native';
import { useTheme } from '../../providers/theme-provider';
import { iosSystemColors } from '../../theme/ios-colors';
import { borderRadius, spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';

export const VIDEO_CARD_WIDTH = 108;
const VIDEO_CARD_ASPECT = 9 / 16;

/**
 * `compact` halves the card for the profile's shelf, a second line under the numbers there.
 * `large` is Home's Fresh beta, where the video is the point of the shelf.
 */
export type VideoCardSize = 'default' | 'compact' | 'large';

const LOOK = {
  default: { width: VIDEO_CARD_WIDTH, badge: 22, badgeIcon: 12, emptyIcon: 28 },
  compact: { width: VIDEO_CARD_WIDTH / 2, badge: 14, badgeIcon: 8, emptyIcon: 20 },
  large: { width: 130, badge: 26, badgeIcon: 14, emptyIcon: 32 },
} as const satisfies Record<VideoCardSize, Record<string, number>>;

export const videoCardSize = (size: VideoCardSize) => ({
  width: LOOK[size].width,
  height: Math.round(LOOK[size].width / VIDEO_CARD_ASPECT),
});
export const videoCardBadge = (size: VideoCardSize) => LOOK[size].badge;

export type VideoCardPicture = Pick<ImageProps, 'source' | 'cachePolicy' | 'recyclingKey' | 'onDisplay'> & {
  /** Changes when there is another picture to try, after one that did not load. */
  pictureKey: string;
  onError?: () => void;
  /** The file has more pixels than its place shows. They go before it is kept in memory, which it shares with the boards. */
  isLargeFile?: boolean;
  /** People who only posted here never end up in a session replay. */
  isMasked?: boolean;
};

type VideoCardFaceProps = Pick<
  ComponentProps<typeof PressableSurface>,
  'onPress' | 'accessibilityRole' | 'accessibilityLabel' | 'accessibilityHint'
> & {
  size: VideoCardSize;
  /** For a card that its page sizes itself. The badges and the words stay those of `size`. */
  width?: number;
  /** Null while there is none: a camera stands in for it. */
  picture: VideoCardPicture | null;
  isDimmed?: boolean;
  /** As large as the room it is given, edge to edge, and not at its own size. */
  isFilling?: boolean;
  /** What lies on the corners and at the bottom: `VideoCardCorner` and `VideoCardName`. */
  children?: ReactNode;
};

/** The one card for a video: a portrait picture that opens it, with room in the corners. It never plays by itself. */
export const VideoCardFace = memo(function VideoCardFace({
  size,
  width,
  picture,
  isDimmed = false,
  isFilling = false,
  children,
  ...pressable
}: VideoCardFaceProps) {
  const { systemColors } = useTheme();
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const ownSize = width === undefined ? videoCardSize(size) : { width, height: width / VIDEO_CARD_ASPECT };
  const shown = picture !== null && picture.pictureKey !== failedKey ? picture : null;
  return (
    <PressableSurface
      {...pressable}
      style={({ pressed }) => [
        styles.card,
        isFilling ? styles.filling : ownSize,
        { backgroundColor: systemColors.fill, borderColor: systemColors.separator },
        pressed && styles.pressed,
      ]}
    >
      {shown ? (
        <Picture key={shown.pictureKey} {...shown} onFailed={setFailedKey} />
      ) : (
        <View style={[styles.picture, styles.empty]}>
          <Icon name="video" size={LOOK[size].emptyIcon} color={systemColors.tertiaryLabel} />
        </View>
      )}
      {isDimmed ? <View style={styles.dim} pointerEvents="none" /> : null}
      {children}
    </PressableSurface>
  );
});

function Picture({
  isMasked = false,
  isLargeFile = false,
  pictureKey,
  onFailed,
  onError,
  ...image
}: VideoCardPicture & { onFailed: (key: string) => void }) {
  const drawn = (
    <Image
      {...image}
      style={styles.picture}
      contentFit="cover"
      transition={150}
      onError={() => {
        onFailed(pictureKey);
        onError?.();
      }}
      accessibilityIgnoresInvertColors
      // Most come at the size they are shown in, so skip expo-image's resample on the main thread. A large one is
      // decoded small: on iOS by `enforceEarlyResizing`, because `allowDownscaling` keeps the full size in memory there.
      allowDownscaling={isLargeFile}
      enforceEarlyResizing={isLargeFile}
    />
  );
  return isMasked ? <PostHogMaskView style={styles.picture}>{drawn}</PostHogMaskView> : drawn;
}

/** A round badge in a top corner. */
export function VideoCardCorner({
  at,
  size,
  icon,
  children,
}: {
  at: 'leading' | 'trailing';
  size: VideoCardSize;
  icon?: IconName;
  children?: ReactNode;
}) {
  const { badge, badgeIcon } = LOOK[size];
  return (
    <View style={[styles.corner, styles[at], { width: badge, height: badge }]}>
      {icon ? <Icon name={icon} size={badgeIcon} color={iosSystemColors.white} /> : children}
    </View>
  );
}

/** A short word in a top corner: how long it is, or the angle it was climbed at. */
export function VideoCardTag({
  at,
  size,
  children,
}: {
  at: 'leading' | 'trailing';
  size: VideoCardSize;
  children: string;
}) {
  return (
    <View style={[styles.corner, styles[at], styles.tag, { minHeight: LOOK[size].badge }]}>
      <Text variant="caption2" numeric color={iosSystemColors.white} numberOfLines={1} maxFontSizeMultiplier={1.2}>
        {children}
      </Text>
    </View>
  );
}

/** Who it is, or which climb, at the bottom. */
export function VideoCardName({ size, children }: { size: VideoCardSize; children: string }) {
  const isCompact = size === 'compact';
  const [cutName, setCutName] = useState<string | null>(null);
  // Only the half-size card takes a second line, and only for a name that can break at a space.
  const lines = isCompact && children.trim().includes(' ') && cutName !== children ? 2 : 1;
  return (
    <View
      style={[
        styles.name,
        // The half-size card has no room to spare: its name is a strip across the whole of it.
        isCompact ? styles.nameCompact : { maxWidth: LOOK[size].width - spacing[2] * 2 },
      ]}
    >
      <Text
        variant="caption2"
        color={iosSystemColors.white}
        numberOfLines={lines}
        // A word that is wider than the card would be cut in two. Then the name stays on one line.
        onTextLayout={
          lines === 2 ? ({ nativeEvent }) => breaksAWord(nativeEvent.lines) && setCutName(children) : undefined
        }
        maxFontSizeMultiplier={isCompact ? 1.2 : undefined}
        style={[styles.nameText, isCompact && styles.nameTextCompact]}
      >
        {children}
      </Text>
    </View>
  );
}

/** A first line that ends inside a word: the phone had no space to break it at. */
const breaksAWord = (lines: readonly { text: string }[]) => lines.length > 1 && !/[\s-]$/.test(lines[0].text);

const ON_A_PICTURE = 'rgba(0,0,0,0.55)';

const styles = StyleSheet.create({
  card: {
    borderRadius: borderRadius.md,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  filling: { flex: 1, borderRadius: 0, borderWidth: 0 },
  pressed: { opacity: 0.85, transform: [{ scale: 0.97 }] },
  picture: { width: '100%', height: '100%' },
  empty: { alignItems: 'center', justifyContent: 'center' },
  dim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.45)' },
  corner: {
    position: 'absolute',
    top: spacing[1],
    borderRadius: borderRadius.full,
    backgroundColor: ON_A_PICTURE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  leading: { start: spacing[1] },
  trailing: { end: spacing[1] },
  tag: { paddingHorizontal: 5 },
  name: {
    position: 'absolute',
    bottom: spacing[1],
    start: spacing[1],
    paddingHorizontal: spacing[2],
    paddingVertical: 2,
    borderRadius: borderRadius.full,
    backgroundColor: ON_A_PICTURE,
  },
  nameCompact: { start: 0, end: 0, bottom: 0, paddingHorizontal: 0, paddingVertical: 1, borderRadius: 0 },
  nameText: { flexShrink: 1 },
  nameTextCompact: { textAlign: 'center' },
});
