import { memo, useCallback, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { posterOf } from '../../../lib/climb-videos/poster';
import type { SessionVideoItem } from '../../../lib/climb-videos/session-page-videos';
import { usePosterTries } from '../../../lib/climb-videos/use-poster-tries';
import type { ShownVideo } from '../../../lib/climb-videos/shown-video';
import type { BetaLink } from '../../../lib/beta-video-url';
import { hapticSelection } from '../../../lib/haptics';
import { iosSystemColors } from '../../../theme/ios-colors';
import { borderRadius, spacing } from '../../../theme/tokens';
import { usePlayLabel } from '../../climb-videos/use-play-label';
import { useVideoWords } from '../../climb-videos/use-video-words';
import { VideoCardFace, type VideoCardPicture } from '../../climb-videos/VideoCardFace';
import { Icon } from '../../Icon';
import type { IconName } from '../../icon-map';
import { detectPlatform } from '../../play-drawer/BetaVideoCardView';
import { Text } from '../../Text';
import { formatClock } from '../../video-compare/format-clock';

/** What a still beside a climb has room for. */
function Badge({ icon, more }: { icon: IconName; more: number }) {
  return (
    <View style={styles.badge} pointerEvents="none">
      {more > 0 ? (
        <Text variant="caption2" emphasized numeric color={iosSystemColors.white} maxFontSizeMultiplier={1.2}>
          {`+${more}`}
        </Text>
      ) : (
        <Icon name={icon} size={11} color={iosSystemColors.white} />
      )}
    </View>
  );
}

/** The words at the bottom of a still: how long it is, or where it opens. */
function Pill({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <View style={styles.pill} pointerEvents="none">
      <Icon name={icon} size={12} color={iosSystemColors.white} />
      {children ? (
        <Text
          variant="caption1"
          emphasized
          numeric
          color={iosSystemColors.white}
          numberOfLines={1}
          maxFontSizeMultiplier={1.5}
        >
          {children}
        </Text>
      ) : null}
    </View>
  );
}

type StillSize = {
  /** Beside its climb, with a badge in place of the words. */
  isSmall?: boolean;
  /** How many others of its climb there is no room for. The small badge says it. */
  more?: number;
};

/** The badge in words, after what the still itself says. */
function useLabelWithMore(label: string, more: number): string {
  const { t } = useTranslation('feed');
  return more > 0 ? `${label}, ${t('sessionFeedCard.moreVideos', { count: more })}` : label;
}

type VideoStillProps = StillSize & {
  item: SessionVideoItem;
  onOpen: (video: ShownVideo) => void;
  onPosterError: () => void;
  style: StyleProp<ViewStyle>;
};

/** A video posted here, as large as its page wants it. It plays in our own player. */
export const SessionVideoStill = memo(function SessionVideoStill({
  item,
  isSmall = false,
  more = 0,
  onOpen,
  onPosterError,
  style,
}: VideoStillProps) {
  const { t } = useTranslation('video');
  const { video } = item;
  const largePosterUrl = isSmall ? null : item.largePosterUrl;
  const label = useLabelWithMore(usePlayLabel()(video), more);
  const words = useVideoWords()(video);
  const { id, seconds, posterUrl } = video;
  // The two covers are two pictures, so each has its own place in the cache.
  const cover = largePosterUrl ?? posterUrl;
  const coverId = largePosterUrl ? `${id}-large` : id;
  const { tryCount, fail } = usePosterTries(cover);
  const handleError = useCallback(() => {
    fail();
    onPosterError();
  }, [fail, onPosterError]);
  const picture = useMemo<VideoCardPicture | null>(
    () =>
      cover
        ? {
            pictureKey: `${tryCount} ${cover}`,
            ...posterOf(coverId, cover),
            recyclingKey: id,
            isMasked: true,
            isLargeFile: largePosterUrl !== null,
            onError: handleError,
          }
        : null,
    [cover, coverId, id, largePosterUrl, tryCount, handleError],
  );
  const open = useCallback(() => {
    hapticSelection();
    onOpen(video);
  }, [onOpen, video]);
  return (
    <View style={[styles.still, style]}>
      <VideoCardFace
        size={isSmall ? 'compact' : 'large'}
        isFilling
        picture={picture}
        isDimmed={words !== null}
        onPress={open}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={t('card.hint')}
      >
        {isSmall ? <Badge icon={words ? 'visibility.off' : 'play.fill'} more={more} /> : null}
        {!isSmall && words ? <Pill icon="visibility.off">{words.short}</Pill> : null}
        {!isSmall && !words ? <Pill icon="play.fill">{seconds === null ? null : formatClock(seconds)}</Pill> : null}
      </VideoCardFace>
    </View>
  );
});

const PLATFORM_NAMES = { instagram: 'Instagram', tiktok: 'TikTok' } as const;

/** A video on Instagram or TikTok. It opens there. */
export const SessionLinkStill = memo(function SessionLinkStill({
  link,
  label,
  isSmall = false,
  more = 0,
  onOpen,
  style,
}: StillSize & {
  link: BetaLink;
  label: string;
  onOpen: (link: BetaLink) => void;
  style: StyleProp<ViewStyle>;
}) {
  const platform = detectPlatform(link.link);
  const { thumbnail } = link;
  const spoken = useLabelWithMore([label, platform && PLATFORM_NAMES[platform.name]].filter(Boolean).join(', '), more);
  const picture = useMemo<VideoCardPicture | null>(
    () => (thumbnail ? { pictureKey: thumbnail, source: { uri: thumbnail }, recyclingKey: thumbnail } : null),
    [thumbnail],
  );
  const open = useCallback(() => onOpen(link), [onOpen, link]);
  return (
    <View style={[styles.still, style]}>
      <VideoCardFace
        size={isSmall ? 'compact' : 'large'}
        isFilling
        picture={picture}
        onPress={open}
        accessibilityRole="link"
        accessibilityLabel={spoken}
      >
        {platform && isSmall ? <Badge icon={platform.icon} more={more} /> : null}
        {platform && !isSmall ? <Pill icon={platform.icon}>{PLATFORM_NAMES[platform.name]}</Pill> : null}
      </VideoCardFace>
    </View>
  );
});

const BADGE_SIZE = 22;

const styles = StyleSheet.create({
  badge: {
    position: 'absolute',
    end: spacing[1],
    bottom: spacing[1],
    minWidth: BADGE_SIZE,
    height: BADGE_SIZE,
    borderRadius: BADGE_SIZE / 2,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  still: { overflow: 'hidden', borderRadius: borderRadius.xl, borderCurve: 'continuous' },
  pill: {
    position: 'absolute',
    start: spacing[2],
    bottom: spacing[2],
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 26,
    paddingHorizontal: 9,
    borderRadius: borderRadius.full,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
});
