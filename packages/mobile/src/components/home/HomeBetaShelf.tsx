import { memo, useCallback, useMemo } from 'react';
import { FlatList, StyleSheet, View, type ListRenderItemInfo } from 'react-native';
import { useTranslation } from 'react-i18next';
import { betaLinkIdentity } from '@boardsesh/shared-schema';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import type { RecentBetaVideo } from '../../lib/graphql/hooks';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { HostedVideoCard } from '../climb-videos/HostedVideoCard';
import { BetaVideoCard, BETA_CARD_HEIGHT, BETA_CARD_WIDTH } from '../play-drawer/BetaVideoCard';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';

const CARD_GAP = spacing[3];
const CARD_STEP = BETA_CARD_WIDTH + CARD_GAP;
// The list's leading padding (`listContent`), before the first card.
const LIST_INSET = spacing[4];
const NAME_GAP = spacing[1];
const NAME_HEIGHT = 24;
/** A card with the name of its climb, for what holds the place of one. */
export const HOME_BETA_ITEM_HEIGHT = BETA_CARD_HEIGHT + NAME_GAP + NAME_HEIGHT;

/** A video posted here, which opens in our own player, or one on Instagram or TikTok. */
export type HomeBetaItem = { kind: 'video'; video: ShownVideo } | { kind: 'link'; video: RecentBetaVideo };

/** What it takes to open the climb under a card. */
export type HomeBetaClimb = { climbUuid: string; boardType: string; layoutId: number | null; angle: number };

const keyExtractor = (item: HomeBetaItem) =>
  item.kind === 'video' ? item.video.id : betaLinkIdentity(item.video.betaLink.link);
const getItemLayout = (_data: ArrayLike<HomeBetaItem> | null | undefined, index: number) => ({
  length: CARD_STEP,
  offset: LIST_INSET + CARD_STEP * index,
  index,
});

function CardGap() {
  return <View style={styles.cardGap} />;
}

type HomeBetaShelfProps = {
  items: readonly HomeBetaItem[];
  onOpenVideo: (video: ShownVideo) => void;
  onOpenClimb: (climb: HomeBetaClimb) => void;
};

/** Fresh beta's cards, with the name of the climb under each. A glance and not a feed: one page of each kind. */
export const HomeBetaShelf = memo(function HomeBetaShelf({ items, onOpenVideo, onOpenClimb }: HomeBetaShelfProps) {
  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<HomeBetaItem>) =>
      item.kind === 'video' ? (
        <PostedCard video={item.video} onOpenVideo={onOpenVideo} onOpenClimb={onOpenClimb} />
      ) : (
        <LinkedCard video={item.video} onOpenClimb={onOpenClimb} />
      ),
    [onOpenVideo, onOpenClimb],
  );
  return (
    // FlatList, not FlashList: at most 30 fixed-size cards snapping on getItemLayout.
    <FlatList
      horizontal
      data={items}
      renderItem={renderItem}
      keyExtractor={keyExtractor}
      getItemLayout={getItemLayout}
      ItemSeparatorComponent={CardGap}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.listContent}
      snapToInterval={CARD_STEP}
      decelerationRate="fast"
      snapToAlignment="start"
      initialNumToRender={4}
      maxToRenderPerBatch={4}
      windowSize={3}
    />
  );
});

const PostedCard = memo(function PostedCard({
  video,
  onOpenVideo,
  onOpenClimb,
}: Pick<HomeBetaShelfProps, 'onOpenVideo' | 'onOpenClimb'> & { video: ShownVideo }) {
  const { boardName: boardType, uuid: climbUuid, layoutId, angle, name } = video.climb;
  // Whose it is, as on a climb. The climb is under the card, like that of a link.
  const on = useMemo(() => ({ page: 'climb' as const, angle }), [angle]);
  const openClimb = useMemo(
    // The server leaves the layout out for a climb they can't open.
    () => (layoutId === null ? null : () => onOpenClimb({ climbUuid, boardType, layoutId, angle })),
    [onOpenClimb, climbUuid, boardType, layoutId, angle],
  );
  return (
    <View style={styles.card}>
      <HostedVideoCard video={video} on={on} onOpen={onOpenVideo} />
      <ClimbName name={name} onOpen={openClimb} />
    </View>
  );
});

const LinkedCard = memo(function LinkedCard({
  video,
  onOpenClimb,
}: Pick<HomeBetaShelfProps, 'onOpenClimb'> & { video: RecentBetaVideo }) {
  const { betaLink, boardType, layoutId, climbName } = video;
  const { climb_uuid: climbUuid, angle } = betaLink;
  const openClimb = useMemo(
    () =>
      climbUuid && boardType && angle != null ? () => onOpenClimb({ climbUuid, boardType, layoutId, angle }) : null,
    [onOpenClimb, climbUuid, boardType, layoutId, angle],
  );
  return (
    <View style={styles.card}>
      <BetaVideoCard link={betaLink} />
      <ClimbName name={climbName} onOpen={openClimb} />
    </View>
  );
});

function ClimbName({ name, onOpen }: { name: string | null | undefined; onOpen: (() => void) | null }) {
  const { t } = useTranslation('feed');
  const { systemColors } = useTheme();
  const climb = name ?? t('mobile.home.sections.beta.unknownClimb');
  return (
    <PressableSurface
      onPress={onOpen ?? undefined}
      disabled={onOpen === null}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={t('mobile.home.sections.beta.openClimb', { climb })}
      hitSlop={6}
      style={styles.climbButton}
    >
      <Text variant="caption1" color={systemColors.label} numberOfLines={1}>
        {climb}
      </Text>
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  listContent: {
    paddingHorizontal: LIST_INSET,
  },
  cardGap: {
    width: CARD_GAP,
  },
  card: {
    width: BETA_CARD_WIDTH,
    gap: NAME_GAP,
  },
  climbButton: {
    minHeight: NAME_HEIGHT,
    justifyContent: 'center',
  },
});
