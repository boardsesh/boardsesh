import { memo, useCallback, useMemo, useRef } from 'react';
import { View, StyleSheet } from 'react-native';
// The play drawer's outer scroll is a react-native-gesture-handler ScrollView, so
// a nested horizontal shelf must also scroll with RNGH's — otherwise on Android
// the outer scroll's native gesture handler swallows the horizontal pans and this
// strip never scrolls (a plain RN ScrollView isn't in RNGH's gesture tree). Same
// pattern as SimilarClimbsSection.
import { FlatList, ScrollView } from 'react-native-gesture-handler';
import { useTranslation } from 'react-i18next';
import type { Climb } from '@boardsesh/shared-schema';
import { Text } from '../Text';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { TextAction } from '../TextAction';
import { useIsOffline } from '../../hooks/use-is-offline';
import { useKeptHeight } from '../../hooks/use-kept-height';
import { videosOf } from '../../lib/climb-videos/merge-videos';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { hapticSelection } from '../../lib/haptics';
import type { BoardConfig } from '../../providers/drawer-host-provider';
import { useTheme } from '../../providers/theme-provider';
import { opacity, spacing, borderRadius } from '../../theme/tokens';
import { HostedVideoCard } from '../climb-videos/HostedVideoCard';
import { useAddVideo } from '../climb-videos/use-add-video';
import { useBetaVideos, type BetaVideos } from '../climb-videos/use-beta-videos';
import { VideosLine } from '../climb-videos/VideosLine';
import { ReelCard } from '../video-compare/ReelCard';
import { openVideo } from '../video-player/open-video';
import { PostingStoppedLine } from '../video-post/PostingStoppedLine';
import { ReelLinkLine } from '../video-post/ReelLinkLine';
import { useGettingWords } from '../video-post/use-getting-words';
import { BETA_CARD_WIDTH, BETA_CARD_HEIGHT } from './BetaVideoCard';

type BetaVideosSectionProps = BoardConfig & {
  climb: Climb;
  isMirrored: boolean;
  /** Closes the player this is in, and then goes somewhere else. */
  leaveClimb?: (push: () => void) => void;
};

const SKELETON_COUNT = 3;
const CARD_GAP = spacing[3];
const CARD_STEP = BETA_CARD_WIDTH + CARD_GAP;

type CardItem = BetaVideos['items'][number];
const keyOf = ({ key }: CardItem) => key;
const placeOf = (_items: unknown, index: number) => ({ length: CARD_STEP, offset: CARD_STEP * index, index });
const CardGap = () => <View style={styles.cardGap} />;

