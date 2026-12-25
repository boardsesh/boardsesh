import { memo, useCallback, useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Button } from '../Button';
import { Icon } from '../Icon';
import { SHELF_HEADER_CONTENT_GAP, ShelfHeader } from '../ShelfHeader';
import { Text } from '../Text';
import { useVideoFeed } from '../climb-videos/use-video-feed';
import { BETA_CARD_HEIGHT, BETA_CARD_WIDTH } from '../play-drawer/BetaVideoCard';
import { openVideo } from '../video-player/open-video';
import { isLinkHidden } from '../../lib/climb-videos/gone-videos';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { useGoneVideos } from '../../lib/climb-videos/use-gone-videos';
import { useScopedRouter as useRouter } from '../../lib/routing/scoped-navigation';
import { useRecentBetaLinks } from '../../lib/graphql/hooks';
import { openClimbInPlayDrawer } from '../../lib/open-climb-in-play-drawer';
import { hapticLight } from '../../lib/haptics';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import { useDrawerHost } from '../../providers/drawer-host-provider';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { HOME_BETA_ITEM_HEIGHT, HomeBetaShelf, type HomeBetaClimb, type HomeBetaItem } from './HomeBetaShelf';
import { useLinksFirst } from './use-links-first';

// One page, never more: the shelf is a glance, not a feed.
const RECENT_BETA_LIMIT = 20;
const NO_VIDEOS: readonly ShownVideo[] = [];
const SKELETON_KEYS = ['beta-skeleton-1', 'beta-skeleton-2', 'beta-skeleton-3'];

/** The player goes first, and there is no other one under it to close. */
const leaveClimb = (push: () => void) => push();

type HomeBetaSectionProps = {
  /** Home's selected board; the shelf keeps to its board type and layout. Null is every board. */
  boardType: string | null;
  layoutId: number | null;
  /** Which videos come first goes by it. Only the feed asks for it. */
  angle?: number;
  /** False until Home's scope has settled, so a cold start asks once, for the right board. */
  enabled: boolean;
};

/**
 * "Fresh beta": the newest community beta videos, as a horizontal shelf. Each card
 * opens the video; the climb name under it opens the climb.
 *
 * Where there is a feed of videos posted here for this board, their cards come
 * first and Watch all opens the player on them (docs/product/video-feed.md). The
 * shelf is then on by default (`FreshBetaGate`); otherwise a climber switches it on.
 *
 * Network only. Offline it says so and asks for nothing; the links are one page
 * of at most 20, and the videos one of 10.
 */
