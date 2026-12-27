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

/** `compact` halves the card for the profile's shelf, a second line under the numbers there. */
export type VideoCardSize = 'default' | 'compact';

const LOOK = {
  default: { width: VIDEO_CARD_WIDTH, badge: 22, badgeIcon: 12, emptyIcon: 28 },
  compact: { width: VIDEO_CARD_WIDTH / 2, badge: 14, badgeIcon: 8, emptyIcon: 20 },
} as const satisfies Record<VideoCardSize, Record<string, number>>;

export const videoCardSize = (size: VideoCardSize) => ({
  width: LOOK[size].width,
  height: LOOK[size].width / VIDEO_CARD_ASPECT,
});
export const videoCardBadge = (size: VideoCardSize) => LOOK[size].badge;

export type VideoCardPicture = Pick<ImageProps, 'source' | 'cachePolicy' | 'recyclingKey' | 'onDisplay'> & {
  /** Changes when there is another picture to try, after one that did not load. */
  pictureKey: string;
  onError?: () => void;
  /** People who only posted here never end up in a session replay. */
  isMasked?: boolean;
};

type VideoCardFaceProps = Pick<
  ComponentProps<typeof PressableSurface>,
  'onPress' | 'accessibilityRole' | 'accessibilityLabel' | 'accessibilityHint'
> & {
  size: VideoCardSize;
  /** Null while there is none: a camera stands in for it. */
  picture: VideoCardPicture | null;
  isDimmed?: boolean;
  /** What lies on the corners and at the bottom: `VideoCardCorner` and `VideoCardName`. */
  children?: ReactNode;
};

/** The one card for a video: a portrait picture that opens it, with room in the corners. It never plays by itself. */
export const VideoCardFace = memo(function VideoCardFace({
  size,
  picture,
  isDimmed = false,
  children,
  ...pressable
}: VideoCardFaceProps) {
  const { systemColors } = useTheme();
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const shown = picture !== null && picture.pictureKey !== failedKey ? picture : null;
  return (
    <PressableSurface
      {...pressable}
      style={({ pressed }) => [
        styles.card,
        videoCardSize(size),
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
      // It comes at the size it is shown in, so skip expo-image's resample on the main thread.
      allowDownscaling={false}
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
export function VideoCardName({
  size,
  children,
  avatar,
}: {
  size: VideoCardSize;
  children: string;
  avatar?: ReactNode;
}) {
  return (
    <View
      style={[
        styles.name,
        // The half-size card has no room to spare: its name takes the whole width and a second line.
        { maxWidth: LOOK[size].width - spacing[size === 'compact' ? 1 : 2] * 2 },
        size === 'compact' && styles.nameCompact,
        avatar ? styles.nameWithAvatar : null,
      ]}
    >
      {avatar}
      <Text
        variant="caption2"
        color={iosSystemColors.white}
        numberOfLines={size === 'compact' ? 2 : 1}
        maxFontSizeMultiplier={size === 'compact' ? 1.2 : undefined}
        style={styles.nameText}
      >
        {children}
      </Text>
    </View>
  );
}

const ON_A_PICTURE = 'rgba(0,0,0,0.55)';

const styles = StyleSheet.create({
  card: {
    borderRadius: borderRadius.md,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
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
  nameCompact: { paddingHorizontal: spacing[1], paddingVertical: 1, borderRadius: borderRadius.sm },
  nameWithAvatar: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], paddingStart: 2 },
  nameText: { flexShrink: 1 },
});