// The "+" is in the section's header (BetaVideosCard and PanelBetaVideos put it
// there, and read out what changes). This is the line, the cards and the states
// between them.
export const BetaVideosSection = memo(function BetaVideosSection({
  climb,
  boardName,
  layoutId,
  sizeId,
  setIds,
  angle,
  isMirrored,
  leaveClimb,
}: BetaVideosSectionProps) {
  const { t } = useTranslation('session');
  const { t: tCommon } = useTranslation('common');
  const { t: tVideo } = useTranslation('video');
  const { brandColors, systemColors } = useTheme();
  // The cheap boolean, not the whole snapshot: this section is memo'd inside
  // the play drawer, and subscribing to every probe result and failure-counter
  // tick would re-render it for changes it does not read.
  const effectiveOffline = useIsOffline();
  const videos = useBetaVideos(boardName, climb.uuid);
  const { items, isLoading, isError, isRefetching, refetch } = videos;
  const board = useMemo(
    () => ({ boardName, layoutId, sizeId, setIds, angle }),
    [boardName, layoutId, sizeId, setIds, angle],
  );
  const addVideo = useAddVideo(climb, board, isMirrored);
  const getting = useGettingWords();
  const whyLong = getting?.whyLong ?? null;
  const underCards = useKeptHeight(whyLong !== null);
  const inPlaceOfCards = useKeptHeight(getting !== null);

  const handleRetry = useCallback(() => {
    hapticSelection();
    refetch();
  }, [refetch]);
  // Not a dependency: every percent of an upload is another list, and every card would be drawn again for it.
  const latestItems = useRef(items);
  latestItems.current = items;
  const watch = useCallback(
    (video: ShownVideo, whyFirst: boolean) => {
      const from = { kind: 'climb', boardName, uuid: climb.uuid, name: climb.name, isMirrored } as const;
      const list = { videos: videosOf(latestItems.current), from };
      openVideo({ video, list, climb, board, leaveClimb, whyFirst });
    },
    [climb, boardName, board, isMirrored, leaveClimb],
  );
  const open = useCallback((video: ShownVideo) => watch(video, false), [watch]);
  const seeWhy = useCallback((video: ShownVideo) => watch(video, true), [watch]);
  const page = useMemo(() => ({ page: 'climb', angle }) as const, [angle]);

  const renderCard = useCallback(
    ({ item }: { item: CardItem }) =>
      item.kind === 'video' ? (
        <HostedVideoCard video={item.video} on={page} onOpen={open} />
      ) : (
        <ReelCard link={item.link} climb={climb} boardName={boardName} angle={angle} />
      ),
    [page, open, climb, boardName, angle],
  );

  const hasContent = items.length > 0;

  /** The row in place of the cards. */
  const resolveRowWithoutCards = () => {
    if (getting) {
      return (
        <View style={styles.emptyContainer}>
          <Icon name="video" size={20} color={systemColors.secondaryLabel} />
          <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.emptyText}>
            {getting.line}
          </Text>
        </View>
      );
    }
    if (effectiveOffline) {
      return (
        // Nothing can reach us, so a red error glyph and a Retry that cannot
        // possibly work are noise in a drawer that is otherwise happily offline
        // — and "No beta videos yet" would be a claim we can't back. One muted
        // line; the global connectivity banner owns the recovery.
        <View style={styles.errorContainer}>
          <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.errorText}>
            {tCommon('mobile.connectivity.needsConnection')}
          </Text>
        </View>
      );
    }
    if (isError) {
      return (
        <View style={styles.errorContainer}>
          <Icon name="error" size={20} color={systemColors.error} />
          <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.errorText}>
            {t('mobile.betaVideos.errorTitle')}
          </Text>
          <PressableSurface
            onPress={handleRetry}
            disabled={isRefetching}
            accessibilityRole="button"
            accessibilityLabel={t('mobile.betaVideos.retry')}
            style={({ pressed }) => [
              styles.retryButton,
              {
                borderColor: brandColors.primary,
              },
              isRefetching && styles.retryButtonDisabled,
              pressed &&
                !isRefetching && {
                  backgroundColor: `${brandColors.primary}1A`,
                },
            ]}
          >
            <Text variant="footnote" color={systemColors.accent}>
              {t('mobile.betaVideos.retry')}
            </Text>
          </PressableSurface>
        </View>
      );
    }
    return (
      <View style={styles.emptyContainer}>
        <Icon name="video" size={20} color={systemColors.secondaryLabel} />
        <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.emptyText}>
          {addVideo ? tVideo('card.empty') : t('mobile.betaVideos.empty')}
        </Text>
        {addVideo ? (
          <TextAction
            label={tVideo('offer.addVideo')}
            onPress={() => {
              hapticSelection();
              addVideo.press();
            }}
          />
        ) : null}
      </View>
    );
  };

  const resolveBetaVideosSection = () => {
    // Their own video shows at once, whatever is still on its way from the server.
    if (isLoading && !hasContent) {
      return (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
          scrollEnabled={false}
        >
          {Array.from({
            length: SKELETON_COUNT,
          }).map((_, index) => (
            <View
              key={`skeleton-${index}`}
              style={[
                styles.skeletonCard,
                {
                  backgroundColor: systemColors.fill,
                },
              ]}
            />
          ))}
        </ScrollView>
      );
    }
    if (!hasContent) {
      return <View {...inPlaceOfCards}>{resolveRowWithoutCards()}</View>;
    }
    return (
      <FlatList
        horizontal
        nestedScrollEnabled
        data={items}
        renderItem={renderCard}
        keyExtractor={keyOf}
        getItemLayout={placeOf}
        ItemSeparatorComponent={CardGap}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.cards}
        snapToInterval={CARD_STEP}
        decelerationRate="fast"
        snapToAlignment="start"
        initialNumToRender={4}
        maxToRenderPerBatch={4}
        windowSize={3}
      />
    );
  };
  return (
    <View>
      {hasContent && <VideosLine {...videos} getting={getting?.line ?? null} onSeeWhy={seeWhy} />}
      {resolveBetaVideosSection()}
      <PostingStoppedLine />
      <View {...underCards}>
        {whyLong !== null && (
          <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.whyLong}>
            {whyLong}
          </Text>
        )}
        {whyLong === null && !effectiveOffline && (
          <ReelLinkLine boardName={boardName} climbUuid={climb.uuid} angle={angle} />
        )}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  scrollContent: {
    gap: CARD_GAP,
    paddingVertical: spacing[1],
  },
  cards: { paddingVertical: spacing[1] },
  cardGap: { width: CARD_GAP },
  skeletonCard: {
    width: BETA_CARD_WIDTH,
    height: BETA_CARD_HEIGHT,
    borderRadius: borderRadius.md,
  },
  emptyContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingVertical: spacing[3],
  },
  emptyText: { flexShrink: 1 },
  // It may hang over the room under it. Two lines are then no taller than the line they stand in for.
  whyLong: { marginBottom: -spacing[2] },
  errorContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingVertical: spacing[3],
  },
  errorText: {
    flex: 1,
  },
  retryButton: {
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1],
    borderRadius: borderRadius.full,
    borderWidth: StyleSheet.hairlineWidth,
  },
  retryButtonDisabled: {
    opacity: opacity.disabled,
  },
});