export const HomeBetaSection = memo(function HomeBetaSection({
  boardType,
  layoutId,
  angle,
  enabled,
}: HomeBetaSectionProps) {
  const { t } = useTranslation('feed');
  const { t: tCommon } = useTranslation('common');
  const { systemColors } = useTheme();
  const router = useRouter();
  const { openPlayDrawer } = useDrawerHost();
  const query = useRecentBetaLinks(RECENT_BETA_LIMIT, boardType, layoutId, enabled);
  const offline = useOfflineQueryState(query);
  const gone = useGoneVideos();
  const { data: recent, refetch } = query;
  const { feed: started, isWaiting } = useVideoFeed({ boardType, layoutId, angle }, enabled);
  const posted = started?.videos ?? NO_VIDEOS;
  const [first] = posted;
  const links = useMemo(() => (recent ?? []).filter(({ betaLink }) => !isLinkHidden(gone, betaLink)), [recent, gone]);
  const linksFirst = useLinksFirst(`${boardType} ${layoutId} ${angle}`, {
    isWaiting,
    hasVideos: first !== undefined,
    hasLinks: enabled && links.length > 0,
  });
  const items = useMemo<HomeBetaItem[]>(() => {
    const videoCards = posted.map((video) => ({ kind: 'video' as const, video }));
    const linkCards = links.map((video) => ({ kind: 'link' as const, video }));
    return linksFirst ? [...linkCards, ...videoCards] : [...videoCards, ...linkCards];
  }, [posted, links, linksFirst]);
  const handleRetry = useCallback(() => {
    void refetch();
  }, [refetch]);

  const openPosted = useCallback(
    (video: ShownVideo) => {
      if (started) {
        const { videos, feed } = started;
        openVideo({ video, list: { videos, from: { kind: 'feed', feed } }, leaveClimb });
      }
    },
    [started],
  );
  const watchAll = useMemo(
    () => (first ? { label: t('mobile.home.sections.beta.watchAll'), onPress: () => openPosted(first) } : undefined),
    [first, openPosted, t],
  );
  const openClimb = useCallback(
    (climb: HomeBetaClimb) => {
      hapticLight();
      openClimbInPlayDrawer({ kind: 'ref', ...climb }, { openPlayDrawer, router });
    },
    [openPlayDrawer, router],
  );

  // The videos posted here are of every layout of this type of board, not only of theirs.
  const title = boardType && !first ? t('mobile.home.sections.beta.titleBoard') : t('mobile.home.sections.beta.title');
  const blockedOffline = offline.isBlocked && (offline.reason === 'offline' || offline.reason === 'offline_mode');
  const shelf = <HomeBetaShelf items={items} onOpenVideo={openPosted} onOpenClimb={openClimb} />;

  let body;
  if (first) {
    // The links come in after them, or not at all.
    body = shelf;
  } else if (blockedOffline) {
    body = (
      <StateRow icon="offline.unavailable">
        {offline.reason === 'offline_mode'
          ? t('mobile.home.sections.beta.offlineMode')
          : t('mobile.home.sections.beta.offline')}
      </StateRow>
    );
  } else if (offline.isBlocked || query.isError) {
    body = (
      <StateRow
        icon="error"
        action={
          <Button
            title={tCommon('actions.retry')}
            variant="text"
            size="small"
            onPress={handleRetry}
            ignoreContainerSafeArea
          />
        }
      >
        {t('mobile.home.sections.beta.error')}
      </StateRow>
    );
  } else if (!enabled || query.isPending || (isWaiting && !linksFirst)) {
    // The videos posted here go in front of the links, so those wait for them, but not for long.
    body = (
      <View style={styles.skeletonRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {SKELETON_KEYS.map((skeletonKey) => (
          <View key={skeletonKey} style={[styles.skeletonCard, { backgroundColor: systemColors.fill }]} />
        ))}
      </View>
    );
  } else if (items.length === 0) {
    body = <StateRow icon="video">{t('mobile.home.sections.beta.empty')}</StateRow>;
  } else {
    body = shelf;
  }

  return (
    <View style={styles.section} testID="home-section-beta">
      <ShelfHeader title={title} action={watchAll} />
      <View style={styles.body}>{body}</View>
    </View>
  );
});

function StateRow({
  icon,
  action,
  children,
}: {
  icon: 'offline.unavailable' | 'error' | 'video';
  action?: ReactNode;
  children: string;
}) {
  const { systemColors } = useTheme();
  return (
    <View style={[styles.stateRow, { borderColor: systemColors.separator }]}>
      <Icon name={icon} size={20} color={systemColors.secondaryLabel} />
      <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.stateText}>
        {children}
      </Text>
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    paddingBottom: spacing[5],
  },
  body: {
    paddingTop: SHELF_HEADER_CONTENT_GAP,
  },
  skeletonRow: {
    flexDirection: 'row',
    // As high as the shelf, or everything under it moves down when the cards come.
    height: HOME_BETA_ITEM_HEIGHT,
    gap: spacing[3],
    paddingHorizontal: spacing[4],
  },
  skeletonCard: {
    width: BETA_CARD_WIDTH,
    height: BETA_CARD_HEIGHT,
    borderRadius: borderRadius.md,
    opacity: 0.5,
  },
  stateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    marginHorizontal: spacing[4],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[3],
    borderRadius: borderRadius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  stateText: {
    flex: 1,
    minWidth: 0,
  },
});
