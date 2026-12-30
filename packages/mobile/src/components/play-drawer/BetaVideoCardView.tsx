import type { BetaLink } from '@boardsesh/shared-schema';
import { isInstagramUrl, isTikTokUrl } from '@boardsesh/shared-schema';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Avatar } from '../Avatar';
import {
  VideoCardCorner,
  VideoCardFace,
  VideoCardName,
  videoCardSize,
  type VideoCardPicture,
  type VideoCardSize,
} from '../climb-videos/VideoCardFace';
import type { IconName } from '../icon-map';

export const { width: BETA_CARD_WIDTH, height: BETA_CARD_HEIGHT } = videoCardSize('default');
export const { width: BETA_CARD_COMPACT_WIDTH, height: BETA_CARD_COMPACT_HEIGHT } = videoCardSize('compact');

export type BetaVideoCardViewProps = {
  onPress: () => void;
  onImageDisplayed?: () => void;
  onImageError?: () => void;
  link: BetaLink;
  /**
   * Crew attribution: the session participant who attached this clip. When set,
   * the card labels the uploader (avatar + name) instead of the original poster's
   * @handle — answering "whose beta is this" on a multi-user session shelf.
   */
  uploaderName?: string | null;
  uploaderAvatarUrl?: string | null;
  size?: VideoCardSize;
  /** Whoever posted it is written under the card, so the picture keeps its bottom corner free. */
  isNamedBelow?: boolean;
};

/** The card of a video on Instagram or TikTok. It opens there, so it is a link. One posted here is a `HostedVideoCard`. */
export const BetaVideoCardView = memo(function BetaVideoCardView({
  onPress,
  onImageDisplayed,
  onImageError,
  link,
  uploaderName,
  uploaderAvatarUrl,
  size = 'default',
  isNamedBelow = false,
}: BetaVideoCardViewProps) {
  const { t } = useTranslation('session');
  const platform = detectPlatform(link.link);
  const username = link.foreign_username?.trim();
  const resolveAccessibilityLabel = () => {
    if (uploaderName) {
      return t('mobile.betaVideos.cardLabelByUploader', { name: uploaderName });
    }
    if (username) {
      return t('mobile.betaVideos.cardLabelWithUser', { username });
    }
    return t('mobile.betaVideos.cardLabel');
  };
  const { thumbnail } = link;
  const picture = useMemo<VideoCardPicture | null>(
    () =>
      thumbnail
        ? {
            pictureKey: thumbnail,
            source: { uri: thumbnail },
            recyclingKey: thumbnail,
            onDisplay: onImageDisplayed,
            onError: onImageError,
          }
        : null,
    [thumbnail, onImageDisplayed, onImageError],
  );
  const renderName = () => {
    if (isNamedBelow) {
      return null;
    }
    if (uploaderName) {
      return (
        <VideoCardName
          size={size}
          avatar={<Avatar uri={uploaderAvatarUrl ?? undefined} name={uploaderName} size={16} />}
        >
          {uploaderName}
        </VideoCardName>
      );
    }
    return username ? <VideoCardName size={size}>{`@${username}`}</VideoCardName> : null;
  };
  return (
    <VideoCardFace
      size={size}
      picture={picture}
      onPress={onPress}
      accessibilityRole="link"
      accessibilityLabel={resolveAccessibilityLabel()}
    >
      {platform ? <VideoCardCorner at="leading" size={size} icon={platform.icon} /> : null}
      {renderName()}
    </VideoCardFace>
  );
});

export function detectPlatform(url: string): { name: 'instagram' | 'tiktok'; icon: IconName } | null {
  if (isInstagramUrl(url)) {
    return { name: 'instagram', icon: 'instagram' };
  }
  if (isTikTokUrl(url)) {
    return { name: 'tiktok', icon: 'tiktok' };
  }
  return null;
}
