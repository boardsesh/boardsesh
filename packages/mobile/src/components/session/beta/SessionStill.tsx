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

type VideoStillProps = {
  item: SessionVideoItem;
  onOpen: (video: ShownVideo) => void;
  onPosterError: () => void;
  style: StyleProp<ViewStyle>;
};

/** A video posted here, as large as its page wants it. It plays in our own player. */
export const SessionVideoStill = memo(function SessionVideoStill({
  item: { video, largePosterUrl },
  onOpen,
  onPosterError,
  style,
}: VideoStillProps) {
  const { t } = useTranslation('video');
  const label = usePlayLabel()(video);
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
        size="large"
        isFilling
        picture={picture}
        isDimmed={words !== null}
        onPress={open}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={t('card.hint')}
      >
        {words ? (
          <Pill icon="visibility.off">{words.short}</Pill>
        ) : (
          <Pill icon="play.fill">{seconds === null ? null : formatClock(seconds)}</Pill>
        )}
      </VideoCardFace>
    </View>
  );
});

const PLATFORM_NAMES = { instagram: 'Instagram', tiktok: 'TikTok' } as const;

/** A video on Instagram or TikTok. It opens there. */
export const SessionLinkStill = memo(function SessionLinkStill({
  link,
  label,
  onOpen,
  style,
}: {
  link: BetaLink;
  label: string;
  onOpen: (link: BetaLink) => void;
  style: StyleProp<ViewStyle>;
}) {
  const platform = detectPlatform(link.link);
  const { thumbnail } = link;
  const picture = useMemo<VideoCardPicture | null>(
    () => (thumbnail ? { pictureKey: thumbnail, source: { uri: thumbnail }, recyclingKey: thumbnail } : null),
    [thumbnail],
  );
  const open = useCallback(() => onOpen(link), [onOpen, link]);
  return (
    <View style={[styles.still, style]}>
      <VideoCardFace
        size="large"
        isFilling
        picture={picture}
        onPress={open}
        accessibilityRole="link"
        accessibilityLabel={[label, platform && PLATFORM_NAMES[platform.name]].filter(Boolean).join(', ')}
      >
        {platform ? <Pill icon={platform.icon}>{PLATFORM_NAMES[platform.name]}</Pill> : null}
      </VideoCardFace>
    </View>
  );
});

const styles = StyleSheet.create({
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
