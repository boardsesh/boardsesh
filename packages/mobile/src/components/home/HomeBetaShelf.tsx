import { memo, useCallback, useMemo } from 'react';
import { FlatList, StyleSheet, View, type ListRenderItemInfo } from 'react-native';
import { betaLinkIdentity } from '@boardsesh/shared-schema';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import type { RecentBetaVideo } from '../../lib/graphql/hooks';
import { spacing } from '../../theme/tokens';
import { HostedVideoCard } from '../climb-videos/HostedVideoCard';
import { videoCardSize } from '../climb-videos/VideoCardFace';
import { BetaVideoCard } from '../play-drawer/BetaVideoCard';
import { linkGradeKey, type LinkGrades } from './link-grades';
import { HOME_BETA_CAPTION_HEIGHT, LinkedCaption, PostedCaption } from './HomeBetaCaption';

const CARD_GAP = spacing[3];
export const HOME_BETA_CARD_SIZE = videoCardSize('large');
const CARD_STEP = HOME_BETA_CARD_SIZE.width + CARD_GAP;
// The list's leading padding (`listContent`), before the first card.
const LIST_INSET = spacing[4];
const CAPTION_GAP = spacing[1];
/** A card with the words under it, for what holds the place of one. */
export const HOME_BETA_ITEM_HEIGHT = HOME_BETA_CARD_SIZE.height + CAPTION_GAP + HOME_BETA_CAPTION_HEIGHT;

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
  /** The grades of the climbs in the links. They come after the cards. */
  linkGrades: LinkGrades;
  onOpenVideo: (video: ShownVideo) => void;
  onOpenClimb: (climb: HomeBetaClimb) => void;
};

/** Fresh beta's cards, with the climb and whose video it is under each. A glance and not a feed: one page of each kind. */
export const HomeBetaShelf = memo(function HomeBetaShelf({
  items,
  linkGrades,
  onOpenVideo,
  onOpenClimb,
}: HomeBetaShelfProps) {
  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<HomeBetaItem>) =>
      item.kind === 'video' ? (
        <PostedCard video={item.video} onOpenVideo={onOpenVideo} onOpenClimb={onOpenClimb} />
      ) : (
        <LinkedCard
          video={item.video}
          difficulty={linkGrades.get(linkGradeKey(item.video)) ?? null}
          onOpenClimb={onOpenClimb}
        />
      ),
    [linkGrades, onOpenVideo, onOpenClimb],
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
  const { boardName: boardType, uuid: climbUuid, layoutId, angle } = video.climb;
  // Whose it is and at what angle are under the card, so nothing of that lies on the picture.
  const on = useMemo(() => ({ page: 'climb' as const, angle, isNamedBelow: true }), [angle]);
  const openClimb = useMemo(
    // The server leaves the layout out for a climb they can't open.
    () => (layoutId === null ? null : () => onOpenClimb({ climbUuid, boardType, layoutId, angle })),
    [onOpenClimb, climbUuid, boardType, layoutId, angle],
  );
  return (
    <View style={styles.card}>
      <HostedVideoCard video={video} size="large" on={on} onOpen={onOpenVideo} />
      <PostedCaption video={video} onOpen={openClimb} />
    </View>
  );
});

const LinkedCard = memo(function LinkedCard({
  video,
  difficulty,
  onOpenClimb,
}: Pick<HomeBetaShelfProps, 'onOpenClimb'> & { video: RecentBetaVideo; difficulty: string | null }) {
  const { betaLink, boardType, layoutId } = video;
  const { climb_uuid: climbUuid, angle } = betaLink;
  const openClimb = useMemo(
    () =>
      climbUuid && boardType && angle != null ? () => onOpenClimb({ climbUuid, boardType, layoutId, angle }) : null,
    [onOpenClimb, climbUuid, boardType, layoutId, angle],
  );
  return (
    <View style={styles.card}>
      <BetaVideoCard link={betaLink} size="large" isNamedBelow />
      <LinkedCaption video={video} difficulty={difficulty} onOpen={openClimb} />
    </View>
  );
});

const styles = StyleSheet.create({
  listContent: {
    paddingHorizontal: LIST_INSET,
  },
  cardGap: {
    width: CARD_GAP,
  },
  card: {
    width: HOME_BETA_CARD_SIZE.width,
    gap: CAPTION_GAP,
  },
});
